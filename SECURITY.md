# Security Policy

Latest audit and fixes: [`docs/SECURITY_AUDIT.md`](docs/SECURITY_AUDIT.md) (v1.4.1, 2026-12-14).

## Threat model

This is a **single-user, self-hosted** Google Apps Script application. Each user copies the
code into their own Google account and deploys it privately. There is no shared backend, no
multi-tenant data store, and no operator with access to user data.

Assets in scope:
- Strava client secret, refresh token and activity history
- Google Gemini API key (billable)
- The user's `"Training"` Google Calendar contents

## How the app protects them

| Control | Implementation |
|---|---|
| Private deployment | `appsscript.json` pins `webapp.executeAs = USER_DEPLOYING` and `webapp.access = MYSELF` |
| Caller authorisation | `Auth.assertOwner()` runs first in `doGet` and **every** `ui*` endpoint; non-owners get an "Not authorised" page and no data |
| Secret storage | `PropertiesService.getScriptProperties()` — scoped to the user's own script, never written to git, logs or email |
| Secret hygiene | `.gitignore` excludes `.clasp.json`, `.clasprc.json`, `.env`, logs; CI runs a secret scan for key-shaped strings |
| Injection / XSS | All server data rendered through `escapeHtml`; free-text uses `textContent`; no `eval`, no dynamic script |
| Prompt injection | Activity names/descriptions are framed as untrusted data in the system prompt, and all AI edits are re-validated by `Coach.validatePatches` (locked events, date window, no back-to-back HARD, unknown IDs rejected) |
| Destructive actions | Only events carrying coach metadata are deleted; UI actions that clear credentials or races require confirmation |
| Least privilege | Scopes limited to calendar, UrlFetch, mail, triggers, and `userinfo.email` (for error/digest email) |
| Error handling | Failures email the owner and rethrow; no secrets are included in messages or stack traces |

### Residual risks you should know about
- **Script editors can read Script Properties.** Do not share edit access to your Apps Script
  project; that is equivalent to sharing your API keys.
- **The Strava callback is `http://localhost/exchange_token`.** The authorisation code is copied
  by hand through your browser. The app **requires** the full redirect URL and rejects any
  exchange whose OAuth `state` is missing or does not match the value it generated.
- **Free-tier Gemini** may use prompts to improve Google's models. Do not use this app with a
  paid/confidential account if that is unacceptable.
- **Rate limits are yours.** The app runs once a day by default; manually triggering it many
  times can exhaust free-tier Gemini quota or Strava's 200 requests / 15 minutes limit.

## Reporting a vulnerability
Open a private security advisory on the repository
(`Security → Advisories → Report a vulnerability`) or email the maintainer listed on the
GitHub profile. Please do not open a public issue for a vulnerability.

Include: affected version (`Dashboard → Diagnostics`), reproduction steps, and impact.
Expect an acknowledgement within a few days. Fixes are released as a new tag with a
`CHANGELOG.md` entry.

## Supported versions
| Version | Supported |
|---|---|
| 1.x | ✅ |
| 0.9.x-beta | ❌ (superseded; contains the calendar data-loss bug) |
