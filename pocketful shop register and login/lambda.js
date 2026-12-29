// The AWS Lambda entry point. API Gateway sends each request here; the rest of the logic is in app.js.
const { createApp } = require('./app');
const { dynamoStore } = require('./store-dynamo');
const { createMailer } = require('./mailer');

const app = createApp({
  store: dynamoStore(process.env.TABLE_NAME),
  publicOrigin: process.env.PUBLIC_ORIGIN,
  sendReset: createMailer({ user: process.env.GMAIL_USER, password: process.env.GMAIL_APP_PASSWORD })
});

exports.handler = async event => {
  const headers = Object.fromEntries(Object.entries(event.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
  const raw = event.body ? (event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body) : '';
  const req = {
    method: event.requestContext.http.method,
    path: event.rawPath,
    // HTTP API sends cookies in their own list, not in the headers
    cookie: event.cookies ? event.cookies.join("; ") : headers.cookie,
    origin: headers.origin,
    ip: event.requestContext.http.sourceIp,
    contentType: headers['content-type'],
    raw
  };
  const result = await app.handle(req);
  return {
    statusCode: result.status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...result.headers },
    cookies: result.cookies,
    body: JSON.stringify(result.body)
  };
};
