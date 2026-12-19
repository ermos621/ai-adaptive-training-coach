# Developer guide — safe manual edits

This is a Google Apps Script V8 project. There is **no build step**; every `.gs` file shares one
global scope, and `src/Index.html` is served as the web UI. This guide is for anyone editing the
scripts after delivery.

## Quality gate (run before every commit)

```bash
node tests/check-code-quality.js # syntax, headers/comments, unique globals, guarded endpoints
node tests/check-ui-syntax.js    # inline UI JS + baseline a11y contract
node tests/check-ui-theme.js     # light/dark contrast, 5-stage text bar, hero photo, a11y
node tests/run-tests.js          # 26 suites: coaching, auth, AI fallback, models, enhance
node tests/check-docs.js         # docs links/anchors/required sections
node tests/check-installers.js   # installer syntax/safety
node tests/secret-scan.js        # no committed key-shaped strings
```

`tests/check-code-quality.js` enforces the rules below:

- Every `.gs` file compiles as JavaScript (`vm.Script`).
- Every `.gs` file has a `/** ... */` purpose header and at least 3 comment lines.
- No `debugger`, `console.log(`, `TODO`, `FIXME` or `XXX` leftovers.
- **No duplicate top-level `function` or `const` names** across files (GAS would silently
  overwrite one at runtime).
- Every `ui*` endpoint and `getDashboardState` calls `Auth.assertOwner()` first.
- AI router routes are defined and exported.

There is no suitable official DSH plugin for Google Apps Script linting (the official
*Developer tools* plugin is for DSH session/backend debugging). This repository gate is the
project's developer check.

## Where to edit what

| Need to change | File(s) |
|---|---|
| Limits, defaults, version | `src/00_Core.gs` (`APP_VERSION`, `Config.DEFAULTS`) |
| Strava OAuth, trigger installation, setup verification | `src/01_SetupAndAuth.gs` |
| Strava/Hevy fetching, token cache, sport volume | `src/02_Providers.gs` |
| ACWR, zones, season phases, gatekeeper, plan/patch validators | `src/03_CoachEngine.gs` |
| Model discovery/fallback, prompts, JSON schemas, **Improve with AI**, **model list** | `src/04_AIRouter.gs` |
| Calendar writes, metadata tag migration, digest email | `src/05_CalendarRepo.gs` |
| Nightly run, telemetry, budget guard | `src/06_Main.gs` |
| Web endpoints, input validation, owner guard | `src/07_WebApp.gs` |
| UI layout, theme, 5-stage text bar, improve/model controls | `src/Index.html` |
| Tests | `src/99_Tests.gs` (in-GAS self-tests), `tests/run-tests.js`, `tests/check-*.js` |

### Changing a prompt
Prompts live in `src/04_AIRouter.gs` (`generatePlan`, `adjustPlan`, `enhanceProfileText`). Keep
the response schemas in sync with the fields the code reads. AI output is always validated by
`Coach.validateGeneratedPlan` / `Coach.validatePatches`; do not remove those guardrails.

### Changing training frequency / rest rules
`TRAINING_DAYS_PER_WEEK` (1–7) is saved by `uiSaveProfile`, read by `Config.get().trainingDays`,
and sent to both plan prompts as `trainingDaysPerWeek` / `restDaysPerWeek`. The hard guardrails
live in `Coach.validateGeneratedPlan` → `ensureRestDays(kept, trainingDays)`:
- rest target = `7 - trainingDays` per 7 (default 4 → 3 rest);
- max 3 consecutive running days → excess runs become Yoga recovery (active day preserved);
- max 5 running days per 7 (`MAX_RUN_DAYS_PER_WEEK`);
- max 5 consecutive strenuous training days (recovery-tier days reset the streak);
- 80/20 is enforced for 3+ training sessions.
Pass `{ trainingDays: cfg.trainingDays }` whenever you add another `validateGeneratedPlan` call.

