# Production Readiness Audit — AI Adaptive Training Coach

**Audit date:** 13 December 2026
**Build audited:** `c44b3df` (`main` == `origin/main`, working tree clean)
**Scope:** `src/*.gs`, `src/Index.html`, `src/appsscript.json`, `tests/run-tests.js`, `.github/workflows/test.yml`, repo root/docs
**Target:** Google Apps Script V8 web app, BYO-project deployment (each user deploys in their own Google account)

**Method:** full source read of all 11 application files; execution of the test suite (locally + under non-UTC timezones); a purpose-built sandbox probe against the real coach code to prove deletion/metadata behaviour; git history and tracked-file secret scan; repo hygiene inspection.

---

## Verdict

| Domain | Score | State |
|---|---|---|
| Application engineering | 6/10 | Sound architecture, one **data-loss bug**, several robustness gaps |
| Security | 7/10 | Clean secret hygiene + escaping; **caller authorisation missing** |
| UX / UI / a11y | 5/10 | Coherent visual shell; destructive-action safety and a11y incomplete |
| DevOps / release | 5/10 | CI exists; **no versioning, no update path, stale tracked script** |

**Bottom line: this audit was performed against v0.9.0-beta, which was not production-ready.**
All 8 blockers below were fixed in **v1.0.0** (see the resolution table at the end and
`CHANGELOG.md`); the analysis is kept as the record of what was wrong and why it mattered.

What is genuinely good and should be preserved: the deterministic 0-token gatekeeper, the code-level training guardrails (`validatePatches`), `escapeHtml` discipline across every `innerHTML` path, no secrets ever committed, modular namespacing, and an existing CI gate with a working sandbox harness.

---

## Resolution status (v1.0.0)

| ID | Finding | Status | Where |
|---|---|---|---|
| BLOCKER-01 | Clear Unlocked Plan deleted personal events | **Fixed** + regression test | `03_CoachEngine.gs` (`hasAppMeta`), `05_CalendarRepo.gs` (`clearUnlockedFuture`), `99_Tests.gs` test 13, `tests/run-tests.js` test 6 |
| BLOCKER-02 | Two metadata formats; generation never tagged | **Fixed** + migration | `05_CalendarRepo.gs` (`writeMeta_`, `ensureMetaMigrated`), `99_Tests.gs` tests 14–15 |
| BLOCKER-03 | Unauthenticated endpoints, unpinned access | **Fixed** + test | `00_Core.gs` (`Auth`), `07_WebApp.gs`, `appsscript.json` `webapp`, `tests/run-tests.js` test 8 |
| BLOCKER-04 | Destructive actions without confirmation | **Fixed** | `Index.html` (`CONFIRMATIONS`, `removeRace`, `clearUnlocked`) |
| BLOCKER-05 | No last-run visibility | **Fixed** + test | `06_Main.gs` (`recordRun_`), `07_WebApp.gs` (`lastRun`), `Index.html` (Last Coach Run), `tests/run-tests.js` test 7 |
| BLOCKER-06 | No version / update path | **Fixed** | `APP_VERSION`, `CHANGELOG.md`, `docs/UPDATE.md` |
| BLOCKER-07 | Tracked `testing.ps1` overwrote the suite | **Fixed** | removed from git, added to `.gitignore` |
| BLOCKER-08 | Timezone-dependent tests | **Fixed** + boundary test | `DateUtil.hourInTz`, harness timezone pin, `tests/run-tests.js` tests 2/12, CI matrix |

Optimizations BE-01..BE-04, BE-06, UX-01..UX-12, the CI hardening and the observability items
were also implemented in v1.0.0; the remaining roadmap items (Phase 2 enhancements) are open by
design.

---

## 1. Critical Fixes (blockers — do not launch without these)

### BLOCKER-01 — "Clear Unlocked Plan" deletes the user's personal calendar events
**Severity: Critical · Files: `src/03_CoachEngine.gs:102`, `src/05_CalendarRepo.gs:125-131`, `src/Index.html:92`**

`parseEvents` sets:

```js
hasTagMeta: !!tagMeta || !!meta
```

`meta` is **always** a populated object (the `extractMeta` heuristic fallback returns one regardless), so `hasTagMeta` is **always `true`**. `clearUnlockedFuture` then treats every event as app-managed:

```js
const isAppManaged = (!!ev.meta && !!ev.meta.managed) || !!ev.hasTagMeta || ev.desc.includes(...);
if ((!ev.meta || !ev.meta.locked) && isAppManaged) { calEv.deleteEvent(); removed++; }
```

Proven with a probe against the real code: a personal event `"Dentist appointment"` (no tag, no meta delimiter, no `managed` flag) is **deleted**, and the UI confirmation text promises the opposite: *"[RACE], [LOCKED] & personal events kept"*.

```
removed count                = 2
personal event still present = false   (expected true)
```

**Fix:** make the flag mean what it says, and require an explicit ownership marker:

