# Security audit — 2026-12-14 (v1.4.1)

**Scope:** `src/*.gs`, `src/Index.html`, `src/appsscript.json`, installers (`install-appsscript.*`),
Android launcher (`android/`), tests, repo secret hygiene.
**Method:** manual review of trust boundaries + automated checks (`secret-scan`,
`check-code-quality`, 19 test suites, browser checks). No external scanner or penetration test was
available/authorised; this is a code review, not a formal certification.

## Findings fixed

| Severity | Finding | Fix |
|---|---|---|
| High | `Auth.isOwner()` returned `true` when the effective (owner) email could not be resolved, allowing an authenticated caller through | Fail closed: both active and effective emails must be present and match |
| Medium | OAuth CSRF: Strava `state` was only checked when present, and pasting only `code` was accepted | `state` is now required and must match the generated value; code-only input rejected; state consumed on success |
| Medium | Saved model ID was unvalidated and interpolated into the Gemini URL path | `AIRouter.isValidModelId()` allowlist (`[A-Za-z0-9][A-Za-z0-9._-]{0,79}`) enforced on save and call; URL segment is `encodeURIComponent` |
| Medium | Model list cache was not tied to the API key: changing/removing the key could serve the previous account’s model list | `AIRouter.clearModelCache()` on key save/clear; client resets model options on key changes |
| Medium | “Auto” model scoring could rank a non-Flash premium model (e.g. `hydrogen`) as a free Flash candidate | Auto now accepts only Flash/Flash-Lite suffixes; all other models remain manually selectable from the fetched list |
| Low | Installers executed unpinned `@google/clasp@latest` via npx (supply-chain risk) | Default pinned to validated `3.4.1`; override with `-ClaspTag` / `CLASP_TAG` |
| Low | `uiSaveApiKeys` wrote the Gemini key before validating the Strava client ID, leaving a partially saved form | All fields validated before any write |

## Confirmed safe / already in place

- **Secrets:** API keys live only in Script Properties; never in git, source, logs or error emails.
  `.clasp.json` / `.clasprc.json` are gitignored; history scan finds only placeholder `AIza...` text.
- **Access control:** manifest pins `executeAs: USER_DEPLOYING`, `access: MYSELF`; every `ui*` endpoint
  and `getDashboardState` calls `Auth.assertOwner()` (enforced by `check-code-quality`). `doGet`
  shows no data to non-owners.
- **XSS:** all server data reaching `innerHTML` is passed through `escapeHtml`; free text uses
  `textContent`; model options are built with `new Option()`; toasts use `textContent`. External
  links use `rel="noopener"`/`noopener noreferrer`.
- **Prompt injection:** AI output is re-validated (`validateGeneratedPlan`, `validatePatches`);
  athlete notes are labelled as data and output is length-capped; profile text is not auto-saved.
- **Input validation:** HR/FTP ranges, race enums/date/name, key shapes, text lengths, refresh/flag
  booleans, model IDs. API keys are never returned to the browser.
- **Android:** `INTERNET` only, cleartext disabled, backup disabled, no exported deep links, URL
  allowlist `https://script.google.com/macros/s/<id>/exec`, no WebView/JS bridge. Debug-signed APK
  is documented as sideload-only, not Play Store distribution.
- **OAuth:** `state` generated per authorise URL, token exchange validates error/missing tokens,
  refresh token rotated and stored, access-token cache cleared on disconnect.
- **Page assets:** Google Fonts + Pexels hero photo are external HTTPS requests; documented in
  `DESIGN_NOTES.md` with how to remove them for zero third-party page requests.

## Residual risks / notes

- Script Properties are readable by anyone with **edit** access to the Apps Script project — do not
  share the project; keys are not encrypted at rest beyond Google account protections.
- The debug-signed APK is for personal sideloading; a Play Store build needs your own release
  keystore and Play signing.
- External font/photo requests are not integrity-pinned (GAS cannot set CSP/SRI headers on the
  hosting page); remove them if that matters to you.
- The web app is single-owner by design; multi-user sharing would require a real backend and is
  out of scope.
- Report vulnerabilities per [`SECURITY.md`](../SECURITY.md).

**Post-audit change (v1.5.0):** per user request, `Auto` now selects a premium model when paid
Gemini access is detected (with Flash fallback) instead of staying Flash-only. The paid/free
label is inferred from the models visible to the API key because Gemini exposes no billing
endpoint. This supersedes the v1.4.1 “Auto excludes premium” row; all other fixes remain.

## Verification

```
19 test suites · check-code-quality (9 scripts, 18 guarded endpoints) · check-installers
(including clasp pin) · check-ui-syntax · check-ui-theme · check-docs · secret-scan
```
New regression tests: owner fail-closed; OAuth state match/missing/consumed; invalid model ID;
cache invalidation on key change; Auto excludes non-Flash; model list includes paid tiers.
