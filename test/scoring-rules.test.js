const { test } = require('node:test');
const assert = require('node:assert');
const { MISSIONS, scoreSheet } = require('../public/scoring-rules');

const questions = MISSIONS.flatMap(m => m.questions);
const ids = questions.map(q => q.id);

// The workbook's column H, copied formula for formula. F is the workbook's option number,
// which starts at 1, so F = our answer + 1. Kept separate from the rules on purpose.
function workbookTotal(a) {
  const F = {};
  const row = {
    4: 'inspection', 5: 'm01Drone', 6: 'm01Lidar', 7: 'm02Seeds', 8: 'm03Flag', 9: 'm03Rock',
    10: 'm04Leaves', 11: 'm04Katydid', 12: 'm04Bonus', 13: 'm05Root', 14: 'm06Ant', 15: 'm06Fragments',
    16: 'm07Mycelium', 17: 'm07Connections', 18: 'm08Vine', 19: 'm09Platform', 20: 'm09Camera',
    21: 'm09Seed', 22: 'm10Spider', 23: 'm10Snail', 24: 'm11RootCover', 25: 'm12Cane', 26: 'm12Tie',
    27: 'm13Keystone', 28: 'm14Contained', 29: 'm14Touching', 30: 'm15Canopy', 31: 'm15Skylight',
    32: 'm15Hatch', 33: 'm15Dock', 34: 'precisionTokens'
  };
  Object.entries(row).forEach(([r, id]) => { F[r] = a[id] + 1; });
  const H = [
    (F[4] - 1) * 20,
    (F[5] - 1) * 20,
    F[5] > 1 ? (F[6] - 1) * 10 : 0,
    (F[7] - 1) * 10,
    (F[8] - 1) * 20,
    F[8] > 1 ? (F[9] - 1) * 10 : 0,
    F[11] > 1 && F[10] > 1 ? 10 : 0,
    F[10] > 2 && F[11] > 1 ? (F[12] - 1) * 20 : 0,
    (F[13] - 1) * 10,
    F[14] > 1 ? (F[15] - 1) * 10 : 0,
    (F[16] - 1) * 20,
    F[16] > 1 ? (F[17] - 1) * 10 : 0,
    (F[18] - 1) * 30,
    (F[19] - 1) * 10, (F[20] - 1) * 10, (F[21] - 1) * 10,
    (F[22] - 1) * 10, (F[23] - 1) * 10,
    (F[24] - 1) * 20,
    (F[25] - 1) * 20, (F[26] - 1) * 10,
    (F[27] - 1) * 30,
    (F[28] - 1) * 5,
    F[29] > F[28] ? (F[28] - 1) * 5 : (F[29] - 1) * 5,
    (F[30] - 1) * 10, (F[31] - 1) * 10, (F[32] - 1) * 10,
    F[30] > 1 && F[33] === 2 ? 10 : F[31] > 1 && F[33] === 3 ? 10 : F[32] > 1 && F[33] === 4 ? 10 : 0,
    F[34] === 7 || F[34] === 6 ? 50 : F[34] === 5 ? 35 : F[34] === 4 ? 25 : F[34] === 3 ? 15 : F[34] === 2 ? 10 : 0
  ];
  return H.reduce((s, h) => s + h, 0);
}

// Small seeded generator so a failure can be replayed.
function rng(seed) {
  return () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
}

test('the workbook\'s row map covers every question exactly once', () => {
  assert.strictEqual(new Set(ids).size, ids.length);
  assert.strictEqual(ids.length, 31);
});

test('matches the workbook formulas on 2000 random scoresheets', () => {
  const rand = rng(42);
  for (let i = 0; i < 2000; i++) {
    const answers = {};
    questions.forEach(q => { answers[q.id] = Math.floor(rand() * q.options.length); });
    const { total, errors } = scoreSheet(answers);
    assert.deepStrictEqual(errors, []);
    assert.strictEqual(total, workbookTotal(answers), JSON.stringify(answers));
  }
});

test('a perfect run scores 530 and an empty one 0', () => {
  const best = {};
  questions.forEach(q => { best[q.id] = q.options.length - 1; });
  best.m15Dock = 1;
  assert.strictEqual(scoreSheet(best).total, 530);

  const none = {};
  questions.forEach(q => { none[q.id] = 0; });
  assert.strictEqual(scoreSheet(none).total, 0);
});

test('bonuses only count when their mission is done', () => {
  const base = { precisionTokens: 0 };
  assert.strictEqual(scoreSheet({ ...base, m01Lidar: 1 }).total, 0);
  assert.strictEqual(scoreSheet({ ...base, m01Drone: 1, m01Lidar: 1 }).total, 30);
  assert.strictEqual(scoreSheet({ ...base, m06Fragments: 4 }).total, 0);
  assert.strictEqual(scoreSheet({ ...base, m06Ant: 1, m06Fragments: 4 }).total, 40);
  assert.strictEqual(scoreSheet({ ...base, m15Dock: 2 }).total, 0);
  assert.strictEqual(scoreSheet({ ...base, m15Skylight: 1, m15Dock: 2 }).total, 20);
  assert.strictEqual(scoreSheet({ ...base, m14Contained: 2, m14Touching: 4 }).total, 20);
});

test('precision tokens must be answered', () => {
  const r = scoreSheet({ m08Vine: 1 });
  assert.strictEqual(r.total, null);
  assert.match(r.errors[0], /Precision tokens/);
  assert.strictEqual(scoreSheet({ m08Vine: 1, precisionTokens: 6 }).total, 80);
});

test('rejects answers that are not one of the choices', () => {
  for (const bad of [2, -1, 1.5, 'yes', [], [1], false, true, ' ', ' 1', '1e0', '0x1', {}, { toString: 1 }]) {
    const r = scoreSheet({ precisionTokens: 0, m08Vine: bad });
    assert.strictEqual(r.total, null, JSON.stringify(bad));
    assert.strictEqual(r.errors.length, 1);
  }
  // An empty array or `false` must not stand in for the required precision-tokens answer.
  for (const bad of [[], false, ' ']) {
    assert.strictEqual(scoreSheet({ precisionTokens: bad }).total, null, JSON.stringify(bad));
  }
  assert.strictEqual(scoreSheet({ precisionTokens: '3' }).total, 25);
});
