const { ROUNDS } = require('./store');

const MAX_TEAMS = 200;

// Header words a spreadsheet might use, mapped to the field each column fills.
const HEADER_FIELDS = [
  [/^(team\s*)?(number|num|no\.?|#)$/i, 'number'],
  [/^(team\s*)?name$|^team$/i, 'name'],
  [/^practice\s*(round\s*|match\s*)?1$/i, 'practice1'],
  [/^practice\s*(round\s*|match\s*)?2$/i, 'practice2'],
  // "Round 1", "Match 1", "Robot Game 1" or "Robot Game Round 1".
  [/^(robot\s*game(\s*(round|match))?|round|match)\s*1$/i, 'round1'],
  [/^(robot\s*game(\s*(round|match))?|round|match)\s*2$/i, 'round2'],
  [/^(robot\s*game(\s*(round|match))?|round|match)\s*3$/i, 'round3']
];

const FIELD_LABELS = {
  number: 'Team #', name: 'Team Name', practice1: 'Practice 1', practice2: 'Practice 2',
  round1: 'Round 1', round2: 'Round 2', round3: 'Round 3'
};

// Columns when there is no header row: number, name, then the five scores in order.
const DEFAULT_COLUMNS = ['number', 'name', ...ROUNDS];

// A team number as a spreadsheet may show it: 1234, 1,234 or 1234.0.
const TEAM_NUMBER = /^\d[\d,]*(\.0+)?$/;

function headerField(cell) {
  const hit = HEADER_FIELDS.find(([re]) => re.test(cell.trim()));
  return hit ? hit[1] : null;
}

function cleanNumber(cell) {
  return TEAM_NUMBER.test(cell) ? cell.replace(/,/g, '').replace(/\.0+$/, '') : cell;
}

function parseScore(cell) {
  if (cell === undefined || cell.trim() === '') return { value: null };
  const text = cell.trim();
  const num = Number(text);
  if (!/^\d+(\.\d+)?$/.test(text) || num > 10000) return { error: `"${text}" is not a score` };
  return { value: Math.round(num) };
}

/**
 * Splits pasted text into rows of cells. Cells in "double quotes" may hold the separator,
 * line breaks and "" for a quote mark, which is how Excel and Google Sheets copy them.
 * With no separator, each whole line is one cell.
 */
function splitRows(text, sep) {
  const rows = [];
  let cells = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let rowLine = 1;
  const endRow = () => {
    cells.push(cell);
    rows.push({ cells: cells.map(c => c.trim()), row: rowLine });
    cells = [];
    cell = '';
    rowLine = line;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else {
        if (c === '\n') line++;
        cell += c;
      }
    } else if (c === '"' && cell.trim() === '') {
      quoted = true;
      cell = '';
    } else if (sep && c === sep) {
      cells.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      line++;
      endRow();
    } else {
      cell += c;
    }
  }
  endRow();
  return { rows: rows.filter(r => r.cells.some(c => c !== '')), unclosedQuoteRow: quoted ? rowLine : null };
}

/**
 * Reads rows copied from a spreadsheet (tab-separated; comma-separated also works).
 * Returns the teams it understood, a plain-words error for each row it could not use,
 * and warnings about things it skipped that are worth a look.
 */
function parseTeamsPaste(text) {
  text = String(text || '').replace(/^\uFEFF/, '').replace(/\u00A0/g, ' ');
  const lines = text.split(/\r?\n/).filter(l => l.trim() !== '');
  if (lines.length === 0) return { teams: [], errors: ['Nothing was pasted.'], warnings: [] };

  // Tabs mean a spreadsheet copy. Commas count only if every line has one, so a list of
  // names like "Smith, Jones Robotics" stays whole.
  const sep = text.includes('\t') ? '\t' : lines.every(l => l.includes(',')) ? ',' : null;
  const { rows, unclosedQuoteRow } = splitRows(text, sep);
  if (unclosedQuoteRow) {
    return { teams: [], errors: [`Row ${unclosedQuoteRow}: a quote mark (") is never closed.`], warnings: [] };
  }

  const errors = [];
  const warnings = [];
  let columns = DEFAULT_COLUMNS;
  const firstCells = rows[0].cells;
  const headerColumns = firstCells.map(headerField);
  if (headerColumns.includes('name')) {
    // "Team" next to a "Name" column means the team number.
    if (headerColumns.filter(f => f === 'name').length > 1) {
      firstCells.forEach((cell, i) => { if (/^team$/i.test(cell)) headerColumns[i] = 'number'; });
    }
    for (const field of new Set(headerColumns.filter(Boolean))) {
      if (headerColumns.filter(f => f === field).length > 1) {
        errors.push(`The header row has more than one "${FIELD_LABELS[field]}" column.`);
      }
    }
    firstCells.forEach((cell, i) => {
      if (!headerColumns[i] && cell) warnings.push(`The column "${cell}" was skipped (not a column this page knows).`);
    });
    columns = headerColumns;
    rows.shift();
  } else if (firstCells.length === 1) {
    columns = ['name'];
  } else if (!TEAM_NUMBER.test(firstCells[0])) {
    // First column is not a team number: read it as name, number, then scores.
    columns = ['name', 'number', ...ROUNDS];
  }
  if (errors.length) return { teams: [], errors, warnings };

  const teams = [];
  for (const { cells, row } of rows) {
    const team = { number: '', name: '' };
    ROUNDS.forEach(r => { team[r] = null; });
    const rowErrors = [];
    columns.forEach((field, i) => {
      if (!field || cells[i] === undefined) return;
      if (ROUNDS.includes(field)) {
        const { value, error } = parseScore(cells[i]);
        if (error) rowErrors.push(error);
        else team[field] = value;
      } else {
        team[field] = field === 'number' ? cleanNumber(cells[i]) : cells[i];
      }
    });
    if (!team.name) rowErrors.push('the team name is missing');
    if (rowErrors.length) errors.push(`Row ${row}: ${rowErrors.join(', ')}.`);
    else teams.push(team);
  }

  if (teams.length > MAX_TEAMS) {
    errors.push(`That is ${teams.length} teams; the most allowed is ${MAX_TEAMS}.`);
  }
  if (teams.length === 0 && errors.length === 0) errors.push('No teams were found in the paste.');

  const seen = new Set();
  for (const t of teams) {
    if (t.number && seen.has(t.number)) warnings.push(`Team # ${t.number} appears more than once.`);
    seen.add(t.number);
  }
  return { teams, errors, warnings };
}

module.exports = { parseTeamsPaste, MAX_TEAMS };
