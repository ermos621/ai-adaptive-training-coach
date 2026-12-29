# Updating an existing installation

This project is deployed **into your own Google account** — there is no central server and no
automatic update. These steps move an existing install to the current release (**v1.10.2**);
they also work for future releases.

## Rules
1. **Copy or upload every file.** A partial update mixes versions — the most common cause of
   "impossible" bugs after an update.
2. **Your Script Properties are safe.** They live in your project, not in the files, so keys,
   your profile, races, coach memory and run history survive the update.
3. **Do not create a new project** unless you want to start over. Update the existing project so
   your keys and calendar ID stay linked.
4. **Redeploy** after updating, and re-open the web app URL.

---

## Fast path — the installer (recommended)

From the current release folder:

```powershell
# Windows
.\install-appsscript.ps1            # reuses .clasp.json -> updates the SAME project
```
```bash
# macOS / Linux
./install-appsscript.sh
```

It detects the existing `.clasp.json`, pushes all 11 files, creates a new version and a new
deployment, then prints the URL. First-time users should read **Step 5 → Option A** in the
[README](../README.md) for prerequisites (Node.js + the Apps Script API toggle).

> **Keep the same web app URL:** after the installer runs, open the editor →
> **Deploy → Manage deployments → ✏️ → Version: New version → Deploy**. That updates the existing
> deployment instead of adding a new one, so your bookmarked URL keeps working.

**Attaching to a project you installed by hand:** pass the id from the editor URL
(`script.google.com/home/projects/<ID>/edit`):

```powershell
.\install-appsscript.ps1 -ScriptId <ID> -DryRun   # preview first
.\install-appsscript.ps1 -ScriptId <ID>
```

---

## Manual path

1. Open your project at [script.google.com](https://script.google.com) → **Project Settings**,
   and note your time zone.
2. From the release's `src/` folder, copy **all** of:
   `00_Core.gs`, `01_SetupAndAuth.gs`, `02_Providers.gs`, `03_CoachEngine.gs`,
   `04_AIRouter.gs`, `05_CalendarRepo.gs`, `06_Main.gs`, `07_WebApp.gs`, `99_Tests.gs`,
   `Index.html` (as the HTML file named `Index`) and `appsscript.json`.
3. Keep your **Project Settings → Time Zone** unchanged.
4. Open the web app → **Dashboard → Run self-tests**. All built-in tests must pass.
5. **Dashboard → Check my setup**, then **Show diagnostics**. Confirm:
   - version shows `v1.10.2`
   - time zone matches your local zone
   - `meta migrated: yes` (v1.0.0+ moves legacy metadata into tags; unchanged since)
   - last run status is sensible.
6. If the dashboard shows `Nightly updates: Off`, click **Turn on nightly updates**.

---

## Upgrading to v1.10.2 specifically

- **Repair nightly schedule:** More coach tools → **Repair nightly schedule** removes duplicate
  `runDailyCoach` / `sendMorningReminder` triggers in this install and installs one of each
  (reminder only if it was enabled). Use it if two emails arrive from the same version.
- Digest emails now end with a **Project:** link to the Apps Script project that sent them; the
  first line still shows version + install id.

## Upgrading to v1.10.1 specifically

- **No data migration.** Re-run the installer or copy `src/` as usual.
- Coach emails now show `v1.10.1 · install <first 10 chars of the project id>`; **Show diagnostics**
  shows the same id. This makes a second/old install easy to identify.
- If emails still arrive with an older version (e.g. `v1.4.1`) or a different install id, another
  Google account/project still has a copy running. Open **Show original** in Gmail on that email to
  see its sender account, then open script.google.com in that account → the old coach project →
  **Triggers** (clock icon) → delete `runDailyCoach` / `sendMorningReminder` (or delete the project).

## Upgrading to v1.10.0 specifically

- **No data migration.** Re-run the installer or copy `src/` as usual.
- **Shorter Dashboard:** **Today** first; check-in collapsible; insights/load/metrics/coach notes
  collapsed under **Insights & metrics**; More coach tools still collapsed.
- **Profile accordions:** Training basics, AI model, Body/equipment, Training zones. One sticky
  **Save changes** bar replaces the two duplicated save buttons.
- **API accordions:** Check Strava data and Data sources & import collapse; the Dashboard shortcut
  opens Check Strava data for you.
- **Races:** Add-race form is collapsed until needed and closes after saving.
- All existing features are unchanged; this is a layout/disclosure pass using the same palette,
  type and components. Hard-refresh after deploying.

---

## CLI equivalent (no installer)

```bash
git fetch --tags
git checkout v1.10.0
clasp push            # pushes src/ into the project referenced by .clasp.json
clasp version "v1.10.0"
clasp deploy --description "v1.10.0"
```

Then open the web app and follow the manual steps above.

---

## Verify the upgrade

- Dashboard footer shows `v1.10.2`.
- **Last coach update** appears (or "Never run" if the trigger has not fired yet).
- **This Week by Sport** shows swim/ride/run/strength volume.
- **Athlete Profile & AI → Training Zones** shows HR (and power, if FTP set) ranges.
- Tomorrow's events still exist on your `Training` calendar; descriptions are clean (no
  `---COACH_META---` block) because metadata lives in the event tag.
- **Run self-tests** reports all tests passed.

## Rolling back

Check out the previous tag (for example `v1.1.0`), copy or upload the files again, then redeploy.
Events created by newer versions carry metadata in the `coach_meta` tag, which older versions do
not read; if you roll back, run **Clear unlocked training plan** before **Create a 14-day plan** so the
plan is regenerated in the older format.
