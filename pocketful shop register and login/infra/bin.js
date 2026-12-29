// Deploys the stacks. Run from the project folder with: npx cdk deploy --all
const fs = require('node:fs');
const path = require('node:path');
const cdk = require('aws-cdk-lib');
const { BackendStack, FrontStack } = require('./stacks');

// The pages to upload: the account pages and the admin page, copied into site/ first.
const ROOT = path.join(__dirname, '..');
const site = path.join(ROOT, 'site');
fs.rmSync(site, { recursive: true, force: true });
fs.mkdirSync(site);
fs.cpSync(path.join(ROOT, 'account'), path.join(site, 'account'), { recursive: true });
fs.copyFileSync(path.join(ROOT, '..', 'admin.html'), path.join(site, 'admin.html'));

const app = new cdk.App();
const env = { account: process.env.CDK_DEFAULT_ACCOUNT, region: 'ap-southeast-2' };
const backend = new BackendStack(app, 'PocketfulBackend', { env, crossRegionReferences: true });
new FrontStack(app, 'PocketfulFront', {
  env: { account: env.account, region: 'us-east-1' },
  crossRegionReferences: true,
  apiEndpoint: backend.apiEndpoint
});