```js
// 03_CoachEngine.gs
const hasTagMeta = !!tagMeta || (e.getDescription() || '').includes(Config.DEFAULTS.META_DELIMITER);
// ...
return { ..., hasAppMeta: hasTagMeta, meta };
```

```js
// 05_CalendarRepo.gs — owner check only
const isAppManaged = !!(ev.meta && ev.meta.managed) || !!ev.hasAppMeta;
```

Add a regression test (Appendix B) before touching anything else.

### BLOCKER-02 — Metadata is written two different ways; generation never sets the tag
**Severity: High · Files: `src/05_CalendarRepo.gs:32-34` vs `:100-101`, `src/03_CoachEngine.gs:13-19`**

`writeGeneratedDays` still embeds metadata in the event **description**:

```js
cal.createEvent(d.title, start, end, {
  description: `${d.description}\n\n${Config.DEFAULTS.META_DELIMITER}\n${JSON.stringify(meta)}`
});
```

`applyPatches` writes it to the **tag** and strips it from the description:

```js
calEv.setDescription(bodyText);
if (typeof calEv.setTag === 'function') calEv.setTag('coach_meta', JSON.stringify(updatedMeta));
```

So new plans use the legacy format, edits use the new one, and if `setTag` is ever unavailable the write is skipped **after** the description metadata has already been stripped — silently losing `locked`/`managed`/`tier`.

**Fix:** one writer. Create with `createEvent(title, start, end)` then `setTag('coach_meta', json)`; keep the delimiter only as a read-only legacy fallback for events created by older versions, and add a one-time migration that moves description metadata into tags (see OPT-03).

### BLOCKER-03 — Web App endpoints are unauthenticated and deploy access is not pinned
**Severity: High · Files: `src/07_WebApp.gs:1-5, 80-183`, `src/appsscript.json`**

Every `ui*` function is callable by whoever can reach the web app. Safety depends entirely on a manual deploy-dialog choice ("Who has access: Only myself", `README.md:20`). The manifest pins nothing — there is no `webapp` block. One dropdown slip and any Google user can read goals/races/calendar titles, delete the Strava connection (`uiClearStrava`), overwrite keys (`uiSaveApiKeys`), install triggers, and burn Gemini quota.

**Fix (two layers):**

```json
// appsscript.json
"webapp": { "executeAs": "USER_DEPLOYING", "access": "MYSELF" }
```

```js
// 07_WebApp.gs — defence in depth on every entry point
function assertOwner_() {
  const me = Session.getEffectiveUser().getEmail();
  const caller = Session.getActiveUser().getEmail();
  if (!caller || (me && caller !== me)) throw new Error('Not authorised.');
}
```

Call `assertOwner_()` first in `doGet`, `getDashboardState`, and every `ui*` handler.

### BLOCKER-04 — Destructive actions have no confirmation, and one lies
**Severity: High · File: `src/Index.html:191-193, 296-300, 92`**

Clearing keys is one click, irreversible, and inconsistent with the one action that *does* confirm:

```html
<button class="btn btn-danger" onclick="runAction('uiClearStrava', '...')">Clear Strava</button>
<button class="btn btn-danger" onclick="removeRace(${idx})">Remove</button>
```

`Clear Strava` wipes client id, secret and refresh token → the user must redo OAuth. `Remove` on a race also deletes its locked `[RACE]` calendar event.

**Fix:** `confirm()` on `uiClearStrava`/`uiClearGeminiKey`/`uiClearHevyKey` and `removeRace`, with the specific consequence in the copy. Fix the BLOCKER-01 confirm text to match the actual behaviour.

### BLOCKER-05 — No way to tell whether the nightly robot ran
**Severity: High (operational trust) · Files: `src/06_Main.gs:2-3, 40-57, 73-82`, `src/07_WebApp.gs:54`**

The daily trigger can fail without the user noticing: `SKIPPED` on lock contention returns silently, a thrown error only surfaces as an email (which itself can fail), and the dashboard shows only whether a trigger *exists*, never whether it *ran*. "No changes" and "dead for a week" look identical. For an automation whose whole value is daily adaptation, this is a launch blocker.

**Fix:** persist run telemetry and show it:

```js
props.setProperty('LAST_RUN_AT', new Date().toISOString());
props.setProperty('LAST_RUN_STATUS', status);   // OK_ZERO_TOKENS | ADJUSTED | GENERATED | SKIPPED | ERROR
props.setProperty('LAST_RUN_DETAIL', message.slice(0, 300));
```

Surface `lastRun` in `getDashboardState`, render it on the Dashboard with a stale-run warning (`> 36h`), and log the `SKIPPED` path too.

### BLOCKER-06 — Release identity and update path do not exist
**Severity: High for a BYO distribution · Files: `README.md:3`, `CHANGELOG.md`, repo tags**

