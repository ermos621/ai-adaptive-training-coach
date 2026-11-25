# 📘 AI Adaptive Training Coach — User Guide & Knowledge Base

## 1. How It Works (Why It Saves ~95% of AI Tokens)
Instead of sending your whole workout history to an AI every day, this app splits work into two layers:
1. **Deterministic Coaching Engine (0 AI tokens):** Pulls workouts from Strava (+ optional Hevy Pro), parses Free Hevy sets/volume/RPE, computes physiological load (Power TSS, HR-TRIMP, or Strength RPE) and 28-day **ACWR**, checks your **Gatekeeper Rules**, and stops immediately with **0 tokens** if you stayed on plan.
2. **Timeless AI Coach (`auto` Google Gemini):** Only wakes up on meaningful deviations (missed `KEY` sessions, >25% duration/distance gap, >8 bpm HR drift, `[TIRED]`/`[SORE]` tags, ACWR spikes), Sunday reviews, or when the next 7 days on `"Training"` are empty.

### Core Coaching Principles
- **Priority Tiers (`KEY`, `SUPPORT`, `RECOVERY`):** Missed easy `SUPPORT` workouts are dropped—never crammed into tomorrow.
- **Hard/Easy Guardrail:** Code-level validator rejects AI edits that stack two `HARD` days back-to-back or move `[RACE]`/`[LOCKED]` events.
- **Smart Time Window:** Running before `17:00` evaluates **yesterday** (catching late-night watch syncs) and adjusts **today + 6 days**; running at/after `17:00` evaluates **today** and adjusts **tomorrow + 6 days**.

## 2. Step-by-Step Setup
1. **Create Project:** Go to [script.google.com](https://script.google.com) → **New Project**.
2. **Manifest & Time Zone:** Open **Project Settings** → check **Show `appsscript.json` manifest file** and set your local **Time Zone** (not `Etc/UTC`).
3. **Copy `src/` Files:** Paste `appsscript.json`, all `.gs` files, and create an HTML file named `Index` with the contents of `src/Index.html`.
4. **Deploy Private Web UI:** Click **Deploy → New deployment → Web app** (`Execute as: Me`, `Who has access: Only myself`) and bookmark the Web App URL.
5. **Create Free API Keys:**
   - **Gemini:** [aistudio.google.com](https://aistudio.google.com) → Create API key.
   - **Strava:** [strava.com/settings/api](https://www.strava.com/settings/api) → Create app with Authorization Callback Domain `localhost` *(Note: Strava requires an active Strava subscription for Standard Tier API apps)*.
   - **Hevy:**
     - **Free Hevy:** Enable **Hevy → Strava sync** in the Hevy app and leave `HEVY_API_KEY` blank. The script reads your sets, reps, kg, and RPE automatically from Strava!
     - **Hevy Pro *(Optional)*:** Paste your Hevy Developer API key in **API Connections**.
6. **Connect & Launch (Inside the Web UI):**
   - **API Connections tab:** Save keys → click **Open Strava Authorize Page** → authorize → copy the entire `http://localhost/exchange_token?...` URL from your browser's address bar (ignoring the "site can't be reached" screen) → paste & click **Connect Strava**.
   - **Season & Races tab *(Optional)*:** Add your upcoming goal races to enable automatic Base → Specificity → Taper → Post-Race Recovery phases.
   - **Dashboard tab:** Click **🩺 Verify Setup** → **📅 Generate 14-Day Plan** → **⏰ Enable 10 PM Auto-Sync**.

## 3. Daily Power Tips
- **Lock an Event:** Include `[RACE]` or `[LOCKED]` in the title/description.
- **Ignore Personal Notes:** Prefix non-training items on `"Training"` with `[NOTE]` or `[IGNORE]`.
- **Report Fatigue Manually:** Add `[TIRED]`, `[SORE]`, or `[SICK]` to today's event title/description before 10 PM to trigger an immediate intensity dial-back.

## 4. Troubleshooting
- **Browser shows "This site can't be reached (localhost)" during Strava connect:** Expected! Copy the full URL from the address bar and paste it into Step 2 in the UI.
- **"Google hasn't verified this app" warning:** Click **Advanced → Go to [Project Name] (unsafe) → Allow**. The script runs privately inside your own Google account.
- **Time Zone Warning banner in UI:** Set your local Time Zone in Apps Script **Project Settings** AND `appsscript.json` (e.g., `"Europe/London"`).
- **HTTP 401 from Strava:** Re-run Strava Connect in the **API Connections** tab.
- **HTTP 429 from Gemini:** Keep `Auto-fallback` checked in **Athlete Profile & AI** so it automatically switches from `gemini-X.Y-flash` to `flash-lite` (500/day free).
- **Reset 28-Day Memory:** Delete `LOAD_HISTORY_28D`, `LAST_EVALUATED_DATE`, and `COACH_MEMORY` in **Project Settings → Script Properties**.