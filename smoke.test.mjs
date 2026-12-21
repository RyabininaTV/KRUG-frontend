import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

test('локальный прокси и сценарии фронтенда', async (t) => {
  const calls = [];
  const replies = {
    '/openapi': {},
    '/me/referral-code': { referral_code: 'DEMO0003' },
    '/me/referrals': { items: [{ id: 4, username: 'Тест' }], total: 1 },
    '/me/friends': { items: [{ id: 4, username: 'Тест' }] },
    '/friend-requests/incoming': { items: [{ id: 41, requester_id: 4 }] },
    '/friend-requests/outgoing': { items: [{ id: 42, recipient_id: 5 }] },
    '/users': { id: 6, username: 'new', referral_code: 'NEW00001' },
  };
  const backend = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    calls.push([req.method, req.url, req.headers.authorization, body]);
    if (req.url !== '/users' && req.url !== '/openapi' && req.headers.authorization !== 'Bearer local-test') {
      res.writeHead(401, { 'Content-Type': 'application/json' }).end('{"message":"Нужен токен"}');
      return;
    }
    if (req.method === 'DELETE') res.writeHead(204).end();
    else res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(replies[req.url] ?? {}));
  }).listen(0, '127.0.0.1');
  t.after(() => backend.close());
  await once(backend, 'listening');
  const front = spawn(process.execPath, ['server.mjs'], {
    cwd: new URL('.', import.meta.url),
    env: { ...process.env, FRONTEND_PORT: '0', BACKEND_PORT: String(backend.address().port) },
  });
  t.after(() => front.kill());
  const [start] = await once(front.stdout, 'data');
  const base = start.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(base);
  const html = await fetch(base + '/join?ref=DEMO0003');
  assert.match(await html.text(), /\/app\.js/);
  assert.equal((await fetch(base + '/api/me/friends')).status, 401);
  assert.equal((await fetch(base + '/api/private')).status, 404);

  class Element {
    children = []; events = {}; dataset = {}; classList = { add() {} };
    append(...items) { this.children.push(...items); }
    replaceChildren(...items) { this.children = items; }
    addEventListener(name, fn) { this.events[name] = fn; }
    querySelectorAll() { return []; }
    reset() {}
  }
  const nodes = new Map();
  const document = {
    createElement: () => new Element(),
    querySelector(name) {
      if (!nodes.has(name)) nodes.set(name, new Element());
      return nodes.get(name);
    },
  };
  const clipboard = [];
  const sandbox = vm.createContext({
    document, URL, URLSearchParams, location: new URL(base + '/join?ref=DEMO0003'),
    fetch: (url, opts) => fetch(base + url, opts),
    FormData: class { constructor(form) { return form.testData; } },
    navigator: { clipboard: { writeText: async (value) => clipboard.push(value) } },
    confirm: () => true,
  });
  await vm.runInContext(await readFile(new URL('./app.js', import.meta.url), 'utf8') + `
    (async () => {
      const register = registration();
      const regForm = register.children[2];
      if (regForm.children[1].children[0].value !== 'DEMO0003') throw Error('Нет кода');
      regForm.testData = new Map([['username', 'new'], ['referral_code', 'DEMO0003']]);
      await regForm.events.submit({preventDefault() {}});
      token = 'local-test';
      const f = await friends();
      const send = f.children[1].children[2];
      send.testData = new Map([['recipient', '5']]);
      await send.events.submit({preventDefault() {}});
      await f.children[0].children[1].children[1].children[0].events.click();
      const r = await requests();
      const incoming = r.children[0].children[1].children[1].children;
      await incoming[0].events.click();
      await incoming[1].events.click();
      await r.children[1].children[1].children[1].children[0].events.click();
      const ref = await referrals();
      await ref.children[0].children[2].children[0].events.click();
      await ref.children[0].children[2].children[1].events.click();
    })()`, sandbox);
  assert.deepEqual(clipboard, ['DEMO0003', base + '/join?ref=DEMO0003']);
  for (const route of ['GET /me/friends', 'GET /me/referrals', 'GET /me/referral-code',
    'GET /friend-requests/incoming', 'GET /friend-requests/outgoing', 'POST /users',
    'POST /friend-requests', 'POST /friend-requests/41/accept', 'POST /friend-requests/41/reject',
    'DELETE /friend-requests/42', 'DELETE /me/friends/4']) {
    assert.ok(calls.some(([method, url, auth]) => method + ' ' + url === route &&
      auth === (url === '/users' ? undefined : 'Bearer local-test')), route);
  }
  assert.deepEqual(JSON.parse(calls.find((c) => c[1] === '/users')[3]), { username: 'new', referral_code: 'DEMO0003' });
  assert.equal(calls.find((c) => c[0] === 'POST' && c[1] === '/friend-requests')[3], '{"recipient_id":5}');
});
