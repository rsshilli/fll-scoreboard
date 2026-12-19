const { test } = require('node:test');
const assert = require('node:assert');
const { createDynamoStore } = require('../src/store');

// A stand-in for the DynamoDB document client: holds items in a Map and answers the
// commands replaceTeams sends. The first batch write leaves one item unprocessed, the way
// DynamoDB does under load, so the retry path is exercised.
function fakeDb() {
  const items = new Map([
    ['SETTINGS', { pk: 'SETTINGS', nextTeamId: 3 }],
    ['TEAM#2', { pk: 'TEAM#2', id: 2, name: 'Old', number: '' }],
    ['TEAM#3', { pk: 'TEAM#3', id: 3, name: 'Older', number: '' }]
  ]);
  let throttled = false;
  const log = [];
  return {
    items,
    log,
    async send(cmd) {
      const name = cmd.constructor.name;
      const input = cmd.input;
      if (name === 'ScanCommand') {
        return { Items: [...items.values()].filter(i => i.pk.startsWith('TEAM#')) };
      }
      if (name === 'UpdateCommand' && input.UpdateExpression.startsWith('ADD nextTeamId')) {
        const s = items.get('SETTINGS');
        s.nextTeamId += input.ExpressionAttributeValues[':n'];
        return { Attributes: { nextTeamId: s.nextTeamId } };
      }
      if (name === 'BatchWriteCommand') {
        const reqs = input.RequestItems.t;
        assert.ok(reqs.length <= 25, 'DynamoDB takes at most 25 writes per batch');
        const done = throttled ? reqs : reqs.slice(1);
        const left = throttled ? [] : reqs.slice(0, 1);
        throttled = true;
        for (const r of done) {
          log.push(r.DeleteRequest ? 'delete' : 'put');
          if (r.DeleteRequest) items.delete(r.DeleteRequest.Key.pk);
          else items.set(r.PutRequest.Item.pk, r.PutRequest.Item);
        }
        return { UnprocessedItems: left.length ? { t: left } : {} };
      }
      throw new Error('unexpected command ' + name);
    }
  };
}

test('DynamoDB replaceTeams clears old teams and saves the new ones in order', async () => {
  const db = fakeDb();
  const store = createDynamoStore({ tableName: 't', client: db });
  const list = Array.from({ length: 30 }, (_, i) => ({ number: String(i), name: `Team ${i}`, round1: i }));

  const saved = await store.replaceTeams(list);

  assert.deepStrictEqual(saved.map(t => t.id), Array.from({ length: 30 }, (_, i) => 4 + i));
  assert.strictEqual(db.items.get('SETTINGS').nextTeamId, 33);
  assert.ok(!db.items.has('TEAM#2') && !db.items.has('TEAM#3'), 'old teams are gone');
  const stored = await store.listTeams();
  assert.strictEqual(stored.length, 30);
  assert.deepStrictEqual(db.items.get('TEAM#4'), {
    pk: 'TEAM#4', id: 4, number: '0', name: 'Team 0',
    practice1: null, practice2: null, round1: 0, round2: null, round3: null
  });
});

test('DynamoDB replaceTeams writes every new team before deleting any old one', async () => {
  const db = fakeDb();
  const store = createDynamoStore({ tableName: 't', client: db });
  await store.replaceTeams(Array.from({ length: 30 }, (_, i) => ({ number: '', name: `T${i}` })));
  const firstDelete = db.log.indexOf('delete');
  assert.ok(firstDelete > 0, 'old teams were deleted');
  assert.ok(db.log.slice(firstDelete).every(op => op === 'delete'), 'no new team was written after a delete');
});

test('DynamoDB recordFailure keeps counting when two requests restart the window at once', async () => {
  // The window has expired. Between this request's failed ADD and its Put, another request
  // starts a fresh window, so the Put must not overwrite it and the ADD is retried.
  let row = { count: 7, expiresAt: 100 };
  let raced = false;
  const db = {
    async send(cmd) {
      const { input } = cmd;
      const fail = () => Object.assign(new Error('condition'), { name: 'ConditionalCheckFailedException' });
      const now = input.ExpressionAttributeValues[':now'];
      if (cmd.constructor.name === 'UpdateCommand') {
        if (!(row.expiresAt > now)) throw fail();
        row.count += 1;
        return { Attributes: { count: row.count } };
      }
      if (!raced) { raced = true; row = { count: 1, expiresAt: now + 900 }; }
      if (row.expiresAt > now) throw fail();
      row = { count: input.Item.count, expiresAt: input.Item.expiresAt };
      return {};
    }
  };
  const store = createDynamoStore({ tableName: 't', client: db });
  assert.strictEqual(await store.recordFailure('1.1.1.1', 900, 200 * 1000), 2);
  assert.strictEqual(row.count, 2);
});
