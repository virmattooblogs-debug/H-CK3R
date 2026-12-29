const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('./server');

let server, base;
const mail = [];
before(async () => {
  server = createApp({ dbFile: ':memory:', baseUrl: 'http://shop.test', sendReset: async m => { mail.push(m); } });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

// A tiny browser that remembers its login cookie.
function browser() {
  let cookie = '';
  const go = async (path, body, headers = {}) => {
    const r = await fetch(base + path, { redirect: 'manual', method: body ? 'POST' : 'GET', headers: { cookie, ...(body && { 'Content-Type': 'application/json' }), ...headers }, body: body && JSON.stringify(body) });
    const set = r.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: r.status, set, headers: r.headers, data: await r.json().catch(() => null) };
  };
  return go;
}
const person = (email, extra) => ({ name: 'Sam Lee', email, password: 'violet kettle moon', confirm: 'violet kettle moon', ...extra });

test('register logs in, keeps the guest bag, and stays logged in', async () => {
  const go = browser();
  const r = await go('/api/register', person('Sam@Example.com ', { bag: [{ id: 'mug', c: 0, z: 0, q: 2 }], saved: ['lamp'] }));
  assert.equal(r.status, 200);
  assert.match(r.set, /HttpOnly; SameSite=Lax; Path=\/; Max-Age=34560000/);
  const me = (await go('/api/me')).data;
  assert.equal(me.user.name, 'Sam Lee');
  assert.deepEqual(me.bag, [{ id: 'mug', c: 0, z: 0, q: 2 }]);
  assert.deepEqual(me.saved, ['lamp']);
  assert.equal((await go('/login')).status, 302);
  assert.equal((await browser()('/api/register', person('sam@example.com'))).status, 409);
});

test('register explains what is wrong', async () => {
  const go = browser();
  const r = await go('/api/register', { name: ' ', email: 'nope', password: 'short', confirm: '' });
  assert.deepEqual(Object.keys(r.data.fields), ['name', 'email', 'password']);
  for (const password of ['password123', 'Password1!', '12345678', 'aaaaaaaa', 'Qwerty2024', 'P@ssw0rd1'])
    assert.ok((await go('/api/register', person('x@example.com', { password, confirm: password }))).data.fields.password, password);
  assert.ok((await go('/api/register', person('x@example.com', { confirm: 'different' }))).data.fields.confirm);
});

test('login merges bags, logout ends the session', async () => {
  await browser()('/api/register', person('merge@example.com', { bag: [{ id: 'cap', c: 1, z: 0, q: 1 }], saved: ['cap'] }));
  const go = browser();
  const r = await go('/api/login', { email: 'MERGE@example.com', password: 'violet kettle moon', bag: [{ id: 'cap', c: 1, z: 0, q: 2 }, { id: 'mug', c: 0, z: 1, q: 1 }, { id: '<b>', c: 0, z: 0, q: 1 }], saved: ['cap', 'mug'] });
  assert.deepEqual(r.data.bag, [{ id: 'cap', c: 1, z: 0, q: 3 }, { id: 'mug', c: 0, z: 1, q: 1 }]);
  assert.deepEqual(r.data.saved, ['cap', 'mug']);
  await go('/api/logout', {});
  assert.equal((await go('/api/me')).data.user, null);
});

test('checkout and bag need the right account', async () => {
  assert.equal((await browser()('/api/checkout', {})).status, 401);
  const go = browser();
  const { user } = (await go('/api/register', person('buy@example.com', { bag: [{ id: 'mug', c: 0, z: 0, q: 1 }] }))).data;
  assert.equal((await go('/api/bag', { userId: user.id + 1, bag: [], saved: [] })).status, 401);
  assert.equal((await go('/api/checkout', { userId: user.id })).status, 200);
  assert.deepEqual((await go('/api/me')).data.bag, []);
});

test('wrong passwords and unknown emails look the same, then must wait', async () => {
  await browser()('/api/register', person('slow@example.com'));
  const go = browser();
  const a = await go('/api/login', { email: 'slow@example.com', password: 'wrong' });
  const b = await go('/api/login', { email: 'nobody@example.com', password: 'wrong' });
  assert.equal(a.status, 401);
  assert.deepEqual(a.data, b.data);
  for (let i = 0; i < 4; i++) await go('/api/login', { email: 'slow@example.com', password: 'wrong' });
  assert.equal((await go('/api/login', { email: 'slow@example.com', password: 'violet kettle moon' })).status, 429);
});

test('a reset link works once and logs out other browsers', async () => {
  const old = browser(), go = browser();
  await old('/api/register', person('reset@example.com'));
  const known = await go('/api/forgot', { email: 'reset@example.com' });
  const unknown = await go('/api/forgot', { email: 'ghost@example.com' });
  assert.deepEqual([known.status, known.data], [unknown.status, unknown.data]);
  await new Promise(r => setTimeout(r, 50));
  assert.equal(mail.length, 1);
  const token = mail[0].link.split('#')[1];
  const change = { token, password: 'copper river song', confirm: 'copper river song' };
  assert.equal((await go('/api/reset', { ...change, token: 'made-up' })).status, 410);
  assert.equal((await go('/api/reset', change)).status, 200);
  assert.equal((await go('/api/me')).data.user.name, 'Sam Lee');
  assert.equal((await old('/api/me')).data.user, null);
  assert.equal((await go('/api/reset', change)).status, 410);
  assert.equal((await old('/api/login', { email: 'reset@example.com', password: 'violet kettle moon' })).status, 401);
  assert.equal((await old('/api/login', { email: 'reset@example.com', password: 'copper river song' })).status, 200);
});

test('serves the main shop page and its products', async () => {
  const page = await (await fetch(base + '/')).text();
  assert.equal(page, fs.readFileSync(path.join(__dirname, '../shopping-website.html'), 'utf8'));
  assert.ok((await browser()('/products.json')).data.length);
});

test('private files and other websites are refused', async () => {
  const go = browser();
  for (const path of ['/.env', '/server.js', '/data/shop.db', '/account/../.env', '/account/%2e%2e/.env', '/__proto__'])
    assert.equal((await go(path)).status, 404, path);
  assert.equal((await go('/api/logout', {}, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await go('/login')).status, 200);
});

test('the account type is kept and must match at login', async () => {
  await browser()('/api/register', person('boss@example.com', { role: 'admin' }));
  const login = role => browser()('/api/login', { email: 'boss@example.com', password: 'violet kettle moon', role });
  assert.equal((await login('customer')).status, 401);
  assert.equal((await login('admin')).status, 200);
});
