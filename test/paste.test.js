const { test } = require('node:test');
const assert = require('node:assert');
const { parseTeamsPaste } = require('../src/paste');

test('reads number and name columns copied from a spreadsheet', () => {
  const { teams, errors } = parseTeamsPaste('1234\tRobo Raptors\r\n5678\tBrick Builders\r\n');
  assert.deepStrictEqual(errors, []);
  assert.deepStrictEqual(teams.map(t => [t.number, t.name, t.round1]), [
    ['1234', 'Robo Raptors', null],
    ['5678', 'Brick Builders', null]
  ]);
});

test('skips a header row and maps columns by their header names', () => {
  const text = 'Team Name\tTeam #\tRound 1\tPractice 1\nBots\t42\t250\t300\nGears\t7\t\t';
  const { teams, errors } = parseTeamsPaste(text);
  assert.deepStrictEqual(errors, []);
  assert.deepStrictEqual(teams[0], {
    number: '42', name: 'Bots', practice1: 300, practice2: null, round1: 250, round2: null, round3: null
  });
  assert.strictEqual(teams[1].round1, null, 'an empty score cell stays empty');
});

test('without a header, scores follow the name in round order', () => {
  const { teams } = parseTeamsPaste('42\tBots\t100\t110\t120\t130\t140');
  assert.deepStrictEqual(
    [teams[0].practice1, teams[0].practice2, teams[0].round1, teams[0].round2, teams[0].round3],
    [100, 110, 120, 130, 140]
  );
});

test('a single column is read as team names, blank lines ignored', () => {
  const { teams, errors } = parseTeamsPaste('Bots\n\nGears\n');
  assert.deepStrictEqual(errors, []);
  assert.deepStrictEqual(teams.map(t => [t.number, t.name]), [['', 'Bots'], ['', 'Gears']]);
});

test('comma-separated text works when there are no tabs', () => {
  const { teams } = parseTeamsPaste('42,Bots\n7,Gears');
  assert.deepStrictEqual(teams.map(t => t.name), ['Bots', 'Gears']);
});

test('bad rows are reported by row number and nothing is half-accepted', () => {
  const { errors } = parseTeamsPaste('42\tBots\tlots\n7\t\n8\tFine');
  assert.deepStrictEqual(errors, [
    'Row 1: "lots" is not a score.',
    'Row 2: the team name is missing.'
  ]);
});

test('an empty paste is an error, not an empty team list', () => {
  assert.deepStrictEqual(parseTeamsPaste('  \n ').errors, ['Nothing was pasted.']);
});

test('more than 200 teams is refused', () => {
  const text = Array.from({ length: 201 }, (_, i) => `${i}\tTeam ${i}`).join('\n');
  assert.match(parseTeamsPaste(text).errors[0], /201 teams/);
});

test('a "Team" header beside a "Name" header is the team number', () => {
  const { teams, errors } = parseTeamsPaste('Team\tName\tRound 1\r\n1234\tRobo\t250');
  assert.deepStrictEqual(errors, []);
  assert.strictEqual(teams[0].number, '1234');
  assert.strictEqual(teams[0].name, 'Robo');
  assert.strictEqual(teams[0].round1, 250);
});

test('team numbers shown as 12,345 or 1234.0 stay in the number column', () => {
  const { teams } = parseTeamsPaste('12,345\tRobo Rangers\t250\n1234.0\tGears\t100');
  assert.deepStrictEqual(teams.map(t => [t.number, t.name, t.practice1]), [['12345', 'Robo Rangers', 250], ['1234', 'Gears', 100]]);
});

test('a list of names keeps names that contain a comma', () => {
  const { teams } = parseTeamsPaste('Alpha\nSmith, Jones Robotics\nGamma');
  assert.deepStrictEqual(teams.map(t => t.name), ['Alpha', 'Smith, Jones Robotics', 'Gamma']);
});

test('quoted cells from Excel keep line breaks and quote marks', () => {
  const { teams, errors } = parseTeamsPaste('1234\t"Robo\nKids"\t250\n55\t"The ""Max"" Team"\t10');
  assert.deepStrictEqual(errors, []);
  assert.deepStrictEqual(teams.map(t => t.name), ['Robo\nKids', 'The "Max" Team']);
  assert.strictEqual(teams[0].practice1, 250);
});

test('odd score text is refused; unknown columns and repeated numbers are warned about', () => {
  assert.match(parseTeamsPaste('1\tA\t0x10').errors[0], /"0x10" is not a score/);
  assert.match(parseTeamsPaste('1\tA\t1e3').errors[0], /"1e3" is not a score/);
  const { teams, warnings } = parseTeamsPaste('Team #\tTeam Name\tCoach\tRobot Game 1\n7\tA\tSam\t50\n7\tB\tKim\t60');
  assert.deepStrictEqual(teams.map(t => t.round1), [50, 60]);
  assert.ok(warnings.some(w => /"Coach" was skipped/.test(w)));
  assert.ok(warnings.some(w => /Team # 7 appears more than once/.test(w)));
});
