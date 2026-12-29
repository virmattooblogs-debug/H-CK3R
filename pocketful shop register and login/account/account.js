// Runs the login, register, forgot and reset pages.
const $ = s => document.querySelector(s);
const SHOP_DATA = 'pocketful-v1'; // the same browser storage index.html uses
const form = $('form'), action = form.dataset.action, alertBox = $('.alert'), go = form.querySelector('.go');
const passwordBoxes = [...form.querySelectorAll('input[type=password]')];
const resetToken = location.hash.slice(1);

/* Where to go afterwards: a shop page name such as "bag" or "lamp", never a full address */
const asked = new URLSearchParams(location.search).get('next') || '';
const next = /^[a-z0-9-]{1,60}$/.test(asked) ? asked : 'shop';
if (next === 'bag') $('#intro').textContent = 'Then you can finish checking out. Your bag is safe.';
for (const a of document.querySelectorAll('[data-keep-next]')) if (next !== 'shop') a.search = `?next=${next}`;

async function send(name, data) {
  let response;
  try {
    response = await fetch(`/api/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  } catch {
    throw { error: 'We can’t reach the shop right now. Check that it’s running and try again.' };
  }
  const result = await response.json().catch(() => ({ error: 'Something went wrong. Please try again.' }));
  if (!response.ok) throw { ...result, status: response.status };
  return result;
}

/* ---------- Messages ---------- */
function fieldError(name, message = '') {
  const input = form.elements[name], line = $(`#${name}-error`);
  if (!line) return;
  line.textContent = message;
  message ? input.setAttribute('aria-invalid', 'true') : input.removeAttribute('aria-invalid');
}
function say(message = '') { alertBox.textContent = message; alertBox.hidden = !message; }

function check() {
  const v = name => form.elements[name]?.value ?? null, found = {};
  if (v('name') !== null && !v('name').trim()) found.name = 'Enter your name.';
  if (v('email') !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v('email').trim())) found.email = 'Enter an email address like name@example.com.';
  if (v('password') === '') found.password = v('confirm') === null ? 'Enter your password.' : 'Choose a password.';
  else if (v('confirm') !== null) {
    if ([...v('password')].length < 8) found.password = 'Use at least 8 characters.';
    else if (v('password') !== v('confirm')) found.confirm = v('confirm') ? 'The passwords don’t match.' : 'Type your password again.';
  }
  return found;
}
function show(errors) {
  for (const input of form.querySelectorAll('input')) fieldError(input.name, errors[input.name]);
  form.querySelector('[aria-invalid]')?.focus();
}
form.addEventListener('input', e => { fieldError(e.target.name); if (e.target.name === 'password' && form.elements.confirm) fieldError('confirm'); });
// Check each box when leaving it, but never complain about one that is still empty.
form.addEventListener('change', e => { if (e.target.value) fieldError(e.target.name, check()[e.target.name]); });

const showButton = form.querySelector('.show');
showButton?.addEventListener('click', () => {
  const hide = passwordBoxes[0].type === 'text', many = passwordBoxes[1] ? 's' : '';
  for (const box of passwordBoxes) box.type = hide ? 'password' : 'text';
  showButton.textContent = hide ? 'Show' : 'Hide';
  showButton.setAttribute('aria-label', `${hide ? 'Show' : 'Hide'} password${many}`);
});

/* ---------- Bag and favourites picked before logging in ---------- */
function readShop() { try { return JSON.parse(localStorage.getItem(SHOP_DATA)) || {}; } catch { return {}; } }
function guestItems() {
  const shop = readShop();
  return shop.owner ? {} : { bag: shop.bag, saved: shop.saved }; // with an owner, they're already in an account
}
function finish({ user, bag, saved }) {
  try { localStorage.setItem(SHOP_DATA, JSON.stringify({ ...readShop(), bag, saved, owner: user.id })); } catch {}
  // Admins go straight to the product page, unless they came from a particular shop page.
  location.replace(user.role === 'admin' && next === 'shop' ? '/admin' : `/#${next}`);
}

/* ---------- Sending the form ---------- */
function swapTo(id) { $('#ask').hidden = true; $(id).hidden = false; $(`${id} h1`).focus(); }
form.addEventListener('submit', async e => {
  e.preventDefault();
  if (go.disabled) return;
  say();
  const errors = check();
  show(errors);
  if (Object.keys(errors).length) return;
  const label = go.textContent;
  go.disabled = true;
  go.textContent = 'One moment…';
  try {
    const data = Object.fromEntries(new FormData(form));
    if (action === 'forgot') {
      await send('forgot', data);
      $('#sent-to').textContent = data.email.trim();
      swapTo('#done');
    } else {
      finish(await send(action, { ...data, ...guestItems(), ...(action === 'reset' && { token: resetToken }) }));
      return; // stay busy while the shop opens
    }
  } catch (problem) {
    if (action === 'reset' && problem.status === 410) swapTo('#expired');
    else {
      say(problem.error || 'Something went wrong. Please try again.');
      if (problem.fields) show(problem.fields);
    }
  }
  go.disabled = false;
  go.textContent = label;
});

if (action === 'reset') send('reset/check', { token: resetToken }).catch(problem => problem.status === 410 ? swapTo('#expired') : say(problem.error));
// Coming back with the browser's Back button should not leave the form stuck.
addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