No git tag, no version constant in code, one changelog entry. Users copy files into their own project; there is no documented way to take an update without guessing which files changed, and no way for support to know what build a user runs.

**Fix:** `const APP_VERSION = '1.0.0'` in `00_Core.gs`, show it in the footer/dashboard and in the bug-report template; tag `v1.0.0`; publish a GitHub Release with a "replace these files, keep Script Properties, re-run Verify Setup" section plus per-file SHA-256.

### BLOCKER-07 — The committed `testing.ps1` will overwrite the test suite with a stale copy
**Severity: High (repo) · File: `testing.ps1` (tracked, 402 non-empty lines) · `testing.ps1:3, 18, 415`**

It is a local bootstrap generator, hardcodes `C:\Users\ermos\Documents\app strava`, and writes:

- `tests/run-tests.js` ← an **embedded, outdated** harness (no `freezeSandboxClock`, no `getTag` support). Running it destroys the current suite and reintroduces already-fixed failures.
- `.github/workflows/test.yml` ← outside the repo's review flow.

**Fix:** `git rm testing.ps1`, add it to `.gitignore`; if the generator is useful, move it to `tools/` using `$PSScriptRoot` and generate from templates only.

### BLOCKER-08 — Test suite is timezone-dependent (green in CI, red for many contributors)
**Severity: High (quality gate integrity) · File: `tests/run-tests.js:203-224, 250`**

`freezeSandboxClock` pins `'2027-01-05T12:00:00'` **local time** and the test derives morning/evening from `new Date().getHours()`.

Verified by running the suite:

| `TZ` | Result |
|---|---|
| `Europe/London` / `UTC` / `America/Los_Angeles` | 5/5 pass |
| `Asia/Tokyo` | **FAIL** — test 3, `actual 0 !== expected 1` |
| `Pacific/Kiritimati` | **FAIL** — test 2 crashes |

CI is UTC, so it hides this. This also matters for the product: the whole engine is timezone-sensitive.

**Fix:** pin a UTC instant (`'2027-01-05T12:00:00Z'`), derive all dates through `DateUtil` from the frozen clock and the script timezone, assert against `getScriptTimeZone()`-based values only, and add a CI matrix (`TZ=UTC`, `TZ=Asia/Tokyo`).

---

## 2. Application Engineering & Backend

### Already verified working
- Deterministic gatekeeper path spends 0 AI calls (test 2 enforces it via a fetch router that throws on Gemini URLs).
- `validatePatches` enforces locked events, horizon window, date format, back-to-back HARD rejection, and move collisions (unit-tested).
- `validateGeneratedPlan` clamps HARD adjacency and run distance vs recent max.
- ACWR history is idempotent per day (`updateAndComputeACWR` replaces the eval-day entry) and sparse-history-safe.
- Hevy/Strava 15-minute dedupe works; Hevy description parser handles kg/lb/reps/RPE.
- `getDashboardState` returns a Date-free JSON-safe payload (test 5) and parses stored JSON defensively.

### Findings

