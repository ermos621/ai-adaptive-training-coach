# Changelog

All notable changes to this project are documented here.
This project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]
### Changed
- README rewritten as a complete zero-to-hero installation guide: prerequisites, Strava API app,
  Gemini key, manifest/time-zone setup, per-file copy instructions, deployment settings,
  the OAuth "localhost" step, first plan, nightly automation, verification checklist,
  troubleshooting matrix, FAQ, updating, uninstalling, privacy and developer notes.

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
