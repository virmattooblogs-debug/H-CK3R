// Pocketful's server: serves the shop, and looks after accounts, bags and favourites.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, createHash } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { hashPassword, checkPassword, passwordProblem } = require('./passwords');

const HOUR = 60 * 60 * 1000;
const COOKIE_DAYS = 400; // the longest browsers allow; renewed on every visit
const sha = text => createHash('sha256').update(text).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');

/* ---------- Files the browser may ask for. Nothing else is ever served. ---------- */
// Inside the H-CK3R project this runs the main shop page. On its own, it runs the copy in this folder.
const MAIN_SHOP = '../shopping-website.html';
const SHOP = fs.existsSync(path.join(__dirname, MAIN_SHOP)) ? MAIN_SHOP : 'index.html';
const PAGES = {
  '/': SHOP, '/index.html': SHOP,
  ...(SHOP === MAIN_SHOP && { '/shopping-website.html': SHOP, '/products.json': '../products.json' }),
  '/login': 'account/login.html', '/register': 'account/register.html',
  '/forgot': 'account/forgot.html', '/reset': 'account/reset.html',
  '/account/account.css': 'account/account.css', '/account/account.js': 'account/account.js',
  '/account/backpack.svg': 'account/backpack.svg', '/account/umbrella.svg': 'account/umbrella.svg',
  '/account/lamp.svg': 'account/lamp.svg'
};
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8' };

class Problem extends Error {
  constructor(status, message, fields) { super(message); this.status = status; this.fields = fields; }
}