| ID | Sev | File:line | Finding | Fix |
|---|---|---|---|---|
| BE-01 | Med | `00_Core.gs:64-82` | `Http.fetchWithRetry` never wraps `UrlFetchApp.fetch` in `try/catch`. `muteHttpExceptions` suppresses HTTP status errors only — DNS/timeout/quota exceptions (`Exception: ... service timed out`) abort the whole run instead of retrying. No jitter, no `Retry-After` handling. | `try { res = UrlFetchApp.fetch(...) } catch (e) { retryable = true; }`, add jitter (`base * 2^n * [0.8,1.2]`), honour `Retry-After` on 429, cap total elapsed. |
| BE-02 | Med | `04_AIRouter.gs:110` | `if (/HTTP 40[013]/.test(err.message)) throw err;` aborts the fallback chain. A model-specific **400** (e.g. unsupported `responseSchema` field) or **403** (model not enabled for the key) kills every remaining candidate. Only 404/429/5xx currently fall through. | Fall through on 400/403/404; abort only on `401` (bad key). Distinguish "key invalid" from "model unusable". |
| BE-03 | Med | `07_WebApp.gs:118-120` | Profile numbers are coerced with `parseInt(x) \|\| default` and never range-checked. `maxHR: 5000` or `restingHR > maxHR` yields nonsense HRR load and ACWR. `0` silently becomes the default. | Validate `maxHR 120-230`, `restingHR 30-100`, `restingHR < maxHR`, `ftpWatts 0-600`; return field-level errors to the UI. |
| BE-04 | Med | `05_CalendarRepo.gs:58-62`, `04_AIRouter.gs:163-184` | AI-supplied `newTitle`/`newDescription` are unbounded and the response schema declares no `maxLength`. A drifting model can create enormous events or spam titles. | Clamp: title `slice(0,120)`, description `slice(0,4000)`; add `maxLength` (and `maxItems` on `patches`/`days`) to the schema. |
| BE-05 | Med | `00_Core.gs:84-91` | `Migrations.runIfNeeded` only stamps `SCHEMA_VERSION = 2`; no migration steps exist. It gives false assurance and, combined with BLOCKER-02, the "v2 format" was never actually migrated. Also called outside `try` in `06_Main.gs:6`, so a failure there raises without the error email. | Implement versioned steps (`migrate_1_to_2()`: move delimiter metadata into `coach_meta` tags) or delete the mechanism; move the call inside `try`. |
| BE-06 | Med | `02_Providers.gs:262-267` | `fetchReadinessSignals` is dead code — no adapter implements `fetchReadiness`, so `readiness` is always `{}` yet is passed to the LLM (`06_Main.gs:32,62`) and documented as a feature. | Implement one real readiness provider (resting HR trend / sleep) or remove the plumbing and the doc claim. |
| BE-07 | Low | `02_Providers.gs:112-130` | Pagination advances the cursor to `last.start_date + 1s`, which can skip a second activity starting in the same second; no page cap. | Advance by `per_page`/max-start-time logic, cap pages (e.g. 10) and log truncation. |
| BE-08 | Low | `02_Providers.gs:152-169` | One extra `/activities/{id}` call per strength activity, uncached. A lifting athlete backfilling 28 days can burn dozens of calls per run (Strava 200 req/15 min). | Cache parsed detail by activity id in `CacheService` (6h) and skip fetches when `HEVY_API_KEY` is set (already partially done). |
| BE-09 | Low | `03_CoachEngine.gs:155-160` | `getSeasonContext` (called by the read-only `getDashboardState`) writes pruned races back to Script Properties. A GET mutates state. | Move pruning into `runDailyCoach` / an explicit maintenance function. |
| BE-10 | Low | `05_CalendarRepo.gs:66` | `orig.meta.hasGym` is read without a guard; safe only because `parseEvents` always returns `meta`. Brittle against future callers. | `(orig.meta \|\| {}).hasGym`. |
| BE-11 | Low | `06_Main.gs:2-3` | Lock contention returns `SKIPPED` with no logging and no telemetry; indistinguishable from success in the dashboard. | Log + record `LAST_RUN_STATUS='SKIPPED'` (BLOCKER-05). |
| BE-12 | Low | `04_AIRouter.gs:68` | Hardcoded fallback model IDs (`gemini-4-hydrogen`, `gemini-3.8-flash`, `gemini-3.5-flash-lite`, …) are unverified inventions-if-wrong. If discovery fails **and** these are stale, every AI call fails. | Validate against live `/models` once per release; keep only IDs observed in the account's model list; log which fallback IDs 404. |
| BE-13 | Low | `99_Tests.gs` (whole file) | Ships to every user project and is web-callable (`uiRunSelfTests`). Harmless but exposes internals and adds deploy surface. | Keep, but call it only through a guarded endpoint (BLOCKER-03) and label it "self-test". |

### Architectural recommendations (scalability & reliability)
1. **Single metadata writer + real migration.** Events should have exactly one source of truth: the `coach_meta` tag, with description metadata only as a legacy read path. This removes a whole class of divergence bugs (BLOCKER-01/02, BE-05).
2. **Run ledger for idempotency and resumability.** Add `RUN_LEDGER` (`{date, phase, createdIds, status}`) so a 6-minute hard kill mid-`writeGeneratedDays` can be detected and repaired next run instead of leaving a half-written week that `upcoming.length > 0` then treats as complete.
3. **Execution budget guard.** Wall-clock check (`Utilities` + `Date.now()`) before each network call and before each model candidate; abort cleanly and record status. Cheap, and it converts a silent platform kill into a reported, recoverable failure.
4. **Separate "domain" from "transport" in `Coach`.** `03_CoachEngine.gs` is already mostly pure; the remaining props writes (`getSeasonContext`, `updateAndComputeACWR`) are what make it hard to test. Return values, let `06_Main` persist.
5. **Cache the dashboard.** `getDashboardState` runs a Calendar query + season computation on every page load. A 30–60 s `CacheService` entry is a one-line win and reduces Calendar quota pressure.
6. **Treat Strava/LLM text as untrusted input.** Prompt-injection via activity titles is currently mitigated only by `validatePatches`. Add explicit "data, not instructions" framing in the system prompt and clamp outputs (BE-04). Validation already blocks the dangerous actions — keep that invariant and test it.

---

## 3. Security

