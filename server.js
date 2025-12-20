const express = require('express');
const path = require('path');
const fs = require('fs');
const app = express();
const PORT = process.env.PORT || 3000;

// Path to data file
const DATA_FILE = path.join(__dirname, 'teams-data.json');

// Middleware
app.use(express.json());
app.use(express.static('public'));
app.use('/logos', express.static('logos'));

// In-memory data storage
let teams = [];
let nextTeamId = 1;
let visibleRounds = {
  practice1: true,
  practice2: true,
  round1: true,
  round2: true,
  round3: true
};
let announcement = 'Auto-refreshing every 5 seconds';

// Load data from file
function loadData() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const data = fs.readFileSync(DATA_FILE, 'utf8');
      const parsed = JSON.parse(data);
      teams = parsed.teams || [];
      nextTeamId = parsed.nextTeamId || 1;
      visibleRounds = parsed.visibleRounds || {
        practice1: true,
        practice2: true,
        round1: true,
        round2: true,
        round3: true
      };
      console.log(`Loaded ${teams.length} teams from file`);
    }
  } catch (error) {
    console.error('Error loading data:', error);
  }
}

// Save data to file
function saveData() {
  try {
    const data = {
      teams,
      nextTeamId,
      visibleRounds
    };
    fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), 'utf8');
  } catch (error) {
    console.error('Error saving data:', error);
  }
}

// Load data on startup
loadData();

// Helper function to calculate high score from visible rounds only
function calculateHighScore(team) {
  const scores = [];
  if (visibleRounds.practice1 && team.practice1 !== null) scores.push(team.practice1);
  if (visibleRounds.practice2 && team.practice2 !== null) scores.push(team.practice2);
  if (visibleRounds.round1 && team.round1 !== null) scores.push(team.round1);
  if (visibleRounds.round2 && team.round2 !== null) scores.push(team.round2);
  if (visibleRounds.round3 && team.round3 !== null) scores.push(team.round3);
  return scores.length > 0 ? Math.max(...scores) : null;
}

// API Endpoints

// Get all teams (for public scoreboard)
app.get('/api/teams', (req, res) => {
  // Recalculate high scores based on current visibility settings
  const teamsWithRecalculatedScores = teams.map(team => ({
    ...team,
    highScore: calculateHighScore(team)
  }));
  res.json(teamsWithRecalculatedScores);
});

// Add a new team (admin only)
app.post('/api/teams', (req, res) => {
  const { name, number } = req.body;
  if (!name || name.trim() === '') {
    return res.status(400).json({ error: 'Team name is required' });
  }
  
  const team = {
    id: nextTeamId++,
    number: number ? number.trim() : '',
    name: name.trim(),
    practice1: null,
    practice2: null,
    round1: null,
    round2: null,
    round3: null,
    highScore: null
  };
  
  teams.push(team);
  saveData();
  res.status(201).json(team);
});

// Update team scores (admin only)
app.put('/api/teams/:id', (req, res) => {
  const teamId = parseInt(req.params.id);
  const team = teams.find(t => t.id === teamId);
  
  if (!team) {
    return res.status(404).json({ error: 'Team not found' });
  }
  
  const { practice1, practice2, round1, round2, round3 } = req.body;
  
  // Validate scores are numbers within reasonable range
  const validateScore = (score) => {
    if (score === null || score === undefined) return null;
    const num = Number(score);
    if (isNaN(num)) return null;
    if (num < 0 || num > 10000) return null;
    return Math.round(num);
  };
  
  // Update scores if provided
  if (practice1 !== undefined) team.practice1 = validateScore(practice1);
  if (practice2 !== undefined) team.practice2 = validateScore(practice2);
  if (round1 !== undefined) team.round1 = validateScore(round1);
  if (round2 !== undefined) team.round2 = validateScore(round2);
  if (round3 !== undefined) team.round3 = validateScore(round3);
  
  // Calculate high score based on visible rounds only
  team.highScore = calculateHighScore(team);

  saveData();
  res.json(team);
});

// Update team info (name and number) - admin only
app.patch('/api/teams/:id/info', (req, res) => {
  const teamId = parseInt(req.params.id);
  const team = teams.find(t => t.id === teamId);

  if (!team) {
    return res.status(404).json({ error: 'Team not found' });
  }

  const { name, number } = req.body;

  if (name !== undefined) {
    if (!name || name.trim() === '') {
      return res.status(400).json({ error: 'Team name cannot be empty' });
    }
    team.name = name.trim();
  }

  if (number !== undefined) {
    team.number = number ? number.trim() : '';
  }

  saveData();
  res.json(team);
});

// Delete a team (admin only)
app.delete('/api/teams/:id', (req, res) => {
  const teamId = parseInt(req.params.id);
  const index = teams.findIndex(t => t.id === teamId);
  
  if (index === -1) {
    return res.status(404).json({ error: 'Team not found' });
  }
  
  teams.splice(index, 1);
  saveData();
  res.status(204).send();
});

// Get visibility settings
app.get('/api/visibility', (req, res) => {
  res.json(visibleRounds);
});

// Update visibility settings (admin only)
app.put('/api/visibility', (req, res) => {
  const { practice1, practice2, round1, round2, round3 } = req.body;

  if (practice1 !== undefined) visibleRounds.practice1 = Boolean(practice1);
  if (practice2 !== undefined) visibleRounds.practice2 = Boolean(practice2);
  if (round1 !== undefined) visibleRounds.round1 = Boolean(round1);
  if (round2 !== undefined) visibleRounds.round2 = Boolean(round2);
  if (round3 !== undefined) visibleRounds.round3 = Boolean(round3);

  // Recalculate high scores for all teams based on new visibility
  teams.forEach(team => {
    team.highScore = calculateHighScore(team);
  });

  saveData();
  res.json(visibleRounds);
});

// Get announcement
app.get('/api/announcement', (req, res) => {
  res.json({ announcement });
});

// Update announcement (admin only)
app.put('/api/announcement', (req, res) => {
  const { announcement: newAnnouncement } = req.body;

  if (newAnnouncement !== undefined) {
    announcement = newAnnouncement.trim();
    saveData();
  }

  res.json({ announcement });
});

// Serve admin page
app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// Start server
app.listen(PORT, () => {
  console.log(`FLL Scoreboard running on http://localhost:${PORT}`);
  console.log(`Public scoreboard: http://localhost:${PORT}`);
  console.log(`Admin interface: http://localhost:${PORT}/admin`);
});
