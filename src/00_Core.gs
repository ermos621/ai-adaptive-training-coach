const Config = (() => {
  const DEFAULTS = {
    SCHEMA_VERSION: 2,
    CALENDAR_NAME: 'Training',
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
    DEFAULT_START_HOUR: 7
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
      goals: props.getProperty('USER_GOALS') || 'Build general aerobic fitness and strength 4-5 days/week',
      schedulePrefs: props.getProperty('SCHEDULE_PREFS') || 'Mon-Sat training, Sunday long session or rest; 45-75 min',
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
  return { format, shift, diffDays };
})();

const Http = (() => {
  function fetchWithRetry(url, options = {}, maxRetries = 3) {
    const opts = Object.assign({}, options, { muteHttpExceptions: true });
    let lastCode = 0, lastBody = '';
    for (let attempt = 0; attempt < maxRetries; attempt++) {
      const res = UrlFetchApp.fetch(url, opts);
      const code = res.getResponseCode();
      if (code >= 200 && code < 300) return res;
      lastCode = code;
      lastBody = res.getContentText();
      if (code === 429 || code >= 500) {
        Utilities.sleep(1000 * Math.pow(2, attempt));
        continue;
      }
      throw new Error(`HTTP ${code} from ${url}: ${lastBody}`);
    }
    throw new Error(`HTTP ${lastCode} after ${maxRetries} retries calling ${url}: ${lastBody.slice(0, 300)}`);
  }
  return { fetchWithRetry };
})();

const Migrations = (() => {
  function runIfNeeded(props) {
    const current = parseInt(props.getProperty('SCHEMA_VERSION') || '1', 10);
    if (current >= Config.DEFAULTS.SCHEMA_VERSION) return;
    props.setProperty('SCHEMA_VERSION', String(Config.DEFAULTS.SCHEMA_VERSION));
  }
  return { runIfNeeded };
})();