// Keeps everything in one DynamoDB table. Each kind of item has a key that starts with its name:
//   USER#<id>  PROFILE   the account
//   EMAIL#<email>  LOOKUP   which account owns an email
//   SESSION#<hash>  SESSION   a logged-in browser (expires by itself, via the ttl attribute)
//   RESET#<hash>  RESET   a password reset link (expires by itself, via the ttl attribute)
//   PRODUCT#<id>  PRODUCT   a product in the shop
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand, DeleteCommand, ScanCommand, TransactWriteCommand } = require('@aws-sdk/lib-dynamodb');

function dynamoStore(tableName, client = DynamoDBDocumentClient.from(new DynamoDBClient({}))) {
  const get = async key => (await client.send(new GetCommand({ TableName: tableName, Key: key }))).Item;
  const seconds = ms => Math.floor(ms / 1000);
  const plain = ({ pk, sk, ttl, ...rest }) => rest;

  // Reads every item whose key starts with a prefix, following the pages DynamoDB returns.
  async function scanPrefix(prefix, extra = {}) {
    const items = [];
    let ExclusiveStartKey;
    do {
      const page = await client.send(new ScanCommand({
        TableName: tableName, ExclusiveStartKey,
        FilterExpression: 'begins_with(pk, :prefix)' + (extra.filter ? ` AND ${extra.filter}` : ''),
        ExpressionAttributeValues: { ':prefix': prefix, ...extra.values }
      }));
      items.push(...(page.Items || []));
      ExclusiveStartKey = page.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return items;
  }

  async function deleteAll(items) {
    for (const item of items) await client.send(new DeleteCommand({ TableName: tableName, Key: { pk: item.pk, sk: item.sk } }));
  }

  async function userById(id) {
    const item = await get({ pk: `USER#${id}`, sk: 'PROFILE' });
    return item ? plain(item) : null;
  }

  return {
    async userByEmail(email) {
      const lookup = await get({ pk: `EMAIL#${email}`, sk: 'LOOKUP' });
      return lookup ? userById(lookup.userId) : null;
    },
    userById,
    async createUser(user) {
      try {
        // Both writes happen together or not at all, so an email can't be claimed twice.
        await client.send(new TransactWriteCommand({
          TransactItems: [
            { Put: { TableName: tableName, Item: { pk: `EMAIL#${user.email}`, sk: 'LOOKUP', userId: user.id }, ConditionExpression: 'attribute_not_exists(pk)' } },
            { Put: { TableName: tableName, Item: { pk: `USER#${user.id}`, sk: 'PROFILE', ...user }, ConditionExpression: 'attribute_not_exists(pk)' } }
          ]
        }));
        return true;
      } catch (error) {
        if (error.name === 'TransactionCanceledException') return false;
        throw error;
      }
    },
    async updateUser(id, patch) {
      const names = {}, values = {}, sets = [];
      Object.entries(patch).forEach(([field, value], i) => {
        names[`#f${i}`] = field;
        values[`:v${i}`] = value;
        sets.push(`#f${i} = :v${i}`);
      });
      if (!sets.length) return;
      await client.send(new UpdateCommand({
        TableName: tableName, Key: { pk: `USER#${id}`, sk: 'PROFILE' },
        UpdateExpression: `SET ${sets.join(', ')}`, ExpressionAttributeNames: names, ExpressionAttributeValues: values
      }));
    },
    async setRole(email, role) {
      const user = await this.userByEmail(email);
      if (!user) return 0;
      await this.updateUser(user.id, { role });
      return 1;
    },

    async putSession(hash, userId, seen, expires) {
      await client.send(new PutCommand({ TableName: tableName, Item: { pk: `SESSION#${hash}`, sk: 'SESSION', userId, seen, ttl: seconds(expires) } }));
    },
    async sessionUser(hash, notBefore) {
      const session = await get({ pk: `SESSION#${hash}`, sk: 'SESSION' });
      if (!session || session.seen < notBefore) return null;
      return userById(session.userId);
    },
    async touchSession(hash, seen) {
      await client.send(new UpdateCommand({ TableName: tableName, Key: { pk: `SESSION#${hash}`, sk: 'SESSION' }, UpdateExpression: 'SET seen = :s', ExpressionAttributeValues: { ':s': seen } }));
    },
    async deleteSession(hash) {
      await client.send(new DeleteCommand({ TableName: tableName, Key: { pk: `SESSION#${hash}`, sk: 'SESSION' } }));
    },
    async deleteSessionsForUser(userId) {
      await deleteAll(await scanPrefix('SESSION#', { filter: 'userId = :u', values: { ':u': userId } }));
    },

    async putReset(hash, userId, expires) {
      await client.send(new PutCommand({ TableName: tableName, Item: { pk: `RESET#${hash}`, sk: 'RESET', userId, expires, ttl: seconds(expires) + 3600 } }));
    },
    async getReset(hash, t) {
      const reset = await get({ pk: `RESET#${hash}`, sk: 'RESET' });
      return reset && reset.expires > t ? { userId: reset.userId, expires: reset.expires } : null;
    },
    async deleteResetsForUser(userId) {
      await deleteAll(await scanPrefix('RESET#', { filter: 'userId = :u', values: { ':u': userId } }));
    },

    async listProducts() {
      const items = await scanPrefix('PRODUCT#');
      return items.sort((a, b) => a.pos - b.pos).map(item => item.data);
    },
    async getProduct(id) {
      const item = await get({ pk: `PRODUCT#${id}`, sk: 'PRODUCT' });
      return item ? item.data : null;
    },
    async createProduct(product) {
      const existing = await scanPrefix('PRODUCT#');
      const pos = Math.max(-1, ...existing.map(item => item.pos)) + 1;
      try {
        await client.send(new PutCommand({
          TableName: tableName,
          Item: { pk: `PRODUCT#${product.id}`, sk: 'PRODUCT', pos, data: product },
          ConditionExpression: 'attribute_not_exists(pk)'
        }));
        return true;
      } catch (error) {
        if (error.name === 'ConditionalCheckFailedException') return false;
        throw error;
      }
    },
    async updateProduct(product) {
      await client.send(new UpdateCommand({
        TableName: tableName, Key: { pk: `PRODUCT#${product.id}`, sk: 'PRODUCT' },
        UpdateExpression: 'SET #d = :d', ExpressionAttributeNames: { '#d': 'data' }, ExpressionAttributeValues: { ':d': product }
      }));
    },
    async deleteProduct(id) {
      const removed = await client.send(new DeleteCommand({ TableName: tableName, Key: { pk: `PRODUCT#${id}`, sk: 'PRODUCT' }, ReturnValues: 'ALL_OLD' }));
      return !!removed.Attributes;
    },

    // Copies the starting products in, but only into an empty table.
    async seedProducts(products) {
      if ((await scanPrefix('PRODUCT#')).length) return 0;
      for (const [pos, product] of products.entries()) {
        await client.send(new PutCommand({ TableName: tableName, Item: { pk: `PRODUCT#${product.id}`, sk: 'PRODUCT', pos, data: product } }));
      }
      return products.length;
    }
  };
}

module.exports = { dynamoStore };
