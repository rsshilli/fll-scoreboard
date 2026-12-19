const serverless = require('serverless-http');
const { createApp } = require('./src/app');
const { createDynamoStore } = require('./src/store');

const app = createApp({
  store: createDynamoStore({ tableName: process.env.TABLE_NAME }),
  adminPassword: process.env.ADMIN_PASSWORD,
  originSecret: process.env.ORIGIN_SECRET
});

module.exports.handler = serverless(app, {
  binary: ['image/*', 'application/octet-stream', 'font/*']
});
