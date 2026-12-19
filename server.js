// Local runner. Uses DynamoDB when TABLE_NAME is set, otherwise an in-memory store
// (data is lost on restart). In AWS the app runs through lambda.js instead.
const { createApp } = require('./src/app');
const { createMemoryStore, createDynamoStore } = require('./src/store');

const PORT = process.env.PORT || 3000;
const store = process.env.TABLE_NAME
  ? createDynamoStore({ tableName: process.env.TABLE_NAME })
  : createMemoryStore();

const app = createApp({ store, adminPassword: process.env.ADMIN_PASSWORD || 'admin' });

app.listen(PORT, () => {
  console.log(`FLL Scoreboard running on http://localhost:${PORT}`);
  console.log(`Storage: ${process.env.TABLE_NAME ? `DynamoDB table ${process.env.TABLE_NAME}` : 'in memory'}`);
  console.log(`Admin interface: http://localhost:${PORT}/admin`);
});
