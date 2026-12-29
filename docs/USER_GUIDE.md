# 📘 AI Adaptive Training Coach — User Guide (v1.10.2)

## 1. How It Works (Why It Saves ~95% of AI Tokens)
Instead of sending your whole workout history to an AI every day, this app splits work into two layers:

1. **Deterministic Coaching Engine (0 AI tokens):** pulls workouts from Strava (plus optional Hevy Pro), parses Free Hevy sets/volume/RPE, computes physiological load (Power TSS, HR-TRIMP or Strength RPE) and a 28-day **ACWR**, checks the **Gatekeeper Rules**, and stops immediately with **0 tokens** if you stayed on plan.
2. **Adaptive AI Coach (`auto` Gemini):** only wakes up on meaningful deviations (missed `KEY` sessions, >25% duration/distance gap, >8 bpm HR drift, `[TIRED]`/`[SORE]` tags, ACWR spikes), Sunday reviews, or when the next 7 days on `"Training"` are empty.

### Core Coaching Principles
- **Priority tiers (`KEY`, `SUPPORT`, `RECOVERY`):** missed easy `SUPPORT` workouts are dropped — never crammed into tomorrow. Long sessions are `KEY` by duration but **easy** by intensity.
- **Per-sport comparison:** the coach compares what was planned with what was uploaded for each sport separately, so a long ride can never "cover" a missed run, and the trigger tells you which sport was missed.
- **80/20 distribution:** at least 80% of weekly endurance time is easy (Z1–Z2). If the AI proposes too much hard work, the code rebalances it to easy volume.
- **Hard/easy guardrails:** a code-level validator rejects AI edits that stack `HARD` days, put hard work less than 48 h apart in the same sport, place hard work next to the long session, or move `[RACE]`/`[LOCKED]` events.
- **Frequency & load ceilings:** you choose **1–7 training days per week** (default 4 → 3 rest days). Weekly volume grows at most 15% week-on-week, there are never more than **5 running days per 7**, **3 consecutive running days**, or **5 consecutive strenuous training days**. On 6–7 day settings at least two days are non-running recovery; plans with 3+ sessions follow 80/20.
- **Taper & race week:** taper length depends on race type (5K → ultra/triathlon). Nothing hard is scheduled in the last 3 days before a race, and the ±3-day race window cannot be changed by the AI.
- **Illness:** `[SICK]` blocks hard sessions for 3 days in code, not just in the prompt.
- **Deload awareness:** a 4th week should be a deload (−40–50% volume); the weekly review flags it and the model is instructed to plan it.
- **Smart time window:** running before `17:00` (your project time zone) evaluates **yesterday** and adjusts **today + 6 days**; at/after `17:00` it evaluates **today** and adjusts **tomorrow + 6 days**.
- **Owner-only edits:** the coach only touches events it created (they carry a `coach_meta` tag). Your own events are never deleted by the coach.

