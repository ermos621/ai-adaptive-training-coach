/**
 * 00_Core.gs — cross-cutting primitives: version, config, dates, HTTP, auth, migrations.
 * Google Apps Script (V8). No external dependencies.
 */

const APP_VERSION = '1.6.0';

const Config = (() => {
  const DEFAULTS = {
    SCHEMA_VERSION: 2,
    CALENDAR_NAME: 'Training',
    META_TAG_KEY: 'coach_meta',
    META_DELIMITER: '---COACH_META---',
    STRAVA_API_BASE: 'https://www.strava.com/api/v3',
    GEMINI_API_BASE: 'https://generativelanguage.googleapis.com/v1beta',
    LLM_MODEL_PREF: 'auto',
    LOOKAHEAD_DAYS: 7,
    PLAN_BLOCK_DAYS: 14,
    ACWR_HIGH_THRESHOLD: 1.35,
    ACWR_LOW_THRESHOLD: 0.70,
    DURATION_TOLERANCE: 0.25,
    DISTANCE_TOLERANCE: 0.25,
    HR_DRIFT_TOLERANCE_BPM: 8,
    DEFAULT_START_HOUR: 7,
    // Apps Script hard-kills a run at 6 minutes; stop earlier so we can report cleanly.
    RUN_BUDGET_MS: 270000,
    // Guardrails on AI-generated calendar text.
    MAX_TITLE_LEN: 120,
    MAX_DESC_LEN: 4000,
    // --- coaching guardrails (v1.1.0 multisport pass) ---
    HARD_MAX_PER_WEEK: 3,
    EASY_INTENSITY_SHARE_MIN: 0.8,
    WEEK_LOAD_GROWTH_MAX: 1.15,
    MAX_CONSECUTIVE_TRAINING_DAYS: 5,
    MAX_CONSECUTIVE_RUN_DAYS: 3,
    MAX_RUN_DAYS_PER_WEEK: 5,
    TRAINING_DAYS_PER_WEEK: 4,
    REST_DAYS_PER_WEEK: 2,
    RACE_PROTECT_DAYS: 3,
    ILLNESS_BLOCK_DAYS: 3,
    LONG_SESSION_MIN: 120,
    PROFILE_LIMITS: {
      maxHR: [120, 230],
      restingHR: [30, 100],
      ftpWatts: [0, 600]
    },
    RACE_TYPES: ['HalfMarathon', 'Marathon', 'Ultra', '10K', '5K', 'Triathlon', 'Cycling', 'Strength'],
    RACE_PRIORITIES: ['A', 'B']
  };

  function intProp(props, key, fallback) {
    const raw = props.getProperty(key);
    if (raw === null || raw === undefined || raw === '') return fallback;
    const n = parseInt(raw, 10);
    return Number.isFinite(n) ? n : fallback;
  }

  function get() {
    const props = PropertiesService.getScriptProperties();
    return {
      calendarName: props.getProperty('CALENDAR_NAME') || DEFAULTS.CALENDAR_NAME,
      stravaApiBase: props.getProperty('STRAVA_API_BASE') || DEFAULTS.STRAVA_API_BASE,
      goals: props.getProperty('USER_GOALS') || 'Build general aerobic fitness and strength 4 days/week',
      schedulePrefs: props.getProperty('SCHEDULE_PREFS') || '4 training days per week with recovery on the other days; long session at the weekend; 45-75 min',
      trainingDays: (() => {
        const raw = parseInt(props.getProperty('TRAINING_DAYS_PER_WEEK'), 10);
        return Number.isFinite(raw) && raw >= 1 && raw <= 7 ? raw : 4;
      })(),
      maxHR: intProp(props, 'USER_MAX_HR', 185),
      restingHR: intProp(props, 'USER_RESTING_HR', 55),
      ftpWatts: intProp(props, 'USER_FTP_WATTS', 0),
      llmModel: props.getProperty('LLM_MODEL') || DEFAULTS.LLM_MODEL_PREF,
      autoModelFallback: (props.getProperty('AUTO_MODEL_FALLBACK') || 'true').toLowerCase() === 'true',
      includeNutrition: (props.getProperty('INCLUDE_NUTRITION') || 'false').toLowerCase() === 'true',
      notifyEmail: (props.getProperty('NOTIFY_EMAIL_ON_EDIT') || 'true').toLowerCase() === 'true'
    };
  }

  return { DEFAULTS, get };
})();

