const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('./app');
const { memoryStore } = require('./store-memory');

const ORIGIN = 'https://accounts.test';
const mail = [];
let app, store;
before(async () => {
  store = memoryStore();
  const products = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'products.json'), 'utf8'));
  for (const p of products) await store.createProduct(p);
  app = createApp({ store, publicOrigin: ORIGIN, sendReset: async m => { mail.push(m); } });
});

// A tiny browser that remembers its login cookie. It talks to the app the way API Gateway does.
function browser(ip = '203.0.113.' + Math.floor(Math.random() * 250)) {
  let cookie = '';
  return async (path, body, headers = {}, method = body ? 'POST' : 'GET') => {
    const raw = body === undefined ? '' : JSON.stringify(body);
    const r = await app.handle({ method, path, cookie, ip, origin: headers.origin, contentType: body === undefined ? undefined : 'application/json', raw });
    const set = r.cookies.find(c => c.startsWith('sid='));
    if (set) cookie = set.split(';')[0];
    return { status: r.status, set, headers: r.headers, data: r.body };
  };
}
const person = (email, extra) => ({ name: 'Sam Lee', email, password: 'violet kettle moon', confirm: 'violet kettle moon', ...extra });

test('register logs in, keeps the guest bag, and stays logged in', async () => {
  const go = browser();
  const r = await go('/api/register', person('Sam@Example.com ', { bag: [{ id: 'mug', c: 0, z: 0, q: 2 }], saved: ['lamp'] }));
  assert.equal(r.status, 200);
  assert.match(r.set, /HttpOnly; SameSite=Lax; Path=\/; Max-Age=34560000; Secure/);
  const me = (await go('/api/me')).data;
  assert.equal(me.user.name, 'Sam Lee');
  assert.equal(me.user.role, 'customer');
  assert.deepEqual(me.bag, [{ id: 'mug', c: 0, z: 0, q: 2 }]);
  assert.deepEqual(me.saved, ['lamp']);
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
  const go = browser();
  const r = await go('/api/register', person('shop@example.com'));
  const userId = r.data.user.id;
  assert.equal((await go('/api/bag', { userId: 'someone-else', bag: [] })).status, 401);
  assert.equal((await go('/api/checkout', { userId })).status, 400); // empty bag
  assert.equal((await go('/api/bag', { userId, bag: [{ id: 'lamp', c: 0, z: 0, q: 1 }] })).status, 200);
  assert.equal((await go('/api/checkout', { userId })).status, 200);
  assert.equal((await go('/api/me')).data.bag.length, 0);
  assert.equal((await browser()('/api/checkout', { userId })).status, 401);
});

test('wrong passwords and unknown emails look the same, then must wait', async () => {
  await browser()('/api/register', person('slow@example.com'));
  const go = browser('198.51.100.9');
  const wrong = await go('/api/login', { email: 'slow@example.com', password: 'not the password' });
  const unknown = await go('/api/login', { email: 'nobody@example.com', password: 'not the password' });
  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  assert.equal(wrong.data.error, unknown.data.error);
  for (let i = 0; i < 4; i++) await go('/api/login', { email: 'slow@example.com', password: 'not the password' });
  assert.equal((await go('/api/login', { email: 'slow@example.com', password: 'not the password' })).status, 429);
});

test('a reset link works once and logs out other browsers', async () => {
  const first = browser();
  await first('/api/register', person('reset@example.com'));
  const other = browser();
  await other('/api/login', { email: 'reset@example.com', password: 'violet kettle moon' });
  assert.equal((await other('/api/me')).data.user.name, 'Sam Lee');

  await browser()('/api/forgot', { email: 'reset@example.com' });
  await new Promise(done => setImmediate(done));
  const link = mail.at(-1).link;
  const token = link.split('#')[1];
  const reset = browser();
  assert.equal((await reset('/api/reset/check', { token })).status, 200);
  assert.equal((await reset('/api/reset', { token, password: 'new kettle tree', confirm: 'new kettle tree' })).status, 200);
  assert.equal((await reset('/api/reset/check', { token })).status, 410);
  assert.equal((await other('/api/me')).data.user, null);
  assert.equal((await browser()('/api/login', { email: 'reset@example.com', password: 'new kettle tree' })).status, 200);
});