| ID | Sev | Evidence | Assessment / Fix |
|---|---|---|---|
| SEC-01 | High | `07_WebApp.gs:1-183`, `appsscript.json` | **No caller authorisation and no manifest access pinning.** See BLOCKER-03. |
| SEC-02 | Med | `01_SetupAndAuth.gs:26-36` | OAuth URL has no `state` parameter → no CSRF binding on the code exchange. Single-user localhost flow makes it low impact, but it is free to add. | Add `&state=<random>` stored in properties and verify on `uiConnectStrava`. |
| SEC-03 | Med | `01_SetupAndAuth.gs:41-54`, `02_Providers.gs:46-61` | Correctly validates `data.error` / missing tokens. Good. Residual: no scope verification — a user who denies `activity:read_all` gets a confusing downstream 401 rather than a clear "reconnect and grant activity access". | Store and check `scope` from the token response; surface a specific reconnect prompt. |
| SEC-04 | Low | `06_Main.gs:78` | Error email sends `err.stack` — can include provider response bodies. No known secret is included (keys travel in headers, not URLs), but it leaks internals to the user's own inbox. Acceptable; consider truncation. | Truncate to ~2k, strip bodies. |
| SEC-05 | Low | `Logger.log` (14 sites) | Activity names, model names, and URLs are logged. No secrets. For a private project this is fine; note it if the repo ever becomes multi-user. | Keep; never log headers/payloads. |
| SEC-06 | Info | git history scan | **Clean:** `git log --all -S"AIza"` and `-S"refresh_token"` match only the placeholder commit; tracked-file grep finds only `AIzaSy...` placeholder in `Index.html:182,287`; `.clasp.json` is ignored and was never committed. | Maintain with a `gitleaks` CI step (OPT-06). |
| SEC-07 | Info | `appsscript.json:6-12` | Scopes are defensible: `calendar` (needed for `createCalendar`), `script.external_request` (UrlFetch), `script.send_mail` (MailApp), `script.scriptapp` (triggers), `userinfo.email` (`Session...getEmail()`). | Document the justification per scope in README; re-test whether `userinfo.email` is still required. |
| SEC-08 | Info | `Index.html` escaping audit | **No XSS found.** Every `innerHTML` insertion of server data is wrapped in `escapeHtml` (`:239,247-251,266,298`); free text (`coachMemory`, phase, ACWR) uses `textContent`. `escapeHtml` covers `& < > " '`. | Keep; add a lint rule forbidding raw `innerHTML` with interpolation. |

---

## 4. UX / UI / Accessibility

Design language is coherent (dark slate cards, cyan accent, pill badges) and the copy is unusually good for a beta. The gaps are safety, feedback, and accessibility.

| ID | Sev | File:line | Finding | Fix |
|---|---|---|---|---|
| UX-01 | High | `214, 397-403` | Toast has no `role="status"` / `aria-live` — every save, error, and generated-plan result is invisible to screen readers. | `<div id="toast" role="status" aria-live="polite" aria-atomic="true">`; use `role="alert"` for errors. |
| UX-02 | High | `2` | `<html>` has no `lang` attribute → wrong pronunciation/language detection. | `<html lang="en">`. |
| UX-03 | High | `191-193, 296-300, 92` | Destructive actions without confirmation; one confirm message contradicts behaviour. | See BLOCKER-04. |
| UX-04 | High | `06_Main.gs`, `54` | No "last run / last sync" anywhere in the UI. Highest-impact trust gap in the product. | See BLOCKER-05. |
| UX-05 | Med | `59-64, 390-395` | Tabs are 4 `onclick` buttons with no tab semantics: no `role="tablist"/"tab"/"tabpanel"`, no `aria-selected`, no `aria-controls`, no arrow-key movement. | Add roles, `aria-selected`, `tabindex="-1"` on inactive tabs, Arrow/Home/End keys, focus the panel on switch. |
| UX-06 | Med | `42, 400` | Toast contrast: white on `#0284c7` ≈ **4.1:1** — below WCAG AA 4.5:1 for normal text. (Error toast `#dc2626` ≈ 4.8:1 passes.) | Darken info toast to `#0369a1` (≈5.9:1) or use dark text. |
| UX-07 | Med | `33-36, 21` | No `:focus-visible` styles; buttons are `border:none`, so keyboard focus relies on the UA default, which is inconsistent on dark backgrounds. | Global `:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }`; also style `input:focus`. |
| UX-08 | Med | `30, 107, 202` | Missing `color-scheme: dark` — native controls (date picker icon, scrollbars, autofill) render light-on-dark and can disappear. | `:root { color-scheme: dark; }`. |
| UX-09 | Med | `220-222` | `setBusy` disables **every** button globally with opacity only; no `aria-busy`, no per-action spinner, and `openStravaOAuth` (`366-371`) calls it not at all. Popup blocked by the browser → silent no-op. | Track the originating button, add `aria-busy="true"` + spinner on it; wrap `openStravaOAuth` in `setBusy` and handle a `null` return from `window.open` with a fallback link. |
| UX-10 | Med | `241-244` | Setup banner keys off `gemini && stravaConnected` only; trigger off → banner hidden → user believes setup is done but nothing runs nightly. | Include `triggerActive` in `needsSetup`; show a distinct "Auto-sync is off" state. |
| UX-11 | Med | `152-154` | Numeric inputs have no `min`/`max`/`step` and the server does not validate; bad values silently degrade the coaching maths (`07:118-120`). | Add HTML constraints **and** server-side validation (BE-03) with inline error text. |
| UX-12 | Med | `182-188` | API-key inputs lack `autocomplete="off"` (and `spellcheck="false"`); password managers may autofill credentials into key fields. | Add attributes; `autocomplete="new-password"` on the secret. |
| UX-13 | Low | `287-289` | Saved-state feedback inconsistent: Gemini/Client ID/Hevy show "Saved ✓" placeholder, `keyStravaSecret` never does. | Show `Saved ✓ (enter to replace)` for the secret too. |
| UX-14 | Low | `42, 33` | Fixed toast `max-width:380px; right:18px` overflows on ≤360 px screens; button padding gives ~36 px tap height (<44 px recommendation). | `left: 16px; right: 16px; max-width: none` on mobile; `min-height: 44px` for primary actions. |
| UX-15 | Low | `145` | Heading "Athlete Profile & Timeless Google AI" and the hardcoded model `<option>` list (`158-166`) will both age badly; model pins will silently disappear from Gemini if retired. | "Athlete Profile & AI"; populate pins from `/models` discovery, and label the free-text pins as advanced. |
| UX-16 | Low | `107, 250` | "28-Day ACWR (Fatigue Ratio)" mislabels acute:chronic workload ratio; the tooltip-free `1` value reads as an error. | "Acute:Chronic Workload Ratio" + a one-line explanation and a green/amber/red band. |
| UX-17 | Low | `390-395` | Active tab not persisted; a refresh returns to Dashboard mid-configuration. | Store in `localStorage`/`sessionStorage` or the URL hash. |

