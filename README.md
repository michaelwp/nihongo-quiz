# Japanese Study App

A study app for English → hiragana/katakana vocabulary: admins keep a shared word list, and anyone can drill it in a timed quiz — typing the answer or as flash cards. Built with React + Vite, an Express API, MongoDB, and [Better Auth](https://www.better-auth.com/) for accounts.

## Who can do what

| | Guest (signed out) | Member | Admin |
| --- | --- | --- | --- |
| Play the quiz | ✓ (every word, default timers) | ✓ | ✓ |
| Choose their own quiz words (Words page) | | ✓ | ✓ |
| Personal settings (theme, timers, answer mode, words per page) — saved to the account | | ✓ | ✓ |
| Passkeys, change password | | ✓ | ✓ |
| Add, edit, delete, import and export words | | | ✓ |
| Manage users (edit, reset password, disable/enable, delete, make admin/member, unlock) | | | ✓ |
| View the audit trail | | | ✓ |

Admins are users too: their quiz words and settings are their own, like everyone else's. Guests can still switch the answer mode and light/dark for their visit; it just isn't saved to an account.

## Features

### Accounts

- **Sign up with email and password.** Rules (shared by the form and the server):
  - Email: a valid address (`name@example.com`), at most 254 characters, one account per email (case-insensitive — enforced by the database too, so two sign-ups at the same moment can't both get the same address).
  - Password: 8–128 characters, at least one letter and one number, and not the same as the email. The form shows a live checklist.
- **Email confirmation is required.** Signing up emails a confirmation link (valid for 1 hour); the account can't sign in until it's clicked. Clicking it signs you in. Signing in unconfirmed sends a fresh link, and there's a *Resend the link* button.
- **Passkeys** — after signing in, add one under *Settings › Passkeys* (Touch ID, Face ID, Windows Hello, a phone or security key), then use *Sign in with a passkey*.
- **Change password** — under *Settings*. Signs out your other devices.
- **Sessions last 1 day** — a sign-in expires exactly 24 hours after it starts, however active you are (refreshing is off), and then you sign in again. An open page switches to the signed-out view by itself when that time comes. Sessions from before this limit were cut to 24 hours from their sign-in.
- **Forgot password** — *Forgot your password?* on the sign-in screen emails a reset link (valid for 1 hour, works once) that opens a *Choose a new password* page. The reply is the same whether or not the email has an account, and takes the same time (the email is sent in the background), so it never reveals who is registered. Repeat requests for one address within a minute get the same reply but send nothing, so nobody can flood an inbox. Resetting signs the account out everywhere and clears any sign-in lock.
- **Account lockout** — every 3 wrong passwords in a row lock the email address, each lock longer than the last: 3 minutes, then 6, then 9, and so on. While locked, even the right password is refused. A successful sign-in (password or passkey) or a password reset clears the count and the lock history. Unknown emails are counted the same way, so a lock doesn't reveal whether an account exists. Admins see locks under *Admin › Users* and can **Unlock** an account. Passkey sign-in still works while locked — the lock stops password guessing, and a passkey proves you hold the device.
- **Brute-force protection** — sign-in and sign-up are rate-limited per client IP by Better Auth (e.g. 3 sign-in attempts per 10 seconds).
- **Signed out from elsewhere** — if your session ends on the server (an admin disabled the account, your password was reset, your email was changed, the day ran out), the open app goes back to the signed-out view on your next action instead of failing quietly.

### Saving

There's no Save button for your own choices — Quiz/Skip ticks, page size, theme, answer mode and the like save automatically:

- A quick run of clicks is grouped into one save, which keeps you well under the API's write limit.
- If a save can't get through (offline, rate-limited, server error) it's kept and retried with growing waits until it does; a newer change simply replaces it. A save the server rejects outright isn't retried.
- Signing out first sends any change that's still waiting, and saves never cross from one account to another (e.g. signing out and someone else signing in on the same browser).
- Admins' word-list saves work the same way: while one can't get through, the page says "retrying…", and it goes through by itself once the server is reachable.

### API rate limits

The app's own API is rate-limited per client IP too (`server/rateLimits.ts`). Going over a limit returns HTTP 429 with a message and a `Retry-After` header; standard `RateLimit` headers show the remaining budget.

| What | Limit |
| --- | --- |
| Any app API request | 300 per minute |
| Saves (word list, settings, events) | 60 per minute |
| Finished-quiz events (open to guests) | 30 per 10 minutes |

`/api/auth/*` (Better Auth's own limits apply) and `/api/health` aren't counted. Counters are kept in memory, so they reset on restart and each server process counts separately. Behind a reverse proxy, set `TRUST_PROXY` so each visitor is counted by their own IP.

### First admin account

On first start the server creates the account named by `INITIAL_ADMIN_EMAIL` / `INITIAL_ADMIN_PASSWORD` in `.env`:

1. A confirmation link is emailed to that address — the account can't sign in until it's clicked.
2. After confirming, the app shows only *Choose a new password*; the server refuses everything else (403) until the temporary password is replaced with a different one.

Other admins: list their emails in `ADMIN_EMAILS` (they become admins once their email is confirmed), or promote members under *Admin › Users*. An unconfirmed account never gets admin rights, so nobody can claim an admin's address without access to that inbox.

### Words

One page for the shared word list. Every word starts in everyone's quiz; each signed-in user (admins included) chooses which words *they* are quizzed on, and admins also edit the words themselves.

**For everyone**

- **Quiz** checkbox per word — unticking **disables** the word for you until you tick it again. **Skip** — a temporary break that keeps the Quiz setting. Nothing here changes anyone else's quiz.
- **Search** by English, hiragana or katakana — hiragana and katakana find each other (searching `ねこ` finds `ネコ`), and half-width katakana works too.
- **Filter** — All / In my quiz / Disabled / Skipped.
- **Bulk actions** — tick words, or use "Select all" (every word matching the search/filter, on all pages) or "Select this page" (just the words on the current page; selections on other pages are kept), then **+ My quiz**, **Disable**, **Skip** or **Un-skip** them (admins can also **Delete** them). Next to the select options, **"N skipped"** shows how many of the words you've skipped (across the whole list).
- The header shows how many words are in your quiz. Words without a reading yet can't be quizzed, so their checkboxes are off.
- **The list scrolls in its own box** (sized to fit the screen), so scrolling it never moves the page. **Show [10 / 25 / 50 / 100] per page** under the list sets the page size (default 25) — it's saved to your account, and changing it keeps you on the page with the word you were looking at. Page controls: **« First**, **‹ Previous**, a **page number box** (type a number and press Enter to jump; Escape cancels; out-of-range numbers go to the nearest page), **Next ›** and **Last »**. Searching or filtering goes back to page 1.

Choices are saved to your account (the audit trail records which words were disabled, re-enabled, skipped or un-skipped).

**Admins only**

- **Add / edit form** beside the list (top-aligned, on the left; stacked above the list on narrow screens) — **English** (one or more meanings, separated by `;`, e.g. `front; before`) and **Hiragana / Katakana** (readings, separated by `;`, any mix, e.g. `ねこ; ネコ`), then **Add word**. Both are required. The quiz shows all the English meanings as the prompt. Each English meaning can belong to only one word (case-insensitive). A new word goes into everyone's quiz, and the list jumps to the last page to show it.
- **Edit** on any word loads it into the form (**Save changes** or **Cancel**); **Delete** on every word, plus **Delete** for selected words. Deleting asks first, since it removes the word for everyone. If another admin deletes a word while you're editing it, *Save changes* says so and keeps what you typed — *Add word* adds it back.
- The server enforces the one-meaning-one-word rule as well, so a save can never store two words sharing an English meaning.
- **Export JSON / Import JSON** (under the form) — see [File format](#file-format). Importing replaces the whole shared list, so it first shows what will change (new / changed / deleted words) and asks to confirm; a file with no usable words is rejected.

#### File format

A JSON list, one entry per word:

```json
[
  { "english": ["cat", "kitty"], "japanese": ["ねこ", "ネコ"], "disabled": 0, "skipped": 0 },
  { "english": ["front", "before"], "japanese": ["まえ"], "disabled": 1, "skipped": 0 }
]
```

- `english` — the English meanings; `japanese` — the accepted hiragana/katakana readings.
- `disabled` / `skipped` — `1` or `0`: **the exporting/importing admin's own** quiz choices (an admin is a user like any other). Export writes yours; import sets yours. Other users' choices are never touched.
- Words carry no ids in the file. On import each word is matched to the existing word that shares one of its English meanings, and keeps that word's id — so every user's quiz choices stay attached across export → edit → import. Words with no match are added as new.
- Older exports still import (a single `english` string, `kana` / `hiragana` / `katakana` lists, the old `inTypingQuiz` / `skip` flags).
- **Two admins editing at once** can't overwrite each other: every save carries the list's version number, and a save based on an outdated version is refused. The admin then sees the latest list and a message to redo their change.

### Admin (Users and Audit trail)

- **Users** — every account with its role and status (*Disabled*, *Email not confirmed*, *You*). For each account:
  - **Edit** — name and email, inline. A new email must pass the email rules and not belong to another account; the user is signed out everywhere and has to confirm the new address (a link is sent when they next sign in).
  - **Reset password** — emails the user a password reset link (at most one per minute). Admins never see or set anyone's password.
  - **Make admin / Make member**.
  - **Disable / Enable** — a disabled user is signed out immediately and can't sign in (password or passkey) until enabled; they're told the account has been disabled.
  - **Delete** — permanently removes the account with its passkeys, sessions, settings and sign-in lock state (asks first).
  - Locked accounts show when the lock ends, with an **Unlock** button; accounts with recent wrong passwords show how many.
  - Safeguards: you can't make yourself a member, or disable or delete yourself, or change your own email here; accounts listed in `ADMIN_EMAILS` / `INITIAL_ADMIN_EMAIL` can't be demoted, disabled, deleted or have their email changed from the page (change the config instead), and an existing account can't be given one of those addresses (confirming it would make the account an admin). Better Auth's "impersonate a user" feature is switched off. Non-admins are refused on every admin endpoint before anything else is checked. Every action is in the audit trail.
- **Audit trail** — every sign-up, email confirmation, sign-in (password or passkey, including failed attempts), sign-out, password change, passkey added/removed, role change, word list edit (which words were added, removed or changed), settings change (each field's old → new value) and finished quiz (score, difficulty, mode — guests too). Each row has who, when and the client IP. Filter by action type or email; *Load older entries* pages back. The trail is kept in log files on the server, not in the database: `logs/audit/audit-YYYY-MM-DD.jsonl` (one file per UTC day, one JSON entry per line; set `AUDIT_LOG_DIR` to move it; `make audit-tail` follows today's file). Recording is fire-and-forget: it never slows down or fails the action being recorded. Entries are kept for about 3 months (90 days) — older day files are deleted automatically. (An `audit_log` collection left over from earlier versions is moved into the files on start, then dropped.)

### Typing kana without switching keyboards

A web page can't switch your device's keyboard, so the kana text boxes — the admin's **Hiragana / Katakana** field and the quiz's **answer** box — convert romaji as you type instead (using [WanaKana](https://wanakana.com)):

- `neko` → ねこ, and capitals give katakana: `NEKO` → ネコ. Semicolons stay semicolons, for lists.
- Kana typed with a Japanese keyboard passes through unchanged.
- Like a Japanese keyboard, `nn` makes ん, so before a vowel or another n type `nn` (`minnna` → みんな, or `min'na`). A lone trailing `n` becomes ん when you leave the box or submit (`hon` → ほん).
- English boxes are marked as English and kana boxes as Japanese, which helps some phone keyboards pick the right language.

### Quiz

Shows an English word and asks for its hiragana/katakana reading, in a random order. Signed in, it uses the words in your quiz (see [Words](#words)); as a guest, every word that has a reading. On the setup screen, pick an answer mode (saved to your account) and a difficulty.

**Answer modes**

- **Type the answer** — type any one of the word's readings (matching is exact after trimming spaces and Unicode NFC normalization). When a word's time runs out, whatever is typed is submitted automatically.
- **Flash cards** — nothing to type. Recall the reading, press *Show answer* (the word's timer stops), then mark yourself *Got it* or *Missed it*. *Got it*, or a miss on Easy, goes straight to the next card. Running out of time before pressing *Show answer* counts as a miss.

| Difficulty | Time per word (default) | Typed attempts per word | On a miss or timeout |
| --- | --- | --- | --- |
| Easy | 25 s | 3 | Reveal the answer and move on |
| Intermediate | 20 s | 3 | Restart the whole quiz |
| Hard | 20 s | 1 | Restart the whole quiz |

Flash cards have no attempts — each card is marked once — so in that mode Intermediate and Hard differ only in their timers.

- After a typed answer, a timeout, or a missed card that restarts the quiz, the correct readings are shown, and the quiz moves on by itself after 5 seconds (or press Enter / click to continue now).
- **Overall timer** — the whole session also has a budget of 5 seconds × the number of words, shown as `hh:mm:ss`. When it runs out the quiz ends; the word in progress is graded and the rest are listed as "Not reached".
- **Controls** — *Skip for later*, *Restart quiz*, *Pause* (freezes both timers; resuming moves the paused word to the end), and *Stop quiz*.
- **End screen** — your score, a "Words to review" list, and buttons to proceed to the next difficulty, restart the level, or go back to setup.

### Settings (per account)

- **Appearance** — System (default), Light or Dark. The ☀/☾ button in the tab bar flips it in one click.
- **Quiz timers** — seconds per word for each difficulty, the overall time per word, and the auto-advance delay (whole numbers, 1–600 s). *Save settings* applies them; *Reset to defaults* restores the values above.
- **Words per page** for the Words page is set right under its list, and saved to your account too.
- **Account**, **Passkeys** and **Change password** — see [Accounts](#accounts).

Every page ends with a small footer: **MWP © \<current year\>**.

## Getting started (local development)

Needs **Node.js 24** and **MongoDB** (e.g. `brew install mongodb-community`, then `make db-start`).

```bash
make setup   # npm ci + creates .env with a random BETTER_AUTH_SECRET
# edit .env: set INITIAL_ADMIN_EMAIL, INITIAL_ADMIN_PASSWORD (and ADMIN_EMAILS if you like)
make dev     # API on :3001 + web app on http://localhost:5173
```

Without `SMTP_URL`, emails aren't sent — the confirmation link is printed in the `make dev` output (`[mail] Confirmation link: …`). Open it in the browser to confirm.

Run `make help` for every command.

## Running in containers

Both setups run three containers: the app (API + built web app on one port), MongoDB, and **Mailpit**, a test inbox that catches every outgoing email so you can click confirmation links without a real mail server.

| | Docker / OrbStack | Apple `container` (macOS 26+) |
| --- | --- | --- |
| Start | `make docker-up` | `make container-system` (once per boot), then `make container-up` |
| App | http://localhost:8080 | http://localhost:8080 |
| Emails (Mailpit) | http://localhost:8025 | http://localhost:8025 |
| Logs | `make docker-logs` | `make container-logs` |
| Audit log file (today) | `make docker-audit` | `make container-audit` |
| Stop (keeps data) | `make docker-down` | `make container-down` |
| Delete everything incl. database and audit logs | `make docker-clean` | `make container-clean` |

Change the ports with `make docker-up APP_PORT=9000 MAIL_PORT=9025`. To send real email from the containers, set `DOCKER_SMTP_URL` (e.g. `DOCKER_SMTP_URL=smtps://user:app-password@smtp.gmail.com:465 make docker-up`).

The containers use the secrets in `.env` but override `MONGODB_URI`, `APP_URL`, `SMTP_URL` and `NODE_ENV`. The database is separate from your local development one, so the first admin is seeded again (and its confirmation link lands in Mailpit). On first start, an existing `data/vocabulary.json` is imported as the word list.

Apple `container` has no compose, so the Makefile creates a network and volumes (database, audit logs) and connects the app to MongoDB and Mailpit by looking up their IP addresses (no admin rights or DNS setup needed). If MongoDB or Mailpit restart, run `make container-up` again to reconnect the app.

### Deploying for real

- Serve it over **HTTPS** and set `APP_URL` to that address — passkeys and secure cookies require it (plain `http://` only works on `localhost`).
- Set `SMTP_URL` to a real mail provider; the server refuses to start in production without it.
- Behind a reverse proxy, set `TRUST_PROXY` to the proxy's address (or the number of proxies in front, e.g. `1`) so rate limiting sees real client IPs.

## Configuration (`.env`)

| Variable | Purpose |
| --- | --- |
| `MONGODB_URI` | MongoDB connection string; the database name is the path. |
| `BETTER_AUTH_SECRET` | Signs sessions — at least 32 random characters (`openssl rand -base64 32`). |
| `APP_URL` | The address people open. Sessions and passkeys are tied to it. |
| `INITIAL_ADMIN_EMAIL`, `INITIAL_ADMIN_PASSWORD`, `INITIAL_ADMIN_NAME` | The first admin, created on first start. |
| `ADMIN_EMAILS` | Comma-separated emails that become admins once confirmed. |
| `SMTP_URL`, `MAIL_FROM` | Outgoing email. Empty in development = print links to the log. |
| `PORT` | API port (default 3001). |
| `TRUST_PROXY` | Which proxy hops to trust for client IPs: `loopback` (default), a proxy address such as `10.0.0.5`, or a number of proxies such as `1`. |

`.env` is git-ignored; `.env.example` documents every variable.

## Data

MongoDB collections:

- `words` — one record per word: `_id` is the word's id, plus `english`, `kana`, and a `position` that keeps the list's order.
- `word_list_meta` — one document (`_id: "words"`) with the list's `version` number, bumped on every save so two admins can't overwrite each other. (Older installs kept every word in an array in a single `word_lists` document; on start the server moves them into `words` and deletes that document.)
- `user_settings` — one document per account (theme, timers, answer mode, words per page, and `disabledWordIds` / `skippedWordIds` — their own quiz words).
- `legacy_word_prefs` — temporary: quiz choices from before they were personal (shared per-word flags), kept until an admin account takes them over as its own on its next visit, then deleted.
- `login_lockouts` — wrong-password counts and locks per email (forgotten after 30 days without failures).
- `password_reset_requests` — when each address last asked for a reset link, for the one-per-minute limit (auto-deleted after an hour).
- `user`, `session`, `account`, `passkey`, `verification` — managed by Better Auth (plus a unique index on `user.email`, added at startup).

The audit trail is not in MongoDB: it's in `logs/audit/` (or `AUDIT_LOG_DIR`), one `audit-YYYY-MM-DD.jsonl` file per UTC day, deleted after 90 days.

Words are stored as:

```json
{ "id": "…", "english": ["cat", "kitty"], "kana": ["ねこ", "ネコ"] }
```

Words saved with a single English string are converted to a one-item list at startup (never split on commas). For the import/export file, see [File format](#file-format).

On first start, if `data/vocabulary.json` exists (from the single-user version of this app), it's imported as the shared word list. After that the app no longer reads it. If the file can't be read, the server logs why and starts with an empty list. Other files in `data/` are old backups.

## Project structure

```
server/
  index.ts        Express API: words, settings, audit, quiz events, health; serves dist/ in production
  rateLimits.ts   Per-IP limits for the app's API
  lockout.ts      Escalating account lockout after wrong passwords
  auth.ts         Better Auth: email/password rules, email confirmation, passkeys, roles, first admin
  audit.ts        Audit trail: daily log files, 90-day retention, queries
  mail.ts         Confirmation and password reset emails (SMTP, or printed to the log)
  db.ts, env.ts   MongoDB collections and configuration
src/
  App.tsx         Guest / signed-in / forced-password-change shells and tab navigation
  components/     AuthScreen, ResetPassword, EnglishQuiz, WordsPage, KanaInput, Settings, AccountSettings, AdminPage,
                  UsersManager, AuditTrail, ForcePasswordChange, PasswordRules, SiteFooter
  lib/            Shared rules and API clients (authRules, vocabulary, userSettings, adminUsers, kana,
                  audit, theme, sessionEvents…)
Dockerfile, compose.yaml, Makefile
```
