# Updating an existing installation

This project is deployed **into your own Google account** — there is no central server and no
automatic update. These steps move an existing install to the current release (**v1.4.0**);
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
   - version shows `v1.4.0`
   - time zone matches your local zone
   - `meta migrated: yes` (v1.0.0+ moves legacy metadata into tags; unchanged since)
   - last run status is sensible.
6. If the dashboard shows `Nightly updates: Off`, click **Turn on nightly updates**.

---

## Upgrading to v1.4.0 specifically

- **No data migration.** Properties, calendars, `coach_meta` tags and the coaching engine are
  unchanged. Re-run the installer or copy `src/` as usual.
- **New: Improve with AI** buttons on the training-goals and weekly-schedule fields. They
  rewrite rough notes into a clearer 500-character description; review the text and press
  **Save my profile** (nothing is saved automatically).
- **New: live model list.** Profile → **Load available models** fetches every model your Gemini
  API key can call (paid tiers included); **Auto** still selects the newest free Flash model.
  The list is cached for 6 hours; press the button again to refresh.
- **Developer checks:** `node tests/check-code-quality.js` now validates syntax, comments, unique
  GAS globals, guarded endpoints and AI route exports; CI runs it too. See
  [`DEVELOPER_GUIDE.md`](DEVELOPER_GUIDE.md).
- **Carried from v1.3.0:** editorial forest/amber palette, serif display type, trail-running
  hero photo, five-stage text bar and light/dark themes. If you want zero third-party page
  requests, remove the font `<link>` and hero `<img>` (see [`DESIGN_NOTES.md`](DESIGN_NOTES.md)).
- **APK:** no new APK is needed; it opens your saved `/exec` URL.

---

## CLI equivalent (no installer)

```bash
git fetch --tags
git checkout v1.4.0
clasp push            # pushes src/ into the project referenced by .clasp.json
clasp version "v1.4.0"
clasp deploy --description "v1.4.0"
```

Then open the web app and follow the manual steps above.

---

## Verify the upgrade

- Dashboard footer shows `v1.4.0`.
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