**Quick wins (<1 h each):** `lang="en"`; `role="status"` on the toast; `color-scheme: dark`; `:focus-visible` outline; confirm on the three Clear buttons; include `triggerActive` in the setup banner; add `autocomplete="off"` to key fields.

---

## 5. DevOps & Deployment

### Checklist A — Pre-launch repository
- [ ] Delete `testing.ps1` (BLOCKER-07); add to `.gitignore`.
- [ ] Add `APP_VERSION` constant and surface it; tag `v1.0.0`; write a real `CHANGELOG` entry and a GitHub Release with per-file checksums.
- [ ] Add `docs/UPDATE.md`: replace files, keep Script Properties, re-run Verify Setup, confirm trigger still installed.
- [ ] Pin `appsscript.json` `webapp` block (`executeAs: USER_DEPLOYING`, `access: MYSELF`).
- [ ] Fix `docs/USER_GUIDE.md:40` — `LAST_EVALUATED_DATE` is documented but **does not exist** in code (doc drift). Verify every property name in the guide against `grep` output.
- [ ] Add `SECURITY.md` (private disclosure, "keys stay in your own project") and `dependabot.yml`.
- [ ] Enable branch protection on `main`: require PRs, require the `Coach Test Suite / test` check, disallow force-push.
- [ ] Confirm no backup dirs are ever staged: `git status --ignored` shows `src_backup_*/`, `apply-fixes.ps1` (93 KB), `Harness test/` correctly ignored.

### Checklist B — Hardening `appsscript.json` and runtime operations
- [ ] Pin `webapp` access (BLOCKER-03).
- [ ] Add an owner guard on every endpoint (BLOCKER-03).
- [ ] Move `Migrations.runIfNeeded` inside the `try` in `runDailyCoach` (`06_Main.gs:6`).
- [ ] Persist run telemetry (`LAST_RUN_AT/STATUS/DETAIL`) and add a heartbeat: if `LAST_RUN_AT` is older than 36 h, show a dashboard warning and (optionally) email once.
- [ ] Add an execution-budget guard (elapsed-time abort) to survive the 6-minute ceiling without leaving a half-written week.
- [ ] Switch `Logger.log` → `console.info/warn/error` so Cloud Logging gets severity levels and can support log-based alerts; keep `exceptionLogging: STACKDRIVER`.
- [ ] Emit one JSON summary line per run: `{status, tokensUsed: 0|1, models, durationMs, created, patched, triggers}` — this makes the "95% token savings" claim measurable.
- [ ] Document quota expectations: UrlFetch 20k/day, MailApp 100/day, 90 min/day trigger time, Strava 200 req/15 min. One run/day is comfortably inside, except the 6-minute wall (see above).
- [ ] Document each OAuth scope's justification in the README.

