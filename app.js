const $ = (selector) => document.querySelector(selector);
const content = $('#content');
const auth = $('#auth');
const nav = $('#nav');
const notice = $('#notice');
const invite = new URLSearchParams(location.search).get('ref') ?? '';
let token = '';
let view = location.pathname === '/join' || invite ? 'join' : 'friends';
let revision = 0;

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

async function api(path, method = 'GET', body, bearer = token) {
  const headers = {};
  if (bearer) headers.Authorization = 'Bearer ' + bearer;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch('/api' + path, { method, headers, body, cache: 'no-store' });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const fields = data?.field_errors?.map(({ message }) => message).join(' ');
    throw new Error(fields || data?.message || 'Ошибка API (' + response.status + ').');
  }
  return data;
}

function message(text, error = false) {
  notice.hidden = !text;
  notice.textContent = text;
  notice.dataset.error = String(error);
}

async function busy(button, action) {
  button.disabled = true;
  try { await action(); }
  catch (error) { message(error.message, true); }
  finally { button.disabled = false; }
}

function button(text, action, kind = 'quiet') {
  const node = el('button', text, kind);
  node.type = 'button';
  node.addEventListener('click', () => busy(node, action));
  return node;
}

function card(title) {
  const node = el('section', null, 'card');
  node.append(el('h2', title));
  return node;
}

function grid(...cards) {
  const node = el('div', null, 'grid');
  node.append(...cards);
  return node;
}

function rows(title, items, empty, describe, buttons) {
  const section = card(title);
  if (!items.length) section.append(el('p', empty, 'empty'));
  for (const item of items) {
    const row = el('div', null, 'row');
    const name = el('div');
    const [label, meta] = describe(item);
    name.append(el('div', label, 'row-name'), el('div', meta, 'meta'));
    row.append(name);
    if (buttons) {
      const actions = el('div', null, 'actions');
      actions.append(...buttons(item));
      row.append(actions);
    }
    section.append(row);
  }
  return section;
}

function input(labelText, options) {
  const label = el('label', labelText);
  const field = Object.assign(el('input'), options);
  label.append(field);
  return label;
}

function formButton(form, label, handler) {
  const submit = el('button', label, 'primary');
  form.append(submit);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    return busy(submit, () => handler(new FormData(form)));
  });
}

function mutation(label, path, method, result, kind = 'quiet', question) {
  return button(label, async () => {
    if (question && !confirm(question)) return;
    await api(path, method);
    await render();
    message(result);
  }, kind);
}

function registration() {
  const section = card('Создать аккаунт');
  section.classList.add('join-card');
  section.append(el('p', 'Зарегистрируйся с кодом приглашения или оставь его пустым.'));
  const form = el('form');
  form.append(input('Логин', { name: 'username', required: true, maxLength: 64, autocomplete: 'username' }),
    input('Код приглашения', { name: 'referral_code', value: invite, autocomplete: 'off' }));
  formButton(form, 'Зарегистрироваться', async (fields) => {
    const data = { username: fields.get('username').trim() };
    const code = fields.get('referral_code').trim();
    if (code) data.referral_code = code;
    const user = await api('/users', 'POST', JSON.stringify(data), '');
    form.reset();
    result.replaceChildren(el('p', 'Аккаунт ' + user.username + ' создан. ID: ' + user.id),
      el('p', 'Твой код приглашения: ' + user.referral_code, 'code'),
      el('p', 'Чтобы открыть личные разделы, подключи JWT для нового аккаунта.'),
      button('Подключить аккаунт', openAuth, 'primary'));
    message('Регистрация завершена.');
  });
  const result = el('div');
  section.append(form, result);
  return section;
}

