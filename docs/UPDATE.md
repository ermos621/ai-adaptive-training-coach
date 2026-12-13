# Updating an existing installation

This project is deployed **into your own Google account** — there is no central server and no
automatic update. Follow these steps to move from v0.9.x to v1.0.0 (or any future release).

## Rules
1. **Copy every file.** A partial copy mixes versions — it is the most common cause of
   "impossible" bugs after an update.
2. **Your Script Properties are safe.** They live in your project, not in the files, so keys,
   your profile, races, coach memory and run history survive the update.
3. **Do not create a new project** unless you want to start over. Replace files in the
   existing project so your keys and calendar ID stay linked.
4. **Redeploy** after replacing files, and re-open the web app URL.

## Steps (manual copy)
1. Open your project at [script.google.com](https://script.google.com) → **Project Settings**,
   and note your time zone.
2. From the repository's `src/` folder at the release tag, copy **all** of:
   `00_Core.gs`, `01_SetupAndAuth.gs`, `02_Providers.gs`, `03_CoachEngine.gs`,
   `04_AIRouter.gs`, `05_CalendarRepo.gs`, `06_Main.gs`, `07_WebApp.gs`, `99_Tests.gs`,
   `Index.html` (as the HTML file named `Index`) and `appsscript.json`.
3. Keep your **Project Settings → Time Zone** unchanged.
4. Open the web app → **Dashboard → Run Self-Tests**. All built-in tests must pass.
5. **Dashboard → Verify Setup**, then **Diagnostics**. Confirm:
   - version shows `v1.0.0`
   - time zone matches your local zone
   - `meta migrated: yes` (after the first load — v1.0.0 moves legacy metadata into tags)
   - last run status is sensible.
6. **Clear Unlocked Plan is now safe:** it only deletes coach-managed events. You can use it
   once after upgrading if you want the new tag format regenerated cleanly, then
   **Generate 14-Day Plan** again. Personal events and `[RACE]`/`[LOCKED]` events are kept.
7. If you use the nightly trigger, it is preserved. If the dashboard shows `Auto-sync: OFF`,
   click **Enable 10 PM Auto-Sync**.

## Steps (clasp, optional)
```bash
git fetch --tags
git checkout v1.0.0
clasp push            # pushes src/ into the project referenced by .clasp.json
clasp deploy --description "v1.0.0"
```
Then open the web app and follow step 4 onwards above.

## Verify the upgrade
- Dashboard footer shows `v1.0.0`.
- **Last Coach Run** appears (or "Never run" if the trigger has not fired yet).
- Tomorrow's events still exist on your `Training` calendar; their descriptions should be clean
  (no `---COACH_META---` block) because metadata now lives in the event tag.
- `Run Self-Tests` reports all tests passed.

## Rolling back
Check out the previous tag and copy the files again, then redeploy. Events created by v1.0.0
carry metadata in the `coach_meta` tag; v0.9.x reads the legacy description format, so older
versions will treat those events as plain calendar entries (they will not be auto-managed until
regenerated). If you roll back, run **Clear Unlocked Plan** before **Generate 14-Day Plan**.
