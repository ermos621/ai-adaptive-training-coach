# 🏃‍♂️ AI Adaptive Training Coach

> **Release:** `v0.9.0-beta` (Open for public testing & feedback)

A zero-server, token-optimized adaptive training coach built on **Google Apps Script + Google Calendar**. Syncs workouts from **Strava** (Suunto, Garmin, Coros, Apple Watch, Wahoo, **Free Hevy**), optionally **Hevy Pro**, computes universal load & **28-day ACWR**, and automatically builds or adjusts your `"Training"` calendar using the latest free **Google Gemini** AI models.

## Highlights
- **Auto-Setup Calendar:** Creates a `"Training"` Google Calendar on first run (reuses yours if it already exists).
- **Free Hevy + Watch Sync:** Automatically extracts sets, reps, kg lifted, and RPE from Free Hevy → Strava uploads (plus optional Hevy Pro API support).
- **95% Token Savings:** Deterministic JavaScript Gatekeeper + local 28-day ACWR math means normal days spend **0 AI tokens**.
- **Built-in Web App UI:** Configure API keys, connect Strava, add goal races, and manage plans from your browser or phone.
- **Timeless & Extensible:** Auto-discovers the newest free Gemini Flash / Flash-Lite models dynamically; plugin architecture for adding future wearables and coaching rules.

## 5-Minute Quick Start
1. Open [script.google.com](https://script.google.com) → **New Project**.
2. In **Project Settings**, check **Show `appsscript.json` manifest file** and set your local **Time Zone** (e.g., `Europe/London`).
3. Copy every file from `src/` into your project (`appsscript.json`, all `.gs` files, and `Index.html` as an HTML file named `Index`).
4. Click **Deploy → New deployment → Web app**:
   - **Execute as:** `Me`
   - **Who has access:** `Only myself`
5. Open your Web App URL:
   - Go to **API Connections** → save your free [Google AI Studio](https://aistudio.google.com) key and [Strava API](https://www.strava.com/settings/api) keys (Callback Domain: `localhost`), then connect Strava.
   - Click **🩺 Verify Setup** → **📅 Generate 14-Day Plan** → **⏰ Enable 10 PM Auto-Sync**.

📖 **Full Manual & Troubleshooting:** See [`docs/USER_GUIDE.md`](docs/USER_GUIDE.md).