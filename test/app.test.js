const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const { createApp, lockoutKey, MAX_FAILURES, MAX_SITE_FAILURES } = require('../src/app');
const { createMemoryStore } = require('../src/store');

const PASSWORD = 'test-pin';
let server;
let base;

async function start(options = {}) {
  const app = createApp({ store: createMemoryStore(), adminPassword: PASSWORD, ...options });
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
}

function call(path, { method = 'GET', body, password, headers = {} } = {}) {
  return fetch(base + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(password !== undefined ? { 'X-Admin-Password': password } : {}),
      ...headers
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

beforeEach(() => start());
afterEach(() => new Promise(r => server.close(r)));

test('public scoreboard and data need no password', async () => {
  for (const path of ['/', '/api/teams', '/api/visibility', '/api/announcement', '/logos/first-canopy.png']) {
    const res = await fetch(base + path);
    assert.strictEqual(res.status, 200, path);
  }
});

test('changes are refused without the password', async () => {
  assert.strictEqual((await call('/api/teams', { method: 'POST', body: { name: 'Bots' } })).status, 401);
  assert.strictEqual((await call('/api/teams', { method: 'POST', body: { name: 'Bots' }, password: '1234' })).status, 401);
  assert.strictEqual((await call('/api/announcement', { method: 'PUT', body: { announcement: 'x' } })).status, 401);
  assert.strictEqual((await call('/api/visibility', { method: 'PUT', body: { round1: false } })).status, 401);
  assert.deepStrictEqual(await (await fetch(base + '/api/teams')).json(), []);
});

test('admin with the password can add, score, rename and delete a team', async () => {
  const created = await (await call('/api/teams', { method: 'POST', body: { name: ' Bots ', number: '42' }, password: PASSWORD })).json();
  assert.strictEqual(created.name, 'Bots');

  const scored = await call(`/api/teams/${created.id}`, { method: 'PUT', body: { practice1: 300, round1: 250 }, password: PASSWORD });
  assert.strictEqual((await scored.json()).highScore, 300);

  await call('/api/visibility', { method: 'PUT', body: { practice1: false }, password: PASSWORD });
  const [team] = await (await fetch(base + '/api/teams')).json();
  assert.strictEqual(team.highScore, 250, 'hidden practice round no longer counts');

  const renamed = await call(`/api/teams/${created.id}/info`, { method: 'PATCH', body: { name: 'Robo' }, password: PASSWORD });
  assert.strictEqual((await renamed.json()).name, 'Robo');

  assert.strictEqual((await call(`/api/teams/${created.id}`, { method: 'DELETE', password: PASSWORD })).status, 204);
  assert.strictEqual((await call(`/api/teams/${created.id}`, { method: 'DELETE', password: PASSWORD })).status, 404);
});

test('pasting a spreadsheet previews first, then replaces every team', async () => {
  await call('/api/teams', { method: 'POST', body: { name: 'Old Team' }, password: PASSWORD });
  const text = '42\tBots\t300\n7\tGears';

  assert.strictEqual((await call('/api/teams/replace', { method: 'POST', body: { text, apply: true } })).status, 401);

  const preview = await call('/api/teams/replace', { method: 'POST', body: { text }, password: PASSWORD });
  assert.strictEqual((await preview.json()).teams.length, 2);
  const unchanged = await (await fetch(base + '/api/teams')).json();
  assert.deepStrictEqual(unchanged.map(t => t.name), ['Old Team'], 'preview changes nothing');

  const bad = await call('/api/teams/replace', { method: 'POST', body: { text: '42\t', apply: true }, password: PASSWORD });
  assert.strictEqual(bad.status, 400);
  assert.strictEqual((await (await fetch(base + '/api/teams')).json()).length, 1, 'a bad paste clears nothing');

  await call('/api/teams/replace', { method: 'POST', body: { text, apply: true }, password: PASSWORD });
  const teams = await (await fetch(base + '/api/teams')).json();
  assert.deepStrictEqual(teams.map(t => [t.number, t.name, t.highScore]), [['42', 'Bots', 300], ['7', 'Gears', null]]);
});

test('announcement survives and is public', async () => {
  await call('/api/announcement', { method: 'PUT', body: { announcement: ' Lunch at noon ' }, password: PASSWORD });
  assert.deepStrictEqual(await (await fetch(base + '/api/announcement')).json(), { announcement: 'Lunch at noon' });
});

test('login endpoint accepts only the right password', async () => {
  assert.strictEqual((await call('/api/login', { method: 'POST', body: { password: '0000' } })).status, 401);
  assert.strictEqual((await call('/api/login', { method: 'POST', body: { password: PASSWORD } })).status, 200);
});

test('repeated wrong passwords lock the visitor out, even with the right one', async () => {
  for (let i = 0; i < MAX_FAILURES; i++) {
    assert.strictEqual((await call('/api/login', { method: 'POST', body: { password: String(i) } })).status, 401);
  }
  assert.strictEqual((await call('/api/login', { method: 'POST', body: { password: PASSWORD } })).status, 429);
  assert.strictEqual((await call('/api/teams', { method: 'POST', body: { name: 'x' }, password: PASSWORD })).status, 429);
});

test('with an origin secret, direct requests are refused and the lockout is per viewer IP', async () => {
  await new Promise(r => server.close(r));
  await start({ originSecret: 's3cret' });
  assert.strictEqual((await fetch(base + '/api/teams')).status, 403);

  const viaCloudFront = ip => ({ 'X-Origin-Secret': 's3cret', 'X-Viewer-Ip': ip });
  for (let i = 0; i < MAX_FAILURES; i++) {
    await call('/api/login', { method: 'POST', body: { password: 'bad' }, headers: viaCloudFront('1.1.1.1') });
  }
  assert.strictEqual((await call('/api/login', { method: 'POST', body: { password: PASSWORD }, headers: viaCloudFront('1.1.1.1') })).status, 429);
  assert.strictEqual((await call('/api/login', { method: 'POST', body: { password: PASSWORD }, headers: viaCloudFront('2.2.2.2') })).status, 200);
});

test('IPv6 visitors are grouped by their /64 network for the lockout', () => {
  assert.strictEqual(lockoutKey('2001:db8:1:2:aaaa::1'), '2001:db8:1:2::/64');
  assert.strictEqual(lockoutKey('2001:0db8:0001:0002:ffff:1:2:3'), '2001:db8:1:2::/64');
  assert.strictEqual(lockoutKey('::ffff:10.0.0.1'), '10.0.0.1');
  assert.strictEqual(lockoutKey('1.2.3.4'), '1.2.3.4');
});

test('wrong guesses from many addresses together lock the whole site', async () => {
  await new Promise(r => server.close(r));
  await start({ originSecret: 's3cret' });
  const from = ip => ({ 'X-Origin-Secret': 's3cret', 'X-Viewer-Ip': ip });
  for (let i = 0; i < MAX_SITE_FAILURES; i++) {
    await call('/api/login', { method: 'POST', body: { password: 'bad' }, headers: from(`10.0.${i}.1`) });
  }
  assert.strictEqual((await call('/api/login', { method: 'POST', body: { password: PASSWORD }, headers: from('9.9.9.9') })).status, 429);
});
