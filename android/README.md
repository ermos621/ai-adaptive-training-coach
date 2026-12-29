# Android app (APK)

A thin launcher for your own Apps Script deployment. It does **not** re-implement the coach —
it opens your private `/exec` URL in a browser engine so Google sign-in keeps working.

## Why a launcher and not a WebView app

Google blocks OAuth sign-in inside embedded WebViews (`disallowed_useragent`), and this app is
deployed as **Execute as: Me / Who has access: Only myself**. A WebView would show a Google
"couldn't sign you in" error. A **Chrome Custom Tab** uses the real browser, reuses the phone's
Google session, and keeps the app tiny.

## Compatibility

| Requirement | Value |
|---|---|
| Android version | **8.0 (API 26) and newer** — every phone released from 2018 onwards |
| CPU architecture | None specific: pure Java, **no native libraries**, one universal APK for arm64/armv7/x86/x86_64 |
| Browser | Chrome, Samsung Internet, Firefox or any browser that handles Custom Tabs / `ACTION_VIEW` |
| Network | Internet (your Apps Script endpoint) |
| Permissions | `INTERNET` only |

## Get the APK

1. **Download from CI (recommended):** GitHub → **Actions → Android APK → latest run →
   Artifacts → `ai-coach-android-debug`**. A prebuilt generic 1.1.0 APK is also in
   [`dist/ai-coach-android-1.1.0.apk`](../dist/ai-coach-android-1.1.0.apk).
2. **Build locally:**
   ```bash
   cd android
   ./gradlew assembleDebug        # or: gradle assembleDebug
   # APK: android/app/build/outputs/apk/debug/app-debug.apk
   ```
   Needs JDK 17 + Android SDK (platform 34, build-tools 34.0.0).

   **No-link build (recommended):** bake your deployment URL into the APK at build time:
   ```bash
   gradle assembleDebug -PcoachUrl="https://script.google.com/macros/s/YOUR_ID/exec"
   ```
   The app then opens your coach automatically on launch — no URL entry on the phone.
   For CI, add a `COACH_URL` repository secret, or run **Actions → Android APK → Run workflow**
   with the optional `coach_url` input; the workflow passes it as `-PcoachUrl`. The URL is
   embedded in the APK (treat the APK as private); never commit it.
   A generic build without the property keeps the manual URL field.

## Install on the phone

1. Copy the APK to the phone (download link, USB, Drive, email).
2. Open it. Android asks to allow installing from this source — allow it, then **Install**.
3. **Baked-URL build:** open the app; it goes straight to your coach. **Generic build:** paste your
   web app URL (`https://script.google.com/macros/s/…/exec`) and tap **Open coach**.
4. The first time, sign in to the Google account that deployed the coach. Afterwards the session is
   remembered by the browser.

## Behaviour notes

- The URL is stored in the app's private SharedPreferences — it never leaves the phone.
- "Forget saved URL" removes it.
- The APK is a **debug-signed** build: suitable for personal sideloading, not Play Store
  distribution. Reinstalling a build signed with a different debug key requires uninstalling the
  old one first.
- If you only need an icon on your home screen, the web app also works as a PWA:
  Chrome → menu → **Add to Home screen**. The APK adds a native launcher with URL validation.

## Changing the app

| File | Purpose |
|---|---|
| `app/src/main/java/com/ermos/aicoach/MainActivity.java` | URL validation, save/open, Custom Tabs |
| `app/src/main/AndroidManifest.xml` | `minSdk 26`, `targetSdk 34`, internet permission |
| `app/build.gradle` | version, SDK levels, `androidx.browser` dependency |
| `app/src/main/res/` | layout, strings, colours, theme, launcher icons |

The URL pattern is enforced in `COACH_URL` (must be `https://script.google.com/macros/s/<id>/exec`).
