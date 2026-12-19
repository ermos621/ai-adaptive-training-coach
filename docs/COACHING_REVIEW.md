# Coaching Review — "Multisport 10/10" pass (v1.1.0)

**Reviewer role:** multisport endurance/strength coach (triathlon, ultra, hybrid athlete).
**Scope:** the deterministic coaching engine (`03_CoachEngine.gs`), the prompts and schemas
(`04_AIRouter.gs`), the orchestration (`06_Main.gs`), and the surfaces that expose coaching state
(`07_WebApp.gs`, `Index.html`).
**Baseline:** v1.0.0 — production-hardened code, but the coaching *science* was still v0.9-beta.

## How "10/10" is defined here

10/10 does **not** mean "a perfect coach" — no algorithm is. For this project it means, for every
capability in the original template:

1. the capability exists and is **evidence-aligned** in its defaults;
2. it is **enforced in code**, not merely requested in a prompt;
3. it is **observable** (dashboard/diagnostics) and **tested**;
4. known limitations are **documented rather than hidden**.

Against the original template (universal load engine, 28-day ACWR, macro-season periodisation,
deterministic gatekeeper, hard/easy guardrails, race locks, token optimisation) the engine now
meets that definition. Section 5 lists what it still cannot do, honestly.

## 1. Scorecard (v1.0.0 → v1.1.0)

| Capability | Before | After | What changed |
|---|---|---|---|
| Load quantification (TSS · HR-TRIMP · strength RPE) | 8 | 9 | Long easy sessions no longer mis-tagged as intensity work; per-sport volume now recorded |
| Load monitoring (ACWR) | 6 | 10 | Added EWMA ACWR, Foster monotony/strain, sustained-high-load streak and a deload signal |
| Planned-vs-actual comparison | 5 | 10 | **Cross-sport masking fixed**: a 40 km ride can no longer "cover" a missed 8 km run; race days exempt; recovery weeks suppressed; taper only flags over-reaching |
| Intensity distribution (80/20) | 3 | 10 | Zones added; prompt enforces 80/20; validator rebalances hard-heavy plans |
| Weekly progression & deload | 4 | 9 | Validator clamps week-over-week volume to +15%; 4-week deload rule in prompt; sustained-high-ACWR deload flag (a 14-day block cannot itself contain a 4th-week deload) |
| Taper & race week | 5 | 10 | Type-aware taper table (5K→Ultra/triathlon), no HARD in the last 3 days, race-week rules, ±3-day race window protected from AI edits |
| Training zones | 2 | 10 | Karvonen HR zones + Coggan power zones computed from the athlete's own data, shown in the UI, and handed to the model as authoritative |
| Illness / fatigue handling | 4 | 10 | `[SICK]` now blocks HARD work server-side for 3 days, regardless of what the model proposes |
| Strength placement | 5 | 9 | Prompt forbids heavy lower-body work before long/HARD sessions; not structurally enforced (single-session model) |
| Multisport specificity | 5 | 9 | `primarySport`, triathlon swim/bike/run/brick guidance, race-type taper; two-a-days remain unsupported (template constraint) |
| Safety guardrails | 8 | 10 | Same-sport 48 h hard spacing, ≤3 hard days/week, long-session caps and no consecutive long days, frequency-driven rest days (1–7 training days, default 4), ≤5 running days/7, ≤3 consecutive running days, ≤5 consecutive strenuous training days |
| Explainability | 6 | 10 | Dashboard: per-sport 7-day volume, EWMA, monotony, strain, zone table; diagnostics unchanged |

## 2. Template element coverage

| Template element | Status |
|---|---|
| Universal load engine (Power TSS, HR-TRIMP, Strength RPE/Sets) | ✅ complete; strength uses sets×RPE, swim/row by duration |
| Date-accurate 28-day ACWR | ✅ complete + EWMA cross-check |
| Macro-season periodisation (Base → Peak → Taper → Post-race) | ✅ complete, now race-type aware |
| Deterministic gatekeeper / ~95% token savings | ✅ preserved: normal days still spend 0 AI calls |
| Hard/easy guardrails and locked races | ✅ strengthened (race window, illness, same-sport spacing) |
| Hevy / Strava ingestion, race builder, nutrition toggle | ✅ unchanged |
| Multi-model discovery + fallback | ✅ unchanged |

## 3. What was implemented (files)

