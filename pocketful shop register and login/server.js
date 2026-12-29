// Runs the shop's accounts on your own computer, for trying things out. Accounts are kept in memory,
// so they are lost when it stops. The real site runs on AWS (see infra/).
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createApp, parseBody } = require('./app');
const { memoryStore } = require('./store-memory');
const { createMailer } = require('./mailer');

const PAGES = {
  '/login': 'account/login.html', '/register': 'account/register.html',
  '/forgot': 'account/forgot.html', '/reset': 'account/reset.html', '/admin': '../admin.html'
};
const STATIC = { '/account/account.css': 'account/account.css', '/account/account.js': 'account/account.js', '/account/backpack.svg': 'account/backpack.svg', '/account/umbrella.svg': 'account/umbrella.svg', '/account/lamp.svg': 'account/lamp.svg' };
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8' };

function createServer({ publicOrigin, sendReset, products }) {
  const store = memoryStore();
  const app = createApp({ store, publicOrigin, sendReset });
  const seed = (async () => { for (const p of products) await store.createProduct(p); })();
  return http.createServer(async (req, res) => {
    await seed;
    const url = req.url.split('?')[0];
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (url.startsWith('/api/') || url === '/products.json') {
      let raw = '';
      for await (const chunk of req) { raw += chunk; if (raw.length > 65536) break; }
      const result = await app.handle({ method: req.method, path: url, cookie: req.headers.cookie, origin: req.headers.origin, ip: req.socket.remoteAddress, contentType: req.headers['content-type'], raw });
      const headers = { 'Content-Type': 'application/json; charset=utf-8', ...result.headers };
      if (result.cookies.length) headers['Set-Cookie'] = result.cookies;
      res.writeHead(result.status, headers);
      return res.end(JSON.stringify(result.body));
    }
    const file = PAGES[url] || STATIC[url];
    if (!file || req.method !== 'GET') { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Page not found'); }
    const full = path.join(__dirname, file);
    if (!full.startsWith(path.join(__dirname, '..'))) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)], 'Cache-Control': 'no-store' });
    res.end(fs.readFileSync(full));
  });
}

module.exports = { createServer, parseBody };

if (require.main === module) {
  const envFile = path.join(__dirname, '.env');
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
  const port = Number(process.env.PORT) || 3000;
  const publicOrigin = `http://localhost:${port}`;
  const sendReset = createMailer({ user: process.env.GMAIL_USER, password: process.env.GMAIL_APP_PASSWORD });
  const products = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'products.json'), 'utf8'));
  const server = createServer({ publicOrigin, sendReset, products });
  server.listen(port, '127.0.0.1', () => {
    console.log(`Pocketful accounts test server is open at ${publicOrigin}\nAccounts are kept in memory and are lost when it stops.\nPress Ctrl+C to stop.`);
    if (!sendReset) console.log('Reset emails are off: add your Gmail details to .env (see README.md).');
  });
}
