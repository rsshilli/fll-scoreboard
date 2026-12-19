// Loads an old teams-data.json into the DynamoDB table, keeping team ids.
// Usage: node scripts/import-data.js [file]   (TABLE_NAME defaults to fll-scoreboard)
const fs = require('fs');
const path = require('path');
const { createDynamoStore } = require('../src/store');

async function main() {
  const file = process.argv[2] || path.join(__dirname, '..', 'teams-data.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  process.env.AWS_REGION = process.env.AWS_REGION || 'us-east-1';
  const store = createDynamoStore({ tableName: process.env.TABLE_NAME || 'fll-scoreboard' });
  await store.importAll(data);
  const teams = await store.listTeams();
  console.log(`Imported ${data.teams.length} teams from ${file}; table now holds ${teams.length} teams.`);
}

main().catch(e => { console.error(e); process.exitCode = 1; });
