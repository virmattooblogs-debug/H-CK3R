// Pocketful's accounts and products. Works the same on the local test server and on AWS Lambda.
// It never touches a database directly: it asks the "store" (store-memory.js or store-dynamo.js).
const { randomBytes, createHash, randomUUID } = require('node:crypto');
const { hashPassword, checkPassword, passwordProblem } = require('./passwords');

const HOUR = 60 * 60 * 1000;
const COOKIE_DAYS = 400; // the longest browsers allow; renewed on every visit
const MAX_BODY = 64 * 1024;
const sha = text => createHash('sha256').update(text).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');

class Problem extends Error {
  constructor(status, message, fields) { super(message); this.status = status; this.fields = fields; }
}

/* ---------- Tidying what the browser sends ---------- */
const isId = id => typeof id === 'string' && /^[a-z0-9-]{1,60}$/.test(id);
const isIndex = n => Number.isInteger(n) && n >= 0 && n < 50;
const isHex = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
const whole = (value, max) => Number.isInteger(value) && value >= 0 && value <= max;
const text = value => typeof value === 'string' ? value : '';
const cleanEmail = value => text(value).trim().toLowerCase();
// Only 'admin' and 'customer' exist. Admin accounts are never made from the sign-up page (see make-admin.js).
const cleanRole = value => value === 'admin' ? 'admin' : 'customer';
const isEmail = email => email.length <= 254 && /^[^\s@<>(),;:"\\[\]]+@[^\s@<>(),;:"\\[\]]+\.[^\s@<>(),;:"\\[\]]{2,}$/.test(email);

function cleanBag(...bags) {
  const lines = new Map();
  for (const b of bags.flatMap(bag => Array.isArray(bag) ? bag : [])) {
    if (!b || !isId(b.id) || !isIndex(b.c) || !isIndex(b.z) || !Number.isInteger(b.q) || b.q < 1) continue;
    const key = `${b.id}/${b.c}/${b.z}`;
    lines.set(key, { id: b.id, c: b.c, z: b.z, q: Math.min(99, (lines.get(key)?.q || 0) + b.q) });
  }
  return [...lines.values()].slice(0, 200);
}
const cleanSaved = (...lists) => [...new Set(lists.flatMap(l => Array.isArray(l) ? l : []).filter(isId))].slice(0, 200);

// Checks a product from the admin page. Returns the clean fields, or throws with a message for each bad box.
function cleanProduct(body) {
  const fields = {};
  const name = text(body.name).trim(), kind = text(body.kind).trim(), blurb = text(body.blurb).trim();
  const sizes = Array.isArray(body.sizes) ? body.sizes.map(s => text(s).trim()) : [];
  const stock = Array.isArray(body.stock) ? body.stock : [], add = Array.isArray(body.add) ? body.add : [];
  const colors = Array.isArray(body.colors) ? body.colors : [];
  if (!name || name.length > 80) fields.name = 'Enter a name of up to 80 characters.';
  if (kind.length > 40) fields.kind = 'Use 40 characters or fewer.';
  if (!whole(body.price, 100000)) fields.price = 'Enter a whole-dollar price from 0 to 100000.';
  if (blurb.length > 500) fields.blurb = 'Use 500 characters or fewer.';
  if (!sizes.length || sizes.length > 10 || sizes.some(s => !s || s.length > 40)) fields.sizes = 'Enter 1 to 10 sizes, each up to 40 characters.';
  else if (stock.length !== sizes.length || !stock.every(n => whole(n, 100000))) fields.stock = 'Enter one stock number per size, from 0 to 100000.';
  else if (add.length !== sizes.length || !add.every(n => whole(n, 100000))) fields.add = 'Enter one extra price per size, from 0 to 100000.';
  const clean = colors.map(c => ({ name: text(c?.name).trim(), main: c?.main, shade: c?.shade }));
  if (!clean.length || clean.length > 10 || clean.some(c => !c.name || c.name.length > 40 || !isHex(c.main) || !isHex(c.shade)))
    fields.colors = 'Enter 1 to 10 colours, each with a name and two hex codes like #e2354f.';
  if (Object.keys(fields).length) throw new Problem(400, 'Please check the highlighted boxes.', fields);
  return { name, kind, price: body.price, blurb, sizes, stock, add, colors: clean };
}
const DEFAULT_DETAILS = { long: '', feats: [], specs: [], box: [], care: '', faq: [], zoom: '0 0 400 400', zname: 'Product', dim: ['', ''], dimnote: '' };

// Reads the request body. Only JSON is accepted, and only up to MAX_BODY bytes.
function parseBody(method, contentType, raw) {
  if (method === 'GET' || method === 'HEAD') return {};
  if (!/^application\/json\b/.test(contentType || '')) throw new Problem(415, 'Expected JSON.');
  if (Buffer.byteLength(raw || '') > MAX_BODY) throw new Problem(413, 'That was too much to send.');
  try {
    const body = JSON.parse(raw || '{}');
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch {}
  throw new Problem(400, 'That request could not be read.');
}

const readCookie = cookie => /(?:^|;\s*)sid=([\w-]{43})(?:;|$)/.exec(cookie || '')?.[1] || '';

/* ---------- The shop's requests ---------- */
// req: { method, path, cookie, origin, ip, contentType, raw }. Returns { status, body, cookies, headers }.
function createApp({ store, publicOrigin = 'http://localhost:3000', sendReset, now = () => Date.now() }) {
  const secure = publicOrigin.startsWith('https:') ? '; Secure' : '';
  const cookieFor = token => `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${token ? COOKIE_DAYS * 86400 : 0}${secure}`;
  const dummyHash = hashPassword(newToken()); // makes unknown emails take as long as known ones
  const BAD_LINK = 'This reset link has expired or was already used.';

  /* Limits on repeated attempts. Kept per server or Lambda instance, so they're a speed bump, not a guarantee. */
  const attempts = new Map();
  function limit(key, max, ms) {
    const t = now();
    let a = attempts.get(key);
    if (!a || a.until <= t) attempts.set(key, a = { count: 0, until: t + ms });
    if (++a.count > max) {
      const s = Math.ceil((a.until - t) / 1000);
      throw new Problem(429, `Too many attempts. Please wait ${s > 90 ? `${Math.ceil(s / 60)} minutes` : `${s} seconds`} and try again.`);
    }
  }

  async function currentUser(ctx) {
    const token = readCookie(ctx.cookie);
    return token ? store.sessionUser(sha(token), now() - COOKIE_DAYS * 24 * HOUR) : null;
  }
  async function needUser(ctx, body) {
    const user = await currentUser(ctx);
    // The id check stops an old tab from writing one person's bag into another person's account.
    if (!user || user.id !== body.userId) throw new Problem(401, 'Please log in to continue.');
    return user;
  }
  async function needAdmin(ctx) {
    const user = await currentUser(ctx);
    if (!user) throw new Problem(401, 'Please log in to continue.');
    if (user.role !== 'admin') throw new Problem(403, 'Only admin accounts can do that.');
    return user;
  }
  const account = u => ({ user: { id: u.id, name: u.name, role: u.role }, bag: u.bag, saved: u.saved });

  // Logs someone in, and adds whatever they picked up as a guest to their account.
  async function start(ctx, out, userId, guest) {
    const user = await store.userById(userId);
    const bag = cleanBag(user.bag, guest.bag), saved = cleanSaved(user.saved, guest.saved);
    await store.updateUser(userId, { bag, saved });
    const old = readCookie(ctx.cookie);
    if (old) await store.deleteSession(sha(old));
    const token = newToken();
    await store.putSession(sha(token), userId, now(), now() + COOKIE_DAYS * 24 * HOUR);
    out.cookies.push(cookieFor(token));
    return { user: { id: user.id, name: user.name, role: user.role }, bag, saved };
  }
  const validReset = async token => store.getReset(sha(text(token)), now());

  /* What the pages can ask the server to do */
  const api = {
    'GET /api/me': async (ctx, out) => {
      const user = await currentUser(ctx);
      if (!user) return { user: null };
      const token = readCookie(ctx.cookie);
      await store.touchSession(sha(token), now());
      out.cookies.push(cookieFor(token));
      return account(user);
    },

    'POST /api/register': async (ctx, out, body) => {
      const name = text(body.name).replace(/\s+/g, ' ').trim(), email = cleanEmail(body.email), password = text(body.password);
      const fields = {};
      if (!name) fields.name = 'Enter your name.';
      else if (name.length > 60) fields.name = 'Use 60 characters or fewer.';
      if (!isEmail(email)) fields.email = 'Enter an email address like name@example.com.';
      const weak = passwordProblem(password, email);
      if (weak) fields.password = weak;
      else if (password !== body.confirm) fields.confirm = 'The passwords don’t match.';
      if (Object.keys(fields).length) throw new Problem(400, 'Please check the highlighted boxes.', fields);
      // Admin accounts are only made by the shop owner (node make-admin.js <email>).
      if (body.role === 'admin') throw new Problem(403, 'Admin accounts can’t be made here. Create a customer account, or ask the shop owner.');
      limit(`register ${ctx.ip}`, 20, HOUR);
      const hash = await hashPassword(password);
      const id = randomUUID();
      const created = await store.createUser({ id, name, email, password: hash, role: 'customer', bag: [], saved: [], created: now() });
      if (!created) throw new Problem(409, 'Please check the highlighted boxes.', { email: 'This email already has an account. Try logging in instead.' });
      return start(ctx, out, id, body);
    },

    'POST /api/login': async (ctx, out, body) => {
      const email = cleanEmail(body.email), password = text(body.password);
      const fields = {};
      if (!isEmail(email)) fields.email = 'Enter an email address like name@example.com.';
      if (!password) fields.password = 'Enter your password.';
      if (Object.keys(fields).length) throw new Problem(400, 'Please check the highlighted boxes.', fields);
      limit(`login ${ctx.ip}`, 50, 5 * 60 * 1000);
      limit(`login ${email}`, 5, 60 * 1000);
      const user = await store.userByEmail(email);
      const ok = password.length <= 128 && await checkPassword(password, user?.password || await dummyHash);
      if (!ok || !user || user.role !== cleanRole(body.role)) throw new Problem(401, 'That email, password and account type don’t match. Please try again.');
      attempts.delete(`login ${email}`);
      return start(ctx, out, user.id, body);
    },

    'POST /api/logout': async (ctx, out) => {
      const token = readCookie(ctx.cookie);
      if (token) await store.deleteSession(sha(token));
      out.cookies.push(cookieFor(''));
      return { ok: true };
    },

    'POST /api/forgot': async (ctx, out, body) => {
      const email = cleanEmail(body.email);
      if (!isEmail(email)) throw new Problem(400, 'Please check the highlighted boxes.', { email: 'Enter an email address like name@example.com.' });
      if (!sendReset) throw new Problem(503, 'Reset emails aren’t set up on this shop yet, so we can’t send one.');
      limit(`forgot ${ctx.ip}`, 20, HOUR);
      limit(`forgot ${email}`, 3, HOUR / 4);
      // Same reply whether or not the account exists. Failures are logged, not shown.
      try {
        const user = await store.userByEmail(email);
        if (user) {
          const token = newToken();
          await store.putReset(sha(token), user.id, now() + HOUR, now() + 2 * HOUR);
          await sendReset({ to: user.email, name: user.name, link: `${publicOrigin}/reset#${token}` });
        }
      } catch (error) {
        console.error(`Could not send a reset email: ${error.message}`);
      }
      return { ok: true };
    },

    'POST /api/reset/check': async (ctx, out, body) => {
      if (!await validReset(body.token)) throw new Problem(410, BAD_LINK);
      return { ok: true };
    },

    'POST /api/reset': async (ctx, out, body) => {
      limit(`reset ${ctx.ip}`, 30, HOUR);
      const reset = await validReset(body.token);
      if (!reset) throw new Problem(410, BAD_LINK);
      const user = await store.userById(reset.userId);
      const password = text(body.password), weak = passwordProblem(password, user.email);
      if (weak) throw new Problem(400, 'Please check the highlighted boxes.', { password: weak });
      if (password !== body.confirm) throw new Problem(400, 'Please check the highlighted boxes.', { confirm: 'The passwords don’t match.' });
      const hash = await hashPassword(password);
      if (!await validReset(body.token)) throw new Problem(410, BAD_LINK); // used by another tab meanwhile
      await store.updateUser(reset.userId, { password: hash });
      await store.deleteResetsForUser(reset.userId);
      await store.deleteSessionsForUser(reset.userId);
      attempts.delete(`login ${user.email}`);
      return start(ctx, out, reset.userId, body);
    },

    'POST /api/bag': async (ctx, out, body) => {
      const user = await needUser(ctx, body);
      await store.updateUser(user.id, { bag: cleanBag(body.bag), saved: cleanSaved(body.saved) });
      return { ok: true };
    },

    'POST /api/checkout': async (ctx, out, body) => {
      const user = await needUser(ctx, body);
      if (!user.bag.length) throw new Problem(400, 'Your bag is empty.');
      await store.updateUser(user.id, { bag: [] });
      return { ok: true };
    },

    /* Products: anyone can read them; only admin accounts can change them. */
    'GET /api/admin/products': async ctx => {
      await needAdmin(ctx);
      return store.listProducts();
    },

    'POST /api/admin/products': async (ctx, out, body) => {
      await needAdmin(ctx);
      const id = text(body.id).trim();
      if (!isId(id)) throw new Problem(400, 'Please check the highlighted boxes.', { id: 'Use lowercase letters, numbers and dashes only.' });
      const data = cleanProduct(body); // checks the rest before anything is saved
      const product = { id, ...DEFAULT_DETAILS, ...data };
      if (!await store.createProduct(product)) throw new Problem(400, 'Please check the highlighted boxes.', { id: 'That ID is already used.' });
      return product;
    },

    'PUT /api/admin/products/:id': async (ctx, out, body) => {
      await needAdmin(ctx);
      const current = await store.getProduct(ctx.params.id);
      if (!current) throw new Problem(404, 'That product no longer exists.');
      const product = { ...current, ...cleanProduct(body), id: ctx.params.id }; // keeps the rich details
      await store.updateProduct(product);
      return product;
    },

    'DELETE /api/admin/products/:id': async ctx => {
      await needAdmin(ctx);
      if (!await store.deleteProduct(ctx.params.id)) throw new Problem(404, 'That product no longer exists.');
      return { ok: true };
    }
  };

  // Routes with a part that changes, like /api/admin/products/<id>.
  function match(method, path) {
    if (Object.hasOwn(api, `${method} ${path}`)) return { route: `${method} ${path}`, params: {} };
    const item = /^\/api\/admin\/products\/([a-z0-9-]{1,60})$/.exec(path);
    if (item && Object.hasOwn(api, `${method} /api/admin/products/:id`)) return { route: `${method} /api/admin/products/:id`, params: { id: item[1] } };
    return null;
  }

  /* Handles one request. Never throws: problems come back as a status and a message. */
  async function handle(req) {
    const out = { cookies: [], headers: { 'Cache-Control': 'no-store' } };
    try {
      if (req.method === 'GET' && req.path === '/products.json') {
        out.headers['Access-Control-Allow-Origin'] = '*'; // the shop page reads this from its own address
        return { status: 200, body: await store.listProducts(), ...out };
      }
      if (!req.path.startsWith('/api/')) throw new Problem(404, 'Not found.');
      const found = match(req.method, req.path);
      if (!found) throw new Problem(404, 'Not found.');
      // Other websites may not act for a shopper. A request with no Origin header is a normal page load or a tool.
      if (req.method !== 'GET' && req.origin && req.origin !== publicOrigin) throw new Problem(403, 'Not allowed from another site.');
      const ctx = { cookie: req.cookie, ip: req.ip || 'unknown', params: found.params };
      const body = req.method === 'GET' ? {} : parseBody(req.method, req.contentType, req.raw);
      return { status: 200, body: await api[found.route](ctx, out, body), ...out };
    } catch (error) {
      if (!(error instanceof Problem)) console.error(error);
      const known = error instanceof Problem;
      return {
        status: known ? error.status : 500,
        body: { error: known ? error.message : 'Something went wrong. Please try again.', fields: known ? error.fields : undefined },
        ...out
      };
    }
  }

  // Makes an existing customer an admin. Returns how many accounts changed (0 or 1).
  const makeAdmin = email => store.setRole(cleanEmail(email), 'admin');
  return { handle, makeAdmin };
}

module.exports = { createApp, parseBody, cleanProduct, Problem };