test('the account type is kept and must match at login', async () => {
  await browser()('/api/register', person('boss@example.com'));
  assert.equal(await store.setRole('boss@example.com', 'admin'), 1);
  const login = role => browser()('/api/login', { email: 'boss@example.com', password: 'violet kettle moon', role });
  assert.equal((await login('customer')).status, 401);
  assert.equal((await login('admin')).data.user.role, 'admin');
});

test('admin accounts cannot be made from the sign-up page', async () => {
  const r = await browser()('/api/register', person('sneaky@example.com', { role: 'admin' }));
  assert.equal(r.status, 403);
  assert.equal((await browser()('/api/login', { email: 'sneaky@example.com', password: 'violet kettle moon', role: 'admin' })).status, 401);
  assert.equal(await store.setRole('nobody@example.com', 'admin'), 0);
});

test('only admins can change products; everyone can read them', async () => {
  const anon = browser();
  const customer = browser();
  await customer('/api/register', person('shopper@example.com'));
  const admin = browser();
  await admin('/api/login', { email: 'boss@example.com', password: 'violet kettle moon', role: 'admin' });

  const product = { id: 'test-chair', name: 'Test chair', kind: 'Home', price: 80, blurb: 'A chair for tests.', sizes: ['One size'], stock: [5], add: [0], colors: [{ name: 'Teal', main: '#168a8a', shade: '#0b5c60' }] };
  assert.equal((await anon('/api/admin/products')).status, 401);
  assert.equal((await customer('/api/admin/products')).status, 403);
  assert.equal((await customer('/api/admin/products', product)).status, 403);
  assert.equal((await anon('/api/admin/products', product)).status, 401);

  const made = await admin('/api/admin/products', product);
  assert.equal(made.status, 200);
  assert.equal(made.data.name, 'Test chair');
  assert.equal((await admin('/api/admin/products', product)).data.fields.id, 'That ID is already used.');
  assert.ok((await admin('/api/admin/products', { ...product, id: 'bad-one', price: -1 })).data.fields.price);
  assert.ok((await admin('/api/admin/products', { ...product, id: 'bad-two', stock: [1, 2] })).data.fields.stock);

  const edited = await admin('/api/admin/products/test-chair', { ...product, price: 95 }, {}, 'PUT');
  assert.equal(edited.data.price, 95);
  assert.equal(edited.data.zname, 'Product'); // details set on create are kept
  assert.equal((await admin('/api/admin/products/missing-one', product, {}, 'PUT')).status, 404);

  const shop = (await anon('/products.json')).data;
  assert.equal(shop.find(p => p.id === 'test-chair').price, 95);
  assert.ok(shop.length >= 7);

  assert.equal((await customer('/api/admin/products/test-chair', { ...product, price: 1 }, {}, 'PUT')).status, 403);
  assert.equal((await customer('/api/admin/products/test-chair', {}, {}, 'DELETE')).status, 403);
  assert.equal((await admin('/api/admin/products/test-chair', {}, {}, 'DELETE')).data.ok, true);
  assert.equal((await admin('/api/admin/products/test-chair', {}, {}, 'DELETE')).status, 404);
  assert.equal((await anon('/products.json')).data.some(p => p.id === 'test-chair'), false);
});

test('other websites are refused, and bad input is handled', async () => {
  const go = browser();
  assert.equal((await go('/api/logout', {}, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await go('/api/nothing-here')).status, 404);
  assert.equal((await go('/api/login', { email: 'a@b.co', password: 'x', role: 'customer' }, { 'x-ignore': '1' }, 'PATCH')).status, 404);
  assert.equal((await app.handle({ method: 'POST', path: '/api/login', cookie: '', ip: '1.1.1.1', contentType: 'text/plain', raw: 'hi' })).status, 415);
});