/* ---------- Tidying what the browser sends ---------- */
const isId = id => typeof id === 'string' && /^[a-z0-9-]{1,60}$/.test(id);
const isIndex = n => Number.isInteger(n) && n >= 0 && n < 50;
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
const text = value => typeof value === 'string' ? value : '';
const cleanEmail = value => text(value).trim().toLowerCase();
// Admin and customer accounts can do the same things for now. Restrict who can register as admin before that changes.
const cleanRole = value => value === 'admin' ? 'admin' : 'customer';
const isEmail = email => email.length <= 254 && /^[^\s@<>(),;:"\\[\]]+@[^\s@<>(),;:"\\[\]]+\.[^\s@<>(),;:"\\[\]]{2,}$/.test(email);

function createApp({ dbFile, baseUrl, sendReset }) {
  /* ---------- Database ---------- */
  const db = new DatabaseSync(dbFile);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
      password TEXT NOT NULL, bag TEXT NOT NULL DEFAULT '[]', saved TEXT NOT NULL DEFAULT '[]', created INTEGER NOT NULL, role TEXT NOT NULL DEFAULT 'customer');
    CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, seen INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS resets(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);`);
  // Databases made before account types existed get the column added.
  if (!db.prepare('PRAGMA table_info(users)').all().some(c => c.name === 'role'))
    db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'customer'");
  const run = (sql, ...values) => db.prepare(sql).run(...values);
  const one = (sql, ...values) => db.prepare(sql).get(...values);

  /* ---------- Limits on repeated attempts ---------- */
  const attempts = new Map();
  function limit(key, max, ms) {
    const now = Date.now();
    let a = attempts.get(key);
    if (!a || a.until <= now) attempts.set(key, a = { count: 0, until: now + ms });
    if (++a.count > max) {
      const s = Math.ceil((a.until - now) / 1000);
      throw new Problem(429, `Too many attempts. Please wait ${s > 90 ? `${Math.ceil(s / 60)} minutes` : `${s} seconds`} and try again.`);
    }
  }
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [key, a] of attempts) if (a.until <= now) attempts.delete(key);
    run('DELETE FROM resets WHERE expires<?', now);
    run('DELETE FROM sessions WHERE seen<?', now - COOKIE_DAYS * 24 * HOUR);
  }, HOUR);
  sweep.unref();

  /* ---------- Staying logged in ---------- */
  const secure = baseUrl.startsWith('https:') ? '; Secure' : '';
  const setCookie = (res, token) => res.setHeader('Set-Cookie',
    `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${token ? COOKIE_DAYS * 86400 : 0}${secure}`);
  const readCookie = req => /(?:^|;\s*)sid=([\w-]{43})(?:;|$)/.exec(req.headers.cookie || '')?.[1] || '';
  function currentUser(req) {
    const token = readCookie(req);
    return token ? one('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?', sha(token)) : undefined;
  }
  function needUser(req, body) {
    const user = currentUser(req);
    // The id check stops an old tab from writing one person's bag into another person's account.
    if (!user || user.id !== body.userId) throw new Problem(401, 'Please log in to continue.');
    return user;
  }
  const account = u => ({ user: { id: u.id, name: u.name }, bag: JSON.parse(u.bag), saved: JSON.parse(u.saved) });

  // Logs someone in, and adds whatever they picked up as a guest to their account.
  function start(req, res, userId, guest) {
    const user = one('SELECT * FROM users WHERE id=?', userId);
    const bag = cleanBag(JSON.parse(user.bag), guest.bag), saved = cleanSaved(JSON.parse(user.saved), guest.saved);
    run('UPDATE users SET bag=?, saved=? WHERE id=?', JSON.stringify(bag), JSON.stringify(saved), userId);
    run('DELETE FROM sessions WHERE token=?', sha(readCookie(req)));
    const token = newToken();
    run('INSERT INTO sessions VALUES(?,?,?)', sha(token), userId, Date.now());
    setCookie(res, token);
    return { user: { id: user.id, name: user.name }, bag, saved };
  }

  const dummyHash = hashPassword(newToken()); // makes unknown emails take as long as known ones
  const validReset = token => one('SELECT * FROM resets WHERE token=? AND expires>?', sha(text(token)), Date.now());
  const BAD_LINK = 'This reset link has expired or was already used.';

  /* ---------- What the pages can ask the server to do ---------- */
  const api = {
    'GET /api/me': (req, res) => {
      const user = currentUser(req);
      if (!user) return { user: null };
      const token = readCookie(req);
      run('UPDATE sessions SET seen=? WHERE token=?', Date.now(), sha(token));
      setCookie(res, token);
      return account(user);
    },

    'POST /api/register': async (req, res, body) => {
      const name = text(body.name).replace(/\s+/g, ' ').trim(), email = cleanEmail(body.email), password = text(body.password);
      const fields = {};
      if (!name) fields.name = 'Enter your name.';
      else if (name.length > 60) fields.name = 'Use 60 characters or fewer.';
      if (!isEmail(email)) fields.email = 'Enter an email address like name@example.com.';
      const weak = passwordProblem(password, email);
      if (weak) fields.password = weak;
      else if (password !== body.confirm) fields.confirm = 'The passwords don’t match.';
      if (Object.keys(fields).length) throw new Problem(400, 'Please check the highlighted boxes.', fields);
      limit(`register ${req.socket.remoteAddress}`, 20, HOUR);
      const taken = () => new Problem(409, 'Please check the highlighted boxes.', { email: 'This email already has an account. Try logging in instead.' });
      if (one('SELECT id FROM users WHERE email=?', email)) throw taken();
      const hash = await hashPassword(password);
      if (one('SELECT id FROM users WHERE email=?', email)) throw taken();
      const { lastInsertRowid } = run('INSERT INTO users(name,email,password,created,role) VALUES(?,?,?,?,?)', name, email, hash, Date.now(), cleanRole(body.role));
      return start(req, res, Number(lastInsertRowid), body);
    },

    'POST /api/login': async (req, res, body) => {
      const email = cleanEmail(body.email), password = text(body.password);
      const fields = {};
      if (!isEmail(email)) fields.email = 'Enter an email address like name@example.com.';
      if (!password) fields.password = 'Enter your password.';
      if (Object.keys(fields).length) throw new Problem(400, 'Please check the highlighted boxes.', fields);
      limit(`login ${req.socket.remoteAddress}`, 50, 5 * 60 * 1000);
      limit(`login ${email}`, 5, 60 * 1000);
      const user = one('SELECT * FROM users WHERE email=?', email);
      const ok = password.length <= 128 && await checkPassword(password, user?.password || await dummyHash);
      // Look again: the password may have been reset while we were checking.
      const now = user && one('SELECT password FROM users WHERE id=?', user.id);
      if (!ok || !now || now.password !== user.password || user.role !== cleanRole(body.role)) throw new Problem(401, 'That email, password and account type don’t match. Please try again.');
      attempts.delete(`login ${email}`);
      return start(req, res, user.id, body);
    },

    'POST /api/logout': (req, res) => {
      run('DELETE FROM sessions WHERE token=?', sha(readCookie(req)));
      setCookie(res, '');
      return { ok: true };
    },

    'POST /api/forgot': (req, res, body) => {
      const email = cleanEmail(body.email);
      if (!isEmail(email)) throw new Problem(400, 'Please check the highlighted boxes.', { email: 'Enter an email address like name@example.com.' });
      if (!sendReset) throw new Problem(503, 'Reset emails aren’t set up on this shop yet, so we can’t send one.');
      limit(`forgot ${req.socket.remoteAddress}`, 20, HOUR);
      limit(`forgot ${email}`, 3, HOUR / 4);
      // Done after replying, so the reply never hints at whether the account exists.
      setImmediate(async () => {
        try {
          const user = one('SELECT * FROM users WHERE email=?', email);
          if (!user) return;
          const token = newToken();
          run('INSERT INTO resets VALUES(?,?,?)', sha(token), user.id, Date.now() + HOUR);
          await sendReset({ to: user.email, name: user.name, link: `${baseUrl}/reset#${token}` });
        } catch (error) {
          console.error(`Could not send a reset email: ${error.message}`);
        }
      });
      return { ok: true };
    },

    'POST /api/reset/check': (req, res, body) => {
      if (!validReset(body.token)) throw new Problem(410, BAD_LINK);
      return { ok: true };
    },

    'POST /api/reset': async (req, res, body) => {
      limit(`reset ${req.socket.remoteAddress}`, 30, HOUR);
      const reset = validReset(body.token);
      if (!reset) throw new Problem(410, BAD_LINK);
      const { email } = one('SELECT email FROM users WHERE id=?', reset.user_id);
      const password = text(body.password), weak = passwordProblem(password, email);
      if (weak) throw new Problem(400, 'Please check the highlighted boxes.', { password: weak });
      if (password !== body.confirm) throw new Problem(400, 'Please check the highlighted boxes.', { confirm: 'The passwords don’t match.' });
      const hash = await hashPassword(password);
      if (!validReset(body.token)) throw new Problem(410, BAD_LINK); // used by another tab meanwhile
      run('UPDATE users SET password=? WHERE id=?', hash, reset.user_id);
      run('DELETE FROM resets WHERE user_id=?', reset.user_id);
      run('DELETE FROM sessions WHERE user_id=?', reset.user_id);
      attempts.delete(`login ${email}`);
      return start(req, res, reset.user_id, body);
    },

    'POST /api/bag': (req, res, body) => {
      const user = needUser(req, body);
      run('UPDATE users SET bag=?, saved=? WHERE id=?', JSON.stringify(cleanBag(body.bag)), JSON.stringify(cleanSaved(body.saved)), user.id);
      return { ok: true };
    },

    'POST /api/checkout': (req, res, body) => {
      const user = needUser(req, body);
      if (user.bag === '[]') throw new Problem(400, 'Your bag is empty.');
      run("UPDATE users SET bag='[]' WHERE id=?", user.id);
      return { ok: true };
    }
  };

  /* ---------- Handling requests ---------- */
  async function readBody(req) {
    if (!/^application\/json\b/.test(req.headers['content-type'] || '')) throw new Problem(415, 'Expected JSON.');
    const parts = [];
    let size = 0;
    for await (const part of req) {
      if ((size += part.length) > 64 * 1024) throw new Problem(413, 'That was too much to send.');
      parts.push(part);
    }
    try {
      const body = JSON.parse(Buffer.concat(parts).toString());
      if (body && typeof body === 'object' && !Array.isArray(body)) return body;
    } catch {}
    throw new Problem(400, 'That request could not be read.');
  }
  function sendJson(res, status, data) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
  }
  function sendPage(req, res, url) {
    const file = Object.hasOwn(PAGES, url) && PAGES[url];
    if (!file) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Page not found'); }
    if ((url === '/login' || url === '/register') && currentUser(req)) { res.writeHead(302, { Location: '/#shop', 'Cache-Control': 'no-store' }); return res.end(); }
    const inline = file === SHOP ? " 'unsafe-inline'" : ''; // the shop page keeps its script and styles inside it
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file)],
      'Cache-Control': file.endsWith('.html') ? 'no-store' : 'no-cache',
      'Content-Security-Policy': `default-src 'self'; script-src 'self'${inline}; style-src 'self'${inline} https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`
    });
    res.end(req.method === 'HEAD' ? undefined : fs.readFileSync(path.join(__dirname, file)));
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    try {
      const url = req.url.split('?')[0];
      if (!url.startsWith('/api/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') throw new Problem(405, 'Not allowed.');
        return sendPage(req, res, url);
      }
      const route = `${req.method} ${url}`;
      if (!Object.hasOwn(api, route)) throw new Problem(404, 'Not found.');
      if (req.method === 'GET') return sendJson(res, 200, await api[route](req, res));
      const origin = req.headers.origin; // other websites may not act for a shopper
      if (origin && origin.replace(/^https?:\/\//, '') !== req.headers.host) throw new Problem(403, 'Not allowed from another site.');
      const body = await readBody(req);
      sendJson(res, 200, await api[route](req, res, body));
    } catch (error) {
      if (!(error instanceof Problem)) console.error(error);
      if (res.headersSent) return res.end();
      const known = error instanceof Problem;
      sendJson(res, known ? error.status : 500, { error: known ? error.message : 'Something went wrong. Please try again.', fields: known ? error.fields : undefined });
    }
  });
  server.on('close', () => { clearInterval(sweep); db.close(); });
  return server;
}

if (require.main === module) {
  const envFile = path.join(__dirname, '.env');
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
  const port = Number(process.env.PORT) || 3000;
  const baseUrl = (process.env.BASE_URL || `http://localhost:${port}`).replace(/\/+$/, '');
  const sendReset = require('./mailer').createMailer({ user: process.env.GMAIL_USER, password: process.env.GMAIL_APP_PASSWORD });
  fs.mkdirSync(path.join(__dirname, 'data'), { recursive: true });
  const server = createApp({ dbFile: path.join(__dirname, 'data', 'shop.db'), baseUrl, sendReset });
  server.on('error', error => {
    console.error(error.code === 'EADDRINUSE' ? `Port ${port} is already in use. Is the shop already running?` : error.message);
    process.exit(1);
  });
  // Only this computer can reach the shop unless HOST is changed.
  server.listen(port, process.env.HOST || '127.0.0.1', () => {
    console.log(`Pocketful is open at ${baseUrl}\nPress Ctrl+C to stop.`);
    if (!sendReset) console.log('Reset emails are off: add your Gmail details to .env (see README.md).');
  });
}

module.exports = { createApp };