### Checklist C — User-facing install (make this the canonical README flow)
- [ ] Create project → Project Settings → show manifest → **set your time zone** (not `Etc/UTC`).
- [ ] Paste all `src/` files once (never partially); `Index.html` as HTML file named `Index`.
- [ ] Deploy → Web app → **Execute as: Me**, **Who has access: Only myself**.
- [ ] Save Gemini key + Strava client id/secret (callback domain `localhost`).
- [ ] Open Strava authorize → copy the full `http://localhost/exchange_token?...` URL → paste & connect.
- [ ] **Verify Setup** → **Generate 14-Day Plan** → **Enable 10 PM Auto-Sync**.
- [ ] Confirm: dashboard shows `10 PM ON` **and** a last-run time; tomorrow's events appear on `Training`.
- [ ] Optional: add a race; add `[TIRED]`/`[SORE]` tags; prefix personal items `[NOTE]`.

### CI/CD improvements

Current gate (`test.yml`) is decent but thin: it only runs the Node harness. The harness *does* catch syntax errors in `.gs` (it evaluates every file in a VM), but nothing validates `appsscript.json`, the 24 KB inline JS in `Index.html`, or leaks.

```yaml
name: Coach Test Suite
on:
  push: { branches: [ main ] }
  pull_request: { branches: [ main ] }
permissions:
  contents: read
jobs:
  test:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    strategy:
      matrix:
        tz: [ UTC, Asia/Tokyo ]          # BLOCKER-08 guard
    env:
      TZ: ${{ matrix.tz }}
    steps:
      - uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683 # v4.2.2 (pin SHA)
      - uses: actions/setup-node@39370e3970a6d050c480ffad4ff0ed4d3fdee5af # v4.1.0
        with: { node-version: '20' }
      - name: Validate manifest
        run: node -e "JSON.parse(require('fs').readFileSync('src/appsscript.json','utf8'))"
      - name: Syntax-check UI inline JS
        run: |
          node -e "const fs=require('fs'),s=fs.readFileSync('src/Index.html','utf8');
          const m=[...s.matchAll(/<script>([\s\S]*?)<\/script>/g)];
          m.forEach((x,i)=>{require('vm');new (require('vm').Script)(x[1],{filename:'Index.html#'+i});});"
      - name: Secret scan
        uses: gitleaks/gitleaks-action@v2
      - name: GAS sandbox & integration tests
        run: node tests/run-tests.js
```

Optional maintainer-only deploy job (not for BYO users): `clasp push` + `clasp deploy` using `SCRIPT_ID` and `CLASPRC_JSON` repository secrets, gated on a `v*` tag.

### Observability proposal within GAS limits
1. **Per-run summary line** (above) → Cloud Logging; create a log-based metric on `status != "OK_ZERO_TOKENS|ADJUSTED|GENERATED"`.
2. **Run telemetry properties** → dashboard "Last run" + stale warning; this is the dead-man's switch that a BYO user can actually see.
3. **Weekly heartbeat email** (opt-in) summarising runs, failures, tokens spent, and whether the trigger fired — also confirms MailApp works.
4. **Error email already exists** (`06_Main.gs:73-82`) — keep, but add the run id/status and truncate the stack.

---

## 6. Roadmap

### Phase 0 — Critical Fixes (pre-launch, ~1–2 days)
| # | Item | Ref | Effort |
|---|---|---|---|
| 1 | Fix `hasTagMeta` + owner-only delete in `clearUnlockedFuture`; add regression test | BLOCKER-01 | 2 h |
| 2 | Single metadata writer: `setTag` on creation, migration of description metadata, keep legacy read | BLOCKER-02 | 3 h |
| 3 | `assertOwner_()` on all endpoints + pin `webapp` access in manifest | BLOCKER-03 | 1 h |
| 4 | Confirmations on Clear Strava/Gemini/Hevy and Remove Race; correct the misleading copy | BLOCKER-04 | 1 h |
| 5 | Run telemetry + dashboard "Last run" + stale warning + log `SKIPPED` | BLOCKER-05 | 3 h |
| 6 | `APP_VERSION`, git tag `v1.0.0`, GitHub Release, `docs/UPDATE.md` | BLOCKER-06 | 2 h |
| 7 | `git rm testing.ps1`; ignore it | BLOCKER-07 | 10 min |
| 8 | Timezone-hermetic tests + CI `TZ` matrix | BLOCKER-08 | 2 h |

### Phase 1 — Optimizations (v1.0.x, ~2–3 days)
- BE-01 retry `try/catch` + jitter + `Retry-After`; BE-02 fallback on 400/403; BE-03 input validation; BE-04 output clamping + schema limits.
- Execution-budget guard + `RUN_LEDGER` repair path; move `Migrations` inside `try`.
- Real migration (or delete `SCHEMA_VERSION`); add tests for `clearUnlockedFuture`, `writeGeneratedDays`, season phases, `Http` retry, `uiSaveRaces`, `doGet` guard (Appendix B).
- UX-01..UX-12 (a11y semantics, focus, contrast, `color-scheme`, busy states, setup banner).
- CI: pinned action SHAs, manifest/HTML validation, gitleaks, branch protection, `SECURITY.md`, Dependabot.
- Observability: `console.*` severity, JSON run summary, weekly heartbeat.
- Cached dashboard state; cached activity-detail fetches; validate fallback model IDs against live `/models`.
- Fix doc drift (`LAST_EVALUATED_DATE`) and rewrite the guide against actual property names.
- Remove or implement readiness plumbing (BE-06).