### Changing the model list
Do **not** hardcode a model list. `AIRouter.listAvailableModels()` reads Gemini `/models` and
returns every chat `generateContent` model (including paid tiers); `uiGetAvailableModels()` exposes
it to the Profile tab with the inferred access tier (`classifyModelAccess`). `Auto` uses premium
models first when paid access is detected, otherwise the newest free Flash (`discoverLatestFlashModels`),
with Flash fallback. Gemini exposes no billing endpoint, so paid/free is inferred from model
visibility. Selected model is stored in `LLM_MODEL` and called first by `resolveCandidateModels`.

### Adding a new web endpoint
1. Add `function uiSomething(...)` to `src/07_WebApp.gs`.
2. First line: `Auth.assertOwner();`.
3. Validate inputs; keep output JSON-safe (no `Date` instances).
4. Add a `/** ... */` JSDoc comment with parameters/return.
5. Add a test in `tests/run-tests.js` (including a non-owner rejection) and run all checks.
6. Call it from `Index.html` through `google.script.run` / `callServer`, not `fetch`.

### Adding a profile helper or prompt button
Follow `enhanceField()` in `Index.html`: collect text client-side, `callServer` →
`uiEnhanceProfileText` → `AIRouter.enhanceProfileText` → `invokeJson` with a JSON schema. Return
the text for **review in the field**; never auto-save. Limit output length and never invent
facts. Existing helpers: goals and schedule.

### Changing the UI
Read [`DESIGN_NOTES.md`](DESIGN_NOTES.md) first. Keep both themes, five text stages, 48px+ buttons,
3px focus rings, and the WCAG contrast pairs in `tests/check-ui-theme.js` passing. Do not
reintroduce bright cyan/blue "AI" colours.

## Safe manual-edit checklist
- [ ] Read the file's purpose header and nearby comments before editing.
- [ ] Add/update comments where behaviour or assumptions changed; document any manual action
      the user must take (deploy, rerun setup, clear a property).
- [ ] Never duplicate top-level names; prefix internal helpers with `_` when appropriate.
- [ ] Keep `Auth.assertOwner()` on every endpoint and never log/print secrets.
- [ ] Run all seven checks above; fix failures before deploying.
- [ ] Deploy via **Deploy → Manage deployments → New version** (keeps the URL), or re-run the
      installer.

## Configuration notes
- Version: `APP_VERSION` in `src/00_Core.gs`; bump `CHANGELOG.md` and release tag together.
- Secrets: Script Properties only (`GEMINI_API_KEY`, Strava keys, Hevy key). Never commit
  `.clasp.json` or `.clasprc.json`.
- User data: `LOAD_HISTORY_28D`, `SPORT_VOLUME_7D`, `SEASON_RACES`, `COACH_MEMORY`,
  `DAILY_CHECKINS`, `WORKOUT_FEEDBACK`,
  `DATA_SOURCES`, `IMPORTED_ACTIVITIES`, `MORNING_REMINDER`,
  `LAST_RUN_*`, `SCHEMA_VERSION`; metadata lives in the `coach_meta` Calendar tag.
- Readiness/feedback live in `Athlete` (`src/00_Core.gs`); endpoints `uiSaveCheckin` and
  `uiSaveWorkoutFeedback` validate input, the gatekeeper reads check-in triggers, and the nightly
  run sends the check-in + last 7 feedback entries to the AI.
- Plan edits go through `CalendarRepo.setEventLock` / `deleteCoachEvent` / `moveCoachEvent`
  (endpoints `uiSetSessionLock` / `uiDeleteSession` / `uiMoveSession`); they only accept
  coach-managed, non-race, real (non-recurring) events. Locked sessions are never moved/deleted.
- `uiExportData` is the backup surface; it deliberately excludes Script Properties credentials
  and OAuth tokens. `getDashboardState().trends` is the 28-day `Coach.dailySeries` load series.
- CSV imports are parsed client-side into rows, validated by `uiImportActivities`, stored in
  `IMPORTED_ACTIVITIES`, and read by `ImportedAdapter` in `02_Providers.gs`; imported rows are
  dropped when Strava/Hevy already covers the same day + sport. Apple Health XML is not parsed.
- Android no-link builds: `-PcoachUrl` / GitHub `COACH_URL` → `BuildConfig.COACH_URL`; the app
  opens it automatically. Generic builds keep the URL field. See `android/README.md`.
