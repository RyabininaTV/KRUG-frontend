import http from 'node:http';
import { readFile } from 'node:fs/promises';

const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/join', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
]);
const routes = {
  GET: /^\/(openapi|me\/(referral-code|referrals|friends)|friend-requests\/(incoming|outgoing))$/,
  POST: /^\/(users|friend-requests(?:\/[1-9]\d*\/(?:accept|reject))?)$/,
  DELETE: /^\/(?:friend-requests|me\/friends)\/[1-9]\d*$/,
};
const port = Number(process.env.FRONTEND_PORT || 5173);
const backendPort = Number(process.env.BACKEND_PORT || 8080);
const server = http.createServer(async (req, res) => {
  const actualPort = server.address().port;
  const origin = 'http://127.0.0.1:' + actualPort;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  const expectedHost = new Set(['127.0.0.1:' + actualPort, 'localhost:' + actualPort]);
  if (!expectedHost.has(req.headers.host)) return res.writeHead(403).end();
  const path = new URL(req.url, origin).pathname;
  if (path.startsWith('/api/')) {
    const target = path.slice(4);
    if (!routes[req.method]?.test(target)) return res.writeHead(404).end();
    if (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host) {
      return res.writeHead(403).end();
    }
    try {
      const headers = { accept: 'application/json' };
      if (req.headers.authorization) headers.authorization = req.headers.authorization;
      if (req.headers['content-type']) headers['content-type'] = req.headers['content-type'];
      const options = { method: req.method, headers, redirect: 'error', signal: AbortSignal.timeout(10000) };
      if (req.method === 'POST') {
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 16384) return res.writeHead(413).end();
          chunks.push(chunk);
        }
        if (size) options.body = Buffer.concat(chunks);
      }
      const response = await fetch('http://127.0.0.1:' + backendPort + target, options);
      const type = response.headers.get('content-type');
      if (type) res.setHeader('Content-Type', type);
      res.writeHead(response.status);
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ message: 'API недоступен. Проверь запуск бэкенда на порту ' + backendPort + '.' }));
    }
    return;
  }
  const file = files.get(path);
  if (!file || req.method !== 'GET') return res.writeHead(404).end();
  try {
    const body = await readFile(new URL(file[0], import.meta.url));
    res.writeHead(200, { 'Content-Type': file[1] }).end(body);
  } catch {
    res.writeHead(500).end();
  }
}).listen(port, '127.0.0.1', () => console.log('Круг · http://127.0.0.1:' + server.address().port));
