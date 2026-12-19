package com.ermos.aicoach;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.text.TextUtils;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.EditText;
import android.widget.TextView;
import android.widget.Toast;

import androidx.browser.customtabs.CustomTabColorSchemeParams;
import androidx.browser.customtabs.CustomTabsIntent;

import java.util.regex.Pattern;

/**
 * Launcher for the user's own Google Apps Script web app.
 *
 * Why a Custom Tab and not a WebView: Google blocks OAuth sign-in inside embedded
 * WebViews, and the coach is deployed as "Execute as: Me / Who has access: Only myself".
 * Opening the URL in the real browser engine reuses the phone's Google session and keeps
 * the app installable on every phone from Android 8.0 (2018) onwards.
 */
public class MainActivity extends Activity {

    private static final String PREFS = "coach_prefs";
    private static final String KEY_URL = "coach_url";

    private static final Pattern COACH_URL = Pattern.compile(
            "^https://script\\.google\\.com/macros/s/[A-Za-z0-9_-]+/exec(?:\\?.*)?$");

    private EditText urlInput;
    private TextView errorText;
    private Button primaryButton;
    private Button secondaryButton;
    private SharedPreferences prefs;
    private boolean autoOpened = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        urlInput = findViewById(R.id.url_input);
        errorText = findViewById(R.id.error_text);
        primaryButton = findViewById(R.id.primary_button);
        secondaryButton = findViewById(R.id.secondary_button);

        TextView version = findViewById(R.id.version_text);
        version.setText(getString(R.string.version_fmt, BuildConfig.VERSION_NAME, android.os.Build.VERSION.RELEASE));

        primaryButton.setOnClickListener(v -> onPrimary());
        secondaryButton.setOnClickListener(v -> onForget());
        urlInput.setOnEditorActionListener((v, actionId, event) -> {
            if (actionId == EditorInfo.IME_ACTION_GO) {
                onPrimary();
                return true;
            }
            return false;
        });

        String saved = prefs.getString(KEY_URL, "");
        if (!TextUtils.isEmpty(saved)) {
            urlInput.setText(saved);
            urlInput.setSelection(saved.length());
        }
        String baked = bakedUrl();
        if (TextUtils.isEmpty(saved) && !TextUtils.isEmpty(baked)) {
            prefs.edit().putString(KEY_URL, baked).apply();
            urlInput.setText(baked);
            urlInput.setSelection(baked.length());
        }
        refreshState();
    }

    @Override
    protected void onResume() {
        super.onResume();
        // With a build-time URL the app opens the coach immediately; no first-run link entry.
        if (!autoOpened && !TextUtils.isEmpty(bakedUrl()) && !TextUtils.isEmpty(savedUrl())) {
            autoOpened = true;
            openCoach(savedUrl());
            return;
        }
        refreshState();
    }

    private String savedUrl() {
        return prefs.getString(KEY_URL, "");
    }

    /** URL baked into this build (-PcoachUrl / COACH_URL secret); empty for generic builds. */
    private String bakedUrl() {
        String url = BuildConfig.COACH_URL == null ? "" : BuildConfig.COACH_URL.trim();
        if (TextUtils.isEmpty(url)) return "";
        return validate(url) == null ? url : "";
    }

    private void refreshState() {
        boolean hasSaved = !TextUtils.isEmpty(savedUrl());
        primaryButton.setText(hasSaved ? R.string.open_coach : R.string.save_and_open);
        secondaryButton.setVisibility(hasSaved ? View.VISIBLE : View.GONE);
        secondaryButton.setText(R.string.forget_url);
    }

    private void onPrimary() {
        String typed = urlInput.getText().toString().trim();
        String saved = savedUrl();

        if (!TextUtils.isEmpty(saved) && (TextUtils.isEmpty(typed) || typed.equals(saved))) {
            openCoach(saved);
            return;
        }

        String error = validate(typed);
        if (error != null) {
            showError(error);
            return;
        }

        prefs.edit().putString(KEY_URL, typed).apply();
        refreshState();
        openCoach(typed);
    }

    private void onForget() {
        prefs.edit().remove(KEY_URL).apply();
        urlInput.setText("");
        errorText.setVisibility(View.GONE);
        refreshState();
        Toast.makeText(this, R.string.forgotten, Toast.LENGTH_SHORT).show();
    }

    private String validate(String url) {
        if (TextUtils.isEmpty(url)) return getString(R.string.error_empty);
        if (!url.startsWith("https://")) return getString(R.string.error_https);
        if (!COACH_URL.matcher(url).matches()) return getString(R.string.error_shape);
        return null;
    }

    private void showError(String message) {
        errorText.setText(message);
        errorText.setVisibility(View.VISIBLE);
        urlInput.requestFocus();
    }

    private void openCoach(String url) {
        errorText.setVisibility(View.GONE);
        Uri uri = Uri.parse(url);
        try {
            CustomTabColorSchemeParams colors = new CustomTabColorSchemeParams.Builder()
                    .setToolbarColor(getColor(R.color.brand_dark))
                    .build();
            CustomTabsIntent tabs = new CustomTabsIntent.Builder()
                    .setShowTitle(true)
                    .setDefaultColorSchemeParams(colors)
                    .build();
            tabs.launchUrl(this, uri);
        } catch (ActivityNotFoundException | SecurityException e) {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
            } catch (ActivityNotFoundException e2) {
                Toast.makeText(this, R.string.error_no_browser, Toast.LENGTH_LONG).show();
            }
        }
    }
}