const DateUtil = (() => {
  function format(date, tz) {
    return Utilities.formatDate(date, tz || Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }
  function shift(dateStr, deltaDays) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(y, m - 1, d + deltaDays);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  }
  function diffDays(startStr, endStr) {
    const [y1, m1, d1] = startStr.split('-').map(Number);
    const [y2, m2, d2] = endStr.split('-').map(Number);
    return Math.round((new Date(y2, m2 - 1, d2) - new Date(y1, m1 - 1, d1)) / 86400000);
  }
  // Hour-of-day in the *script* time zone. Never use Date#getHours() — it reflects the
  // runtime locale, which makes the 17:00 morning/evening split environment-dependent.
  function hourInTz(date, tz) {
    const raw = Utilities.formatDate(date, tz || Session.getScriptTimeZone(), 'H');
    const n = parseInt(raw, 10);
    return Number.isFinite(n) ? n : 0;
  }
  function todayInTz(tz) {
    return format(new Date(), tz);
  }
  return { format, shift, diffDays, hourInTz, todayInTz };
})();

const Http = (() => {
  function isRetryable(code) {
    return code === 408 || code === 429 || code >= 500;
  }

  function retryAfterMs(res) {
    try {
      if (res && typeof res.getAllHeaders === 'function') {
        const headers = res.getAllHeaders() || {};
        const raw = headers['Retry-After'] || headers['retry-after'];
        const secs = parseInt(raw, 10);
        if (Number.isFinite(secs) && secs > 0 && secs <= 60) return secs * 1000;
      }
    } catch (_) {}
    return null;
  }

  function backoffMs(attempt, res) {
    const hinted = retryAfterMs(res);
    if (hinted !== null) return hinted;
    const base = 1000 * Math.pow(2, attempt);
    const jitter = 0.8 + Math.random() * 0.4;
    return Math.round(base * jitter);
  }

  /**
   * UrlFetch with retries for transient failures.
   * Retries: thrown transport errors (DNS/TLS/timeout/service unavailable), 408, 429, 5xx.
   * Does not retry: 4xx other than 408/429 (caller decides what those mean).
   */
  function fetchWithRetry(url, options = {}, maxRetries = 3) {
    const opts = Object.assign({}, options, { muteHttpExceptions: true });
    const attempts = Math.max(1, maxRetries);
    let lastCode = 0;
    let lastBody = '';
    let lastError = null;

    for (let attempt = 0; attempt < attempts; attempt++) {
      const isLast = attempt === attempts - 1;
      let res;
      try {
        res = UrlFetchApp.fetch(url, opts);
      } catch (err) {
        lastError = err;
        if (isLast) break;
        Utilities.sleep(backoffMs(attempt, null));
        continue;
      }

      const code = res.getResponseCode();
      if (code >= 200 && code < 300) return res;

      lastCode = code;
      lastBody = res.getContentText();
      lastError = null;

      if (isRetryable(code) && !isLast) {
        Utilities.sleep(backoffMs(attempt, res));
        continue;
      }
      throw new Error(`HTTP ${code} from ${url}: ${String(lastBody).slice(0, 300)}`);
    }

    if (lastError) {
      throw new Error(`Network error calling ${url} after ${attempts} attempt(s): ${lastError.message}`);
    }
    throw new Error(`HTTP ${lastCode} after ${attempts} attempt(s) calling ${url}: ${String(lastBody).slice(0, 300)}`);
  }

  return { fetchWithRetry };
})();

/**
 * Owner guard for the web app.
 * The deployment is documented as "Execute as: Me / Only myself", but a misconfigured
 * deployment must fail closed rather than expose the owner's calendar and API keys.
 */
const Auth = (() => {
  function emails() {
    let effective = '';
    let active = '';
    try { effective = (Session.getEffectiveUser().getEmail() || '').trim(); } catch (_) {}
    try { active = (Session.getActiveUser().getEmail() || '').trim(); } catch (_) {}
    return { effective, active };
  }
  function isOwner() {
    const { effective, active } = emails();
    // Fail closed: both identities must be known and match. Never allow an
    // unverifiable caller through just because the owner email could not be read.
    if (!active || !effective) return false;
    return active.toLowerCase() === effective.toLowerCase();
  }
  function assertOwner() {
    if (!isOwner()) {
      throw new Error('Not authorised. This web app is private to its owner (deploy with "Who has access: Only myself").');
    }
  }
  function describe() {
    const { effective, active } = emails();
    return { effective, active, isOwner: isOwner() };
  }
  return { isOwner, assertOwner, describe };
})();

const Migrations = (() => {
  /**
   * Version bookkeeping only. The v1 -> v2 data move (event metadata from the description
   * delimiter into the `coach_meta` tag) is performed lazily by
   * CalendarRepo.ensureMetaMigrated() once a calendar is available.
   */
  function runIfNeeded(props) {
    const target = Config.DEFAULTS.SCHEMA_VERSION;
    const raw = props.getProperty('SCHEMA_VERSION');
    const current = raw === null || raw === undefined || raw === '' ? 1 : parseInt(raw, 10);
    if (Number.isFinite(current) && current >= target) return;
    props.setProperty('SCHEMA_VERSION', String(target));
  }
  return { runIfNeeded };
})();
