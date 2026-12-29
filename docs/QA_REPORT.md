# QA report — v1.10.1 (2026-12-29)

Scope: web UI, Apps Script endpoints, plan guardrails, data imports, reminders, Android APK.
Method: 29 Node suites, static checks, headless-Chrome interaction checks (light/dark, five text
sizes, profile/model/activity flows), APK build, and a live deployment. This is a practical
regression pass, not a formal security certification (see [`SECURITY_AUDIT.md`](SECURITY_AUDIT.md)).

## Bugs found and fixed in this pass

1. **Session descriptions cut mid-word at 140 characters.** The dashboard preview sliced text
   blindly, so nutrition/cooldown details vanished mid-sentence. Now `previewText_()` returns a
   clean 260-character preview at a sentence/word boundary, the full description is sent to the
   UI, and **Show full session / Show less** reveals it with line breaks preserved. Long strings
   wrap instead of overflowing.
2. **Injured / high-pain check-ins did not hard-block HARD sessions.** They produced a gatekeeper
   message, but only the `[SICK]`/illness path set `blockHardUntil`. The block pattern now includes
   injury and pain ≥6, so validation rejects HARD patches for those check-ins too.
3. **CSV-only users could not open Check Strava data.** `uiGetRecentActivities` required a Strava
   token even when imported/Hevy data existed. It now allows any of Strava, Hevy or imported data.
4. **Reminder state could claim "on" without a trigger.** `getDashboardState().reminderActive` now
   also checks for the `sendMorningReminder` trigger (new `reminderTriggerInstalled_`).
5. **CSV parser failed on quoted commas and BOM files.** The client parser now handles quoted
   fields, doubled quotes, comma/semicolon/tab separators, Excel BOMs, and optional headers.
6. **Race target time / race-day plan were missing from the calendar event and adjustment prompt.**
   New races now include them in the description; `adjustPlan` has an explicit rule to use them.
7. **Prompt-injection coverage extended:** activity, check-in, feedback and injury notes are all
   explicitly marked untrusted data in both plan prompts.

## Duplicate / mixed-version emails (investigated 2026-12-29)

- Symptom: inbox has `v1.4.1` digest emails alongside `v1.10.0` ones.
- Checked: this project's saved code (HEAD) is v1.10.0/v1.10.1; all three email senders use the
  single `APP_VERSION`; every other Apps Script project in this Google account was pulled and
  contains no coach code (one second "AI Adaptive Training Coach" project is an empty stub).
- Conclusion: the `v1.4.1` emails come from a **different install** (another Google account or
  shared mailbox, or a bound copy), not from this project's code. Cannot be fixed in this repo's
  code because it is a second copy running its own trigger.
- Mitigation shipped: emails now include `v1.10.1 · install <id>` and diagnostics shows the install
  id; docs explain how to locate the other account via **Show original** and remove its triggers.
- Verification limitation: execution history (`script.processes`) could not be read because the
  local clasp login lacks that scope; no trigger list API exists for other accounts from here.

## Scenario matrix

| Area | Scenarios exercised | Result |
|---|---|---|
| Readiness | Save today's check-in, replace same date, sick/injured/pain triggers, low readiness/travel text, no-check-in path, future date rejected, out-of-range values rejected | Pass |
| Feedback | RPE/feel/pain/missed reason save, latest feedback exposed, last 7 sent to AI, disabled/missing data | Pass |
| Profile | Optional fields, units-independent validation, decimal weight, invalid age, equipment/rest-day filtering, 1–7 training days, data sources | Pass |
| Plan guardrails | 1–7 frequency, rest target, run streak ≤3, running days ≤5, 80/20 for 3+ sessions, taper/race protection, progression clamp | Pass |
| Plan editing | Move/lock/delete, locked rejection, race/personal rejection, past/occupied date rejection, race protection window | Pass |
| Descriptions | Long session preview + full toggle, bullet/newline preservation, no mid-word cut, XSS escaping | Pass |
| Trends | 28-day series, empty history, total/peak text, JSON-safe state | Pass |
| Races | Target time/plan save, list display, prompt context, backup export, race calendar description | Pass |
| Export/backup | Profile/races/check-ins/feedback/load/memory, no keys/secrets, imported rows included | Pass |
| Reminders | Opt-in install/remove trigger, email today's sessions, no send when off/no events | Pass |
| Data sources/import | Source selection, CSV parse (header/no header, quotes, BOM), future rows skipped, fallback dedupe, 40-row cap, imported load calculation | Pass |
| Models/AI | Paid/free tier detection, Auto choice, model validation, cache invalidation, 401 abort, fallback, prompt schemas | Pass |
| Auth/security | Owner guard on every endpoint, fail-closed identity, OAuth state required/consumed, secret scan, export redaction | Pass |
| Android | Debug APK built with baked deployment URL; BuildConfig/DEX contains URL; no-link auto-open path; manifest versionCode 2 | Pass (no physical-device installation in this environment) |
| Deployment | v1.10.1 pushed and deployed to the existing URL (clasp deployment @17) | Pass |
| UX/layout | Today card, check-in open/focus, accordion defaults (basics open; model/optional/zones/insights closed), sticky save, race form close, Strava data shortcut, light/dark + mobile | Pass |

## Verification commands

```bash
node tests/run-tests.js          # 29 suites
node tests/check-ui-syntax.js
node tests/check-ui-theme.js
node tests/check-code-quality.js
node tests/check-docs.js
node tests/check-installers.js
node tests/secret-scan.js
```

## Known limits / out of scope

- Apple Health raw XML is not parsed; import CSV or use an app that forwards to Strava.
- PWA/service-worker install is not possible on Apps Script's hosting; the Android APK is the
  installable phone app.
- Direct Garmin/Wahoo/Suunto/COROS APIs are out of scope without developer credentials; Strava
  bridge, Hevy and CSV import are supported.
- Imports only fill gaps: a Strava/Hevy activity on the same day + sport wins. The latest 40
  imported rows are kept.
