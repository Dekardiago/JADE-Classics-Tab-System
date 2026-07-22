
## v0.5 Results & Analytics

The admin **Stats** section is now a full Results & Analytics control centre with:

- speaker scores and ranks shown round-by-round;
- total, mean, median, high, low, range, average rank and population standard deviation;
- effective bye counts that disappear when a scored ballot exists for that round;
- Iron Person ballot indicators where the ballot or format identifies the round as Iron Person;
- institution, format, status, judge, room and round filters;
- sortable speaker standings and score-progression charts;
- round-by-round ballot review;
- judge scoring statistics;
- institution standings;
- CSV export, Excel-compatible multi-sheet workbook export, clipboard export, and a complete printable tournament report.

The **Export PDF** and **Tournament report** controls open the browser print dialog. Choose **Save as PDF** to produce the PDF file. The Excel export is an Excel XML workbook saved with an `.xls` extension and contains standings, one worksheet per round, judge statistics and institution statistics.

# JADE Classics Tab System v0.4

A multi-format debate tabulation system for JADE Classics, where competitors register as individuals and are grouped into temporary format-specific teams for each round.

## New in v0.4

- Password-protected `/admin` dashboard
- Server-side protection for all admin APIs
- Secure, HTTP-only admin session cookies
- Login attempt rate limiting
- Security headers and same-origin mutation checks
- Root URL now redirects to the public draw instead of the admin dashboard
- Public standings page at `/standings`
- Standings remain locked until an administrator deliberately publishes them
- Gmail, Outlook, custom SMTP, and Resend email support
- Test-email tool and email delivery history
- Google Form webhook secret support
- Existing Supabase tournament data is migrated in place rather than reset

## Public and private routes

| Route | Access |
|---|---|
| `/` | Redirects to `/draw` |
| `/draw` | Public, when public draw publishing is enabled |
| `/standings` | Public only after tab publishes standings |
| `/speaker/<token>` | Private-by-link individual speaker portal |
| `/ballot/<token>` | Private-by-link judge ballot portal |
| `/admin/login` | Admin login |
| `/admin` | Authenticated tab administrators only |

The server also protects the underlying admin APIs. Hiding navigation buttons is not the security model; unauthenticated requests to `/api/state`, email, Discord, reset, draw deletion, and other administrative endpoints are rejected.

## Existing Supabase data

This version preserves your existing:

- speakers and their private tokens
- judges and their ballot tokens
- rooms
- rounds and draws
- ballots and ballot batches
- Discord settings
- speaker statistics

The migration only adds missing settings and email-history fields. Do not press **Reset** unless you intend to erase the tournament state.

## Install and run locally

Requirements:

- Node.js 18 or newer
- npm

```bash
npm install
npm start
```

The app starts at:

```text
http://localhost:3000
```

Admin login:

```text
http://localhost:3000/admin/login
```

For local testing, set environment variables before starting. On PowerShell:

```powershell
$env:ADMIN_USERNAME="admin"
$env:ADMIN_PASSWORD="a-long-unique-password"
$env:ADMIN_SESSION_SECRET="a-different-long-random-secret"
npm start
```

Admin access remains locked if `ADMIN_PASSWORD` is blank.

## Render environment variables

Keep your current Supabase variables:

```text
STORAGE_BACKEND=supabase
SUPABASE_URL=https://YOUR-PROJECT-REF.supabase.co
SUPABASE_SERVICE_ROLE_KEY=YOUR_SECRET_OR_SERVICE_ROLE_KEY
SUPABASE_TABLE=jade_app_state
SUPABASE_STATE_ID=main
```

Add the public URL:

```text
APP_BASE_URL=https://jade-classics-tab-system.onrender.com
```

### Admin security

Add:

```text
ADMIN_USERNAME=admin
ADMIN_PASSWORD=replace-with-a-long-unique-password
ADMIN_SESSION_SECRET=replace-with-a-separate-long-random-string
ADMIN_SESSION_HOURS=12
LOGIN_MAX_ATTEMPTS=8
```

Recommended:

- Use at least 16 characters for `ADMIN_PASSWORD`.
- Use a separate random value of 48+ characters for `ADMIN_SESSION_SECRET`.
- Do not reuse your Gmail, Supabase, Render, or Discord password.
- Do not commit either secret to GitHub.

After saving the variables, select **Save, rebuild, and deploy** in Render.

## Gmail email configuration

Gmail requires a Google App Password, not your normal Gmail password.

1. Enable two-step verification on the Google account.
2. Create an App Password for the JADE Classics Tab System.
3. Add these Render variables:

```text
EMAIL_PROVIDER=gmail
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=youraddress@gmail.com
SMTP_PASS=your-16-character-google-app-password
EMAIL_FROM=JADE Classics <youraddress@gmail.com>
EMAIL_REPLY_TO=youraddress@gmail.com
```

Spaces shown in Google's app-password display can be omitted when entering the value in Render.

The Gmail app password is stored only in Render environment variables. It is not written to Supabase and is never sent to the browser.

Use **Email → Send test** before sending links in bulk.

## Outlook email configuration