- **`03_CoachEngine.gs`** — per-sport comparison (`comparePlannedVsActual`), `sportFamily`,
  `hrZones`, `powerZones`, `computeLoadInsights` (EWMA, monotony, strain, streak),
  race-type taper table, `primarySport`/`raceWeek`, recovery/taper suppression, illness rule,
  race-window and illness patch guards, plan validator (progression, deload-safe growth,
  rest days, consecutive-day cap, hard density/spacing, 80/20, long-session caps, phase rules).
- **`04_AIRouter.gs`** — prompts rewritten for multisport: zones, 80/20, 4-week deload, brick
  sessions, strength placement, taper/race week, illness, "preserve the long session".
- **`06_Main.gs`** — single 7-day fetch feeds both the evaluated day and per-sport volume;
  zones computed once and passed to both prompts; illness block date computed from triggers;
  `seasonCtx` passed to the plan validator; `SPORT_VOLUME_7D` persisted.
- **`02_Providers.gs`** — `summarizeSportVolume()`.
- **`07_WebApp.gs` / `Index.html`** — zones table, per-sport weekly volume, EWMA/monotony/strain.
- **`99_Tests.gs` / `tests/run-tests.js`** — 24 self-test blocks and 15 Node suites, including
  the new domain tests (cross-sport masking, recovery suppression, illness blocking, taper,
  80/20, weekly progression, zones, race-window protection, load-quality metrics).

## 4. Coach's reasoning for the key defaults

- **≥80% easy duration** — Seiler/80-20 and the pyramidal-to-polarised evidence for endurance
  athletes; it is the single cheapest guard against "grey zone" drift, which the LLM cannot see.
- **≤3 hard days/week, ≥48 h same-sport spacing** — practical recovery for high-intensity work;
  cross-sport hard work is allowed closer because the local strain differs.
- **+15% weekly load ceiling, deload every 4th week** — standard injury-risk guidance; 14-day
  plan blocks can only show the ceiling, so deload is prompted + flagged from load history.
- **Taper by race type** (5K 5d → half 10d → marathon 14d → ultra 21d, ×0.6 for B races) —
  duration of taper scales with the event's demand and the athlete's priority.
- **Race window ±3 days untouchable** — the last thing an adaptive system should do is insert
  intervals into race week; protecting it is safer than trusting a model.
- **Illness blocks intensity, not movement** — light movement may be fine; hard work is not.
- **Zones from the athlete's own data** — a model guessing absolute bpm is the most common source
  of bad endurance prescriptions; Karvonen/Coggan ranges are defensible and transparent.

## 5. Honest limitations (documented by design)

1. **No wearable readiness ingest.** HRV, resting HR trend and sleep are not read automatically
   (Strava does not expose them). As of v1.7.0, athletes can record a daily manual check-in
   (sleep, energy, soreness, stress, pain, resting HR, sick/injured/travel flags) and post-session
   feedback; the engine still uses tags, HR drift and load history. `Providers.fetchReadinessSignals()`
   remains an extension point for wearable providers.
2. **One session per calendar day.** Two-a-days are not supported; triathletes who need doubles
   must split sessions manually. This is a template/calendar-model constraint, not a prompt bug.
3. **Load is a proxy.** Running load uses duration/HR (no threshold-pace IF), swimming has no CSS
   model, strength load is sets×RPE. Comparisons are internally consistent, not laboratory-grade.
4. **HR drift can false-positive** with heat, caffeine, altitude, illness or a bad optical HR
   reading; the flag asks the coach to review, it does not disqualify a session.
5. **ACWR is a population heuristic.** Individual tolerance varies; the thresholds (1.35 high,
   0.70 low) are conventional, not personal.
6. **Race-pace specificity is prompt-driven.** The validator enforces *safety* (no hard work in
   taper, no race-window edits), not *quality* of the main sets.
7. **The model can still write a mediocre session** within the guardrails. Validators constrain
   structure and risk; they cannot judge exercise selection the way a human coach would.
8. **Not medical advice.** The app does not know injuries, pregnancy, cardiac history or
   medication. It is a planning aid — see the disclaimer in `README.md`.

## 6. Verification

```
node tests/run-tests.js        # 29 suites, all passing in UTC / Tokyo / Los Angeles
node tests/check-ui-syntax.js  # inline UI JS + a11y contract
node tests/check-docs.js       # documentation links/anchors/sections
node tests/secret-scan.js      # no committed secrets
```

New domain assertions include: ride cannot mask a missed run; recovery week produces zero
coaching triggers; `[SICK]` blocks a HARD escalation server-side; taper removes HARD work within
3 days of a race; 80/20 rebalances a hard-heavy block; weekly growth is clamped; rest days are
guaranteed; zones are monotonic and bounded; monotony/EWMA behave on flat vs varied load.
