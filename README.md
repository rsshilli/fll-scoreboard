# FLL Challenge Scoreboard

A super simple scoreboard so teams can see the scores during FIRST LEGO League tournaments.

## Features

- **Public Scoreboard**: Display team names and scores for everyone to see
- **Admin Interface**: Separate URL for managing teams and entering scores
- **Practice and Official Rounds**: Support for 2 practice rounds and 3 official rounds
- **High Score Tracking**: Automatically calculates and displays the highest score for each team
- **Auto-Refresh**: Scoreboard updates automatically every 5 seconds
- **Offline**: Runs completely on your local machine - no internet required

## Installation

1. Make sure you have [Node.js](https://nodejs.org/) installed (version 12 or higher)

2. Install dependencies:
```bash
npm install
```

## Usage

1. Start the server:
```bash
npm start
```

2. Open your web browser and navigate to:
   - **Public Scoreboard**: http://localhost:3000
   - **Admin Interface**: http://localhost:3000/admin

3. In the admin interface:
   - Add team names
   - Enter scores for practice rounds and official rounds
   - Scores are automatically saved and displayed on the public scoreboard

4. Project the public scoreboard for teams to see their scores during the tournament!

## Notes

- The server runs on port 3000 by default. You can change this by setting the `PORT` environment variable
- All data is stored in memory and will be lost when the server restarts
- The admin URL (/admin) is separate from the public view to prevent students from accidentally accessing it
- High scores are calculated automatically from all rounds (including practice rounds)

## License

ISC
