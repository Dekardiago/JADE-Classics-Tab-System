# JADE Classics Tab

A multi-format debate tabulation web app designed for **JADE Classics**, where speakers enter as individuals and are re-grouped into format-specific teams every round.

It supports:

- Individual speaker registration
- Judge and room registration
- Multi-format draws
  - British Parliamentary
  - World Schools
  - American Parliamentary
  - Iron Person VP
  - Agalian, editable placeholder
  - Custom formats
- Random team generation by format
- Teammate repeat avoidance across previous rounds where mathematically possible
- Optional same-institution teammate avoidance
- Room allocation
- Chair and panel judge allocation
- Public read-only draw page
- Tokenized judge ballot pages
- Whole-room ballot submission from a judge's own device
- Tokenized personal speaker stat pages
- Draw text copying
- Draw JSON export
- Manual ballot entry
- CSV ballot import from Google Forms / Google Sheets
- Live Google Forms integration through Google Apps Script
- Speaker stats and ranking table
- Speaker stats CSV export
- Discord draw publishing by webhook

## 1. Requirements

Install Node.js 18 or newer.

No npm packages are required. The app uses only built-in Node modules.

## 2. Run locally

```bash
cd jade-classics-tab
npm start
```

Open the admin dashboard:

```text
http://localhost:3000/admin
```

The root URL also opens the admin dashboard:

```text
http://localhost:3000
```

The app stores tournament data in:

```text
data/store.json
```

## 3. New public and private-ish URLs

The app now has separate pages for non-tab users:

| Page | Purpose |
|---|---|
| `/admin` | Full tab dashboard |
| `/draw` | Public read-only latest draw |
| `/ballot/<judge-token>` | Judge-specific room ballot page |
| `/speaker/<speaker-token>` | Speaker-specific stats page |

Go to the **Links** tab in the admin dashboard to copy or export:

- the public draw link
- all speaker stat links
- all judge ballot links

Important: when running locally, links beginning with `localhost` only work on that same computer. For judges and speakers to use their phones or laptops, deploy the app online first.


## 3A. Deploy online for judges and speakers

For public use, deploy the app to a Node.js host and make sure the `data` folder is persistent. The app saves tournament data in `store.json`.

Recommended environment variable for hosted deployment:

```text
DATA_DIR=/var/data
```

Or, if your host lets you mount a persistent disk/volume to the project folder, mount it to the folder that contains `store.json`.

For local development, no environment variables are needed.

## 4. Suggested workflow

1. Add speakers, judges, and rooms.
2. Click **Save**.
3. Review or edit the debate format settings.
4. Go to the **Draw** tab.
5. Select the round format, enter the motion, and generate the round.
6. The app auto-saves the generated draw.
7. Share the `/draw` public page, or send the draw to Discord.
8. Go to **Links** and send judges their ballot URLs.
9. Judges submit the entire room ballot from their own device.
10. Speakers can view their personal stat links.
11. View the **Stats** tab for overall rankings.

## 5. Whole-room judge ballot submission

Each judge receives a URL like:

```text
https://your-domain.com/ballot/abc123token
```

That link only shows rooms assigned to that judge. A judge can:

- choose the assigned room/round
- enter every speaker score
- enter every speaker rank
- add notes per speaker
- record team results
- submit the entire room as one ballot package

The app stores the submission as one ballot batch and also creates individual speaker ballot rows for stats.

## 6. Personal speaker stat pages

Each speaker receives a URL like:

```text
https://your-domain.com/speaker/xyz789token
```

The page shows:

- rounds drawn
- number of ballots received
- average score
- best score
- room history
- side/bench history
- teammates
- submitted ballot scores and ranks

By default, detailed written ballot notes are hidden from speaker pages. This can be changed in `data/store.json` with:

```json
"showBallotFeedbackOnSpeakerPages": true
```

## 7. Format settings

Each format has:

- `teamSize`: number of individuals per team
- `teamsPerDebate`: number of teams in each debate room
- `sideLabels`: the side or bench names shown on the draw
- `speakerPositions`: optional role labels

The default settings are:

| Format | Team size | Teams per debate | Sides |
|---|---:|---:|---|
| British Parliamentary | 2 | 4 | Opening Government, Opening Opposition, Closing Government, Closing Opposition |
| World Schools | 3 | 2 | Proposition, Opposition |
| American Parliamentary | 2 | 2 | Government, Opposition |
| Iron Person VP | 1 | 2 | Proposition, Opposition |
| Agalian | 3 | 2 | Government, Opposition |

If your Agalian or Iron Person VP rules differ, edit them in the **Formats** tab before generating a draw.

## 8. How teammate repeat avoidance works

The draw engine creates teams according to the selected format and checks pairings against previous rounds.

By default, it avoids **all past teammate pairings**, not only the immediately previous round. If the pool is too small and a perfect non-repeat draw is mathematically impossible, it creates the lowest-repeat draw it can and shows a warning.

This is important for JADE Classics because speakers compete individually, but are placed into temporary teams depending on the round format.

