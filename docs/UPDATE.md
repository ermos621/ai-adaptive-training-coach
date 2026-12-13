# Updating an existing installation

This project is deployed **into your own Google account** — there is no central server and no
automatic update. These steps move an existing install to the current release (**v1.2.0**);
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
4. Open the web app → **Dashboard → Run Self-Tests**. All built-in tests must pass.
5. **Dashboard → Verify Setup**, then **Diagnostics**. Confirm:
   - version shows `v1.2.0`
   - time zone matches your local zone
   - `meta migrated: yes` (v1.0.0+ moves legacy metadata into tags; unchanged since)
   - last run status is sensible.
6. If the dashboard shows `Auto-sync: OFF`, click **Enable 10 PM Auto-Sync**.

---

## Upgrading to v1.2.0 specifically

- **Web app: no data migration.** Properties, calendar events and the `coach_meta` tag format are
  unchanged. The only web-side change is the version string (`v1.2.0`); the installer can be
  re-run as usual.
- **New: the Android launcher APK.** `dist/ai-coach-android-1.0.0.apk` (debug-signed, Android 8.0+)
  opens your `/exec` URL in Chrome Custom Tabs. Install it, paste your URL once, sign in with the
  deploying Google account. It stores the URL only on the phone. See the README section
  **Android app (APK)**.
- **If you upgrade the web app, the APK does not need reinstalling** — it loads whatever URL you
  saved, so the newest deployed version opens automatically.
- **If you installed v1.1.1 by hand,** the installer still works: it reuses `.clasp.json` and
  updates the same project.
- **If you are upgrading from v1.1.0 or older,** the coaching notes below still apply: generated
  sessions are validated for 80/20, weekly progression, rest days, hard-session spacing, taper and
  race windows, and some AI-proposed sessions are intentionally demoted to easy work.
- **If you are upgrading from v1.0.x,** add your races in the race builder (taper length depends
  on race type), and set Max/Resting HR + FTP so the zone table is accurate.

---

## CLI equivalent (no installer)

```bash
git fetch --tags
git checkout v1.2.0
clasp push            # pushes src/ into the project referenced by .clasp.json
clasp version "v1.2.0"
clasp deploy --description "v1.2.0"
```

Then open the web app and follow the manual steps above.

---

## Verify the upgrade

- Dashboard footer shows `v1.2.0`.
- **Last Coach Run** appears (or "Never run" if the trigger has not fired yet).
- **This Week by Sport** shows swim/ride/run/strength volume.
- **Athlete Profile & AI → Training Zones** shows HR (and power, if FTP set) ranges.
- Tomorrow's events still exist on your `Training` calendar; descriptions are clean (no
  `---COACH_META---` block) because metadata lives in the event tag.
- **Run Self-Tests** reports all tests passed.

## Rolling back

Check out the previous tag (for example `v1.1.0`), copy or upload the files again, then redeploy.
Events created by newer versions carry metadata in the `coach_meta` tag, which older versions do
not read; if you roll back, run **Clear Unlocked Plan** before **Generate 14-Day Plan** so the
plan is regenerated in the older format.
