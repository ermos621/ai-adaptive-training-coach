# 🏃‍♂️ AI Adaptive Training Coach

**A private, self-hosted training coach that reads your Strava workouts, writes your Google Calendar, and adapts your plan every night — for free, inside your own Google account.**

> **Release:** `v1.10.2` · **Runtime:** Google Apps Script (V8) · **Servers:** none · **Cost:** free (your own Gemini free-tier key)

You do **not** need to know how to code to install this. You need about **20–30 minutes**, a Google account, and a Strava account. Follow the steps in order — every screen name in this guide matches exactly what you will see.

---

## Table of contents

1. [What you get](#1-what-you-get)
2. [Before you start (accounts & 15-minute prep)](#2-before-you-start)
3. [Step 1 — Create your Strava API application](#step-1--create-your-strava-api-application)
4. [Step 2 — Create your free Gemini API key](#step-2--create-your-free-gemini-api-key)
5. [Step 3 — Create your Google Apps Script project](#step-3--create-your-google-apps-script-project)
6. [Step 4 — Configure the project (time zone + manifest)](#step-4--configure-the-project-time-zone--manifest)
7. [Step 5 — Add the 11 code files](#step-5--add-the-11-code-files)
8. [Step 6 — Deploy the private web app](#step-6--deploy-the-private-web-app)
9. [Step 7 — Connect your API keys](#step-7--connect-your-api-keys)
10. [Step 8 — Connect Strava (the localhost step, explained)](#step-8--connect-strava-the-localhost-step-explained)
11. [Step 9 — Build your first plan](#step-9--build-your-first-plan)
12. [Step 10 — Turn on the nightly coach](#step-10--turn-on-the-nightly-coach)
13. [Final verification checklist](#final-verification-checklist)
14. [Everyday use](#everyday-use)
15. [Troubleshooting (symptom → fix)](#troubleshooting)
16. [FAQ](#faq)
17. [Updating to a new version](#updating-to-a-new-version)
18. [Uninstall / clean up](#uninstall--clean-up)
19. [Android app (APK)](#android-app-apk)
20. [Privacy & security](#privacy--security)
21. [How it works (for the curious)](#how-it-works)
22. [For developers (tests, CI, structure)](#for-developers)

---

## 1. What you get

After the walkthrough you will have:

- A **private web app URL** (only your Google account can open it) with four tabs: **Dashboard**, **Season & Races**, **Athlete Profile & AI**, **API Connections**.
- A **`Training` Google Calendar** the coach owns and edits automatically.
- **Every night at 10 PM** (your time zone): the coach checks what you actually did on Strava, compares it with what was planned, and adjusts the next 7 days. If you stayed on plan, it spends **0 AI tokens** and does nothing.
- A **last-run panel**, so you can always see that the nightly robot ran (and whether it was stale).
- **A considered, athlete-first interface:** light and dark themes, a five-stage text-size bar, editorial serif typography and a real trail-running hero photograph. See [Design notes](docs/DESIGN_NOTES.md).
- **Optional Android launcher APK** (Android 8.0+, any 2018+ phone): build with your `/exec` URL baked in (recommended) or paste it once; launch the coach from your home screen — see [Android app (APK)](#android-app-apk).

> **Important:** this is a **single-user, bring-your-own-project** app. Each person installs their own copy in their own Google account. There is no shared server and nobody else can see your data.

### Screenshots (v1.10.2)

Representative screenshots of the current UI using sample data:

<img src="docs/screenshots/dashboard-light-mobile.png" alt="Dashboard: Today card, collapsed check-in, next 7 days and collapsed insights" width="360">
<img src="docs/screenshots/profile-light-desktop.png" alt="Athlete Profile & AI: Training basics open with AI model, optional body details, zones and sticky Save changes bar" width="720">
<img src="docs/screenshots/api-connections-dark-mobile.png" alt="API Connections: collapsible Check Strava data and Data sources and import sections" width="360">

The docs now use the labels shown in the current UI (`Save changes`, `More coach tools`, `Today → Check in today`).

---

## 2. Before you start

### What you need

| Requirement | Details |
|---|---|
| Google account | Personal Gmail works. Used for Apps Script, Calendar and the Gemini key. |
| Strava account | With workouts, and (usually) an **active Strava subscription** to create an API application. If the API page refuses you, see [Troubleshooting](#troubleshooting). |
| A browser | Chrome, Edge, Firefox or Safari on desktop. **Do the installation on a computer**, not a phone — copying files is much easier. |
| Time | ~10 minutes with the automated installer, ~20–30 minutes if copying files by hand. |
| Optional | Hevy account (free or Pro) for strength-session details; Garmin/Coros/Suunto/Apple Watch/Wahoo all reach the coach through Strava. |
| Optional | **Node.js LTS** (https://nodejs.org) — only needed for the one-command installer. The manual copy path needs nothing. |

### What you do **not** need

- No server, no hosting, no Docker, no database.
- No build step, no coding.
- No credit card (Gemini free tier + Apps Script free tier).
- The *only* thing the automated installer downloads is Google's own `clasp` CLI through `npx`.
- No credit card (Gemini free tier + Apps Script free tier).

### The one thing that confuses everyone (read this now)

Strava's OAuth flow sends your browser to `http://localhost/exchange_token?...`, and because nothing is running on your computer, **your browser shows an error page**. That is expected and correct. You will **copy the URL from the address bar** and paste it back into the app. Step 8 walks you through it.

### ⚡ Fast path — install without copying files

If you have [Node.js LTS](https://nodejs.org) installed, the repository ships an installer that does Steps 3–6 for you (creates the Apps Script project, uploads `src/`, deploys the web app, prints the URL):

```powershell
# Windows: double-click install-appsscript.cmd  — or from a terminal:
.\install-appsscript.cmd
```
```bash
# macOS / Linux:
chmod +x install-appsscript.sh
./install-appsscript.sh
```

- It signs you in through Google once (`clasp login`) and stores credentials **on your machine**, not in the repo.
- Preview with `-DryRun` (PowerShell) or `--dry-run` (shell).
- Attach to an existing project with `-ScriptId <ID>` / `--script-id <ID>`.
- Re-run it any time to update the same project.

You still do Steps 1–2 (Strava app + Gemini key) and Steps 7–10 (keys, Strava connect, first plan, trigger) in the web app. Detailed walkthrough and flags: [Step 5 → Option A](#step-5--add-the-11-code-files).

---

## Step 1 — Create your Strava API application

1. Sign in at <https://www.strava.com>.
2. Go to <https://www.strava.com/settings/api>.
3. If Strava asks you to join a developer programme / confirm a subscription, follow the prompts.
4. Fill the form:
   - **Application Name:** anything, e.g. `AI Training Coach`
   - **Category:** `Training`
   - **Club:** leave empty
   - **Website:** anything, e.g. `https://www.strava.com`
   - **Application Description:** anything, e.g. `Private personal training coach`
   - **Authorization Callback Domain:** `localhost` ← **exactly this, nothing else.** No `http://`, no slash, no port.
5. Tick the terms box and click **Create**.
6. On the page that appears, copy and keep these two values somewhere safe:
   - **Client ID** — a number, e.g. `123456`
   - **Client Secret** — a long string (click **Show** if hidden)

> These are your app's credentials. Treat them like a password. The coach stores them only in your own Apps Script project.

---

## Step 2 — Create your free Gemini API key

1. Go to <https://aistudio.google.com> and sign in with the **same Google account** you will use for the rest of this guide.
2. Click **Get API key** (or **API keys** in the left sidebar) → **Create API key**.
3. If asked, let it create/choose a Google Cloud project — the default is fine.
4. Copy the key. It starts with `AIza...`.

> Free tier is enough: the coach only calls Gemini when something actually deviates from your plan. Normal days use **zero** AI calls.
>
> **Privacy note:** prompts contain workout summaries and are sent to Google's Gemini API. Free-tier prompts may be used by Google to improve their models (per Gemini API terms). If that is unacceptable, use a paid key/plan or don't install.

---

## Step 3 — Create your Google Apps Script project

1. Go to <https://script.google.com/home>.
2. Click **New project** (top left).
3. The editor opens a project called **Untitled project**. Click the title at the top and rename it to **AI Adaptive Training Coach**.
4. Leave this browser tab open — you'll add files here.

> **Is this the same as "Google Apps Script"?** Yes. You are creating a personal script project that runs inside your Google account. Nobody else can see or edit it unless you share it.

---

## Step 4 — Configure the project (time zone + manifest)

1. In the Apps Script editor, click **Project Settings** (the gear icon ⚙ in the left sidebar).
2. **Time zone:** choose your real local time zone (e.g. `Europe/London`, `America/New_York`, `Australia/Sydney`).
   - This drives the 10 PM nightly run and the "morning vs evening" evaluation cutoff. Do **not** leave it as `Etc/UTC` unless that genuinely is your zone — the app will warn you.
3. **Show appsscript.json manifest file in editor:** tick this checkbox.
4. Click the **Editor** icon (`<>`) to go back to the code view. You should now see `appsscript.json` in the file list on the left.

---

## Step 5 — Add the 11 code files

There are **11 files** to get into your Apps Script project: 9 scripts, 1 HTML page, and the manifest. You can do this automatically (**Option A**) or by hand (**Option B**).

### Option A — Automated (recommended, ~2 minutes)

**Prerequisite:** [Node.js LTS](https://nodejs.org) and the **Apps Script API** switched on once at <https://script.google.com/home/usersettings> (toggle *Google Apps Script API* to **On**).

**Windows:**
```powershell
# from the unzipped/cloned project folder
.\install-appsscript.cmd
```
Double-clicking `install-appsscript.cmd` works too — the window waits at the end so you can read the URL.

**macOS / Linux:**
```bash
chmod +x install-appsscript.sh
./install-appsscript.sh
```

What the installer does, in order:

| Stage | Action |
|---|---|
| 1 | Verifies all 11 `src/` files exist |
| 2 | Checks Node + `npx` |
| 3 | Google sign-in via `clasp login` (first run only; credentials stay in your home folder) |
| 4 | Creates a new Apps Script project — or reuses the id in `.clasp.json` |
| 5 | Writes `.clasp.json` (`rootDir: src`, already gitignored) |
| 6 | `clasp push -f` — uploads every file, manifest included |
| 7 | `clasp version` + `clasp deploy` — creates the web app deployment |
| 8 | Prints the **web app URL** and the project editor link |

Useful flags:

```powershell
.\install-appsscript.ps1 -DryRun                  # show the plan, change nothing
.\install-appsscript.ps1 -ScriptId <SCRIPT_ID>    # attach to an existing project
.\install-appsscript.ps1 -NoDeploy                # upload only, deploy yourself
.\install-appsscript.ps1 -UseNoLocalhostLogin     # remote/SSH sign-in flow
```
```bash
./install-appsscript.sh --dry-run
./install-appsscript.sh --script-id <SCRIPT_ID>
./install-appsscript.sh --no-deploy
./install-appsscript.sh --no-localhost-login
```

> **Time zone:** the manifest ships with `Europe/London`. If you are elsewhere, you can either fix it once in the editor after installing (**Project Settings → Time Zone**, and `appsscript.json` → `timeZone`), or edit `src/appsscript.json` before running the installer so the pushed manifest is correct.
>
> **Already installed by hand?** Run the installer with `-ScriptId <ID>` (find the ID in the editor URL: `script.google.com/home/projects/<ID>/edit`). It will overwrite the remote files with the same `src/` content and deploy a new version.

**Re-running it is how you update** — the same project is reused, files are replaced, and a new deployment is created. To keep the *same* web app URL when updating, finish in the editor: **Deploy → Manage deployments → ✏️ → Version: New version → Deploy**.

### Option B — Manual copy

You are copying the contents of the repo's `src/` folder into your project. There are **11 files**: 10 scripts and 1 HTML page, plus the manifest.

#### 5.0 Get the files

- **Easiest (no git):** open <https://github.com/ermos621/ai-adaptive-training-coach> → green **Code** button → **Download ZIP** → unzip → open the `src` folder.
- **With git:** `git clone https://github.com/ermos621/ai-adaptive-training-coach.git` then open `src/`.

#### 5.1 The file list (copy all of them)

| File in `src/` | Type to create in the editor | Editor name you type | Purpose |
|---|---|---|---|
| `00_Core.gs` | Script | `00_Core` | Config, dates, HTTP, owner check |
| `01_SetupAndAuth.gs` | Script | `01_SetupAndAuth` | Calendar setup, Strava OAuth, trigger |
| `02_Providers.gs` | Script | `02_Providers` | Strava + Hevy + load maths |
| `03_CoachEngine.gs` | Script | `03_CoachEngine` | Parsing, ACWR, guardrails |
| `04_AIRouter.gs` | Script | `04_AIRouter` | Gemini model discovery & calls |
| `05_CalendarRepo.gs` | Script | `05_CalendarRepo` | Calendar writes, digest email |
| `06_Main.gs` | Script | `06_Main` | The nightly run |
| `07_WebApp.gs` | Script | `07_WebApp` | Web app endpoints |
| `99_Tests.gs` | Script | `99_Tests` | Built-in self-tests |
| `Index.html` | **HTML** | `Index` | The web app UI |
| `appsscript.json` | *(already exists)* | `appsscript.json` | Manifest & permissions |

> **Names matter.** The editor adds `.gs` / `.html` automatically — type the name **without** the extension. The HTML file **must** be called `Index` (the server looks it up by that exact name).
> The numeric prefixes are only for ordering/readability; keep them so your editor matches this guide.

#### 5.2 Create the script files

1. The project starts with a file called **`Code.gs`**. You can **delete it** (⋮ menu → **Delete**) or rename it to `00_Core` (⋮ → **Rename**).
2. Click **＋** next to **Files** → **Script**.
3. Type the name (`00_Core`), press Enter.
4. Open `00_Core.gs` from your downloaded folder in any text editor, select **all** of it (Ctrl+A), copy, and paste it into the Apps Script editor.
5. Press **Ctrl+S** (⌘+S on Mac) to save.
6. Repeat for the remaining eight `.gs` files (`01_…` through `07_…`, then `99_Tests`).

#### 5.3 Create the HTML file

1. Click **＋** → **HTML**.
2. Type `Index` as the name (the editor adds `.html`).
3. Paste the entire contents of `src/Index.html`, then **Ctrl+S**.

> If you paste HTML into a *Script* file by mistake, you'll see a red syntax error. Delete the file and recreate it as **HTML**.

#### 5.4 Replace the manifest

1. Click **`appsscript.json`** in the file list.
2. Replace **all** of its contents with the contents of `src/appsscript.json`.
3. **Ctrl+S** to save.

It must contain `"webapp"` and `"oauthScopes"` — if your editor shows a red error, you pasted invalid JSON (usually a missing `}`). Undo and paste again cleanly.

#### 5.5 Sanity check before deploying

Your file list should show exactly: `00_Core.gs`, `01_SetupAndAuth.gs`, `02_Providers.gs`, `03_CoachEngine.gs`, `04_AIRouter.gs`, `05_CalendarRepo.gs`, `06_Main.gs`, `07_WebApp.gs`, `99_Tests.gs`, `Index.html`, `appsscript.json`.

---

## Step 6 — Deploy the private web app

> **Using Option A?** The installer already uploaded the files **and** created the deployment, and printed your web app URL. You can skip straight to Step 7 — just bookmark the URL it printed. If you want the deployment to keep its URL on future updates, use **Deploy → Manage deployments → ✏️ → New version** in the editor.

### Option B — Manual deployment

1. In the Apps Script editor, click **Deploy** (top right) → **New deployment**.
2. Click the **gear icon** next to "Select type" → choose **Web app**.
3. Fill in:
   - **Description:** `v1.10.2`
   - **Execute as:** `Me` ← required
   - **Who has access:** `Only myself` ← required
4. Click **Deploy**.
5. Google asks for permission:
   - **Authorize access** → choose your Google account.
   - You will see **"Google hasn't verified this app"** — this is normal for personal scripts. Click **Advanced** → **Go to AI Adaptive Training Coach (unsafe)** → **Allow**.
   - Review the permissions and click **Allow** again.
6. Copy the **Web app URL** (ends in `/exec`) and **bookmark it**. This is your control panel.

### Permission scopes — what you are granting and why

| Scope | Why it is needed |
|---|---|
| Google Calendar (full) | Create the `Training` calendar and add/edit your workouts |
| Connect to external services | Call Strava, Hevy and Gemini APIs |
| Send email | The "plan updated" digest and error notifications |
| Manage triggers | Install the nightly 10 PM auto-sync |
| See your email address | Address the digest/error emails and confirm you are the owner |

### Important: updating later keeps the same URL

When you change files, **do not** create a new deployment. Use **Deploy → Manage deployments → ✏️ (edit) → Version: New version → Deploy**. That keeps your bookmarked URL working.

---

## Step 7 — Connect your API keys

1. Open your bookmarked web app URL.
2. If you see **"Not authorised"**: you deployed with the wrong access setting. Go back to **Deploy → Manage deployments** and set **Execute as: Me**, **Who has access: Only myself**, then reload.
3. Click the **API Connections** tab.
4. Fill in:
   - **Google Gemini API Key** → paste your `AIza...` key
   - **Strava Client ID** → the number from Step 1
   - **Strava Client Secret** → the long string from Step 1
   - **Hevy Pro API Key** → leave **empty** unless you have Hevy Pro (free Hevy works automatically through Strava)
5. Click **Save connection keys**. You should see a blue toast: *"API keys saved to your private script properties."*
6. The placeholders change to **"Saved ✓"** — that means the keys are stored.

> Keys are saved in your project's **Script Properties** (Project Settings → Script Properties), not in the web page and not in GitHub. You can clear any of them later with the red **Clear …** buttons.

---

## Step 8 — Connect Strava (the localhost step, explained)

This is a one-time, three-part dance. Read all three parts before starting.

### 8.1 Authorise

1. Still on **API Connections**, click **1. Open Strava authorisation**.
2. A new tab opens on strava.com. Sign in if asked.
3. Click **Authorize** (it may say "Authorize AI Training Coach"). If Strava shows an app-approval screen, accept the **activity read** permission.
4. Your browser now goes to:

   ```
   http://localhost/exchange_token?state=…&code=…
   ```

   and shows **"This site can't be reached"** / **"localhost refused to connect"**. **This is expected.** Nothing runs on your computer.

### 8.2 Copy the URL

1. Click once in the **address bar** so the whole URL is selected.
2. Copy it (Ctrl+C / ⌘+C). Make sure you copy the **entire** URL including `state=` and `code=`.

### 8.3 Paste it back

1. Return to the coach tab (the API Connections page).
2. Paste the **whole** URL into the field **Paste the full redirected localhost URL**.
3. Click **2. Connect Strava**.
4. You should see: *"Strava connected. Refresh token saved."*

> The full URL is required: it contains both `state` (CSRF protection) and `code`. Pasting only the `code` value is rejected. A URL from an older attempt is also rejected — click **Open Strava authorisation** again and use the newest URL.

### If it fails

| Message | What to do |
|---|---|
| "Strava authorisation state mismatch" | Open a fresh authorise link and use the newest URL. |
| "Strava did not grant activity access" | Re-authorise and tick the activity permission. |
| "Missing required settings: STRAVA_CLIENT_ID…" | You didn't save the Client ID/Secret in Step 7. |
| Strava says the redirect URI is invalid | The **Authorization Callback Domain** must be exactly `localhost` (Step 1.4). |

---

## Step 9 — Build your first plan

1. Click the **Dashboard** tab.
2. **Optional but recommended:** open **Athlete Profile & AI** and fill in:
   - **Your training goals** (e.g. "Hybrid endurance + strength build"). Rough notes are fine — press **Improve with AI** to expand them into a clearer, coach-friendly prompt; review and edit, then save.
   - **Your usual weekly schedule** (e.g. "weekday mornings, long run Sunday, rest Monday and Friday"). **Improve with AI** adds days, times, long-session day, rest days and constraints you mention.
   - **Training days per week (1–7):** your chosen number of active days drives the plan frequency and effort. Default is 4 (3 rest days); 6–7 days still includes at least two non-running recovery days, and no plan gets more than 3 consecutive running days.
   - **Optional details:** age, weight, height, sex context, main focus, equipment, preferred rest/long days and max session length. Blank is fine.
   - **Max HR (bpm)**, **Resting HR (bpm)**, **Cycling FTP (Watts, optional)**
   - **AI model:** leave on **Auto** — it picks the best model for your detected access tier (free: newest Flash; paid: premium model with Flash fallback) and shows the detected tier underneath. Press **Load available models** to fetch every chat model your Gemini API key can use, then choose manually if you prefer.
   - Keep **Auto-fallback** ticked, and tick **Email me a short summary** if you want digests
   - Click **Save changes** (sticky bar at the bottom of the Profile tab)
3. **Optional:** open **Season & Races** and add a goal race (A or B priority). Races lock `[RACE]` days and switch the coach into Base → Specificity → Taper → Post-Race phases.
   **Daily check-in:** on the Dashboard, press **Check in today** in the **Today** card; the check-in form opens with sleep/energy/soreness/pain and sick/injured/travel flags. Under it, log session feedback (RPE, feel, missed reason). The next plan update uses them.
4. Back on **Dashboard**, open **More coach tools** → **Check my setup**. Expect a green toast listing your active Gemini models.
5. Click **Create a 14-day plan**. The first run may take **30–90 seconds** while it creates/uses your `Training` calendar and asks Gemini for a plan.
6. Open <https://calendar.google.com>, enable the **Training** calendar in the left sidebar, and check that workouts now exist with details like warm-up / main set / cooldown.

On the Dashboard you can also **Move / Lock / Delete** any coach-managed session, view the
**28-day load chart**, log a daily check-in/feedback, and **Download backup** (JSON) under More
coach tools. Add target finish time + race-day plan in **Season & Races** for race execution.
Pages use collapsible sections so they stay short: **Today** first on the Dashboard, the check-in
form and metrics on demand, accordions in the Profile/API tabs, and one sticky **Save changes** bar.

> The coach skips any day that already has events, so it will never overwrite a day you have already filled.

---

## Step 10 — Turn on the nightly coach

1. On **Dashboard**, click **Turn on nightly updates**.
2. The toast confirms: *"Nightly 10:00 PM auto-sync enabled."*
3. The badge at the top changes to **Nightly updates: On**.
4. That's it. From tonight, the coach runs daily at **10 PM in your project time zone**:

   - **Before 17:00** (if you trigger it manually): evaluates **yesterday**, plans **today + 6 days**.
   - **At/after 17:00** (the normal 10 PM run): evaluates **today**, plans **tomorrow + 6 days**.
   - If nothing deviates from the plan: **0 AI calls**.
   - If something deviates (missed key session, big distance/duration gap, HR drift, ACWR spike, Sunday review, `[TIRED]`/`[SORE]`): the coach patches the plan and (if enabled) emails you a short summary.

> You can run it on demand any time with **Check my plan now**.

---

## Final verification checklist

Work through this once. If all boxes pass, you are done.

| # | Check | Where | Expected |
|---|---|---|---|
| 1 | Version | Dashboard footer | `v1.10.2 (schema 2)` |
| 2 | Time zone | Top banner (if any) | No warning, or set Project Settings to your zone |
| 3 | Self-tests | Dashboard → **More coach tools** → **Run self-tests** | "All built-in unit self-tests passed (v1.10.2)" |
| 4 | APIs | Dashboard → **More coach tools** → **Check my setup** | Green toast listing Gemini models |
| 5 | Strava badge | Header | `Strava: Connected` |
| 6 | Appearance | Header toolbar | 5-step **Text** bar + **Dark mode / Light mode** toggle work and are remembered |
| 7 | Nightly updates badge | Toolbar | `Nightly updates: On` |
| 8 | Calendar | calendar.google.com | `Training` calendar exists with workouts |
| 9 | Next 7 days | Dashboard panel | Your upcoming sessions listed |
| 10 | Last update | Dashboard → **Last coach update** | A status and time (after the first run; "No updates yet" before that) |
| 11 | Diagnostics | Dashboard → **More coach tools** → **Show diagnostics** | `v1.10.2 · schema 2 · TZ <your zone> · trigger ON · meta migrated yes · install <id>` |
| 12 | Tomorrow morning | `Training` calendar | Tomorrow's session is present |

---

## Everyday use

You normally do **nothing** — just train and let Strava sync.

- **See the plan:** open the `Training` calendar (phone or desktop), or your bookmarked web app.
- **Change goals or schedule:** **Athlete Profile & AI** → **Training basics** → edit → **Save changes**.
- **Add a race:** **Season & Races** → add → it locks a `[RACE]` day.
- **Tell the coach you feel rough:** put `[TIRED]`, `[SORE]` or `[SICK]` in today's event title/description before 10 PM; the coach dials intensity back.
- **Protect a session:** put `[LOCKED]` (or `[RACE]`) in the title so the coach never moves or deletes it.
- **Hide personal items from the coach:** prefix them `[NOTE]` or `[IGNORE]`.
- **Force a re-plan now:** **Check my plan now**.
- **Start over with the plan:** **Clear unlocked training plan** (deletes only coach-made, unlocked workouts; personal events, `[RACE]` and `[LOCKED]` are kept) → **Create a 14-day plan**.
- **Check the automation is alive:** **Last coach update** shows the last status and time, and warns you if nothing has run for **36 hours**.
- **Make it comfortable:** use the **Text** bar (five sizes) and **Dark mode / Light mode** in the toolbar. Both are remembered on this device.

---

## Troubleshooting

### Automated installer (Option A)

| Symptom | Cause | Fix |
|---|---|---|
| `'npx' is not recognized` / `npx: command not found` | Node.js missing | Install the LTS from <https://nodejs.org>, reopen the terminal, retry. |
| `Could not create an Apps Script project` | **Apps Script API disabled** for your account | Toggle it on at <https://script.google.com/home/usersettings>, wait a minute, retry. Or create a blank project at <https://script.google.com/home> and run with `-ScriptId <ID>`. |
| Sign-in window never appears | Browser blocked the popup, or you're on SSH/remote | Re-run with `-UseNoLocalhostLogin` (`--no-localhost-login`) and paste the URL/code flow. |
| `clasp login` succeeds but push says unauthorised | Signed into several Google accounts | Sign out of extras, or use `clasp logout` then `clasp login` and pick the deploying account. |
| `EBUSY` / `EACCES` while npx downloads | Corporate proxy, antivirus or locked cache | Retry; or `npm cache clean --force`, then run again behind the proxy with `npm config set proxy ...`. |
| `Could not read the deployment URL automatically` | clasp output changed or non-web deployment | Open the project → **Deploy → Manage deployments** → copy the `/exec` URL. |
| Installer updated files but the live app looks old | You're on an older deployment version | Editor → **Deploy → Manage deployments → ✏️ → New version → Deploy**, then hard-refresh. |
| `git status` shows `.clasp.json` | It shouldn't — the repo ignores it | Do **not** commit it. Check `.gitignore` still contains `.clasp.json`. |

### Installation & access

| Symptom | Cause | Fix |
|---|---|---|
| **"Not authorised"** page in the web app | Deployed with the wrong access setting, or opened with a different Google account | **Deploy → Manage deployments** → **Execute as: Me**, **Who has access: Only myself** → Deploy. Open with the deploying account. |
| **"Script function not found: doGet"** | Files not saved, or you deployed before adding `07_WebApp.gs` | Save all files (Ctrl+S), then **Manage deployments → New version**. |
| Web app URL asks you to sign in repeatedly | You're signed into multiple Google accounts | Use the account that deployed it, or an incognito window. |
| **"Google hasn't verified this app"** | Normal for personal scripts | **Advanced → Go to … (unsafe) → Allow**. |
| Deploy menu has no "Web app" option | Wrong deployment type | **New deployment → ⚙ Select type → Web app**. |
| Changes to code don't appear | You are viewing an old deployment | **Manage deployments → ✏️ → Version: New version → Deploy**, then hard-refresh (Ctrl+Shift+R). |

### Strava

| Symptom | Cause | Fix |
|---|---|---|
| Blank **localhost** error page after authorising | Expected | Copy the URL from the address bar (Step 8.2). |
| "Strava is not connected" / 401 | Refresh token missing or revoked | **API Connections → Clear Strava**, then reconnect (Step 8). |
| "Strava did not grant activity access" | Activity permission not ticked | Re-authorise and accept it. |
| Strava rejects the app / API page unavailable | Strava may require an active subscription for API apps | Check your Strava subscription; the coach cannot work without API access. |
| No workouts found | Strava activities are private to your app? No — the app reads **your own** activities | Make sure the activities are in the last 7 days and have a start time; open **API Connections → Check Strava data** to see exactly what the coach fetched. |
| Free Hevy sets/RPE not detected | Hevy → Strava sync off | In the Hevy app: **Settings → Sync to Strava** on. Leave the Hevy key blank. |

### AI / Gemini

| Symptom | Cause | Fix |
|---|---|---|
| "GEMINI_API_KEY is missing" | Key not saved | **API Connections** → paste → **Save connection keys**. |
| "Gemini rejected the API key" | Wrong/expired key | Create a new key in AI Studio and save it. |
| "All AI models failed … 429" | Free-tier daily quota used up | Keep **Auto-fallback** ticked; wait for the quota reset (daily). |
| "All AI models failed … 400" | Model rejects the request schema | The coach automatically tries the next model; if all fail, update to the latest version. |
| Plan generation is slow (>90 s) | First run creates a calendar and calls Gemini | Normal once. Subsequent runs are faster. |
| "Time budget exhausted before …" | The run hit the 4.5-minute safety limit | Nothing was changed; the next run retries. Rare — usually a Strava/Gemini outage. |

### Calendar

| Symptom | Cause | Fix |
|---|---|---|
| No `Training` calendar | First plan not generated | Dashboard → **Create a 14-day plan**. |
| Calendar created but no events | Every target day already had events | Clear personal events from those days, or change the plan start. |
| Workouts appear on the wrong day / wrong hour | Time zone mismatch | Set **Project Settings → Time Zone** to your real zone (and update `appsscript.json` `timeZone` if you want the repo copy to match), then regenerate. |
| Session disappeared | You or the coach cleared it | **Last coach update** shows what happened; regenerate the plan. |
| Personal event got deleted | Should not happen from v1.0.0 onwards (only coach events are deletable) | Check the app version in the footer; if it is older than `v1.0.0`, update. |

### Automation & email

| Symptom | Cause | Fix |
|---|---|---|
| No last run / stale warning | Trigger off, or Google deleted a failing trigger | **Turn on nightly updates** again. |
| Coach emails show an **older version** (e.g. `v1.4.1`) or a different install id | A second, older copy of the coach is still running in another Google account/project, sending its own nightly digest | In Gmail, **Show original** on that email to see its sender account. Open script.google.com **in that account** → the old AI Adaptive Training Coach project → **Triggers** (clock icon) → delete `runDailyCoach` and `sendMorningReminder`, or delete the project. The current install's email shows its own id (`Show diagnostics` → `install`) and digest mails end with a **Project:** link. If duplicate mails come from the same version, use **More coach tools → Repair nightly schedule**. |
| Runs at the wrong hour | Apps Script project time zone | Fix **Project Settings → Time Zone**, then re-enable the trigger. |
| No digest emails | Option off, or no changes, or spam folder | Tick **Email me a short summary** in the profile; check spam. |
| "This app is blocked" for Gmail | Workspace domain restriction | A personal Google account is the safest option. |

### Still stuck?

1. Dashboard → **More coach tools** → **Show diagnostics** → copy the line it shows.
2. Open <https://script.google.com/home> → your project → **Executions** (left sidebar) → click the failed run → read the error.
3. Open an issue with: version, the Diagnostics line, what you clicked, and the error text. **Never paste API keys or tokens** into an issue.

---

## FAQ

**Does this cost money?**
No. Apps Script and Google Calendar are free, and the coach is built to use the Gemini free tier efficiently (most days: zero AI calls). You only pay if you choose to attach a paid Gemini key.

**Where are my API keys stored?**
In your own Apps Script project's **Script Properties** (Project Settings). They are never in the web page, never in GitHub, and never sent anywhere except to Strava/Gemini/Hevy when the coach calls them.

**Can anyone else see my calendar or data?**
No. The deployment is pinned to **Execute as: Me / Who has access: Only myself**, and every server endpoint re-checks that the caller is the owner. A stranger opening the URL gets a "Not authorised" page.

**Do I need to keep my computer on?**
No. Everything runs in Google's cloud, triggered at 10 PM.

**Can I use it on my phone?**
Yes — open the bookmarked URL on your phone and "Add to Home Screen". Installation itself is much easier on a desktop.

**Will it work with Garmin / Coros / Suunto / Apple Watch / Wahoo?**
Yes. Anything that syncs to Strava works, because Strava is the data source.

**Do I need Hevy?**
No. **Free Hevy** works automatically if you enable Hevy → Strava sync. A **Hevy Pro** key is optional and only adds extra detail.

**Why does it say "0 tokens used"?**
Because nothing deviated from your plan — the deterministic gatekeeper handled it locally. That's the intended, cheap path.

**What happens if I miss a workout?**
Missed `KEY` sessions trigger an adjustment (the coach reschedules sensibly, never cramming two hard days back-to-back). Missed easy `SUPPORT` sessions are simply dropped.

**Can my partner/friend use the same project?**
No. Each person must install their own copy in their own Google account. Sharing one project would share one calendar and one set of keys.

**Can I move it to another Google account?**
Yes: repeat the install in the new account. Your calendar and keys do not transfer; export/copy events manually if needed.

**What if I stop using it?**
Delete the trigger and, optionally, the `Training` calendar. See [Uninstall](#uninstall--clean-up).

---

## Updating to a new version

GitHub does **not** update your running app — your copy lives in your own Google project. Full instructions: [`docs/UPDATE.md`](docs/UPDATE.md).

Short version:
1. Download the new release's `src/` folder.
2. Replace **all** app files (never a partial copy). Keep your Script Properties — they survive.
3. **Deploy → Manage deployments → ✏️ → New version → Deploy** (keeps your URL).
4. Open the app → **More coach tools** → **Run self-tests** → **Check my setup** → **Show diagnostics** (should show the new version).

---

## Uninstall / clean up

1. **Stop the automation:** <https://script.google.com/home> → **Triggers** (clock icon) → delete the `runDailyCoach` trigger. (Or just delete the project — that removes its triggers.)
2. **Remove coach events:** open the app → Dashboard → **Clear unlocked training plan**. This deletes only coach-managed, unlocked future events.
3. **Delete the calendar (optional):** in Google Calendar → `Training` → Settings → delete.
4. **Remove the project:** in the Apps Script editor → **Project Settings** → scroll to the bottom → **Delete project** (moves it to trash).
5. **Revoke access (recommended):** <https://myaccount.google.com/permissions> → remove the app. **Strava:** <https://www.strava.com/settings/apps> → revoke.

---

## Android app (APK)

The phone app. It does **not** re-implement the coach: bake your private web app URL in at build
time (recommended, no link entry) or paste it once, and it opens the coach in **Chrome Custom
Tabs** — the real browser engine, so your
Google sign-in keeps working.

> **Why not a normal WebView app?** Google blocks Google sign-in inside embedded WebViews
> (`disallowed_useragent`), and the coach is deployed as *Execute as: Me / Only myself*. A WebView
> would show "couldn't sign you in". A Custom Tab reuses the phone's browser session instead.

### Compatibility (2018+ phones)

| Item | Value |
|---|---|
| Android version | **8.0 (API 26) and newer** — every phone released from 2018 |
| CPU / architecture | None required: pure Java, **no native libraries**, one universal APK for arm64, armv7, x86 and x86_64 |
| Screen | All sizes/densities (adaptive icon, responsive layout) |
| Permissions | `INTERNET` only |
| Size | ~1.2 MB |
| Browser | Chrome, Samsung Internet, Firefox or any browser that supports Custom Tabs / `ACTION_VIEW` |

### Get and install it

**Option 1 — download the prebuilt generic APK:** [`dist/ai-coach-android-1.1.0.apk`](dist/ai-coach-android-1.1.0.apk)
(SHA-256 `65B1B664FD222336AF87478815CF6B17D6B62B839CBC795EA50CF22BAAA3FAA5`). This build has no
embedded URL: paste your `/exec` URL once on first run, or use Option 2/3 for a no-link build.

**Option 2 — download the latest build from CI:** GitHub → **Actions → Android APK → latest run →
Artifacts → `ai-coach-android-debug`**.

**Option 3 — build it yourself:**
```bash
cd android
gradle assembleDebug        # generic build: paste URL on first run
# No-link build:
gradle assembleDebug -PcoachUrl="https://script.google.com/macros/s/YOUR_ID/exec"
# APK: android/app/build/outputs/apk/debug/app-debug.apk
```
Needs JDK 17 + Android SDK platform 34 / build-tools 34.0.0. In CI, set the `COACH_URL`
repository secret and the Android workflow passes it as `-PcoachUrl`. A baked-URL APK opens the
coach immediately; the URL is embedded in the APK, so treat it as private and never commit it.

Install steps:

1. Copy the APK to the phone (download link, USB, Drive, email).
2. Tap it. Android asks to allow installing from this source — allow it, then **Install**.
3. Open **AI Training Coach**.
4. **Baked-URL APK:** the coach opens automatically. **Generic APK:** paste your web app URL
   (`https://script.google.com/macros/s/…/exec`) and tap **Open coach**.
5. The first time, sign in to the Google account that deployed the coach. The browser remembers it.

On a generic APK the URL is stored only on the phone (app-private preferences) and can be removed
with **Forget saved URL**. A baked-URL build always opens its embedded URL.

### Good to know

- The APK is **debug-signed**: fine for personal sideloading, not Play Store distribution. A
  reinstall signed with a different key needs the old app uninstalled first.
- Not in the Play Store because this is a bring-your-own-deployment app: every user runs their own
  private copy, so a single public listing could not hold anyone's URL.
- No offline mode: the coach is a Google Apps Script web app.
- If you only want an icon on your home screen, the PWA route also works: open the URL in Chrome →
  menu → **Add to Home screen**. The APK adds URL validation and a one-tap launch.
- Source, build config and version policy: [`android/README.md`](android/README.md).

---

## Privacy & security

- **Your data stays yours.** The app runs in your Google account; the only outbound calls are to Strava, Hevy (optional) and Gemini.
- **Page assets:** the interface loads its typeface from Google Fonts and its hero photograph from Pexels (both over HTTPS, no cookies sent by the app). Replace the `hero-photo` image or the font link in `src/Index.html` if you want zero third-party page requests.
- **Keys** live in Script Properties. Anyone you give *edit* access to your Apps Script project can read them — don't share the project.
- **Least privilege:** the app requests calendar, external-request, mail, trigger and email-address scopes only.
- **Safety guardrails:** the coach only edits events it created (they carry a `coach_meta` tag). Personal events, `[RACE]` and `[LOCKED]` events are never deleted, and AI edits are re-validated in code (no back-to-back hard days, locked events untouched, dates limited to the plan window).
- Full policy: [`SECURITY.md`](SECURITY.md).

---

## How it works

```
Strava / Hevy Pro ──► Load engine (TSS · HR-TRIMP · Strength RPE)
                              │
                              ▼
                    28-day ACWR + Gatekeeper rules  ──► on plan? ──► 0 AI tokens, stop
                              │
                        deviation detected
                              ▼
                     Gemini (JSON, model fallback) ──► validated patches
                              ▼
                     Google Calendar "Training" + digest email
```

- **Deterministic first:** a code-level gatekeeper decides whether the AI is even needed. Most days it isn't.
- **Time-aware:** before 17:00 it evaluates yesterday (late watch syncs), after 17:00 it evaluates today.
- **Season-aware:** Base → Build → Peak → Taper → Post-Race, driven by the races you add. Taper length scales with race type (5K → ultra/triathlon), and race week is protected from AI edits.
- **Multisport-correct:** planned vs actual is compared **per sport**, so a long ride can never hide a missed run. Triathlon plans get swim/bike/run/brick sessions.
- **Science-backed guardrails, enforced in code:** 80/20 intensity distribution (3+ session plans), ≤3 hard sessions/week, ≥48 h between same-sport hard work, +15% weekly load ceiling, rest days derived from your chosen **1–7 training days/week** (default 4 → 3 rest), **≤5 running days per 7**, **≤3 consecutive running days**, **≤5 consecutive strenuous training days**, long-session caps, and no hard work in the last 3 days before a race.
- **Zones from your own data:** Karvonen HR zones and Coggan power zones are computed from your max/resting HR and FTP, then prescribed exactly.
- **Illness-aware:** `[SICK]` blocks hard sessions for 3 days regardless of what the AI proposes.
- **Self-healing:** the model router discovers available free Gemini models, falls back across them, and reports failures instead of silently skipping.

> **Not medical advice.** This is a training *planning* aid. It does not know your injuries,
> medical history, medication or pregnancy status, and it does not replace a qualified coach or
> clinician. Stop and seek advice if a session causes pain, dizziness or unusual breathlessness.

---

## For developers

### Repository layout

```
src/                 # the Apps Script project (rootDir for clasp)
  00_Core.gs         # config, dates, HTTP with retry, owner auth, migrations
  01_SetupAndAuth.gs # calendar provisioning, Strava OAuth, trigger
  02_Providers.gs    # Strava/Hevy adapters, load strategies, sport volume
  03_CoachEngine.gs  # parsing, metadata, ACWR/EWMA, gatekeeper, validators
  04_AIRouter.gs     # Gemini discovery, fallback, JSON schemas, prompts
  05_CalendarRepo.gs # the only calendar writer + meta migration + digest
  06_Main.gs         # runDailyCoach orchestration + telemetry
  07_WebApp.gs       # doGet + guarded ui* endpoints
  99_Tests.gs        # built-in self-tests (run inside Apps Script)
  Index.html         # web app UI (must be named "Index")
  appsscript.json    # manifest: V8, scopes, pinned private web app
install-appsscript.ps1  # one-command installer/updater (Windows)
install-appsscript.cmd  # double-click wrapper for the PowerShell installer
install-appsscript.sh   # one-command installer/updater (macOS/Linux)
android/                # Android launcher app (Chrome Custom Tabs, API 26+)
  app/src/main/java/com/ermos/aicoach/MainActivity.java   # URL validation + Custom Tabs launch
  app/src/main/res/                                     # layout, strings, theme, icons
  app/build.gradle                                      # minSdk 26, targetSdk 34, version
  README.md                                             # APK build/compatibility notes
dist/ai-coach-android-1.1.0.apk   # prebuilt generic universal APK (debug-signed, sideload)
tests/run-tests.js        # 15-suite Node harness (VM sandbox, mocked GAS APIs)
tests/check-ui-syntax.js  # compiles the inline UI script + a11y contract
tests/check-docs.js       # doc links/anchors/required sections
tests/check-installers.js # installer syntax + safety checks
tests/secret-scan.js      # fails on committed key-shaped strings
docs/                     # user guide, coaching review, update guide, audit
```

### Commands

```bash
node tests/run-tests.js        # 30 suites: unit, integration, security, models, timezone
node tests/check-ui-syntax.js  # inline JS + accessibility contract
node tests/check-ui-theme.js   # light/dark contrast, 5-stage text bar, hero photo, a11y contract
node tests/check-code-quality.js # syntax, headers/comments, unique GAS globals, guarded endpoints
node tests/check-docs.js       # README/docs links, anchors and required sections
node tests/check-installers.js # installer syntax/safety (bash -n + PowerShell parser)
node tests/secret-scan.js      # no secrets in the tree

cd android && gradle assembleDebug   # build the APK (JDK 17 + Android SDK 34)
```

CI (`.github/workflows/test.yml`) runs the seven repository checks on Node 20 across several host
time zones with pinned action SHAs; `.github/workflows/android.yml` builds the APK and uploads it
as an artifact.

### Deploying / updating from the CLI

The installer wraps this for you (Step 5 → Option A). Manual equivalent:

```bash
npm i -g @google/clasp
cp .clasp.json.example .clasp.json   # then paste your scriptId and rootDir "src"
clasp login
clasp push
clasp deploy --description "v1.10.2"
```

Or run the installer non-interactively after the first sign-in:

```powershell
.\install-appsscript.ps1 -DryRun   # verify, then re-run without -DryRun
```

### Contributing
See [`CONTRIBUTING.md`](CONTRIBUTING.md). Never commit API keys, tokens or `.clasp.json`.

---

## More documentation

| Document | What's in it |
|---|---|
| [`docs/USER_GUIDE.md`](docs/USER_GUIDE.md) | Day-to-day operating manual: every Script Property explained, power tips, troubleshooting reference |
| [`docs/DESIGN_NOTES.md`](docs/DESIGN_NOTES.md) | Visual direction, accessibility research, typography/colour decisions and photo credit |
| [`docs/DEVELOPER_GUIDE.md`](docs/DEVELOPER_GUIDE.md) | Where to edit prompts/models/endpoints, quality rules and safe manual-edit checklist |
| [`docs/SECURITY_AUDIT.md`](docs/SECURITY_AUDIT.md) | Security audit findings, fixes and residual risks (v1.4.1) |
| [`docs/QA_REPORT.md`](docs/QA_REPORT.md) | Regression scenarios, bugs fixed and limits (v1.10.2) |
| [`docs/COACHING_REVIEW.md`](docs/COACHING_REVIEW.md) | The multisport coach's review: scorecard, evidence behind the guardrails, and honest limitations |
| [`docs/UPDATE.md`](docs/UPDATE.md) | Step-by-step upgrade and rollback instructions |
| [`docs/PRODUCTION_READINESS_AUDIT.md`](docs/PRODUCTION_READINESS_AUDIT.md) | The full v0.9.0 audit and what was fixed in v1.0.0 (context for reviewers) |
| [`SECURITY.md`](SECURITY.md) | Threat model, controls, residual risks, disclosure policy |
| [`CHANGELOG.md`](CHANGELOG.md) | Release history |

---

**License:** see [`LICENSE`](LICENSE). Not affiliated with Strava, Google or Hevy.
