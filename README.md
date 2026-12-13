# 🏃‍♂️ AI Adaptive Training Coach

> **Release:** `v1.0.0` — production-ready, private, single-user deployment
> **Runtime:** Google Apps Script (V8) · **Data:** your own Google Calendar · **Keys:** your own script properties

A zero-server, token-optimised adaptive training coach built on **Google Apps Script + Google Calendar**. Syncs workouts from **Strava** (Suunto, Garmin, Coros, Apple Watch, Wahoo, **Free Hevy**), optionally **Hevy Pro**, computes universal load and a **28-day ACWR**, and builds or adjusts your `"Training"` calendar using the free **Google Gemini** models.

## Highlights
- **Self-setup calendar:** creates a `"Training"` Google Calendar on first run (reuses yours if it already exists).
- **Free Hevy + watch sync:** extracts sets, reps, kg and RPE from Free Hevy → Strava uploads, plus optional Hevy Pro API support.
- **~95% token savings:** a deterministic JavaScript gatekeeper plus local 28-day ACWR maths means normal days spend **0 AI tokens**.
- **Built-in private web UI:** configure keys, connect Strava, add goal races and manage plans from phone or desktop.
- **Runs unattended:** a 10 PM trigger adapts the plan nightly; the dashboard shows the last run, its status and whether it is stale.
- **Private by construction:** the manifest pins `Execute as: Me` / `Who has access: Only myself`, and every server endpoint additionally verifies the caller is the owner.

## 5-Minute Quick Start
1. Open [script.google.com](https://script.google.com) → **New Project**.
2. **Project Settings** → check **Show `appsscript.json` manifest file** and set the **Time Zone** to your local zone (not `Etc/UTC`).
3. Copy every file from `src/` into your project (`appsscript.json`, all `.gs` files, and `Index.html` as an HTML file named `Index`).
4. **Deploy → New deployment → Web app**:
   - **Execute as:** `Me`
   - **Who has access:** `Only myself`
5. Open the web app URL:
   - **API Connections** → save your free [Google AI Studio](https://aistudio.google.com) key and [Strava API](https://www.strava.com/settings/api) keys (callback domain `localhost`), then connect Strava.
   - **Dashboard** → **Verify Setup** → **Generate 14-Day Plan** → **Enable 10 PM Auto-Sync**.
6. Confirm the dashboard shows `Auto-sync: 10 PM ON` and a **last run** time; tomorrow's workouts should be on your `Training` calendar.

📖 **Full manual & troubleshooting:** [`docs/USER_GUIDE.md`](docs/USER_GUIDE.md)
⬆️ **Updating an existing install:** [`docs/UPDATE.md`](docs/UPDATE.md)
🔒 **Security model:** [`SECURITY.md`](SECURITY.md)

## Requirements
- A Google account (personal Gmail works).
- A Strava account and a Strava API application. Strava requires an active subscription for Standard Tier API apps.
- A free Google Gemini API key.
- Nothing else: no servers, no npm dependencies, no build step.

## Development
```bash
node tests/run-tests.js      # 12 suites: unit, integration, security, timezone
```
CI runs the same command on every push and pull request (`.github/workflows/test.yml`).
`clasp` is supported but optional — see `.clasp.json.example`.

## Notes
- Free-tier Gemini prompts may be used by Google under the Gemini API terms.
- The coach edits only events it created (`coach_meta` tag). Personal events, `[RACE]` and `[LOCKED]` events are never deleted.
- Prefix personal calendar items with `[NOTE]` or `[IGNORE]` to exclude them from coaching logic entirely.
