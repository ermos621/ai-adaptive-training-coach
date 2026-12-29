/**
 * 00_Core.gs — cross-cutting primitives: version, config, dates, HTTP, auth, migrations.
 * Google Apps Script (V8). No external dependencies.
 */

const APP_VERSION = '1.10.1';

/**
 * Identifies this install in emails and diagnostics. If two copies of the coach run in
 * different Google accounts/projects, the `install <id>` line shows which copy sent a mail.
 */
function installIdentity_() {
  let id = 'local';
  try {
    if (typeof ScriptApp.getScriptId === 'function' && ScriptApp.getScriptId()) {
      id = String(ScriptApp.getScriptId());
    }
  } catch (_) {}
  return { id: id, short: id.slice(0, 10) };
}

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
      ftpWatts: [0, 600],
      age: [10, 100],
      weightKg: [20, 300],
      heightCm: [80, 250],
      maxSessionMin: [20, 240]
    },
    SPORT_FOCUS: ['General fitness', 'Run', 'Ride', 'Swim', 'Triathlon', 'Strength', 'Hybrid'],
    EQUIPMENT_OPTIONS: ['Gym', 'Treadmill', 'Indoor trainer', 'Pool', 'Weights', 'Trails', 'None'],
    WEEKDAYS: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
    LONG_DAYS: ['Flexible', 'Saturday', 'Sunday'],
    SEX_OPTIONS: ['', 'female', 'male', 'other'],
    ACTIVITY_SOURCES: ['Strava', 'Garmin', 'Wahoo', 'Suunto', 'COROS', 'Apple Health', 'Hevy', 'Other'],
    RACE_TYPES: ['HalfMarathon', 'Marathon', 'Ultra', '10K', '5K', 'Triathlon', 'Cycling', 'Strength'],
    RACE_PRIORITIES: ['A', 'B']
  };

  function intProp(props, key, fallback) {
    const raw = props.getProperty(key);
    if (raw === null || raw === undefined || raw === '') return fallback;
    const n = parseInt(raw, 10);
    return Number.isFinite(n) ? n : fallback;
  }

  /** Optional numeric profile fields: blank stays blank (not a forced default). */
  function optionalIntProp(props, key) {
    const raw = props.getProperty(key);
    if (raw === null || raw === undefined || raw === '') return '';
    const n = parseInt(raw, 10);
    return Number.isFinite(n) ? n : '';
  }

  function optionalNumberProp(props, key) {
    const raw = props.getProperty(key);
    if (raw === null || raw === undefined || raw === '') return '';
    const n = parseFloat(raw);
    return Number.isFinite(n) ? n : '';
  }

  function jsonListProp(props, key, allowed) {
    try {
      const parsed = JSON.parse(props.getProperty(key) || '[]');
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(x => allowed.indexOf(x) !== -1);
    } catch (_) {
      return [];
    }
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
      age: optionalIntProp(props, 'ATHLETE_AGE'),
      weightKg: optionalNumberProp(props, 'ATHLETE_WEIGHT_KG'),
      heightCm: optionalIntProp(props, 'ATHLETE_HEIGHT_CM'),
      sex: (DEFAULTS.SEX_OPTIONS.indexOf(props.getProperty('ATHLETE_SEX') || '') !== -1) ? (props.getProperty('ATHLETE_SEX') || '') : '',
      sportFocus: (DEFAULTS.SPORT_FOCUS.indexOf(props.getProperty('SPORT_FOCUS') || '') !== -1) ? props.getProperty('SPORT_FOCUS') : 'General fitness',
      equipment: jsonListProp(props, 'EQUIPMENT', DEFAULTS.EQUIPMENT_OPTIONS),
      dataSources: (() => {
        const list = jsonListProp(props, 'DATA_SOURCES', DEFAULTS.ACTIVITY_SOURCES);
        return list.length ? list : ['Strava'];
      })(),
      preferredRestDays: jsonListProp(props, 'PREFERRED_REST_DAYS', DEFAULTS.WEEKDAYS),
      preferredLongDay: (DEFAULTS.LONG_DAYS.indexOf(props.getProperty('PREFERRED_LONG_DAY') || '') !== -1) ? props.getProperty('PREFERRED_LONG_DAY') : 'Flexible',
      maxSessionMin: Math.min(240, Math.max(20, intProp(props, 'MAX_SESSION_MIN', 90))),
      injuryNotes: String(props.getProperty('INJURY_NOTES') || '').slice(0, 500),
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

/** Profile fields that are safe and useful to send to the planning model. */
function athleteProfile_(cfg) {
  return {
    age: cfg.age, weightKg: cfg.weightKg, heightCm: cfg.heightCm, sex: cfg.sex,
    sportFocus: cfg.sportFocus, equipment: cfg.equipment,
    preferredRestDays: cfg.preferredRestDays, preferredLongDay: cfg.preferredLongDay,
    maxSessionMin: cfg.maxSessionMin, injuryNotes: cfg.injuryNotes
  };
}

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

/**
 * Lightweight athlete logs kept in Script Properties (single-owner app, no database).
 * - DAILY_CHECKINS: one readiness check-in per date, last 30 days.
 * - WORKOUT_FEEDBACK: post-session RPE/feel/pain/missed-reason log, last 30 entries.
 * Everything returned is JSON-safe (plain objects/strings/numbers only).
 */
const Athlete = (() => {
  const CHECKIN_KEY = 'DAILY_CHECKINS';
  const FEEDBACK_KEY = 'WORKOUT_FEEDBACK';
  const MAX_ENTRIES = 30;

  function read_(props, key) {
    try {
      const parsed = JSON.parse(props.getProperty(key) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function write_(props, key, list) {
    try { props.setProperty(key, JSON.stringify(list.slice(-MAX_ENTRIES))); } catch (_) {}
  }

  function getCheckin(props, dateStr) {
    const list = read_(props, CHECKIN_KEY);
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i] && list[i].date === dateStr) return list[i];
    }
    return null;
  }

  function latestCheckin(props) {
    const list = read_(props, CHECKIN_KEY).filter(x => x && x.date);
    return list.length ? list[list.length - 1] : null;
  }

  function saveCheckin(props, entry) {
    const list = read_(props, CHECKIN_KEY).filter(x => x && x.date !== entry.date);
    list.push(entry);
    list.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    write_(props, CHECKIN_KEY, list);
    return entry;
  }

  function recentCheckins(props, limit) {
    return read_(props, CHECKIN_KEY).slice(-(limit || 7));
  }

  function readFeedback(props) {
    return read_(props, FEEDBACK_KEY).filter(x => x && x.date);
  }

  function saveFeedback(props, entry) {
    const list = read_(props, FEEDBACK_KEY);
    list.push(entry);
    list.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    write_(props, FEEDBACK_KEY, list);
    return entry;
  }

  function recentFeedback(props, limit) {
    return readFeedback(props).slice(-(limit || 7));
  }

  /** Signals passed to the gatekeeper/AI; {} when no check-in exists. */
  function readinessSignals(props, dateStr) {
    const checkin = getCheckin(props, dateStr) || latestCheckin(props);
    return checkin ? { checkin: checkin } : {};
  }

  return { getCheckin, latestCheckin, saveCheckin, recentCheckins, readFeedback, saveFeedback, recentFeedback, readinessSignals };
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