async function friends() {
  const { items } = await api('/me/friends');
  const send = card('Добавить в друзья');
  send.append(el('p', 'Укажи числовой ID получателя.'));
  const form = el('form', null, 'inline-form');
  form.append(input('ID пользователя', { name: 'recipient', inputMode: 'numeric', pattern: '[1-9][0-9]*', maxLength: 19, required: true }));
  formButton(form, 'Отправить заявку', async (fields) => {
    const id = fields.get('recipient');
    if (!/^[1-9][0-9]{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n) {
      throw new Error('Введи положительный целый ID пользователя.');
    }
    await api('/friend-requests', 'POST', '{"recipient_id":' + id + '}');
    form.reset();
    message('Заявка отправлена.');
  });
  send.append(form);
  return grid(rows('Мои друзья', items, 'Друзей пока нет.', (r) => [r.username, 'ID ' + r.id],
    (r) => [mutation('Удалить', '/me/friends/' + r.id, 'DELETE', 'Друг удалён.', 'danger', 'Удалить из друзей?')]), send);
}

async function requests() {
  const [incoming, outgoing] = await Promise.all([api('/friend-requests/incoming'), api('/friend-requests/outgoing')]);
  return grid(rows('Входящие', incoming.items, 'Открытых входящих заявок нет.', (r) => ['Пользователь #' + r.requester_id, 'Заявка #' + r.id],
    (r) => [mutation('Принять', '/friend-requests/' + r.id + '/accept', 'POST', 'Заявка принята.', 'primary'),
      mutation('Отклонить', '/friend-requests/' + r.id + '/reject', 'POST', 'Заявка отклонена.')]),
  rows('Исходящие', outgoing.items, 'Открытых исходящих заявок нет.', (r) => ['Пользователь #' + r.recipient_id, 'Заявка #' + r.id],
    (r) => [mutation('Отменить', '/friend-requests/' + r.id, 'DELETE', 'Заявка отменена.')]));
}

async function referrals() {
  const [code, list] = await Promise.all([api('/me/referral-code'), api('/me/referrals')]);
  const share = card('Мой код приглашения');
  const link = new URL('/join', location.origin);
  link.searchParams.set('ref', code.referral_code);
  share.append(el('p', code.referral_code, 'code'));
  const actions = el('div', null, 'actions');
  for (const [label, value] of [['Скопировать код', code.referral_code], ['Скопировать ссылку', link.href]]) {
    actions.append(button(label, async () => {
      await navigator.clipboard.writeText(value);
      message('Скопировано.');
    }));
  }
  share.append(actions);
  return grid(share, rows('Приглашённые · ' + list.total, list.items, 'Пока никто не зарегистрировался по твоему коду.',
    (r) => [r.username, 'ID ' + r.id]));
}

async function render() {
  const current = ++revision;
  message('');
  for (const item of nav.querySelectorAll('button')) {
    if (item.dataset.view === view) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  }
  if (view === 'join') return content.replaceChildren(registration());
  if (!token) {
    const section = card('Подключи аккаунт');
    section.append(el('p', 'Для просмотра друзей, заявок и приглашений нужен JWT. Регистрация доступна в соседней вкладке.'),
      button('Ввести JWT', openAuth, 'primary'));
    return content.replaceChildren(section);
  }
  content.replaceChildren(el('p', 'Загрузка…', 'empty'));
  try {
    const node = await ({ friends, requests, referrals })[view]();
    if (current === revision) content.replaceChildren(node);
  } catch (error) {
    if (current !== revision) return;
    const section = card('Не удалось загрузить данные');
    section.append(el('p', error.message, 'error'), button('Повторить', render), button('Ввести JWT', openAuth));
    content.replaceChildren(section);
  }
}

function openAuth() {
  $('#auth-error').textContent = '';
  $('#logout').hidden = !token;
  auth.showModal();
}

async function checkHealth() {
  const health = $('#health');
  try {
    await api('/openapi', 'GET', undefined, '');
    health.dataset.ok = 'true';
    health.textContent = '● API подключён';
  } catch {
    health.dataset.ok = 'false';
    health.textContent = '○ API недоступен';
  }
}

$('#auth-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('button:not([type])');
  const field = form.elements.token;
  const candidate = field.value.trim().replace(/^Bearer\s+/i, '');
  submit.disabled = true;
  $('#auth-error').textContent = '';
  try {
    await api('/me/referral-code', 'GET', undefined, candidate);
    token = candidate;
    $('#session').textContent = 'Аккаунт подключён';
    auth.close();
    await render();
  } catch (error) {
    $('#auth-error').textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});
auth.addEventListener('close', () => { $('#auth-form').reset(); });
$('#session').addEventListener('click', openAuth);
$('#close-auth').addEventListener('click', () => auth.close());
$('#logout').addEventListener('click', () => {
  token = '';
  $('#session').textContent = 'Подключить аккаунт';
  auth.close();
  render();
});
$('#reload').addEventListener('click', () => { checkHealth(); render(); });
nav.addEventListener('click', (event) => {
  if (!event.target.dataset.view) return;
  view = event.target.dataset.view;
  render();
});
checkHealth();
render();