```text
EMAIL_PROVIDER=outlook
SMTP_HOST=smtp.office365.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=youraddress@outlook.com
SMTP_PASS=your-app-password-or-supported-smtp-password
EMAIL_FROM=JADE Classics <youraddress@outlook.com>
```

Some Microsoft accounts or organisations disable SMTP authentication. In that case, use a supported app password, custom SMTP provider, or Resend.

## Custom SMTP

```text
EMAIL_PROVIDER=smtp
SMTP_HOST=smtp.your-provider.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your-username
SMTP_PASS=your-password
EMAIL_FROM=JADE Classics <your-sender-address>
```

Use `SMTP_SECURE=true` for implicit TLS ports such as 465.

## Resend alternative

```text
EMAIL_PROVIDER=resend
RESEND_API_KEY=re_your_key
EMAIL_FROM=JADE Classics <tab@your-verified-domain.org>
```

Resend normally requires a verified sending domain for production recipients.

## Publishing and locking standings

Standings are locked by default.

To publish them:

1. Sign in at `/admin`.
2. Open **Stats**.
3. Turn on **Make standings publicly viewable**.
4. The setting saves immediately.
5. Share `/standings`.

Turn the switch off to lock the page again. The public endpoint enforces this server-side, so manually typing `/standings` does not bypass the lock.

Speaker-specific pages at `/speaker/<token>` are separate private links and remain available to the person holding the token.

## Admin-session behaviour

- The session is stored in an HTTP-only cookie.
- JavaScript cannot read the cookie.
- The cookie uses `SameSite=Lax` and `Secure` on HTTPS.
- Sessions expire after `ADMIN_SESSION_HOURS`.
- Render restarts may require administrators to sign in again.
- Repeated failed logins are temporarily rate-limited.

Changing `ADMIN_PASSWORD` or `ADMIN_SESSION_SECRET` invalidates or prevents use of old credentials. With the explicit session secret, existing sessions may remain valid until expiry if only the password changes; change both to force a clean cutover.

## Google Form ballot webhook protection

Add this Render variable:

```text
GOOGLE_FORM_SECRET=replace-with-a-long-random-secret
```

Place the same value in:

```javascript
const JADE_FORM_SECRET = 'the-same-secret';
```

inside `google-form-apps-script.js`.

The Apps Script sends the secret in the `X-JADE-Form-Secret` header. Submissions with the wrong secret are rejected.

## Deployment update from GitHub

After replacing your repository files with this version:

```bash
git add .
git commit -m "Add secure admin login, SMTP email and controlled standings"
git push origin main
```

Render should automatically redeploy. Because tournament data is stored in Supabase, a normal code redeploy does not delete the existing tournament state.

## Recommended pre-tournament checks

1. Confirm `/admin` redirects to `/admin/login` when logged out.
2. Confirm the correct password opens `/admin`.
3. Confirm `/api/state` returns `401` while logged out.
4. Add or edit one test speaker and verify the data persists after refresh.
5. Send a test email from the Email tab.
6. Test one speaker private link.
7. Test one judge whole-room ballot link.
8. Verify `/standings` shows a locked message.
9. Publish standings, verify the page opens, then lock it again.
10. Test the Discord webhook.
11. Export a backup before the tournament and after every round.

## Important security notes

- Never place `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET`, `SMTP_PASS`, `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, or `GOOGLE_FORM_SECRET` in browser files or GitHub.
- Judge and speaker tokens act like private links. Send each link only to its intended recipient.
- Anyone possessing a private token can open that private page, so regenerate tokens if a link is leaked.
- The current system supports one administrator credential shared by the authorised tab team. It does not yet provide separate named admin accounts or role-based permissions.

## v0.4.1 standings tie-break fix

Speaker standings now sort tied average scores by **lower average speaker rank first**. For example, an average rank of `1.00` is correctly placed ahead of `2.00`. If the average score and average rank are both tied, the system then compares total points, best score, and finally name for deterministic ordering.


## v0.4.2 email diagnostics

This build surfaces the actual provider error instead of the generic `Email send failed` message. It also removes accidental spaces from Gmail App Passwords and logs safe SMTP diagnostic fields in Render without logging the password.

## v0.4.3 ballot-aware bye status

A speaker is no longer treated as having a bye for a round once the system has a ballot for that speaker in that same round. This supports supplemental arrangements such as placing otherwise-unallocated BP speakers into an iron-person debate.

The reconciliation applies to:

- manual ballot entry
- CSV ballot imports
- judge room-ballot submissions
- Google Form/API ballot submissions
- previously saved ballots already in Supabase

When the new version first reads the existing Supabase state, it automatically removes obsolete bye entries and updates the round's bye warning. A scored supplemental ballot also counts as round participation for future draw-priority calculations and on the speaker's personal participation history, even when the speaker was not in the original generated room allocation.

## v0.4.4 ballot management

The Ballots panel now supports:

- deleting an individual manual/imported ballot record;
- deleting an entire room-ballot submission as one unit;
- identifying likely duplicate submissions using round, room, judge and speaker identity;
- filtering the ballot table to likely duplicates only;
- audit-log entries for ballot and room-submission deletion.

Deleting a ballot recalculates standings and the ballot-aware bye status from the remaining records. Existing Supabase data is preserved during deployment.
