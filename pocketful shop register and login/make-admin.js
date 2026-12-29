// Run on your own computer, with AWS credentials that can use the table:
//   node make-admin.js name@example.com     makes an existing customer an admin
//   node make-admin.js --seed                copies products.json into an empty shop
// Set TABLE_NAME to the table from the deployed stack (the CDK output called TableName).
const fs = require('node:fs');
const path = require('node:path');
const { dynamoStore } = require('./store-dynamo');

async function main() {
  const table = process.env.TABLE_NAME;
  if (!table) throw new Error('Set TABLE_NAME to the table name from the deployed stack.');
  const store = dynamoStore(table);
  if (process.argv[2] === '--seed') {
    const products = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'products.json'), 'utf8'));
    const count = await store.seedProducts(products);
    console.log(count ? `Added ${count} products.` : 'The shop already has products, so nothing was added.');
    return;
  }
  const email = (process.argv[2] || '').trim().toLowerCase();
  if (!email) throw new Error('Give the email address of an existing customer account.');
  const changed = await store.setRole(email, 'admin');
  console.log(changed ? `${email} is now an admin.` : `No account has the email ${email}. Ask them to create a customer account first.`);
  process.exit(changed ? 0 : 1);
}
main().catch(error => { console.error(error.message); process.exit(1); });
