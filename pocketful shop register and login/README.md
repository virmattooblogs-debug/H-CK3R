# Pocketful shop

A sample shop with real accounts. No payment is ever taken.

Shoppers log in to save favourites or check out. Accounts are customer or admin; both can do the same things for now.

## Start the shop

```
npm install     (first time only)
npm start
```

Run these inside this folder. They start the main shop page, `../shopping-website.html`, with login and register.

Then open <http://localhost:3000>. Press `Ctrl+C` in the terminal to stop it.
Accounts and checkout need this server.

## Customer and admin accounts

- Customers create an account on the register page. Admin accounts are **not** possible from the register page.
- The login page has a **Customer / Admin** choice. It must match the account, or the login is refused.
- An admin logs in and goes to `/admin`, the product page: create, search, update and delete products. Anyone else who opens `/admin` is sent to the login page, and the product changes are refused for them by the server.
- To make an admin, the account must already exist as a customer. On the server, run:

```
node server.js --make-admin name@example.com
```

Products are kept in the database. The first start copies in `../products.json`, and the shop reads its products from `/products.json`.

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
| `../shopping-website.html` | The shop, bag and checkout |
| `../products.json` | The products it sells |
| `index.html` | An older copy of the shop, used only if this folder is moved out of the project |
| `account/` | Login, register, forgot and reset pages |
| `server.js` | Accounts, logins, saved bags and favourites |
| `passwords.js` | Password hashing and rules |
| `mailer.js` | The reset email |
| `data/shop.db` | Everyone's accounts, created on first start. Keep it private |
| `server.test.js` | Checks that it all works: `npm test` |
