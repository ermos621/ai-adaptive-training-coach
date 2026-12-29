# Changelog

All notable changes to this project are documented here.
This project follows [Semantic Versioning](https://semver.org/).

## [1.10.2] - 2026-12-29
Duplicate email safeguard + traceable digest.

### Added
- **More coach tools → Repair nightly schedule** (`uiRepairSchedule` → `repairCoachTriggers()`):
  removes all `runDailyCoach` / `sendMorningReminder` triggers for this install and reinstalls
  exactly one nightly trigger (plus the reminder if `MORNING_REMINDER` is on).
- Digest emails now end with `Project: https://script.google.com/d/<scriptId>/edit`, so the
  sending project is one click away.

### Verified
- 30 test suites: digest shows `v1.10.2 · install <id>` + project link; repair removes duplicates
  and preserves the reminder toggle.
- Final packaging: prebuilt generic Android **1.1.0** APK committed (`dist/ai-coach-android-1.1.0.apk`),
  README/UPDATE/QA/developer docs and screenshots aligned to v1.10.2.

## [1.10.1] - 2026-12-29
Diagnosing mixed-version / duplicate coach emails.

### Changed
- Every coach email now names its **version and install id**, e.g.
  `AI Adaptive Training Coach v1.10.1 · install 1LDbMCpdhi` (first 10 chars of the project id).
  If a message still says an older version, it came from a **different install/project**.
- **Show diagnostics** now includes the install id; docs explain how to find and stop an old copy.
- Version 1.10.1; 29 suites (new assertion for version + install in email and diagnostics).

### Note
- No code path sends an old version from this project: the digest, error and reminder mails all
  use the single `APP_VERSION` constant. Mixed versions in one inbox mean a second copy is running.

## [1.10.0] - 2026-12-19
UX simplification pass — shorter pages, same editorial theme and colours.

### Changed
- **Dashboard:** new **Today** card (today's session + check-in summary + one action). The daily
  check-in/feedback form is collapsed; **Check in today / Update check-in** opens and focuses it.
  Last coach update, phase/load/volume metrics, 28-day load chart and coach notes are grouped under
  a collapsed **Insights & metrics** section. More coach tools stays collapsed.
- **Athlete Profile & AI:** split into four accordion sections — **Training basics** (open),
  **AI model**, **Body, equipment & availability (optional)** and **Training zones (read-only)**.
  One sticky **Save changes** bar replaces the duplicate save buttons; saved state is confirmed.
- **API Connections:** **Check Strava data** and **Data sources & import** are now accordion
  sections; keys and Strava connect stay open. The Dashboard shortcut opens the data section
  automatically.
- **Season & Races:** **Add a race or event** is collapsed until needed; it closes after adding.
- Reused existing tokens/card/serif/pill/button styles; no new colours. Accordion summaries have a
  clear +/− affordance, native expanded/collapsed semantics, and all controls keep 48px targets.
- Version 1.10.0; tests unchanged at 29 suites, UX checks extended.

## [1.9.1] - 2026-12-19
QA/bugfix release after the feature phases. Full scenario matrix: [`docs/QA_REPORT.md`](docs/QA_REPORT.md).

### Fixed
- **Dashboard text no longer cuts off mid-word.** Session previews now stop at a clean
  sentence/word boundary (260 chars) and every card has **Show full session / Show less** with the
  complete description, bullet formatting and safe wrapping. Previously descriptions were sliced
  at 140 characters, losing nutrition/main-set details.
- **Injured / high-pain check-ins now hard-block HARD sessions.** The `blockHardUntil` check
  includes injury and pain ≥6, not only `[SICK]`; the AI validator therefore rejects HARD patches.
- **CSV-only users can use Check Strava data.** The recent-activities endpoint no longer requires
  a Strava refresh token when imported/Hevy data exists.
- **Reminder status checks the actual trigger**; a missing trigger no longer shows "on".
- **CSV parser** handles quoted commas, doubled quotes, comma/semicolon/tab separators and Excel
  BOMs; future/invalid rows are skipped and the latest 40 stored rows are kept.
- **Race target time/plan** now also appear in the race calendar description and the adjustment
  prompt.
- **Prompt-injection**: activity, check-in, feedback and injury notes are all marked as untrusted
  data in both planning prompts.

### Verified
- 29 test suites; headless-browser checks for long-description toggle, quoted CSV parsing,
  profile/model flows, tab/theme/text-size behavior; code-quality, theme, docs, installers and
  secret scan pass.

## [1.9.0] - 2026-12-19
Phase 3: opt-in morning reminders, optional data sources + CSV import, baked-URL Android build.

### Added
- **Morning reminder email** (More coach tools): opt-in 07:00 trigger emails today's calendar
  sessions (uses `sendMorningReminder` and `MORNING_REMINDER`). Toggle via `uiSetReminders`;
  no email when the reminder is off or the day has no events.
- **Optional data sources** in API Connections: Strava, Garmin, Wahoo, Suunto, COROS, Apple Health,
  Hevy, Other. Saved with `uiSaveSources`; activities still arrive via Strava/Hevy or import.
- **CSV activity import** (`uiImportActivities` + API Connections file picker): columns
  `date,sport,name,minutes,km,avg_hr`; last 40 rows kept; imported rows merge into provider data
  only as fallback when Strava/Hevy does not already cover that day + sport; load is computed.
  Apple Health raw XML is not parsed — export/convert to CSV or route through Strava.
- **Android baked-URL build:** Gradle property `coachUrl` (or GitHub `COACH_URL` secret) embeds
  the deployment URL via `BuildConfig.COACH_URL`; the app opens it automatically with no link
  entry. Generic builds still show the URL field. VersionCode 2 / versionName 1.1.0.

### Changed
- `DATA_SOURCES` and `IMPORTED_ACTIVITIES` added to profile/export; provider `ImportedAdapter`
  and fallback dedupe. Docs/CHANGELOG/UPDATE/USER_GUIDE/DEVELOPER_GUIDE/android README updated.
- Version 1.9.0; 26 test suites (reminders + CSV import/merge).

## [1.8.0] - 2026-12-19
Phase 2: plan editing, trends, race execution fields and data backup.

### Added
- **Edit one workout:** Move, Lock/Unlock and Delete buttons on each coach-managed event in
  "Your next 7 days". Move preserves time/duration, requires an empty future date and blocks
  the 3-day race protection window. Locked sessions cannot be moved/deleted; races and personal
  events are protected. New endpoints: `uiMoveSession`, `uiSetSessionLock`, `uiDeleteSession`.
- **28-day training-load chart** on Dashboard (inline bars, total/peak, per-day hover title),
  from `loadHistory` via `Coach.dailySeries`.
- **Race execution fields:** target finish time and race-day plan for each race, shown in the
  race list, included in `nextRace` and the planning prompt; both are exported in backups.
- **Download backup** (More coach tools): JSON of profile, races, check-ins, feedback, coach
  memory, load history and last-run telemetry; never includes API keys or OAuth tokens.

### Changed
- `getDashboardState().upcoming7Days` now includes calendar event ids so the UI can edit a
  session; `trends` returns 28 days of load.
- Version 1.8.0; 24 test suites (new plan-editing/export and race-field tests).

## [1.7.0] - 2026-12-19
Phase 1 of the athlete-feedback build: readiness, safety context and optional profile selections.

### Added
- **Daily check-in** card on Dashboard: sleep, resting HR, energy, soreness, stress, pain,
  sick/injured/travelling flags and a note. Saved once per date in `DAILY_CHECKINS` (last 30
  days) by `uiSaveCheckin`. The nightly gatekeeper raises safety triggers (sick/injured no HARD,
  pain ≥6, low energy/soreness, travel) and the AI adjustment receives the check-in.
- **Session feedback** under the check-in card: date, optional RPE 1–10, feel, pain 0–10,
  missed/skipped flag, missed reason and note. Saved by `uiSaveWorkoutFeedback` in
  `WORKOUT_FEEDBACK` (last 30); the last 7 entries go to the next AI adjustment.
- **Optional profile selections** (all optional): age, weight kg, height cm, sex context,
  main focus (General fitness/Run/Ride/Swim/Triathlon/Strength/Hybrid), equipment available,
  preferred rest days, preferred long-session day, maximum session minutes and injury/limitation
  notes. Stored in Script Properties, included in `getDashboardState().profile`, sent to the
  planning model as `athleteProfile`; prompt rules tell the model to respect equipment, rest
  days, max session length and never diagnose/treat injuries.
- In-app safety wording: planning aid, not medical advice.

### Changed
- `Config.get()` adds optional athlete fields with validation; `uiSaveProfile` validates and
  persists them (blank weight/age/height stay blank; invalid values fail clearly).
- `evaluateGatekeeper` accepts check-in signals; illness/injury check-ins block HARD work,
  travel adds an equipment-free prompt, low readiness triggers adjustment.
- `getDashboardState()` now returns `readiness.checkin` and `readiness.recentFeedback` (JSON-safe).
- Version 1.7.0; 22 test suites (new optional-profile/check-in/feedback/gatekeeper test).

### Not in this phase (planned)
- Plan editing/moving/locking, trends charts, race execution, reminders/export, Strava-bridge
  optional source selections + file import, and Android baked-URL build.

## [1.6.0] - 2026-12-19
Configurable training frequency (1–7 days/week) drives plan frequency and effort.

### Added
- **Training days per week (1–7)** select in **Athlete Profile & AI**. Saved as
  `TRAINING_DAYS_PER_WEEK`; returned in `getDashboardState().profile.trainingDays`; validated
  server-side to 1–7. Default is **4 days** (3 rest days).
- Planning and adjustment prompts now receive `trainingDaysPerWeek` and `restDaysPerWeek`.
  The model is told to use exactly the chosen number of active days, scale volume/effort to
  `athleteGoals` (1–2 compact quality, 3–4 balanced, 5–6 more aerobic volume, 7 active-recovery
  mix), avoid making every day a run or hard day, and respect the rest/hard-day rules.

### Changed
- Plan validator frequency control:
  - Full rest days now follow the chosen frequency (`7 - trainingDays` per week) instead of
    always forcing 2; default 4 days → 3 rest days, 7 days → 0 full rest.
  - Max **3 consecutive running days** now converts excess runs to **Yoga recovery** (keeps the
    chosen active day) instead of deleting the day as Rest.
  - Max **5 running days per 7** (configurable `MAX_RUN_DAYS_PER_WEEK`); 6–7-day plans therefore
    include at least two non-running recovery days.
  - Max 5 consecutive strenuous training days; recovery-tier days reset the streak.
  - 80/20 enforcement now applies to plans with **3+ training sessions** (previously 5+), so
    3–4-day plans are protected too. Hard days are trimmed down to the cap even when only one
    key day would remain (safety over keeping a key session).
- Default schedule preference is now 4 training days/week; default goal text says 4 days/week.
- Multisport prompt now fits swim/bike/run/BRICK within the chosen number of training days.
- Version 1.6.0; 21 Node test suites (new training-days persistence and 3/7-day validator test).

## [1.5.0] - 2026-12-19
Strava data visibility, safer rest defaults and subscription-aware Auto model selection.

### Added
- **API Connections → 3. Check Strava data** card (also a **Check Strava data** shortcut under
  Dashboard → More coach tools). `uiGetRecentActivities()` fetches the real last-7-days activities
  from Strava/Hevy and lists date, sport, name, source, km, minutes, HR/sets/RPE and coach load,
  with totals. Cached 10 minutes; shows the timestamp, or a clear empty/error state. This is the
  same data the nightly gatekeeper uses, so it confirms syncing directly.
- **Auto uses the detected Google Gemini access tier.** After loading models, the Profile tab
  shows *“Google Gemini access detected: …”* and which model Auto will use. Paid keys (Pro/
  premium models visible) get premium-first Auto candidates with Flash fallback; free keys stay
  on the newest free Flash. The label is explicit that Gemini exposes no billing endpoint, so
  access is **inferred** from the models visible to the API key. Auto option text reflects the
  chosen model.
- **Safer training defaults:** at least **2 full rest days per 7** (4 per 14), no more than **3
  consecutive running days**, no more than **5 consecutive training days**, and the default
  schedule preference is now 4–5 training days per week. Guardrails are enforced in code and
  stated in the planning/adjustment prompts.

### Changed
- `listAvailableModels()` now excludes non-chat endpoints (image/audio/embedding/live/robotics
  etc.); `Auto`/plan detection share the same fetched list (no duplicate `/models` fetch).
- Strava/Hevy activity cache clears when Strava keys change, Strava connects, or Strava is
  removed.
- Version 1.5.0; 20 Node test suites (new Strava-activity endpoint, paid/free Auto detection,
  rest-day/run-streak guardrails).

### Note
- The previous audit’s “Auto excludes premium models” rule is intentionally superseded: the
  user asked Auto to choose by Google subscription/access tier. Security properties (owner
  guard, model-ID validation, URL encoding, cache isolation) are unchanged.

## [1.4.1] - 2026-12-14
Security audit fixes. Full findings and residual notes: [`docs/SECURITY_AUDIT.md`](docs/SECURITY_AUDIT.md).

### Fixed
- **Owner guard now fails closed:** if either the active or effective Google email cannot be
  resolved, requests are rejected instead of allowing an unverifiable caller.
- **Strava OAuth CSRF:** the `state` parameter is now required and must match the generated value;
  code-only redirect input is rejected, and state is consumed after a successful exchange.
- **AI model ID validation:** saved model IDs must match `[A-Za-z0-9][A-Za-z0-9._-]{0,79}` and are
  URL-encoded before building the Gemini endpoint (no path injection). Invalid/legacy values now
  fail with a clear error.
- **Model cache isolation:** changing or removing the Gemini key clears the model-list caches, and
  the Profile UI resets its options, so one account's model list cannot leak into another's.
- **Auto model selection:** `Auto` now considers only Flash/Flash-Lite models; premium tiers such as
  `hydrogen` remain available only through the fetched model list/manual selection.
- **Installer supply chain:** `clasp` is pinned to the validated version `3.4.1` (override with
  `-ClaspTag` / `CLASP_TAG`), no longer `@latest`.
- **Atomic key save:** `uiSaveApiKeys` validates all fields before writing any property.
- **OAuth UX/docs:** API Connections and the guides now instruct users to paste the full localhost
  URL (state + code); code-only input and old URLs are rejected.

### Verified
- 19 test suites (new: owner fail-closed, OAuth state match/missing/consumed, model ID validation,
  cache invalidation, Auto excludes premium models).
- `check-code-quality` (9 scripts, 18 guarded endpoints), `check-installers` (now asserts the clasp
  pin), UI syntax/theme checks, docs links, secret scan, and Git history secret scan all pass.

## [1.4.0] - 2026-12-14
Profile prompt helpers, live model discovery and a code-quality gate for future edits.

### Added
- **Improve with AI** buttons beside *Your training goals* and *Your usual weekly schedule*.
  `uiEnhanceProfileText()` / `AIRouter.enhanceProfileText()` rewrite rough notes into a
  specific, coach-friendly description (main goal, event/date, priorities, constraints;
  days/times, long-session day, rest days, commitments, session limits). It never invents
  injuries, races or availability; output is capped at 500 chars, shown in the textarea for
  review, and saved only when the user presses **Save my profile**.
- **Live model list:** `AIRouter.listAvailableModels()` + `uiGetAvailableModels()` read the
  Gemini `/models` endpoint at setup and list every model callable with `generateContent` —
  including paid Pro/premium tiers (e.g. `gemini-3.5-pro`, `gemini-4-hydrogen`) — free Flash
  models first. The Profile tab loads the list automatically when a Gemini key is saved and
  has a **Load available models** button (refresh bypasses the 6-hour cache). `Auto` remains
  the default and keeps choosing the newest free Flash model.
- **`tests/check-code-quality.js`:** fails on `.gs` syntax errors, missing file-level purpose
  headers, fewer than three comment lines, duplicate global functions/consts (GAS shares one
  global scope), debug leftovers (`debugger`, `console.log`, TODO/FIXME/XXX), any `ui*` or
  `getDashboardState` endpoint without `Auth.assertOwner()`, or an unexported AI route.
- **`docs/DEVELOPER_GUIDE.md`:** where to edit prompts, models, endpoints, calendar logic and
  tests; how to run all checks; rules for adding a new endpoint/model/prompt.

### Changed
- Profile AI model select no longer hardcodes only two aliases: it starts with **Auto** and is
  populated from the account's live model list; a previously saved custom model is preserved.
- Version bumped to 1.4.0. No data migration; existing profiles and calendars are unchanged.
- Test count is now 17 Node suites; CI runs the quality gate in addition to UI, theme, docs,
  installer and secret checks.

## [1.3.0] - 2026-12-14
Editorial sports redesign — luxury outdoor-inspired palette, serif display typography, a real
trail-running hero photograph, and a five-stage text-size bar.

### Added
- **Hero photograph:** a trail runner in sunlit mountain forest (Grégory Costa / Pexels, free
  licence) with a dark scrim so the title stays readable. The image is loaded from Pexels with
  `referrerpolicy="no-referrer"`, has a descriptive `alt`, hides itself on load failure, and
  falls back to the dark hero surface. Credit appears in the hero and footer.
- **Five-stage text-size bar:** `Text` control with five `A` buttons (100% → 150% root size),
  persisted in `localStorage` (with migration from the old `standard`/`large` values), exposed
  to assistive technology as a labelled group of toggle buttons.
- **Editorial typography:** Cormorant Garamond display serif for the title, section headings,
  workout titles, dates and numeric values; Inter for body and controls, with system fallbacks.
- **Warm professional palette:** dark forest/charcoal surfaces with muted gold-bronze accents in
  dark mode; warm stone/ivory surfaces with bronze accents in light mode. Replaces all bright
  cyan/blue "AI" colours.

### Changed
- The header becomes a photographic hero with the brand title and tagline; status badges and
  display controls sit in a quiet toolbar beneath it.
- Plan sessions are laid out as an itinerary: serif date column, intensity pill, serif workout
  title and detail line.
- Buttons are pill-shaped with a single dominant amber CTA; tabs are understated with a gold
  active underline; confirmations/notifications use the same editorial surfaces.
- Theme toggle now describes the action (“Dark mode” / “Light mode”) instead of being a pressed
  toggle, while the five size buttons use `aria-pressed`.
- Version bumped to 1.3.0 (this also corrects the previous release's app-version string). No
  data migration is required; the Android launcher and installers are unaffected.

### Verified
- WCAG contrast checks for both themes: 15 text/control pairs each, all passing.
- UI syntax, theme/photo/five-stage-size checks, docs links, installers, secret scan and 15 test
  suites pass.
- Screenshots reviewed at 1440px and 390px, light and dark, at the smallest and largest text
  stages; no horizontal overflow.

## [1.2.1] - 2026-12-14
UI/UX redesign for readability at any age (11–70), with light mode, dark mode, and larger text.

### Added
- **Light and dark themes**, switchable from the header and remembered on the device (light by
  dark mode respects the browser’s preferred color scheme).
- **Larger text option** — an additional text-size step independent of the theme, persisted in
  `localStorage`.
- **Skip-to-content link** for keyboard and screen-reader users.
- Persistent notifications: errors stay visible until dismissed; routine confirmations fade
  automatically.

### Changed
- **Typography:** body text is 18px by default (20px with larger text), section headings are
  larger and less all-caps, line-height increased for readability.
- **Controls:** min-height 48–52px (44px touch targets exceeded), 2px borders, high-contrast
  focus outline (3px), clear hover states.
- **Layout:** wider cards, four-column tablet tab bar that stacks to two columns on phones,
  one primary action per section, plain-language labels throughout (e.g. “Check my plan now”
  instead of “Run Coach Check Now”).
- **Structure:** “Your next 7 days” moved to the top of the dashboard; days show friendly dates
  (“Mon 14 Dec”) and intensity pills (“Easy / steady”, “Hard”, “Recovery”); “Last coach update”
  moved below actions.
- **Colors:** accessible palettes for both themes — text ≥4.5:1 contrast, controls ≥3:1,
  verified programmatically in CI.
- Version bumped to 1.2.1. Web app behaviour is unchanged; existing installs need no data
  migration.

### Verified
- 15 test suites pass, including timezone matrix (UTC / Tokyo / Los Angeles).
- Theme checker: 15 colour pairs per theme meet WCAG contrast targets.
- UI syntax, docs links, installers and secret scans pass.
- Screenshots reviewed at desktop and mobile viewports, standard and larger text, light and
  dark themes.

### Added
- **`android/`** — a minimal Android launcher (Java, no native code) that opens the user's own
  Apps Script `/exec` URL in **Chrome Custom Tabs**. Custom Tabs are used instead of a WebView
  because Google blocks Google sign-in inside embedded WebViews (`disallowed_useragent`), which
  would break a "Only myself" deployment.
  - URL validation (`https://script.google.com/macros/s/<id>/exec` only), saved in app-private
    preferences, "Forget saved URL".
  - `minSdk 26` (Android 8.0 — every phone released 2018+), `targetSdk 34`, `INTERNET` permission
    only, universal APK (arm64/armv7/x86/x86_64), adaptive + legacy launcher icons generated for
    all densities.
  - Fallback to a plain `ACTION_VIEW` browser intent when no Custom Tabs provider exists.
- **`dist/ai-coach-android-1.0.0.apk`** — prebuilt debug-signed APK (~1.2 MB) for sideloading,
  with its SHA-256 published in the README.
- **`.github/workflows/android.yml`** — builds the APK on JDK 17 + Gradle 8.7, uploads it as an
  artifact (pinned action SHAs, read-only token, 25-minute timeout).
- **`android/README.md`** — compatibility matrix, why-not-WebView rationale, build/install steps.
- README: new **Android app (APK)** section (compatibility table, three ways to get the APK,
  install steps, caveats), TOC entry, repo layout and commands.

### Changed
- Version bumped to 1.2.0. Web app behaviour is unchanged from 1.1.1; the only web-side change is
  the version string, so existing installs need no data migration.
- CI is now two workflows: the repository test suite and the Android APK build.

### Verified
- `gradle assembleDebug` → `BUILD SUCCESSFUL`, APK 1,219,826 bytes, `apksigner` verifies (v2
  scheme), manifest: `minSdk 26`, `targetSdk 34`, `INTERNET` only, `com.ermos.aicoach`.
- All repository checks still pass (15 test suites, UI syntax, docs, installers, secret scan).

## [1.1.1] - 2026-12-13
One-command installation. No more copy-pasting 11 files.

### Added
- **`install-appsscript.ps1`** (Windows), **`install-appsscript.cmd`** (double-click wrapper) and
  **`install-appsscript.sh`** (macOS/Linux). They run Google's official `clasp` via `npx` to:
  check the 11 source files, sign you in once, create or reuse an Apps Script project, write the
  gitignored `.clasp.json` (`rootDir: src`), push every file (manifest included), create a version
  and web app deployment, and print the `/exec` URL.
- Flags: `-DryRun` / `--dry-run`, `-ScriptId <ID>` / `--script-id`, `-NoDeploy` / `--no-deploy`,
  `-UseNoLocalhostLogin` / `--no-localhost-login`, plus `-ClaspTag` to pin the clasp version.
- Re-running the installer is the supported update path: it updates the same project.
- **`tests/check-installers.js`**: asserts both installers exist, reference the required clasp
  steps, never contain secrets, keep `.clasp.json`/`.clasprc.json` gitignored, and pass
  `bash -n` and the PowerShell parser. Wired into CI.
- README: new "Fast path" callout, Step 5 split into **Option A — Automated** and
  **Option B — Manual copy**, installer usage/flags table, installer troubleshooting section,
  updated requirements (Node.js optional), repository layout and commands.
- `docs/UPDATE.md`: fast-path update instructions and v1.1.1 notes.

### Changed
- Version bumped to 1.1.1 (application behaviour unchanged from 1.1.0).
- CI now runs five checks per time zone (tests, UI syntax, docs, installers, secret scan).

## [1.1.0] - 2026-12-13
"Multisport 10/10" coaching release. The engine was reviewed by a multisport coach against the
original design template and the evidence base for load management, periodisation and taper.
Full write-up: [`docs/COACHING_REVIEW.md`](docs/COACHING_REVIEW.md).

### Fixed (coaching correctness)
- **Cross-sport masking.** Planned-vs-actual comparisons aggregated every endurance sport, so a
  40 km ride could "cover" a missed 8 km run. Comparison is now per sport family (Run, Ride, Swim,
  Row, Strength), and the trigger names the sport that was missed.
- **Recovery weeks were over-coached.** `POST_RACE_RECOVERY` / `POST_ULTRA_OR_MARATHON_RECOVERY`
  no longer chase "missed session" triggers; only safety signals (illness, load spikes) fire.
  Taper now flags over-reaching only, not missed easy volume.
- **Race days were compared like training days.** `[RACE]` events are exempt from plan-vs-actual
  rules, and `[LOCKED]` (a protected session) no longer disables the comparison.
- **Long easy sessions were mis-tagged as intensity work**, breaking hard/easy spacing and the
  80/20 check. Long is now KEY-by-duration but EASY-by-intensity.

### Added (coaching science)
- **Training zones:** Karvonen HR zones (Z1–Z5) from max/resting HR and Coggan power zones from
  FTP, shown in the UI and handed to the model as authoritative ranges.
- **Load-quality metrics:** EWMA ACWR, Foster monotony, strain, and a consecutive-high-ACWR
  streak that feeds a deload recommendation into the weekly review.
- **Enforced plan guardrails** (previously prompt-only): weekly volume growth ≤15%, ≥1 rest day
  per 7 days, ≤6 consecutive training days, ≤3 HARD sessions/week, ≥48 h between same-sport hard
  work, no HARD adjacent to the long session, long-session caps, 80/20 rebalancing, taper and
  recovery-phase intensity rules.
- **Race protection:** a ±3-day race window is untouchable by AI patches (no moves, deletes or
  new HARD work), the AI can no longer create `[RACE]`/`[LOCKED]` titles, and race-type-aware
  taper lengths (5K → ultra, B-race factor).
- **Illness handling:** `[SICK]` blocks HARD patches for 3 days server-side, independent of the
  model's proposal.
- **Multisport context:** `primarySport` and `raceWeek` in the season context; prompts now cover
  triathlon bricks, swim frequency, strength placement and "preserve the long session".
- **Per-sport weekly volume** (7 days) surfaced on the dashboard and passed to both prompts.

### Changed
- `runDailyCoach()` uses **one** Strava window fetch (7 days) to derive both the evaluated day and
  the per-sport volume, instead of a second call.
- Plan validation runs before writing and may demote or rebalance unsafe generated sessions
  instead of only rejecting patches.
- README rewritten as a complete zero-to-hero installation guide (prerequisites, file-by-file
  copy instructions, OAuth localhost walkthrough, verification checklist, troubleshooting, FAQ,
  updating, uninstalling, privacy).
- Test coverage: 24 built-in self-test blocks and 15 Node suites, including new domain tests for
  cross-sport comparison, recovery suppression, illness blocking, taper, 80/20, weekly
  progression, zones, race-window protection and load-quality metrics.

### Documentation
- New `docs/COACHING_REVIEW.md`: trainer scorecard (before → after), evidence rationale for the
  defaults, and explicit limitations.
- `docs/UPDATE.md` covers the v1.1.0 upgrade (no data migration required).

## [1.0.0] - 2026-12-13
Production-readiness release. Fixes a data-loss bug, closes the web-app authorisation gap,
makes the metadata model single-source, and adds run telemetry, deployment pinning and a
documented update path.

### Fixed
- **Data loss — "Clear Unlocked Plan" deleted personal calendar events.** `Coach.parseEvents`
  reported `hasTagMeta` as always true, so every event looked coach-managed. Ownership is now
  an explicit `hasAppMeta` flag (tag or legacy delimiter), and only events with
  `managed: true`/coach metadata are ever deleted. Covered by regression tests.
- **Metadata written two different ways.** Generated events stored metadata in the description
  while patched events stored it in the `coach_meta` tag. Both paths now use the tag, with a
  one-time `ensureMetaMigrated()` pass that moves legacy description blocks into tags.
- **Web app endpoints were unauthenticated.** Every endpoint now calls `Auth.assertOwner()`,
  and `appsscript.json` pins `Execute as: Me` / `Who has access: Only myself`.
- **Time zone handling** used `Date#getHours()` (runtime locale) for the 17:00 split; it now
  uses `DateUtil.hourInTz()`, and the test suite is deterministic in any host time zone.
- **HTTP retries** now also cover thrown transport errors (DNS/TLS/timeout), add jitter and
  honour `Retry-After`, instead of failing the whole daily run.
- **AI model fallback** no longer aborts on model-specific `400`/`403`/`404`; it only aborts
  when the API key itself is rejected (`401`).
- **Destructive UI actions** (Clear Gemini/Strava/Hevy, Remove race) now require confirmation,
  and the Clear Plan confirmation matches the real behaviour.
- **Clear Strava** also clears the cached access token, scope and OAuth state.
- **Input validation** for profile numbers (HR/FTP ranges, resting < max), race fields, API key
  shapes and calendar-generated text lengths.
- Docs drift: the guide no longer references the non-existent `LAST_EVALUATED_DATE` property.

### Added
- `APP_VERSION` (`1.0.0`) surfaced in the dashboard footer, error/digest emails and diagnostics.
- Run telemetry: `LAST_RUN_AT/STATUS/DETAIL/TOKENS/DURATION_MS`, shown in a **Last Coach Run**
  panel with a stale-run (>36 h) warning, plus one structured JSON log line per run.
- **Diagnostics** button and `uiGetDiagnostics()` endpoint.
- Execution-budget guard that stops work before the Apps Script 6-minute ceiling and reports it.
- Strava access-token caching (with automatic re-auth on `401`) and per-activity detail caching.
- OAuth `state` parameter and granted-scope validation on Strava connect.
- Accessibility: `lang`, tab roles/`aria-selected`/arrow-key navigation, `aria-live` toast,
  focus-visible styles, `color-scheme`, mobile toast layout, 44 px controls.
- CI: pinned action SHAs, least-privilege `permissions`, `timeout-minutes`, manifest
  validation, inline UI script syntax check, secret scan, and a time-zone matrix.
- `SECURITY.md`, `docs/UPDATE.md`, Dependabot config.

### Changed
- `runDailyCoach()` records telemetry on every exit path, including `SKIPPED` (lock contention)
  and `ERROR`; migrations now run inside the protected `try` block.
- `Migrations.runIfNeeded()` is documented as version bookkeeping; the real data migration is
  `CalendarRepo.ensureMetaMigrated()`.
- The UI no longer hardcodes made-up model IDs; it offers `auto`, the two rolling aliases, and
  preserves any custom pinned model already saved.
- Health checks reset and reuse the token cache instead of refreshing on every call.

### Removed
- `testing.ps1` (local bootstrap generator with an absolute machine path and a stale copy of the
  test harness that would overwrite the real suite). It is now git-ignored.

## [0.9.0-beta] - 2026-11-24
### Added
- Built-in private Web App UI (`07_WebApp.gs` + `Index.html`) for API setup, Strava OAuth, Race Builder, and Dashboard.
- Auto-creation of `"Training"` Google Calendar on first run (reuses existing `"Training"` calendar safely).
- Free-tier Hevy support via Strava `DetailedActivity` parsing (`volumeKg`, `totalSets`, `totalReps`, `avgRpe`, `elapsed_time`).
- Timeless Gemini Model Router (`auto` mode queries `/v1beta/models` + 6h cache, with automatic high-quota Flash-Lite fallback).
- Universal Load Engine (Cycling Power TSS, Bannister HR-TRIMP, Strength RPE/Sets) & date-accurate 28-day ACWR.
- Macro-season periodization (`BASE_BUILD`, `PEAK_SPECIFICITY`, `TAPER`, `POST_ULTRA_OR_MARATHON_RECOVERY`) with auto-pruning.
- Plugin `Providers` registry, composable `Coach.GATEKEEPER_RULES`, and `99_Tests.gs` (`runSelfTests()`).
