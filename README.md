# FLL Challenge Scoreboard

A super simple scoreboard so teams can see the scores during FIRST LEGO League tournaments.

Live at **https://sycamore-fll.shillington.org** (admin: `/admin`).

## Features

- **Public Scoreboard**: anyone can open the main URL, no password
- **Admin Interface**: `/admin`, unlocked with the admin password; every change is checked on the server
- **Paste from a spreadsheet**: on `/admin`, "Replace All Teams from a Spreadsheet" takes rows copied from Excel or Google Sheets (team number, team name, then optional Practice 1, Practice 2, Round 1–3 scores; a header row is fine), shows a preview, and after a confirm clears every team and loads the pasted list
- **Practice and Official Rounds**: 2 practice rounds and 3 official rounds
- **High Score Tracking**: the highest score from the rounds currently set as visible
- **Auto-Refresh**: the scoreboard updates every 5 seconds
- **Lockout**: 10 wrong passwords from one visitor locks them out for 15 minutes, and 30 from everyone together locks admin changes for everyone (the real admin too) for 15 minutes. Visitors on a shared venue Wi-Fi share one address, so one person guessing can lock the others out.

## How it runs on AWS

| Piece | What it does |
|-------|--------------|
| CloudFront | HTTPS at the custom domain, caches the logos |
| Lambda `fll-scoreboard` | Runs the Express app (`lambda.js`) |
| DynamoDB table `fll-scoreboard` | Teams, scores, visibility, announcement |
| Route53 + ACM | DNS record and certificate for `sycamore-fll.shillington.org` |

Everything is defined in `infra/template.yaml` (CloudFormation, region us-east-1).

### Deploy

Needs the AWS CLI signed in to the account that owns the `shillington.org` hosted zone.

```bash
npm install
ADMIN_PASSWORD=<pin> npm run deploy   # first deploy, or to change the password
npm run deploy                        # later deploys keep the current password
```

To load an old local `teams-data.json` into DynamoDB: `npm run import-data`.

## Run locally

```bash
npm install
npm start                             # in-memory data, admin password "admin" unless ADMIN_PASSWORD is set
TABLE_NAME=fll-scoreboard npm start   # use the real DynamoDB table instead
npm test
```

Then open http://localhost:3000 and http://localhost:3000/admin.

## License

ISC
