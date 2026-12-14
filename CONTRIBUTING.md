# Contributing

## Before you start
- Read [`docs/USER_GUIDE.md`](docs/USER_GUIDE.md) and [`SECURITY.md`](SECURITY.md).
- Never commit credentials, `.clasp.json`, `.clasprc.json`, `.env` files or logs.
- This is a Google Apps Script V8 project: plain JavaScript, no build step, no npm dependencies.

## Running the tests
```bash
node tests/run-tests.js        # 19 suites (unit, integration, security, models, timezone)
node tests/check-ui-syntax.js  # inline web-app JS + accessibility contract
node tests/check-ui-theme.js   # light/dark contrast, 5-stage text size, hero photo, a11y contract
node tests/check-code-quality.js # syntax, unique globals, comments, guarded ui* endpoints
node tests/check-docs.js       # README/docs links, anchors, required sections
node tests/check-installers.js # installer syntax/safety (bash -n + PowerShell parser)
node tests/secret-scan.js      # fails on committed key-shaped strings
```

The harness loads every `src/*.gs` file into a VM sandbox with mocked GAS services and runs
19 suites: the built-in `runSelfTests()`, the 0-token gatekeeper path, the AI patch path,
provider dedupe, dashboard serialisation, calendar-ownership safety, run telemetry, the
owner guard, model fallback, manifest integrity, model discovery, profile-text enhancement,
and the time-zone boundary.

The harness pins its own time zone to `Europe/London` (the manifest time zone) because Apps
Script evaluates dates in the script time zone. Do not remove that pin without replacing every
date fixture with explicit UTC instants.

CI runs the same command on Node 20 for several host time zones. Keep the suite green.

## The Android app
`android/` is a small Java launcher (Chrome Custom Tabs) for Android 8.0+. Build it with:

```bash
cd android && gradle assembleDebug     # JDK 17 + Android SDK platform 34 / build-tools 34.0.0
```

CI builds it on every change under `android/` (`.github/workflows/android.yml`). Keep
`minSdk 26` (2018+ phones) and the `INTERNET`-only permission set; the URL allow-list lives in
`MainActivity.COACH_URL`. Do not switch to a `WebView` — Google blocks OAuth inside WebViews and
the app would stop working.

## Design and accessibility
- Keep both light and dark themes in sync; every text pair must stay ≥ 4.5:1 and controls ≥ 3:1.
  `tests/check-ui-theme.js` fails the build if a colour regresses.
- Keep the five-stage text bar (100%–150%), 48px+ controls, 3px focus outlines, skip link and
  reduced-motion rules. Use plain-language labels and one visually dominant action per section.
- Hero photo and font are third-party assets; if you replace them, update the credit links and
  `docs/DESIGN_NOTES.md`. Avoid bright cyan/blue “AI” palettes — use the forest/amber tokens.

## The installer scripts
`install-appsscript.ps1`, `install-appsscript.cmd` and `install-appsscript.sh` are the supported
install/update path for end users. If you change the file list in `src/`, update `$Required` /
`REQUIRED` in both installers and the repository layout in `README.md` — `tests/check-installers.js`
will catch a missing file list entry, a broken script, or a secret accidentally added there.
Never commit `.clasp.json` or `.clasprc.json`; both are gitignored.

## Manual edits and comments
Before editing a script, read [`docs/DEVELOPER_GUIDE.md`](docs/DEVELOPER_GUIDE.md). GAS shares one
global scope across all `.gs` files, so never duplicate top-level `function` or `const` names.
Every `.gs` file needs a `/** ... */` purpose header and meaningful comments; every new `ui*`
endpoint must call `Auth.assertOwner()` first. `node tests/check-code-quality.js` enforces these
rules and compiles every script, so run it after any manual editing.

## Making a change
1. Branch from `main` (`fix/…`, `feat/…`).
2. Keep the layering: `00_Core` (primitives) → `01_SetupAndAuth` → `02_Providers` →
   `03_CoachEngine` (pure coaching logic) → `04_AIRouter` → `05_CalendarRepo` (calendar writes)
   → `06_Main` (orchestration) → `07_WebApp` (UI endpoints) → `Index.html`.
3. All calendar writes go through `CalendarRepo`; all metadata goes through `writeMeta_` and the
   `coach_meta` tag. Never reintroduce a second metadata format.
4. Every new `ui*` endpoint must start with `Auth.assertOwner()`.
5. Add a test for anything you fix. A bug that reached `main` gets a regression test named after
   the failure mode.
6. Update `CHANGELOG.md` under an `## [Unreleased]` heading.

## Adding a provider (Oura, Whoop, Garmin…)
Implement `{ name, isEnabled, fetchActivities, healthCheck }` (optionally
`fetchReadiness(dateStr, ctx)`) in `src/02_Providers.gs` and register it in `REGISTRY`.
Readiness signals are only sent to the model when a provider actually returns data.

## Adding a coaching rule
Append a `(ctx) => string | null` function to `GATEKEEPER_RULES` in `src/03_CoachEngine.gs`.
Rules must be deterministic and must not throw when data is missing — the gatekeeper runs on
every daily execution.

## Review checklist
- [ ] `node tests/run-tests.js` passes locally
- [ ] No secrets or `.clasp.json` staged (`git status --ignored`)
- [ ] New server endpoints call `Auth.assertOwner()`
- [ ] New calendar writes set the `coach_meta` tag and clamp text length
- [ ] `CHANGELOG.md` updated
- [ ] User-facing changes reflected in `README.md` / `docs/USER_GUIDE.md`