## 9. Ballot formatting

### Recommended one-row-per-speaker CSV format

```text
Round,Room,Speaker,Score,Rank,Judge,Side,Result,Notes
1,The Mace Room,Asha Brown,76.5,2,Germaine Barrett,Opening Government,Win,Clear extension
```

Accepted alternatives include:

- Speaker / Speaker Name / Debater / Participant
- Score / Speaker Score / Speaker Points / Points
- Judge / Adjudicator / Chair
- Side / Team Side / Bench
- Result / Team Result / Win/Loss
- Notes / Comments / Feedback

### Room-level Google Form format

The live Google Form endpoint also accepts one submission containing multiple speakers, using repeated numbered fields:

```text
Round
Room
Judge
Speaker 1
Score 1
Rank 1
Notes 1
Speaker 2
Score 2
Rank 2
Notes 2
...
```

This is useful when a judge submits the whole room through Google Forms instead of the built-in `/ballot/<judge-token>` page.

## 10. Google Forms integration

### Simple method: CSV import

Use a Google Form that writes responses to Google Sheets. Export the response sheet as CSV, then paste it into the **Ballots** tab.

Recommended column names:

```text
Round, Room, Speaker, Score, Rank, Judge, Side, Result, Notes
```

### Live method: Google Apps Script

1. Deploy this app somewhere public, for example Render, Railway, Fly.io, or a VPS.
2. Open the Google Sheet that receives your form responses.
3. Go to **Extensions → Apps Script**.
4. Paste the contents of `google-form-apps-script.js`.
5. Replace:

```js
const JADE_TAB_ENDPOINT = 'https://your-domain.com/api/ballots/google-form';
```

with your deployed app URL.

6. Create an installable trigger:
   - Function: `onFormSubmit`
   - Event source: `From spreadsheet`
   - Event type: `On form submit`

## 11. Discord webhook setup

1. In Discord, open the server channel.
2. Channel settings → Integrations → Webhooks.
3. Create a webhook and copy the URL.
4. Paste it into the app’s **Discord** tab.
5. Generate a draw, preview it, then click **Send latest draw**.

Keep the webhook URL private. Anyone with the URL can post to that channel.

## 12. Deployment notes

This version is still intentionally lightweight. It is now much more tournament-ready, but for a high-stakes national tournament, the next upgrades should be:

- proper tab-staff login
- cloud database instead of `data/store.json`
- judge conflict rules
- institution conflict rules for judging
- opponent repeat tracking
- ballot validation per debate format
- team rank/room rank calculations
- break calculations and room brackets
- automatic backups

## 13. Data backup

Before and after each round, copy or download:

```text
data/store.json
```

This is the tournament brain. Treat it like the mace, except less decorative and more catastrophic if lost.

## Supabase / Render free storage setup

This version can store tournament data in Supabase instead of Render's temporary filesystem.

1. Create a Supabase project.
2. Open **SQL Editor** and run the contents of `supabase-schema.sql`.
3. In Supabase, copy your Project URL and your server-side secret/service-role key.
4. In Render > your Web Service > Environment, add:

```text
STORAGE_BACKEND=supabase
SUPABASE_URL=https://YOUR-PROJECT-REF.supabase.co
SUPABASE_SERVICE_ROLE_KEY=YOUR_SECRET_OR_SERVICE_ROLE_KEY
SUPABASE_TABLE=jade_app_state
SUPABASE_STATE_ID=main
```

5. Redeploy the Render service.
6. Open `/admin`, add a test speaker, refresh the page, and confirm the speaker remains.

The service-role key must stay server-side in Render environment variables. Do not paste it into public web pages, frontend JavaScript, Discord, or GitHub.

## Version 0.3 communications and profile update

This release preserves the existing Supabase state and adds fields through migration rather than resetting the database.

### New features
- Edit individual speaker and judge profiles after import.
- Judge email, Discord handle, and Discord user ID fields.
- Bulk or selected emailing of private speaker-stat and judge-ballot links.
- Discord mentions using numeric Discord user IDs (`<@USER_ID>`).
- Saved draw history with View and Delete controls.
- Deleting a draw also removes ballots/batches tied to that draw and removes it from teammate-history calculations.

### Email configuration on Render
Create a free Resend account and add:

```text
RESEND_API_KEY=re_...
EMAIL_FROM=JADE Classics <tab@your-verified-domain.com>
APP_BASE_URL=https://your-render-service.onrender.com
```

For initial testing, Resend may restrict recipients until a sending domain is verified. The service-role Supabase variables remain unchanged.

### Safe upgrade
Do not reset the Supabase table. Push this code to the same GitHub repository and keep these Render variables unchanged:

```text
STORAGE_BACKEND=supabase
SUPABASE_URL=...
SUPABASE_SERVICE_ROLE_KEY=...
SUPABASE_TABLE=jade_app_state
SUPABASE_STATE_ID=main
```

The `migrateState()` function adds missing email/Discord fields to existing speakers and judges without deleting participants, rounds, ballots, or links.