### Phase 2 — Feature Enhancements (post-1.0)
- **Onboarding wizard**: a single guided path with per-step validation and "done" states, replacing the static setup banner.
- **Strava OAuth without the localhost copy-paste**: a deployed web app callback (`doGet` with `?code=`) removes the single most confusing step in the product.
- **Coaching insight surface**: ACWR trend sparkline, weekly load vs plan chart, "why the coach changed today" explaining the gatekeeper trigger.
- **Undo**: snapshot of the last applied patch set with one-click revert.
- **Plan export** (`.ics`) and shareable weekly summary.
- **Readiness integrations** (Oura/Whoop/Garmin HRV) behind the existing `Providers` registry — this also retires BE-06.
- **Light theme + reduced-motion support**; `prefers-color-scheme` respected.
- **Localisation** of UI strings; per-user timezone auto-detection with a guided fix.
- **In-UI changelog/version + "update available"** hint driven by a GitHub Releases fetch.
- **Multi-athlete/coach mode** if the product direction changes from BYO single-user (would need a real backend decision — GAS is not the right substrate for multi-tenant).

---

## Appendix A — Verification evidence

```
$ git log --oneline -1 && git rev-parse HEAD && git ls-remote origin main
c44b3df Migrate coach meta to event tags, harden APIs & dashboard, add key clearing
c44b3dfc1cfba7aa8b7d69c35a82dea41f7c7806
c44b3dfc1cfba7aa8b7d69c35a82dea41f7c7806   refs/heads/main

$ node tests/run-tests.js          # Europe/London, UTC, America/Los_Angeles
ALL 5 TEST SUITES PASSED!
$ TZ=Asia/Tokyo node tests/run-tests.js        -> FAIL (test 3, 0 !== 1)
$ TZ=Pacific/Kiritimati node tests/run-tests.js -> FAIL (test 2 crash)
```

Deletion-bug probe (real `Coach.parseEvents` + `CalendarRepo.writeGeneratedDays` + `CalendarRepo.clearUnlockedFuture`, fake calendar, personal event `"Dentist appointment"`):

```
METADATA INCONSISTENCY CHECK
  personal event -> hasTagMeta     = true (expected false)
  personal event -> meta.managed   = undefined
  managed event  -> description has delimiter = true
  managed event  -> hasTagMeta     = true

CLEAR-UNLOCKED-FUTURE CHECK
  removed count                = 2
  personal event still present = false (expected true)
  managed event  still present = false (expected false)
```

Secret scan:

```
$ git grep -n -I -E 'AIza[A-Za-z0-9_-]{10,}'
src/Index.html:182: ... placeholder="AIzaSy..."      (placeholder only)
$ git log --all -S'AIza' --oneline          -> cf82b84 (placeholder introduction)
$ git ls-files | grep clasp                 -> .clasp.json.example only
```

## Appendix B — Test coverage gaps (why these bugs survived CI)

Covered today: date math, meta heuristics, patch guardrails, ACWR sparse history, gatekeeper rules, Hevy parser, 0-token path, patch application, dashboard JSON safety.

**Not covered — each maps to a blocker above:**
1. `clearUnlockedFuture` deletes only app-managed events (BLOCKER-01) — no test at all.
2. `writeGeneratedDays` writes metadata in the tag format (BLOCKER-02).
3. `doGet`/`ui*` reject a non-owner caller (BLOCKER-03).
4. `Http.fetchWithRetry` retries on a thrown network exception, not just 5xx (BE-01).
5. `invokeJson` falls through on a model-specific 400/403 (BE-02).
6. `getSeasonContext` phase transitions: BASE_BUILD → PEAK_SPECIFICITY → TAPER → RACE_DAY → POST_RACE_RECOVERY.
7. `uiSaveRaces` rejects invalid dates and de-duplicates.
8. Timezone matrix (BLOCKER-08).
9. `runDailyCoach` returns `SKIPPED` without mutating state when the lock is held.

## Appendix C — Files reviewed

`src/00_Core.gs` (91), `src/01_SetupAndAuth.gs` (109), `src/02_Providers.gs` (280), `src/03_CoachEngine.gs` (408), `src/04_AIRouter.gs` (188), `src/05_CalendarRepo.gs` (151), `src/06_Main.gs` (86), `src/07_WebApp.gs` (183), `src/99_Tests.gs` (169), `src/Index.html` (410), `src/appsscript.json`, `tests/run-tests.js` (425), `.github/workflows/test.yml`, `.gitignore`, `.clasp.json.example`, `README.md`, `docs/USER_GUIDE.md`, `CHANGELOG.md`, `CONTRIBUTING.md`, `testing.ps1`.
