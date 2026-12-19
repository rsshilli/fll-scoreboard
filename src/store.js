// Two interchangeable stores: in-memory (tests, quick local runs) and DynamoDB (AWS).
// Table layout (single table, partition key `pk`):
//   SETTINGS        { visibleRounds, announcement, nextTeamId }
//   TEAM#<id>       { id, number, name, practice1, practice2, round1, round2, round3 }
//   FAIL#<ip>       { count, expiresAt }   wrong-password counter; expiresAt is the DynamoDB TTL

const ROUNDS = ['practice1', 'practice2', 'round1', 'round2', 'round3'];
const DEFAULT_ANNOUNCEMENT = 'Auto-refreshing every 5 seconds';

function defaultVisibleRounds() {
  return Object.fromEntries(ROUNDS.map(r => [r, true]));
}

function newTeam(id, { name, number }) {
  const team = { id, number: number || '', name };
  ROUNDS.forEach(r => { team[r] = null; });
  return team;
}

// A team with its scores filled in (missing scores become null).
function fullTeam(id, t) {
  const team = newTeam(id, t);
  ROUNDS.forEach(r => { team[r] = t[r] ?? null; });
  return team;
}

function createMemoryStore(initial = {}) {
  let teams = (initial.teams || []).map(t => ({ ...t }));
  let nextTeamId = initial.nextTeamId || 1;
  let settings = {
    visibleRounds: { ...defaultVisibleRounds(), ...(initial.visibleRounds || {}) },
    announcement: initial.announcement ?? DEFAULT_ANNOUNCEMENT
  };
  const failures = new Map();

  return {
    async listTeams() {
      return teams.map(t => ({ ...t }));
    },
    async getSettings() {
      return { visibleRounds: { ...settings.visibleRounds }, announcement: settings.announcement };
    },
    async createTeam(fields) {
      const team = newTeam(nextTeamId++, fields);
      teams.push(team);
      return { ...team };
    },
    async updateTeam(id, fields) {
      const team = teams.find(t => t.id === id);
      if (!team) return null;
      Object.assign(team, fields);
      return { ...team };
    },
    async deleteTeam(id) {
      const before = teams.length;
      teams = teams.filter(t => t.id !== id);
      return teams.length !== before;
    },
    async replaceTeams(list) {
      teams = list.map(t => fullTeam(nextTeamId++, t));
      return teams.map(t => ({ ...t }));
    },
    async updateSettings({ visibleRounds, announcement }) {
      if (visibleRounds) settings.visibleRounds = { ...settings.visibleRounds, ...visibleRounds };
      if (announcement !== undefined) settings.announcement = announcement;
      return this.getSettings();
    },
    async getFailures(ip, now = Date.now()) {
      const f = failures.get(ip);
      return f && f.expiresAt * 1000 > now ? f.count : 0;
    },
    async recordFailure(ip, windowSeconds, now = Date.now()) {
      let f = failures.get(ip);
      if (!f || f.expiresAt * 1000 <= now) {
        f = { count: 0, expiresAt: Math.floor(now / 1000) + windowSeconds };
        failures.set(ip, f);
      }
      f.count += 1;
      return f.count;
    },
    async clearFailures(ip) {
      failures.delete(ip);
    }
  };
}

