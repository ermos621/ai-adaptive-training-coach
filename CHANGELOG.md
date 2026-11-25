# Changelog

## [0.9.0-beta] - 2026-11-24
### Added
- Built-in private Web App UI (`07_WebApp.gs` + `Index.html`) for API setup, Strava OAuth, Race Builder, and Dashboard.
- Auto-creation of `"Training"` Google Calendar on first run (reuses existing `"Training"` calendar safely).
- Free-tier Hevy support via Strava `DetailedActivity` parsing (`volumeKg`, `totalSets`, `totalReps`, `avgRpe`, `elapsed_time`).
- Timeless Gemini Model Router (`auto` mode queries `/v1beta/models` + 6h cache, with automatic high-quota Flash-Lite fallback).
- Universal Load Engine (Cycling Power TSS, Bannister HR-TRIMP, Strength RPE/Sets) & date-accurate 28-day ACWR.
- Macro-season periodization (`BASE_BUILD`, `PEAK_SPECIFICITY`, `TAPER`, `POST_ULTRA_OR_MARATHON_RECOVERY`) with auto-pruning.
- Plugin `Providers` registry, composable `Coach.GATEKEEPER_RULES`, and `99_Tests.gs` (`runSelfTests()`).