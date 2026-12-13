# Updating an existing installation

This project is deployed **into your own Google account** — there is no central server and no
automatic update. These steps move an existing install to the current release (**v1.1.0**);
they also work for future releases.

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
   - version shows `v1.1.0`
   - time zone matches your local zone
   - `meta migrated: yes` (v1.0.0+ moves legacy metadata into tags; unchanged in 1.1.0)
   - last run status is sensible.
6. If the dashboard shows `Auto-sync: OFF`, click **Enable 10 PM Auto-Sync**.

## Upgrading to v1.1.0 specifically
- **No data migration is required.** Properties, calendar events and tags are unchanged; the new
  `SPORT_VOLUME_7D` property is generated automatically on the next run.
- **Your coach will now be stricter.** Generated and patched sessions are validated for 80/20
  distribution, weekly progression, rest days, hard-session spacing, long-session caps, taper and
  race windows. Some AI-proposed sessions will be demoted to easy work by the code — this is
  intentional, not a bug.
- **Add races in the race builder** if you want race-type-aware tapering (5K vs marathon vs
  ultra/triathlon differ).
- **Set Max/Resting HR and FTP** in the profile so the new zone table is accurate; the AI
  prescribes those exact ranges.
- **Learn the flags:** `[SICK]` now blocks hard sessions for 3 days; `[LOCKED]` protects a
  session from AI edits; `[RACE]` defines a protected race week.

## Steps (clasp, optional)
```bash
git fetch --tags
git checkout v1.1.0
clasp push            # pushes src/ into the project referenced by .clasp.json
clasp deploy --description "v1.1.0"
```
Then open the web app and follow step 4 onwards above.

## Verify the upgrade
- Dashboard footer shows `v1.1.0`.
- **Best-effort checks:**
  - **Last Coach Run** appears (or "Never run" if the trigger has not fired yet).
  - **This Week by Sport** shows swim/ride/run/strength volume.
  - **Athlete Profile & AI → Training Zones** shows HR (and power, if FTP set) ranges.
  - Tomorrow's events still exist on your `Training` calendar; descriptions should be clean
    (no `---COACH_META---` block) because metadata lives in the event tag.
- `Run Self-Tests` reports all tests passed.

## Rolling back
Check out the previous tag (for example `v1.0.0`), copy the files again, then redeploy. Events
created by newer versions carry metadata in the `coach_meta` tag, which older versions do not
read; if you roll back, run **Clear Unlocked Plan** before **Generate 14-Day Plan** so the plan is
regenerated in the older format.
