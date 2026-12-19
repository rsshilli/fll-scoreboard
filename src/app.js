const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { ROUNDS } = require('./store');
const { parseTeamsPaste } = require('./paste');
const { scoreSheet } = require('../public/scoring-rules');

const MAX_FAILURES = 10;          // wrong guesses per visitor per window
const MAX_SITE_FAILURES = 30;     // wrong guesses from everyone together per window
const LOCKOUT_SECONDS = 15 * 60;
const SITE_KEY = 'SITE';
const ROOT = path.join(__dirname, '..');

// One visitor per IPv4 address, and per /64 network for IPv6, since one IPv6 user
// can pick a new address from their /64 for every request.
function lockoutKey(ip) {
  ip = String(ip);
  if (!ip.includes(':')) return ip;
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return mapped[1];
  const [head, tail] = ip.split('%')[0].split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return groups.slice(0, 4).map(g => (parseInt(g, 16) || 0).toString(16)).join(':') + '::/64';
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function calculateHighScore(team, visibleRounds) {
  const scores = ROUNDS
    .filter(r => visibleRounds[r] && team[r] !== null && team[r] !== undefined)
    .map(r => team[r]);
  return scores.length > 0 ? Math.max(...scores) : null;
}

function validateScore(score) {
  if (score === null || score === undefined) return null;
  const num = Number(score);
  if (isNaN(num) || num < 0 || num > 10000) return null;
  return Math.round(num);
}

function createApp({ store, adminPassword, originSecret }) {
  if (!adminPassword) throw new Error('adminPassword is required');
  const app = express();
  app.set('trust proxy', false);

  // In AWS, only CloudFront knows the secret; direct hits on the Lambda URL are refused,
  // which is what makes the x-viewer-ip header (set by a CloudFront Function) trustworthy.
  if (originSecret) {
    app.use((req, res, next) => {
      if (!safeEqual(req.get('x-origin-secret') || '', originSecret)) {
        return res.status(403).send('Forbidden');
      }
      next();
    });
  }

  const clientIp = req => (originSecret && req.get('x-viewer-ip')) || req.socket.remoteAddress || 'unknown';
  const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  // Checks the password and counts wrong guesses, per visitor and across the whole site.
  // The site-wide cap is what stops a guesser who keeps changing address; its cost is
  // that a flood of wrong guesses also locks the real admin out until the window ends.
  async function checkPassword(req, res, password) {
    const visitor = lockoutKey(clientIp(req));
    const [mine, everyone] = await Promise.all([store.getFailures(visitor), store.getFailures(SITE_KEY)]);
    if (mine >= MAX_FAILURES || everyone >= MAX_SITE_FAILURES) {
      res.status(429).json({ error: 'Too many wrong passwords. Try again in 15 minutes.' });
      return false;
    }
    if (password && safeEqual(password, adminPassword)) return true;
    await Promise.all([
      store.recordFailure(visitor, LOCKOUT_SECONDS),
      store.recordFailure(SITE_KEY, LOCKOUT_SECONDS)
    ]);
    res.status(401).json({ error: 'Wrong password' });
    return false;
  }

  const requireAdmin = wrap(async (req, res, next) => {
    if (await checkPassword(req, res, req.get('x-admin-password'))) next();
  });

  app.use(express.json());
  app.use(express.static(path.join(ROOT, 'public')));
  app.use('/logos', express.static(path.join(ROOT, 'logos'), { maxAge: '1d' }));
  app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  const withHighScores = async () => {
    const [teams, { visibleRounds }] = await Promise.all([store.listTeams(), store.getSettings()]);
    return teams
      .sort((a, b) => a.id - b.id)
      .map(team => ({ ...team, highScore: calculateHighScore(team, visibleRounds) }));
  };

  app.post('/api/login', wrap(async (req, res) => {
    if (await checkPassword(req, res, req.body && req.body.password)) {
      await store.clearFailures(lockoutKey(clientIp(req)));
      res.json({ ok: true });
    }
  }));

  app.get('/api/teams', wrap(async (req, res) => {
    res.json(await withHighScores());
  }));

  app.post('/api/teams', requireAdmin, wrap(async (req, res) => {
    const { name, number } = req.body;
    if (!name || String(name).trim() === '') {
      return res.status(400).json({ error: 'Team name is required' });
    }
    const team = await store.createTeam({
      name: String(name).trim(),
      number: number ? String(number).trim() : ''
    });
    res.status(201).json({ ...team, highScore: null });
  }));

  // Paste from a spreadsheet. Without `apply` it only previews what it read; with it,
  // every existing team is cleared and the pasted list takes its place.
  app.post('/api/teams/replace', requireAdmin, wrap(async (req, res) => {
    const { teams, errors, warnings } = parseTeamsPaste(req.body && req.body.text);
    if (errors.length) return res.status(400).json({ teams, errors, warnings });
    if (!req.body.apply) return res.json({ teams, errors: [], warnings });
    const saved = await store.replaceTeams(teams);
    res.json({ teams: saved, errors: [], warnings });
  }));

  app.put('/api/teams/:id', requireAdmin, wrap(async (req, res) => {
    const fields = {};
    ROUNDS.forEach(r => {
      if (req.body[r] !== undefined) fields[r] = validateScore(req.body[r]);
    });
    const team = await store.updateTeam(parseInt(req.params.id, 10), fields);
    if (!team) return res.status(404).json({ error: 'Team not found' });
    const { visibleRounds } = await store.getSettings();
    res.json({ ...team, highScore: calculateHighScore(team, visibleRounds) });
  }));

  // Saves a referee's scoresheet from /scoring. The total is worked out here from the
  // answers, with the same rules the page shows, rather than trusting a number sent in.
  app.post('/api/teams/:id/scoresheet', requireAdmin, wrap(async (req, res) => {
    const { round, answers, expected } = req.body || {};
    if (!ROUNDS.includes(round)) return res.status(400).json({ error: 'Choose a round' });
    const { total, errors } = scoreSheet(answers);
    if (errors.length) return res.status(400).json({ error: errors.join('; '), errors });
    const id = parseInt(req.params.id, 10);
    // The page sends the score it saw for this round, so a referee doesn't silently replace
    // a score someone else saved after the page loaded. (An empty update just reads the team.)
    if (expected !== undefined) {
      const current = await store.updateTeam(id, {});
      if (!current) return res.status(404).json({ error: 'Team not found' });
      const stored = current[round] ?? null;
      if (stored !== expected) {
        return res.status(409).json({ error: `${current.name} now has ${stored ?? 'no score'} for this round — someone else saved it.`, team: current });
      }
    }
    const team = await store.updateTeam(id, { [round]: total });
    if (!team) return res.status(404).json({ error: 'Team not found' });
    const { visibleRounds } = await store.getSettings();
    res.json({ ...team, highScore: calculateHighScore(team, visibleRounds), score: total });
  }));

  app.patch('/api/teams/:id/info', requireAdmin, wrap(async (req, res) => {
    const { name, number } = req.body;
    const fields = {};
    if (name !== undefined) {
      if (!name || String(name).trim() === '') {
        return res.status(400).json({ error: 'Team name cannot be empty' });
      }
      fields.name = String(name).trim();
    }
    if (number !== undefined) fields.number = number ? String(number).trim() : '';
    const team = await store.updateTeam(parseInt(req.params.id, 10), fields);
    if (!team) return res.status(404).json({ error: 'Team not found' });
    res.json(team);
  }));

  app.delete('/api/teams/:id', requireAdmin, wrap(async (req, res) => {
    const deleted = await store.deleteTeam(parseInt(req.params.id, 10));
    if (!deleted) return res.status(404).json({ error: 'Team not found' });
    res.status(204).send();
  }));

  app.get('/api/visibility', wrap(async (req, res) => {
    res.json((await store.getSettings()).visibleRounds);
  }));

  app.put('/api/visibility', requireAdmin, wrap(async (req, res) => {
    const visibleRounds = {};
    ROUNDS.forEach(r => {
      if (req.body[r] !== undefined) visibleRounds[r] = Boolean(req.body[r]);
    });
    res.json((await store.updateSettings({ visibleRounds })).visibleRounds);
  }));

  app.get('/api/announcement', wrap(async (req, res) => {
    res.json({ announcement: (await store.getSettings()).announcement });
  }));

  app.put('/api/announcement', requireAdmin, wrap(async (req, res) => {
    const { announcement } = req.body;
    const settings = announcement !== undefined
      ? await store.updateSettings({ announcement: String(announcement).trim() })
      : await store.getSettings();
    res.json({ announcement: settings.announcement });
  }));

  app.get('/admin', (req, res) => {
    res.sendFile(path.join(ROOT, 'public', 'admin.html'));
  });

  app.get('/scoring', (req, res) => {
    res.sendFile(path.join(ROOT, 'public', 'scoring.html'));
  });

  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  });

  return app;
}

module.exports = { createApp, calculateHighScore, lockoutKey, MAX_FAILURES, MAX_SITE_FAILURES };
