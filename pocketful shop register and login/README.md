# Pocketful accounts and product admin

Customer and admin accounts for the Pocketful shop, plus the product page admins use to change the shop's products.
It runs on AWS, with no server to look after:

- **Pages:** `accounts.haoran.cloud`, static files in S3 behind CloudFront (login, register, forgot, reset, admin).
- **API:** API Gateway + one Lambda function (`lambda.js` and `app.js`), under `/api/`, on the same address.
- **Data:** one DynamoDB table (accounts, logins, reset links, products). Logins and reset links expire by themselves.

The shop itself stays on `virchace.haoran.cloud`. Its product list is read from `accounts.haoran.cloud/products.json`.

## Try it on your own computer

```
npm install
npm start
```

Open <http://localhost:3000/login>. Accounts are kept in memory here, so they're gone when it stops.

## Run the tests

```
npm test
```

The tests use the same code as the live site, with the in-memory store.

## Customer and admin accounts

- Customers register at `/register`. Admin accounts can't be made there.
- The login page has a **Customer / Admin** choice, and it must match the account.
- Admins go to `/admin` to create, search, update and delete products.
- Anyone else who opens `/admin` is sent to `/login`. The server only sends the product list and accepts changes from admin accounts.
- To make someone an admin, they must register as a customer first. Then run this from your computer, with AWS credentials that can use the table:

```
set TABLE_NAME=<the TableName output from the deploy>
node make-admin.js name@example.com
```

## Deploy to AWS

The stacks are in `infra/`. You need AWS credentials for account 757423417630, and CDK bootstrapped in `ap-southeast-2` and `us-east-1` (once).

```
npm run deploy
```

This creates the table, the Lambda function, the API, the certificate, the S3 bucket, CloudFront and the `accounts` DNS record. Deploying changes the live `accounts.haoran.cloud` address, so check the diff first with `npx cdk diff --all`.

After the first deploy, load the starting products:

```
set TABLE_NAME=<the TableName output>
node make-admin.js --seed
```

## Reset emails

Reset emails aren't switched on in AWS yet. Until they are, "Forgot password?" says emails aren't set up. Sending them needs a Gmail app password, which should go in AWS Systems Manager Parameter Store, not in this folder.

## What is where

| File | What it does |
| --- | --- |
| `app.js` | The accounts and product rules: login, register, reset, bag, admin product changes |
| `store-dynamo.js` | Keeps the data in DynamoDB |
| `store-memory.js` | Keeps the data in memory, for tests and `npm start` |
| `lambda.js` | The AWS Lambda entry point |
| `server.js` | The local test server (`npm start`) |
| `make-admin.js` | Makes an admin, or loads the starting products |
| `passwords.js` | Password hashing and the password rules |
| `mailer.js` | The reset email |
| `account/` | The login, register, forgot and reset pages |
| `../admin.html` | The product admin page |
| `infra/` | The AWS setup (CDK) |
| `server.test.js` | The tests |