function createDynamoStore({ tableName, client }) {
  const {
    DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand, DeleteCommand, ScanCommand,
    BatchWriteCommand
  } = require('@aws-sdk/lib-dynamodb');
  const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
  const db = client || DynamoDBDocumentClient.from(new DynamoDBClient({}), {
    marshallOptions: { removeUndefinedValues: true }
  });
  const teamKey = id => ({ pk: `TEAM#${id}` });
  const strip = item => {
    if (!item) return null;
    const { pk, ...rest } = item;
    return rest;
  };

  return {
    async listTeams() {
      const teams = [];
      let ExclusiveStartKey;
      do {
        const out = await db.send(new ScanCommand({
          TableName: tableName,
          FilterExpression: 'begins_with(pk, :t)',
          ExpressionAttributeValues: { ':t': 'TEAM#' },
          ExclusiveStartKey,
          ConsistentRead: true
        }));
        (out.Items || []).forEach(i => teams.push(strip(i)));
        ExclusiveStartKey = out.LastEvaluatedKey;
      } while (ExclusiveStartKey);
      return teams;
    },
    async getSettings() {
      const out = await db.send(new GetCommand({
        TableName: tableName, Key: { pk: 'SETTINGS' }, ConsistentRead: true
      }));
      const item = out.Item || {};
      return {
        visibleRounds: { ...defaultVisibleRounds(), ...(item.visibleRounds || {}) },
        announcement: item.announcement ?? DEFAULT_ANNOUNCEMENT
      };
    },
    async createTeam(fields) {
      const counter = await db.send(new UpdateCommand({
        TableName: tableName,
        Key: { pk: 'SETTINGS' },
        UpdateExpression: 'ADD nextTeamId :one',
        ExpressionAttributeValues: { ':one': 1 },
        ReturnValues: 'UPDATED_NEW'
      }));
      const team = newTeam(counter.Attributes.nextTeamId, fields);
      await db.send(new PutCommand({
        TableName: tableName,
        Item: { ...teamKey(team.id), ...team },
        ConditionExpression: 'attribute_not_exists(pk)'
      }));
      return team;
    },
    async updateTeam(id, fields) {
      const names = Object.keys(fields);
      if (names.length === 0) {
        const out = await db.send(new GetCommand({ TableName: tableName, Key: teamKey(id), ConsistentRead: true }));
        return strip(out.Item);
      }
      try {
        const out = await db.send(new UpdateCommand({
          TableName: tableName,
          Key: teamKey(id),
          UpdateExpression: 'SET ' + names.map((n, i) => `#f${i} = :v${i}`).join(', '),
          ExpressionAttributeNames: Object.fromEntries(names.map((n, i) => [`#f${i}`, n])),
          ExpressionAttributeValues: Object.fromEntries(names.map((n, i) => [`:v${i}`, fields[n]])),
          ConditionExpression: 'attribute_exists(pk)',
          ReturnValues: 'ALL_NEW'
        }));
        return strip(out.Attributes);
      } catch (e) {
        if (e.name === 'ConditionalCheckFailedException') return null;
        throw e;
      }
    },
    async deleteTeam(id) {
      const out = await db.send(new DeleteCommand({
        TableName: tableName, Key: teamKey(id), ReturnValues: 'ALL_OLD'
      }));
      return Boolean(out.Attributes);
    },
    // Clears every team and saves the new list, ids following on from the counter in list order.
    async replaceTeams(list) {
      const existing = await this.listTeams();
      let teams = [];
      if (list.length) {
        const counter = await db.send(new UpdateCommand({
          TableName: tableName,
          Key: { pk: 'SETTINGS' },
          UpdateExpression: 'ADD nextTeamId :n',
          ExpressionAttributeValues: { ':n': list.length },
          ReturnValues: 'UPDATED_NEW'
        }));
        const firstId = counter.Attributes.nextTeamId - list.length + 1;
        teams = list.map((t, i) => fullTeam(firstId + i, t));
      }
      // New teams go in before the old ones come out, so a failure part-way leaves
      // extra teams on the board rather than none. New ids never collide with old ones.
      const writes = [
        ...teams.map(t => ({ PutRequest: { Item: { ...teamKey(t.id), ...t } } })),
        ...existing.map(t => ({ DeleteRequest: { Key: teamKey(t.id) } }))
      ];
      for (let i = 0; i < writes.length; i += 25) {
        let pending = writes.slice(i, i + 25);
        // Backoff totals about 6 seconds per batch, well inside the Lambda timeout.
        for (let attempt = 0; pending.length; attempt++) {
          if (attempt >= 7) throw new Error('DynamoDB kept refusing the batch write');
          if (attempt) await new Promise(r => setTimeout(r, 50 * 2 ** attempt));
          const out = await db.send(new BatchWriteCommand({ RequestItems: { [tableName]: pending } }));
          pending = (out.UnprocessedItems && out.UnprocessedItems[tableName]) || [];
        }
      }
      return teams;
    },
    async updateSettings({ visibleRounds, announcement }) {
      const sets = [];
      const values = {};
      if (visibleRounds) {
        const current = await this.getSettings();
        sets.push('visibleRounds = :vr');
        values[':vr'] = { ...current.visibleRounds, ...visibleRounds };
      }
      if (announcement !== undefined) {
        sets.push('announcement = :a');
        values[':a'] = announcement;
      }
      if (sets.length) {
        await db.send(new UpdateCommand({
          TableName: tableName,
          Key: { pk: 'SETTINGS' },
          UpdateExpression: 'SET ' + sets.join(', '),
          ExpressionAttributeValues: values
        }));
      }
      return this.getSettings();
    },
    async getFailures(ip, now = Date.now()) {
      const out = await db.send(new GetCommand({
        TableName: tableName, Key: { pk: `FAIL#${ip}` }, ConsistentRead: true
      }));
      // TTL deletion can lag by hours, so check expiry ourselves.
      return out.Item && out.Item.expiresAt * 1000 > now ? out.Item.count : 0;
    },
    async recordFailure(ip, windowSeconds, now = Date.now()) {
      const nowSec = Math.floor(now / 1000);
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const out = await db.send(new UpdateCommand({
            TableName: tableName,
            Key: { pk: `FAIL#${ip}` },
            UpdateExpression: 'ADD #c :one',
            ConditionExpression: 'expiresAt > :now',
            ExpressionAttributeNames: { '#c': 'count' },
            ExpressionAttributeValues: { ':one': 1, ':now': nowSec },
            ReturnValues: 'UPDATED_NEW'
          }));
          return out.Attributes.count;
        } catch (e) {
          if (e.name !== 'ConditionalCheckFailedException') throw e;
        }
        // No live window: start a fresh one, unless another request just did.
        try {
          await db.send(new PutCommand({
            TableName: tableName,
            Item: { pk: `FAIL#${ip}`, count: 1, expiresAt: nowSec + windowSeconds },
            ConditionExpression: 'attribute_not_exists(pk) OR expiresAt <= :now',
            ExpressionAttributeValues: { ':now': nowSec }
          }));
          return 1;
        } catch (e) {
          if (e.name !== 'ConditionalCheckFailedException') throw e;
        }
      }
      throw new Error('Could not record the wrong password');
    },
    async clearFailures(ip) {
      await db.send(new DeleteCommand({ TableName: tableName, Key: { pk: `FAIL#${ip}` } }));
    },
    // One-off: load an old teams-data.json, keeping team ids.
    async importAll({ teams = [], nextTeamId, visibleRounds, announcement }) {
      for (const t of teams) {
        const team = fullTeam(t.id, t);
        await db.send(new PutCommand({ TableName: tableName, Item: { ...teamKey(team.id), ...team } }));
      }
      const maxId = teams.reduce((m, t) => Math.max(m, t.id), 0);
      await db.send(new UpdateCommand({
        TableName: tableName,
        Key: { pk: 'SETTINGS' },
        UpdateExpression: 'SET nextTeamId = :n, visibleRounds = :vr, announcement = :a',
        ExpressionAttributeValues: {
          // ADD in createTeam returns the incremented value, so store the last id used.
          ':n': Math.max((nextTeamId || 1) - 1, maxId),
          ':vr': { ...defaultVisibleRounds(), ...(visibleRounds || {}) },
          ':a': announcement ?? DEFAULT_ANNOUNCEMENT
        }
      }));
    }
  };
}

module.exports = { createMemoryStore, createDynamoStore, ROUNDS };
