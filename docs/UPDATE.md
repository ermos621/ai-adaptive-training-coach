# Updating an existing installation

This project is deployed **into your own Google account** — there is no central server and no
automatic update. These steps move an existing install to the current release (**v1.4.1**);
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
   - version shows `v1.4.1`
   - time zone matches your local zone
   - `meta migrated: yes` (v1.0.0+ moves legacy metadata into tags; unchanged since)
   - last run status is sensible.
6. If the dashboard shows `Nightly updates: Off`, click **Turn on nightly updates**.

---

## Upgrading to v1.4.1 specifically

- **Security patch; no data migration.** Re-run the installer or copy `src/` as usual. Details:
  [`SECURITY_AUDIT.md`](SECURITY_AUDIT.md).
- **Strava reconnect:** the app now requires the **full** localhost redirect URL (it includes
  `state` and `code`). Pasting only the code, or an old URL, is rejected with a clear message.
  If you already connected Strava, no action is needed until you reconnect.
- **AI models:** saved model IDs are validated; if you had a non-standard value saved, open
  **Athlete Profile & AI**, press **Load available models**, choose a model and save. `Auto` now
  only picks free Flash models; premium models are manual choices from the fetched list.
- **Installer:** `clasp` now defaults to the validated version `3.4.1` instead of `latest`.
- **Carried from v1.4.0/v1.3.0:** Improve-with-AI profile buttons, live model list, editorial
  forest/amber UI, five-stage text bar, light/dark themes and hero photo.
- **APK:** no new APK is needed; it opens your saved `/exec` URL.

---

## CLI equivalent (no installer)

```bash
git fetch --tags
git checkout v1.4.1
clasp push            # pushes src/ into the project referenced by .clasp.json
clasp version "v1.4.1"
clasp deploy --description "v1.4.1"
```

Then open the web app and follow the manual steps above.

---

## Verify the upgrade

- Dashboard footer shows `v1.4.1`.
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