## 2. Step-by-Step Setup
1. **Create project:** [script.google.com](https://script.google.com) → **New Project**.
2. **Manifest & time zone:** **Project Settings** → check **Show `appsscript.json` manifest file**, and set the time zone to your local zone (not `Etc/UTC`). The 10 PM trigger and the 17:00 cutoff follow this setting.
3. **Copy `src/` files:** paste `appsscript.json`, all `.gs` files, and create an HTML file named `Index` containing `src/Index.html`.
4. **Deploy the private web UI:** **Deploy → New deployment → Web app** (`Execute as: Me`, `Who has access: Only myself`) and bookmark the URL.
5. **Create free API keys:**
   - **Gemini:** [aistudio.google.com](https://aistudio.google.com) → Create API key.
   - **Strava:** [strava.com/settings/api](https://www.strava.com/settings/api) → create an app with Authorization Callback Domain `localhost` *(Strava requires an active subscription for Standard Tier API apps)*.
   - **Hevy:** Free Hevy — enable **Hevy → Strava sync** in the Hevy app and leave `HEVY_API_KEY` blank. Hevy Pro (optional) — paste your Hevy developer key.
6. **Connect & launch (inside the web UI):**
   - **API Connections:** save keys → **Open Strava authorisation** → authorise → copy the entire `http://localhost/exchange_token?...` URL from the address bar (ignoring the "site can't be reached" screen) → paste → **Connect Strava**.
   - **Season & Races** *(optional)*: add goal races to enable Base → Specificity → Taper → Post-Race Recovery phases.
   - **Dashboard:** **More coach tools** → **Check my setup** → **Create a 14-day plan** → **Turn on nightly updates**.
7. **Confirm it is live:** the dashboard shows `Nightly updates: On` and a **Last coach update** panel. After the first nightly run it shows the status and time (for example "On track (0 tokens)").

## 3. Daily Power Tips
- **Lock an event:** include `[RACE]` or `[LOCKED]` in the title/description.
- **Ignore personal notes:** prefix non-training items on `"Training"` with `[NOTE]` or `[IGNORE]`.
- **Report fatigue manually:** add `[TIRED]`, `[SORE]` or `[SICK]` to today's event before 10 PM. `[SICK]` also blocks hard sessions for the next 3 days.
- **Health check:** press **Show diagnostics** on the dashboard for version, time zone, trigger state, whether calendar metadata has been migrated, and the last run.
- **Check your week:** the dashboard shows **This Week by Sport** (swim/ride/run/strength volume) plus ACWR, EWMA, monotony and strain.

### Appearance and comfort
- **Light or dark:** use the **Dark mode / Light mode** button in the toolbar. The first visit follows your phone or computer’s theme setting; after that your choice is remembered on that device.
- **Reading size:** the **Text** bar has five stages (100% to 150%). Stage 2 is the default 18px body text; stage 5 gives 24px body text for comfortable reading. The choice is remembered per device.
- **Sport photography:** the hero photo is a real trail runner (Grégory Costa / Pexels, free licence). It is decorative; the title and controls remain fully usable if the image cannot load.
- **Reduced motion:** animations and transitions are disabled automatically if your system requests reduced motion.
- **Design rationale and sources:** see [`DESIGN_NOTES.md`](DESIGN_NOTES.md).

### Improving your goals and schedule with AI
In **Athlete Profile & AI**, write a few rough words in **Your training goals** or **Your usual weekly schedule**, then press **Improve with AI**. The coach rewrites your notes into a clearer description for the planning model:
- **Goals:** main goal, target event/distance/date, current context, priorities, constraints, success measure.
- **Schedule:** available days and times, long-session day, rest days, fixed commitments, session duration limit, double-session preference.

It only expands what you wrote (it is instructed not to invent injuries, races or availability), the result is placed in the textarea for you to review, and nothing is saved until you press **Save changes** in the sticky bar. Each field is capped at 500 characters.

### Choosing training days per week
In **Athlete Profile & AI**, choose **Training days per week** from 1 to 7 and save. The next plan uses exactly that many active days per 7 (the remaining days are rest/recovery), and effort/volume is matched to your goal:
- **1–2 days:** compact quality / full-body sessions.
- **3–4 days:** balanced build with recovery.
- **5–6 days:** more aerobic volume with genuine recovery.
- **7 days:** active-recovery mix; at least two non-running recovery days and no more than 3 consecutive running days.

The plan validator enforces frequency and safety even if the model tries a different layout. Existing calendar workouts are not rewritten automatically — clear the unlocked plan and create a new one to apply the new setting.

### Choosing an AI model
**Auto** is recommended: after loading models it shows **Google Gemini access detected** and which model it will use. Free access → newest Flash; paid access (Pro/premium models visible) → premium model first with Flash fallback. To use another model your key has access to, press **Load available models**; the dropdown is filled live from your Gemini account’s `/models` endpoint (chat models only, cached 6 hours; the button refreshes). The Gemini API has no billing endpoint, so the paid/free label is inferred from the models your key can see. If you choose a model that later becomes unavailable, keep **Auto-fallback** ticked so the coach can move to another candidate.

### Checking that Strava data is arriving
Open **API Connections** and use **3. Check Strava data** (or **Dashboard → More coach tools → Check Strava data**). The app fetches the real last 7 days from Strava/Hevy — the same data the nightly check uses — and lists each activity with date, sport, name, source, km, minutes, HR/sets/RPE and coach load, plus totals and the fetch time. If the list is empty, confirm the activity is within 7 days and synced in Strava, then press **Check Strava data** again (results are cached 10 minutes; the button forces a fresh fetch).

### Training zones (used by the AI)
Open **Athlete Profile & AI** after setting Max HR, Resting HR and (optionally) FTP. The app computes:

- **Heart rate (Karvonen, % of heart-rate reserve):** Z1 recovery 50–60%, Z2 aerobic 60–70%, Z3 tempo 70–80%, Z4 threshold 80–90%, Z5 VO2 90–100%.
- **Cycling power (Coggan, % of FTP):** Z1 <55%, Z2 56–75%, Z3 76–90%, Z4 91–105%, Z5 106–120%, Z6 121–150%.

The exact bpm/watt ranges are shown in the profile tab and passed to the coach, which is instructed to prescribe those ranges rather than inventing numbers. If your zones look wrong, fix Max/Resting HR or FTP — everything downstream depends on them.

### Getting around (shorter pages)
- **Dashboard:** **Today** shows today's session and check-in status. Use **Check in today / Update check-in** to open the check-in form. The 28-day load chart, last coach update, metrics and coach notes are under **Insights & metrics**; **More coach tools** stays collapsed.
- **Athlete Profile & AI:** four accordions — Training basics (open), AI model, Body/equipment, Training zones. The **Save changes** bar sticks to the bottom while you edit.
- **API Connections:** keys and Strava connect are open; **Check Strava data** and **Data sources & import** are collapsible. The Dashboard shortcut opens Check Strava data for you.
- **Season & Races:** **Add a race or event** is collapsed until needed.

### Daily check-in and session feedback
On the Dashboard, press **Check in today** in the **Today** card (or open the **Daily check-in & session feedback** accordion). The form takes about 20 seconds and is optional:
- Sleep, resting HR, energy, soreness, stress, pain (0–10), sick/injured/travelling flags and a note.
- Saved once per date (last 30 days). The nightly gatekeeper uses it: sick/injured or high pain blocks HARD sessions; low energy/soreness and travel prompt a lighter or equipment-free adjustment; it is also sent to the AI.

Under **Log session feedback**, record RPE 1–10, how it felt, pain 0–10, whether you missed a session and why. The last 7 entries go to the next adjustment. Useful for missed sessions the coach cannot infer from Strava.

### Optional athlete details
In **Athlete Profile & AI → Optional: body, equipment & availability**, all fields are optional: age, weight (kg), height (cm), sex context, main focus, equipment available, preferred rest days/long day, maximum session minutes and injury/limitation notes. They are sent to the planning model as context; it is told to respect equipment, availability and session limits and never diagnose or treat injuries. This is a planning aid, not medical advice.

### Editing one workout + trends
Each coach-managed event in **Your next 7 days** has **Move**, **Lock/Unlock** and **Delete**:
- Long descriptions show a clean preview with **Show full session** to reveal the complete
  workout (including nutrition) and **Show less** to collapse it.
- **Lock** tells the nightly AI not to change that session; locked sessions cannot be moved/deleted.
- **Move** asks for a new date (YYYY-MM-DD), keeps time/duration, needs an empty day and is blocked in the 3-day race window.
- **Delete** removes one coach session; personal events and `[RACE]` events are rejected.

The Dashboard **Training load — last 28 days** chart shows daily coach load, total and peak; hover a bar for its date. Under More coach tools, **Download backup** saves a JSON file (profile, races, check-ins, feedback, coach memory, load, last-run telemetry) with no API keys.

### Race execution
In **Season & Races**, add an optional **target finish time** (e.g. sub-1:50 half) and **race-day plan** (e.g. even splits, gel at 35 min). They appear in your race list and are sent to the planning model to shape taper/race week; the coach never schedules the race itself or promises a finish time.

### Reminders and optional data sources
- **Morning reminders:** More coach tools → **Turn on morning reminders**. At 07:00 project time on days with sessions you get an email listing today's training. Turn it off the same way. (Email only; no push notifications.)
- **Data sources:** API Connections → **4. Data sources & import**. Tick the services you use. Garmin, Wahoo, Suunto and COROS usually sync to Strava; Hevy syncs as before.
- **CSV import:** choose a CSV with `date,sport,name,minutes,km,avg_hr`, pick the source and press **Import activities**. Only rows missing from Strava/Hevy for that day + sport are merged; recent 40 imported rows are kept. Apple Health: export/convert to CSV (e.g. Shortcuts or Health Auto Export) or use an app that forwards to Strava; raw Health XML is not parsed.
- **Phone app:** the Android APK can be built with your `/exec` URL baked in, so it opens the coach with no link entry. See [`android/README.md`](../android/README.md). iOS requires a Mac-built native app and is not included.

## 4. Troubleshooting
- **"This site can't be reached (localhost)" during Strava connect:** expected. Copy the full URL from the address bar and paste it into Step 2 of the UI.
- **"Google hasn't verified this app" warning:** click **Advanced → Go to [project] (unsafe) → Allow**. The script runs privately inside your own Google account.
- **Time zone banner in the UI:** set your local time zone in **Project Settings** and in `appsscript.json`.
- **"Not authorised" page:** the deployment access was widened. Redeploy with **Execute as: Me** and **Who has access: Only myself**.
- **HTTP 401 from Strava:** the app refreshes once automatically; if it persists, use **API Connections → Clear Strava** and reconnect.
- **HTTP 429 from Gemini:** keep **Auto-fallback** checked in **Athlete Profile & AI** so the coach switches to a high-quota Flash-Lite model.
- **Model dropdown only shows Auto:** save your Gemini key first, then press **Load available models**. If it fails, check the key and network connection; a free key will not list paid-only models.
- **No activities in “Check Strava data”:** the coach reads only your own activities with a start time in the last 7 days. If Strava shows them, reconnect Strava (full localhost URL required) and re-check; Hevy sessions come via Strava descriptions or your optional Hevy key.
- **Emails show an older version or a different install id:** another, older copy of the coach is still running in a different Google account/project. Open the email's **Show original** to see the sender account, then in that account open script.google.com → the old coach project → **Triggers** (clock icon) → delete `runDailyCoach` / `sendMorningReminder`, or delete that project. The current install always prints `v1.10.2 · install <id>` and **Show diagnostics** shows the same install id.
- **Two emails from the same version:** **More coach tools → Repair nightly schedule** removes duplicate `runDailyCoach` / `sendMorningReminder` triggers and installs one nightly trigger (plus the reminder if enabled). Digest emails end with a **Project:** link to the sending script.
- **No last run / stale warning:** open **Dashboard → Show diagnostics**. If `trigger OFF`, click **Turn on nightly updates**. Apps Script triggers can be dropped by Google after repeated failures — reinstalling fixes it.
- **Reset the 28-day memory:** in **Project Settings → Script Properties**, delete `LOAD_HISTORY_28D`, `COACH_MEMORY`, `LAST_RUN_AT`, `LAST_RUN_STATUS` and `LAST_RUN_DETAIL`.
- **Reset calendar metadata migration:** delete `META_TAG_MIGRATION` (the app re-runs the migration on the next load).

## 5. Properties Reference (Script Properties)
| Property | Purpose |
|---|---|
| `GEMINI_API_KEY`, `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`, `STRAVA_REFRESH_TOKEN`, `HEVY_API_KEY` | Credentials (never committed to git) |
| `TRAINING_CALENDAR_ID`, `CALENDAR_NAME` | Target calendar |
| `USER_*`, `SCHEDULE_PREFS`, `TRAINING_DAYS_PER_WEEK`, `ATHLETE_*`, `SPORT_FOCUS`, `EQUIPMENT`, `PREFERRED_REST_DAYS`, `PREFERRED_LONG_DAY`, `MAX_SESSION_MIN`, `INJURY_NOTES`, `LLM_MODEL`, `AUTO_MODEL_FALLBACK`, `INCLUDE_NUTRITION`, `NOTIFY_EMAIL_ON_EDIT` | Athlete profile & AI preferences |
| `DAILY_CHECKINS`, `WORKOUT_FEEDBACK` | Readiness check-ins and session feedback (last 30) |
| `SEASON_RACES`, `COACH_MEMORY`, `LOAD_HISTORY_28D` | Coach state |
| `SPORT_VOLUME_7D` | Per-sport volume for the last 7 days (dashboard + prompt context) |
| `LAST_RUN_AT`, `LAST_RUN_STATUS`, `LAST_RUN_DETAIL`, `LAST_RUN_TOKENS`, `LAST_RUN_DURATION_MS` | Run telemetry shown on the dashboard |
| `SCHEMA_VERSION`, `META_TAG_MIGRATION`, `TRIGGER_INSTALLED_AT`, `APP_VERSION` | Versioning & migration state |

## 6. Updating
See [`UPDATE.md`](UPDATE.md). Never re-copy only some files: a partial copy mixes versions and is the most common cause of confusing failures.
