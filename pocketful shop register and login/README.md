# Pocketful shop

A sample shop with real accounts. No payment is ever taken.

## Start the shop

```
npm install     (first time only)
npm start
```

Then open <http://localhost:3000>. Press `Ctrl+C` in the terminal to stop it.
Opening `index.html` by double-clicking still shows the products, but accounts and checkout need the server.

## Turn on reset emails

"Forgot password?" sends its emails through Gmail. A separate Gmail account just for the shop is best,
because shoppers see its address.

1. Turn on 2-Step Verification for that Google account: <https://myaccount.google.com/security>
2. Create an app password: <https://myaccount.google.com/apppasswords>
3. Open the `.env` file in this folder and fill in `GMAIL_USER` (the address) and `GMAIL_APP_PASSWORD` (the 16 letters).
4. Stop the shop and run `npm start` again.

Never share `.env` or upload it anywhere.

While `BASE_URL` is `http://localhost:3000`, reset links only open on this computer.

## What is where

| File | What it does |
| --- | --- |
| `index.html` | The shop, bag and checkout |
| `account/` | Login, register, forgot and reset pages |
| `server.js` | Accounts, logins, saved bags and favourites |
| `passwords.js` | Password hashing and rules |
| `mailer.js` | The reset email |
| `data/shop.db` | Everyone's accounts, created on first start. Keep it private |
| `server.test.js` | Checks that it all works: `npm test` |
