// Password hashing, and the rules for what counts as a good password.
const { scrypt, randomBytes, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const derive = promisify(scrypt);

const COST = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
const tidy = password => password.normalize('NFKC');

async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await derive(tidy(password), salt, 32, COST);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

async function checkPassword(password, stored) {
  const [salt, key] = stored.split(':').map(part => Buffer.from(part, 'hex'));
  return timingSafeEqual(await derive(tidy(password), salt, 32, COST), key);
}

// Blocked on their own, and with numbers or symbols added to the end.
const COMMON_WORDS = new Set(`password passwort passw pass qwerty qwertyuiop qwertyui asdfgh asdfghjkl zxcvbn zxcvbnm
abc abcd abcdef abcdefg abcdefgh welcome letmein iloveyou loveyou admin administrator login user guest test testing
changeme secret master monkey dragon football baseball basketball cricket superman batman spiderman pokemon princess
sunshine shadow michael jennifer jordan charlie hello hellohello whatever trustno starwars computer internet samsung
google facebook freedom flower summer winter spring autumn india pakistan liverpool chelsea arsenal barcelona
chocolate cookie butterfly purple orange killer hunter ranger soccer hockey mustang maverick corvette
default access qazwsx qazwsxedc pocketful shopping`.split(/\s+/));
const COMMON_EXACT = new Set(`1q2w3e4r 1q2w3e4r5t 1qaz2wsx 1qaz2wsx3edc q1w2e3r4 q1w2e3r4t5 zaq12wsx a1b2c3d4 abc12345
123qweasd 123qweasdzxc 1234qwer qwer1234 asdf1234 123abc123 11223344 12341234 12344321 12121212 123123123 147258369
987654321 87654321 passwordpassword p@ssw0rd p@ssword passw0rd pa$$w0rd pa$$word`.split(/\s+/));

function isCommon(password) {
  const p = password.toLowerCase();
  const word = p.replace(/[^\p{L}]+$/u, '');
  return COMMON_EXACT.has(p) || COMMON_EXACT.has(p.replace(/[^a-z]+$/, '')) || COMMON_WORDS.has(word)
    || COMMON_EXACT.has(p.replace(/[!@#$.?*]+$/, ''))
    || new Set(p).size <= 2
    || '01234567890123456789'.includes(p) || '98765432109876543210'.includes(p);
}

// Returns a message to show the shopper, or '' when the password is fine.
function passwordProblem(password, email = '') {
  if ([...password].length < 8) return 'Use at least 8 characters.';
  if (password.length > 128) return 'Use 128 characters or fewer.';
  if (isCommon(password) || password.toLowerCase() === email) return 'That password is too easy to guess. Try a few random words.';
  return '';
}

module.exports = { hashPassword, checkPassword, passwordProblem };
