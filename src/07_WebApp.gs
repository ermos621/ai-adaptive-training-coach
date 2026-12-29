/**
 * 07_WebApp.gs — web app entry point and UI action endpoints.
 *
 * Every endpoint calls Auth.assertOwner() first: the deployment is meant to be
 * "Execute as: Me / Only myself", and this fails closed if it is ever widened.
 */

function doGet() {
  if (!Auth.isOwner()) {
    return HtmlService.createHtmlOutput(
      '<!DOCTYPE html><html lang="en"><head><base target="_top"><meta name="viewport" content="width=device-width, initial-scale=1">'
      + '<title>Not authorised</title><style>body{font-family:system-ui,sans-serif;background:#0f172a;color:#f8fafc;'
      + 'display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px}'
      + '.card{max-width:520px;background:#1e293b;border:1px solid #334155;border-radius:12px;padding:24px}'
      + 'code{background:#0f172a;padding:2px 6px;border-radius:4px}</style></head><body><div class="card">'
      + '<h1>Not authorised</h1><p>This coach is private to the Google account that deployed it.</p>'
      + '<p>If this is your app, redeploy with <code>Execute as: Me</code> and <code>Who has access: Only myself</code>.</p>'
      + '</div></body></html>'
    ).setTitle('Not authorised');
  }
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('AI Adaptive Training Coach')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function safeJsonArray(raw) {
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    Logger.log('JSON array parse warning: ' + e.message);
    return [];
  }
}

function safeJsonObject(raw) {
  try {
    const parsed = JSON.parse(raw || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (e) {
    Logger.log('JSON object parse warning: ' + e.message);
    return {};
  }
}

function intInRange_(raw, fallback, limits, label) {
  if (raw === '' || raw === null || raw === undefined) return fallback;
  const n = parseInt(raw, 10);
  if (!Number.isFinite(n)) throw new Error(label + ' must be a number.');
  if (n < limits[0] || n > limits[1]) {
    throw new Error(`${label} must be between ${limits[0]} and ${limits[1]}.`);
  }
  return n;
}

/** Optional integer: blank/null stays blank; non-blank must be in range. */
function optionalInt_(raw, limits, label) {
  if (raw === '' || raw === null || raw === undefined) return '';
  return intInRange_(raw, '', limits, label);
}

function optionalNumber_(raw, limits, label) {
  if (raw === '' || raw === null || raw === undefined) return '';
  const n = parseFloat(raw);
  if (!Number.isFinite(n)) throw new Error(label + ' must be a number.');
  if (n < limits[0] || n > limits[1]) throw new Error(`${label} must be between ${limits[0]} and ${limits[1]}.`);
  return +n.toFixed(1);
}

function cleanText_(value, maxLen, label) {
  const s = String(value === undefined || value === null ? '' : value).trim();
  if (s.length > maxLen) throw new Error(`${label} must be at most ${maxLen} characters.`);
  return s;
}

/**
 * Creates a clean dashboard preview without cutting words in half.
 * Prefers a sentence boundary, then a word boundary, and appends an ellipsis.
 */
function previewText_(text, maxLen) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  const max = maxLen || 260;
  if (clean.length <= max) return { preview: clean, truncated: false };
  let cut = clean.slice(0, max);
  const sentenceEnd = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  if (sentenceEnd > max * 0.55) {
    cut = cut.slice(0, sentenceEnd + 1);
  } else {
    const space = cut.lastIndexOf(' ');
    if (space > max * 0.6) cut = cut.slice(0, space);
  }
  return { preview: cut.trim() + '…', truncated: true };
}

function validSecret_(value, label, minLen) {
  const s = String(value === undefined || value === null ? '' : value).trim();
  if (!s) return '';
  if (/\s/.test(s)) throw new Error(label + ' must not contain spaces or line breaks.');
  if (s.length < minLen || s.length > 300) throw new Error(label + ' looks invalid (unexpected length).');
  return s;
}

function lastRunFromProps_(props) {
  const at = props.getProperty('LAST_RUN_AT');
  if (!at) return null;
  return {
    at: at,
    status: props.getProperty('LAST_RUN_STATUS') || 'UNKNOWN',
    detail: props.getProperty('LAST_RUN_DETAIL') || '',
    tokens: parseInt(props.getProperty('LAST_RUN_TOKENS') || '0', 10) || 0,
    durationMs: parseInt(props.getProperty('LAST_RUN_DURATION_MS') || '0', 10) || 0
  };
}

function getDashboardState() {
  Auth.assertOwner();
  const props = PropertiesService.getScriptProperties();
  Migrations.runIfNeeded(props);
  const cfg = Config.get();
  const tz = Session.getScriptTimeZone();
  const todayStr = DateUtil.format(new Date(), tz);
  const triggerActive = triggerInstalled_();

  let cal = null, upcoming = [];
  try {
    cal = ensureTrainingCalendar_();
    try { CalendarRepo.ensureMetaMigrated(cal, props, tz); } catch (e) { Logger.log('Meta migration warning: ' + e.message); }
    const [y, m, d] = todayStr.split('-').map(Number);
    const start = new Date(y, m - 1, d, 0, 0, 0);
    const endStr = DateUtil.shift(todayStr, 7);
    const [ey, em, ed] = endStr.split('-').map(Number);
    const end = new Date(ey, em - 1, ed, 0, 0, 0);

    upcoming = Coach.parseEvents(cal.getEvents(start, end), tz).map(e => {
      const body = e.desc.split(Config.DEFAULTS.META_DELIMITER)[0].trim();
      const pv = previewText_(body, 260);
      return {
        id: e.id,
        date: e.date,
        title: e.title,
        tier: e.meta ? e.meta.tier : 'UNKNOWN',
        intensity: e.meta ? e.meta.intensity : 'UNKNOWN',
        locked: !!(e.meta && e.meta.locked),
        managed: !!(e.meta && e.meta.managed) || !!e.hasAppMeta,
        preview: pv.preview,
        description: body,
        truncated: pv.truncated
      };
    });
  } catch (e) {
    Logger.log('Calendar load warning: ' + e.message);
  }

  let history = [];
  try {
    const parsedHistory = JSON.parse(props.getProperty('LOAD_HISTORY_28D') || '[]');
    if (Array.isArray(parsedHistory)) history = parsedHistory;
  } catch (e) {
    Logger.log('Load history parse warning: ' + e.message);
  }
  const metrics = Coach.computeACWRFromHistory(history, todayStr);

  const secretsSet = {
    gemini: !!props.getProperty('GEMINI_API_KEY'),
    stravaClient: !!props.getProperty('STRAVA_CLIENT_ID') && !!props.getProperty('STRAVA_CLIENT_SECRET'),
    stravaConnected: !!props.getProperty('STRAVA_REFRESH_TOKEN'),
    hevy: !!props.getProperty('HEVY_API_KEY')
  };
  const tzStatus = timezoneStatus_();

  return {
    appVersion: APP_VERSION,
    schemaVersion: parseInt(props.getProperty('SCHEMA_VERSION') || '0', 10) || 0,
    todayStr, scriptTimeZone: tz,
    timeZoneOk: tzStatus.ok,
    calendarName: cal ? cal.getName() : cfg.calendarName,
    triggerActive: triggerActive,
    triggerInstalledAt: props.getProperty('TRIGGER_INSTALLED_AT') || null,
    reminderActive: (props.getProperty('MORNING_REMINDER') || 'false').toLowerCase() === 'true' && reminderTriggerInstalled_(),
    lastRun: lastRunFromProps_(props),
    setupComplete: secretsSet.gemini && secretsSet.stravaClient && secretsSet.stravaConnected && triggerActive,
    secretsSet: secretsSet,
    profile: {
      calendarName: cfg.calendarName, goals: cfg.goals, schedulePrefs: cfg.schedulePrefs,
      trainingDays: cfg.trainingDays,
      age: cfg.age, weightKg: cfg.weightKg, heightCm: cfg.heightCm, sex: cfg.sex,
      sportFocus: cfg.sportFocus, equipment: cfg.equipment,
      dataSources: cfg.dataSources,
      preferredRestDays: cfg.preferredRestDays, preferredLongDay: cfg.preferredLongDay,
      maxSessionMin: cfg.maxSessionMin, injuryNotes: cfg.injuryNotes,
      maxHR: cfg.maxHR, restingHR: cfg.restingHR, ftpWatts: cfg.ftpWatts,
      llmModel: cfg.llmModel, autoModelFallback: cfg.autoModelFallback,
      includeNutrition: cfg.includeNutrition, notifyEmail: cfg.notifyEmail
    },
    limits: {
      maxHR: Config.DEFAULTS.PROFILE_LIMITS.maxHR,
      restingHR: Config.DEFAULTS.PROFILE_LIMITS.restingHR,
      ftpWatts: Config.DEFAULTS.PROFILE_LIMITS.ftpWatts,
      trainingDays: [1, 7],
      age: Config.DEFAULTS.PROFILE_LIMITS.age,
      weightKg: Config.DEFAULTS.PROFILE_LIMITS.weightKg,
      heightCm: Config.DEFAULTS.PROFILE_LIMITS.heightCm,
      maxSessionMin: Config.DEFAULTS.PROFILE_LIMITS.maxSessionMin,
      sportFocus: Config.DEFAULTS.SPORT_FOCUS,
      equipmentOptions: Config.DEFAULTS.EQUIPMENT_OPTIONS,
      activitySources: Config.DEFAULTS.ACTIVITY_SOURCES,
      weekdays: Config.DEFAULTS.WEEKDAYS,
      longDays: Config.DEFAULTS.LONG_DAYS,
      sexOptions: Config.DEFAULTS.SEX_OPTIONS,
      raceTypes: Config.DEFAULTS.RACE_TYPES,
      racePriorities: Config.DEFAULTS.RACE_PRIORITIES
    },
    races: safeJsonArray(props.getProperty('SEASON_RACES')),
    seasonCtx: Coach.getSeasonContext(props, todayStr),
    sportVolume7d: safeJsonObject(props.getProperty('SPORT_VOLUME_7D')),
    zones: {
      hr: Coach.hrZones(cfg.maxHR, cfg.restingHR),
      power: Coach.powerZones(cfg.ftpWatts)
    },
    metrics: {
      acute7d: metrics.acute7d,
      chronicAvg: metrics.chronicWeeklyAvg,
      acwr: metrics.acwr,
      acwrEwma: metrics.acwrEwma,
      monotony: metrics.monotony,
      strain: metrics.strain,
      highAcwrStreakDays: metrics.highAcwrStreakDays,
      deloadRecommended: !!metrics.deloadRecommended,
      daysTracked: metrics.daysTracked
    },
    coachMemory: props.getProperty('COACH_MEMORY') || 'No coach memory saved yet.',
    trends: Coach.dailySeries(history, todayStr, 28),
    readiness: {
      checkin: Athlete.getCheckin(props, todayStr) || Athlete.latestCheckin(props),
      recentFeedback: Athlete.recentFeedback(props, 7)
    },
    upcoming7Days: upcoming
  };
}

function uiSaveApiKeys(keys) {
  Auth.assertOwner();
  const props = PropertiesService.getScriptProperties();
  const payload = keys || {};

  const gemini = validSecret_(payload.geminiKey, 'Gemini API key', 20);
  const stravaId = String(payload.stravaClientId || '').trim();
  const stravaSecret = validSecret_(payload.stravaClientSecret, 'Strava client secret', 10);
  const hevy = validSecret_(payload.hevyKey, 'Hevy API key', 8);

  // Validate everything before writing anything, so a bad field never half-saves the form.
  if (stravaId && !/^\d{2,12}$/.test(stravaId)) {
    throw new Error('Strava client ID must be numeric (e.g. 123456).');
  }

  if (gemini) {
    props.setProperty('GEMINI_API_KEY', gemini);
    AIRouter.clearModelCache(); // keys are account-specific: never reuse another account's model list
  }
  if (stravaId) props.setProperty('STRAVA_CLIENT_ID', stravaId);
  if (stravaSecret) props.setProperty('STRAVA_CLIENT_SECRET', stravaSecret);
  if (stravaId || stravaSecret) clearRecentActivitiesCache_();
  if (hevy) props.setProperty('HEVY_API_KEY', hevy);
  return 'API keys saved to your private script properties.';
}

function uiClearHevyKey() {
  Auth.assertOwner();
  PropertiesService.getScriptProperties().deleteProperty('HEVY_API_KEY');
  return 'Hevy API key removed (Free Hevy via Strava mode active).';
}

function uiClearGeminiKey() {
  Auth.assertOwner();
  PropertiesService.getScriptProperties().deleteProperty('GEMINI_API_KEY');
  AIRouter.clearModelCache();
  return 'Gemini API key removed.';
}

function uiClearStrava() {
  Auth.assertOwner();
  const props = PropertiesService.getScriptProperties();
  props.deleteProperty('STRAVA_CLIENT_ID');
  props.deleteProperty('STRAVA_CLIENT_SECRET');
  props.deleteProperty('STRAVA_REFRESH_TOKEN');
  props.deleteProperty('STRAVA_SCOPE');
  props.deleteProperty('STRAVA_CONNECTED_AT');
  props.deleteProperty('STRAVA_OAUTH_STATE');
  Providers.resetStravaTokenCache(props);
  clearRecentActivitiesCache_();
  return 'Strava connection removed (client id, secret and refresh token deleted).';
}

function uiSaveProfile(p) {
  Auth.assertOwner();
  const props = PropertiesService.getScriptProperties();
  const payload = p || {};
  const prevCalName = Config.get().calendarName;
  const nextCalName = cleanText_(payload.calendarName || 'Training', 80, 'Calendar name') || 'Training';

  const maxHR = intInRange_(payload.maxHR, 185, Config.DEFAULTS.PROFILE_LIMITS.maxHR, 'Max HR');
  const restingHR = intInRange_(payload.restingHR, 55, Config.DEFAULTS.PROFILE_LIMITS.restingHR, 'Resting HR');
  if (restingHR >= maxHR) throw new Error('Resting HR must be lower than Max HR.');
  const ftpWatts = intInRange_(payload.ftpWatts, 0, Config.DEFAULTS.PROFILE_LIMITS.ftpWatts, 'FTP watts');
  const goals = cleanText_(payload.goals, 500, 'Goals');
  const schedulePrefs = cleanText_(payload.schedulePrefs, 500, 'Schedule preferences');
  const trainingDays = intInRange_(payload.trainingDays, Config.get().trainingDays, [1, 7], 'Training days per week');
  const age = optionalInt_(payload.age, Config.DEFAULTS.PROFILE_LIMITS.age, 'Age');
  const weightKg = optionalNumber_(payload.weightKg, Config.DEFAULTS.PROFILE_LIMITS.weightKg, 'Weight');
  const heightCm = optionalInt_(payload.heightCm, Config.DEFAULTS.PROFILE_LIMITS.heightCm, 'Height');
  const sex = Config.DEFAULTS.SEX_OPTIONS.indexOf(payload.sex || '') !== -1 ? (payload.sex || '') : '';
  const sportFocus = Config.DEFAULTS.SPORT_FOCUS.indexOf(payload.sportFocus || '') !== -1 ? payload.sportFocus : 'General fitness';
  const equipment = (Array.isArray(payload.equipment) ? payload.equipment : [])
    .filter((x, i, a) => Config.DEFAULTS.EQUIPMENT_OPTIONS.indexOf(x) !== -1 && a.indexOf(x) === i);
  const preferredRestDays = (Array.isArray(payload.preferredRestDays) ? payload.preferredRestDays : [])
    .filter((x, i, a) => Config.DEFAULTS.WEEKDAYS.indexOf(x) !== -1 && a.indexOf(x) === i);
  const preferredLongDay = Config.DEFAULTS.LONG_DAYS.indexOf(payload.preferredLongDay || '') !== -1 ? payload.preferredLongDay : 'Flexible';
  const maxSessionMin = intInRange_(payload.maxSessionMin, Config.get().maxSessionMin, Config.DEFAULTS.PROFILE_LIMITS.maxSessionMin, 'Maximum session length');
  const injuryNotes = cleanText_(payload.injuryNotes, 500, 'Injury notes');
  const llmModel = cleanText_(payload.llmModel || 'auto', 80, 'AI model') || 'auto';
  if (llmModel !== 'auto' && !AIRouter.isValidModelId(llmModel)) {
    throw new Error('AI model id is invalid. Press "Load available models" and choose a model from the list.');
  }

  if (nextCalName !== prevCalName) props.deleteProperty('TRAINING_CALENDAR_ID');

  props.setProperty('CALENDAR_NAME', nextCalName);
  props.setProperty('USER_GOALS', goals);
  props.setProperty('SCHEDULE_PREFS', schedulePrefs);
  props.setProperty('TRAINING_DAYS_PER_WEEK', String(trainingDays));
  props.setProperty('ATHLETE_AGE', age === '' ? '' : String(age));
  props.setProperty('ATHLETE_WEIGHT_KG', weightKg === '' ? '' : String(weightKg));
  props.setProperty('ATHLETE_HEIGHT_CM', heightCm === '' ? '' : String(heightCm));
  props.setProperty('ATHLETE_SEX', sex);
  props.setProperty('SPORT_FOCUS', sportFocus);
  props.setProperty('EQUIPMENT', JSON.stringify(equipment));
  props.setProperty('PREFERRED_REST_DAYS', JSON.stringify(preferredRestDays));
  props.setProperty('PREFERRED_LONG_DAY', preferredLongDay);
  props.setProperty('MAX_SESSION_MIN', String(maxSessionMin));
  props.setProperty('INJURY_NOTES', injuryNotes);
  props.setProperty('USER_MAX_HR', String(maxHR));
  props.setProperty('USER_RESTING_HR', String(restingHR));
  props.setProperty('USER_FTP_WATTS', String(ftpWatts));
  props.setProperty('LLM_MODEL', llmModel);
  props.setProperty('AUTO_MODEL_FALLBACK', String(!!payload.autoModelFallback));
  props.setProperty('INCLUDE_NUTRITION', String(!!payload.includeNutrition));
  props.setProperty('NOTIFY_EMAIL_ON_EDIT', String(!!payload.notifyEmail));
  return 'Athlete profile & AI preferences saved.';
}

/**
 * Loads the model ids available to the saved Gemini API key (all tiers, not only Flash).
 * Called by the Profile tab when the user presses "Load available models" / first load.
 * @param {boolean} [refresh] bypass the 6-hour cache
 * @returns {{models: string[]}}
 */
function uiGetAvailableModels(refresh) {
  Auth.assertOwner();
  const props = PropertiesService.getScriptProperties();
  const apiKey = props.getProperty('GEMINI_API_KEY');
  if (!apiKey) throw new Error('Save your Gemini API key in API Connections first, then load models.');
  const models = AIRouter.listAvailableModels(apiKey, { refresh: !!refresh });
  const access = AIRouter.classifyModelAccess(models);
  return {
    models: models,
    plan: access.plan,
    planLabel: access.label,
    autoModel: access.autoModel
  };
}

/**
 * Last 7 days of activities the coach actually received from Strava/Hevy, with stats.
 * This is the data the nightly gatekeeper uses; exposed so users can confirm syncing.
 * Cached for 10 minutes; pass refresh=true to fetch again.
 * @param {boolean} [refresh]
 * @returns {{fetchedAt:string, days:number, count:number, activities:Object[], sportVolume:Object, totals:Object}}
 */
function uiGetRecentActivities(refresh) {
  Auth.assertOwner();
  const props = PropertiesService.getScriptProperties();
  const cfg = Config.get();
  if (!props.getProperty('STRAVA_REFRESH_TOKEN') && !props.getProperty('IMPORTED_ACTIVITIES') && !props.getProperty('HEVY_API_KEY')) {
    throw new Error('Connect Strava/Hevy or import activities first, then check your data.');
  }
  const cache = CacheService.getScriptCache();
  const cacheKey = 'RECENT_ACTIVITIES_V1';
  if (!refresh) {
    try {
      const hit = cache.get(cacheKey);
      if (hit) return JSON.parse(hit);
    } catch (_) {}
  }

  const now = new Date();
  const since = new Date(now.getTime() - 7 * 86400000);
  const acts = Providers.fetchAllActivities(since, now, { props: props, cfg: cfg });
  const tz = Session.getScriptTimeZone();
  let totalKm = 0, totalMin = 0, totalLoad = 0;
  const activities = acts
    .filter(a => a && a.startMs)
    .sort((a, b) => b.startMs - a.startMs)
    .map(a => {
      const km = Number(a.km) || 0;
      const min = Number(a.min) || 0;
      const load = Math.round(Number(a.load) || 0);
      totalKm += km; totalMin += min; totalLoad += load;
      return {
        date: DateUtil.format(new Date(a.startMs), tz),
        name: String(a.name || 'Workout'),
        sport: String(a.sport || a.type || 'Workout'),
        source: String(a.importedSource || a.source || 'strava'),
        km: +km.toFixed(1),
        min: min,
        avgHR: a.avgHR || null,
        load: load,
        sets: a.totalSets || null,
        rpe: a.avgRpe || null
      };
    });

  const out = {
    fetchedAt: new Date().toISOString(),
    days: 7,
    count: activities.length,
    activities: activities,
    sportVolume: Providers.summarizeSportVolume(acts),
    totals: { km: +totalKm.toFixed(1), min: totalMin, load: totalLoad }
  };
  try { cache.put(cacheKey, JSON.stringify(out), 600); } catch (_) {}
  return out;
}

/** Drop the 10-minute activity cache after Strava credentials/connection change. */
function clearRecentActivitiesCache_() {
  try { CacheService.getScriptCache().remove('RECENT_ACTIVITIES_V1'); } catch (_) {}
}

/**
 * Rewrites rough goals/schedule notes into a clearer coach-facing description.
 * The user reviews the result in the textarea and must still press "Save my profile".
 * @param {'goals'|'schedule'} field
 * @param {string} text
 * @returns {string} improved text
 */
function uiEnhanceProfileText(field, text) {
  Auth.assertOwner();
  if (field === 'schedulePrefs') field = 'schedule';
  if (field !== 'goals' && field !== 'schedule') throw new Error('Unknown profile field.');
  const clean = cleanText_(text, 500, 'Notes');
  if (clean.length < 3) throw new Error('Write a few words first, then try Improve with AI.');

  const props = PropertiesService.getScriptProperties();
  const apiKey = props.getProperty('GEMINI_API_KEY');
  if (!apiKey) throw new Error('Add your Gemini API key in API Connections first, then try Improve with AI.');
  const cfg = Config.get();
  return AIRouter.enhanceProfileText(field, clean, apiKey, cfg, { deadline: Date.now() + 90000 });
}

/**
 * Saves today's readiness check-in (one entry per date, last 30 days).
 * Feeds the gatekeeper and the AI adjustment prompt; flags protect HARD sessions.
 * @param {Object} checkin
 * @returns {Object} saved check-in (JSON-safe)
 */
function uiSaveCheckin(checkin) {
  Auth.assertOwner();
  const props = PropertiesService.getScriptProperties();
  const p = checkin || {};
  const today = DateUtil.format(new Date(), Session.getScriptTimeZone());
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(p.date || '')) ? String(p.date) : today;
  if (date > today) throw new Error('Check-in date cannot be in the future.');

  let sleepHours = '';
  if (p.sleepHours !== '' && p.sleepHours !== null && p.sleepHours !== undefined) {
    const h = parseFloat(p.sleepHours);
    if (!Number.isFinite(h) || h < 0 || h > 16) throw new Error('Sleep hours must be between 0 and 16.');
    sleepHours = +h.toFixed(1);
  }
  const entry = {
    date: date,
    at: new Date().toISOString(),
    sleepHours: sleepHours,
    energy: intInRange_(p.energy, 3, [1, 5], 'Energy'),
    soreness: intInRange_(p.soreness, 2, [1, 5], 'Soreness'),
    stress: intInRange_(p.stress, 2, [1, 5], 'Stress'),
    pain: intInRange_(p.pain, 0, [0, 10], 'Pain'),
    restingHR: optionalInt_(p.restingHR, [30, 150], 'Resting HR'),
    sick: !!p.sick,
    injured: !!p.injured,
    travel: !!p.travel,
    note: cleanText_(p.note, 500, 'Check-in note')
  };
  Athlete.saveCheckin(props, entry);
  return entry;
}

/**
 * Saves a post-session or missed-session feedback entry (last 30).
 * RPE/feel/pain and missed reasons are shared with the AI on the next adjustment.
 * @param {Object} feedback
 * @returns {Object} saved feedback (JSON-safe)
 */
function uiSaveWorkoutFeedback(feedback) {
  Auth.assertOwner();
  const props = PropertiesService.getScriptProperties();
  const f = feedback || {};
  const today = DateUtil.format(new Date(), Session.getScriptTimeZone());
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(f.date || '')) ? String(f.date) : today;
  if (date > today) throw new Error('Feedback date cannot be in the future.');
  const feels = ['', 'great', 'good', 'ok', 'tired', 'sore', 'pain'];
  const reasons = ['', 'work', 'family', 'illness', 'fatigue', 'travel', 'other'];
  const entry = {
    date: date,
    at: new Date().toISOString(),
    rpe: optionalInt_(f.rpe, [1, 10], 'RPE'),
    feel: feels.indexOf(f.feel || '') !== -1 ? (f.feel || '') : '',
    pain: intInRange_(f.pain, 0, [0, 10], 'Pain'),
    missed: !!f.missed,
    reason: reasons.indexOf(f.reason || '') !== -1 ? (f.reason || '') : '',
    note: cleanText_(f.note, 500, 'Feedback note')
  };
  Athlete.saveFeedback(props, entry);
  return entry;
}

/**
 * Locks or unlocks one coach-managed session (locked sessions are not edited by the AI).
 * @param {string} eventId calendar event id
 * @param {boolean} locked
 */
function uiSetSessionLock(eventId, locked) {
  Auth.assertOwner();
  return CalendarRepo.setEventLock(ensureTrainingCalendar_(), String(eventId || ''), !!locked);
}

/**
 * Moves one unlocked coach-managed session to an empty future date, preserving time/duration.
 * @param {string} eventId
 * @param {string} newDate YYYY-MM-DD
 */
function uiMoveSession(eventId, newDate) {
  Auth.assertOwner();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(newDate || ''))) throw new Error('New date must be YYYY-MM-DD.');
  const props = PropertiesService.getScriptProperties();
  const seasonCtx = Coach.getSeasonContext(props, newDate);
  if (seasonCtx && seasonCtx.nextRace && Math.abs(DateUtil.diffDays(newDate, seasonCtx.nextRace.date)) <= 3) {
    throw new Error('Sessions cannot be moved into the 3-day race protection window.');
  }
  return CalendarRepo.moveCoachEvent(ensureTrainingCalendar_(), String(eventId || ''), String(newDate || ''));
}

/**
 * Deletes one unlocked coach-managed session. Personal events and [RACE] events are rejected.
 * @param {string} eventId
 */
function uiDeleteSession(eventId) {
  Auth.assertOwner();
  return CalendarRepo.deleteCoachEvent(ensureTrainingCalendar_(), String(eventId || ''));
}

/**
 * Saves the optional list of services the athlete uses. Activities still arrive via
 * Strava/Hevy or CSV import; this is used for labels and setup guidance.
 * @param {string[]} sources
 */
function uiSaveSources(sources) {
  Auth.assertOwner();
  const clean = (Array.isArray(sources) ? sources : [])
    .filter((x, i, a) => Config.DEFAULTS.ACTIVITY_SOURCES.indexOf(x) !== -1 && a.indexOf(x) === i);
  PropertiesService.getScriptProperties().setProperty('DATA_SOURCES', JSON.stringify(clean.length ? clean : ['Strava']));
  return 'Data sources saved.';
}

/**
 * Imports up to 80 CSV rows (date,sport,name,minutes,km,avg_hr) for Garmin/Wahoo/Suunto/
 * COROS/Apple Health/other. Keeps the most recent 40; Strava/Hevy-covered days win on merge.
 * @param {Object[]} activities
 * @param {string} source
 */
function uiImportActivities(activities, source) {
  Auth.assertOwner();
  const src = Config.DEFAULTS.ACTIVITY_SOURCES.indexOf(source) !== -1 ? source : 'Other';
  const today = DateUtil.format(new Date(), Session.getScriptTimeZone());
  const clean = (Array.isArray(activities) ? activities : []).slice(0, 80).map(a => {
    const r = a || {};
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(r.date || '')) ? String(r.date) : '';
    const min = Math.round(Number(r.min));
    const km = Number(r.km);
    const hr = r.avgHR === '' || r.avgHR === null || r.avgHR === undefined ? null : Math.round(Number(r.avgHR));
    return {
      date: date,
      sport: String(r.sport || 'Workout').slice(0, 40),
      name: String(r.name || 'Imported workout').slice(0, 100),
      min: Number.isFinite(min) ? Math.min(600, Math.max(1, min)) : 0,
      km: Number.isFinite(km) ? Math.min(1000, Math.max(0, +km.toFixed(1))) : 0,
      avgHR: hr === null ? null : (Number.isFinite(hr) && hr >= 30 && hr <= 230 ? hr : null),
      source: src
    };
  }).filter(r => r.date && r.date <= today && r.min > 0);
  if (!clean.length) throw new Error('No valid activities found. Use columns: date,sport,name,minutes,km,avg_hr.');

  const props = PropertiesService.getScriptProperties();
  let existing = [];
  try {
    const parsed = JSON.parse(props.getProperty('IMPORTED_ACTIVITIES') || '[]');
    if (Array.isArray(parsed)) existing = parsed;
  } catch (_) {}
  const byKey = {};
  existing.concat(clean).forEach(r => { byKey[r.date + '|' + r.sport + '|' + r.min] = r; });
  const merged = Object.keys(byKey).map(k => byKey[k])
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 40);
  props.setProperty('IMPORTED_ACTIVITIES', JSON.stringify(merged));
  clearRecentActivitiesCache_();
  return `Imported ${clean.length} ${src} activit${clean.length === 1 ? 'y' : 'ies'}; kept the most recent ${merged.length} imported rows.`;
}

/**
 * Downloads a JSON backup of athlete data (no API keys or OAuth tokens).
 * @returns {Object}
 */
function uiExportData() {
  Auth.assertOwner();
  const props = PropertiesService.getScriptProperties();
  const cfg = Config.get();
  let history = [];
  try {
    const parsed = JSON.parse(props.getProperty('LOAD_HISTORY_28D') || '[]');
    if (Array.isArray(parsed)) history = parsed;
  } catch (_) {}
  return {
    exportedAt: new Date().toISOString(),
    appVersion: APP_VERSION,
    profile: {
      goals: cfg.goals, schedulePrefs: cfg.schedulePrefs, trainingDays: cfg.trainingDays,
      age: cfg.age, weightKg: cfg.weightKg, heightCm: cfg.heightCm, sex: cfg.sex,
      sportFocus: cfg.sportFocus, equipment: cfg.equipment,
      preferredRestDays: cfg.preferredRestDays, preferredLongDay: cfg.preferredLongDay,
      maxSessionMin: cfg.maxSessionMin, injuryNotes: cfg.injuryNotes,
      maxHR: cfg.maxHR, restingHR: cfg.restingHR, ftpWatts: cfg.ftpWatts,
      calendarName: cfg.calendarName, llmModel: cfg.llmModel,
      autoModelFallback: cfg.autoModelFallback, includeNutrition: cfg.includeNutrition,
      notifyEmail: cfg.notifyEmail
    },
    races: safeJsonArray(props.getProperty('SEASON_RACES')),
    dataSources: cfg.dataSources,
    importedActivities: safeJsonArray(props.getProperty('IMPORTED_ACTIVITIES')),
    checkins: Athlete.recentCheckins(props, 30),
    feedback: Athlete.recentFeedback(props, 30),
    coachMemory: props.getProperty('COACH_MEMORY') || '',
    loadHistory: history,
    lastRun: lastRunFromProps_(props)
  };
}

function uiGetStravaOAuthLink() {
  Auth.assertOwner();
  return getStravaAuthUrl();
}

function parseOAuthInput_(input) {
  const raw = String(input === undefined || input === null ? '' : input).trim();
  const codeMatch = raw.match(/[?&]code=([^&\s]+)/);
  const stateMatch = raw.match(/[?&]state=([^&\s]+)/);
  let code = '';
  let state = '';
  try {
    code = codeMatch ? decodeURIComponent(codeMatch[1]) : '';
    state = stateMatch ? decodeURIComponent(stateMatch[1]) : '';
  } catch (e) {
    throw new Error('That URL could not be read. Copy the full redirected localhost URL again.');
  }
  return { code: code, state: state };
}

function uiConnectStrava(redirectUrlOrCode) {
  Auth.assertOwner();
  if (!redirectUrlOrCode || !String(redirectUrlOrCode).trim()) {
    throw new Error('Paste the full redirected localhost URL from the address bar.');
  }
  const parsed = parseOAuthInput_(redirectUrlOrCode);
  if (!parsed.code || !parsed.state) {
    throw new Error('Paste the full redirected localhost URL — it must include both state and code.');
  }
  exchangeStravaCode(parsed.code, parsed.state);
  clearRecentActivitiesCache_();
  return 'Strava connected. Refresh token saved.';
}

function uiSaveRaces(races, syncCalendar, removedRace) {
  Auth.assertOwner();
  const props = PropertiesService.getScriptProperties();
  const input = Array.isArray(races) ? races.slice(0, 50) : [];

  const clean = input
    .map(r => {
      const raw = r || {};
      const type = Config.DEFAULTS.RACE_TYPES.indexOf(raw.type) !== -1 ? raw.type : '10K';
      const priority = Config.DEFAULTS.RACE_PRIORITIES.indexOf(raw.priority) !== -1 ? raw.priority : 'B';
      return {
        date: String(raw.date || ''),
        name: Coach.clampTitle(raw.name),
        type: type,
        priority: priority,
        goal: String(raw.goal || '').slice(0, 300),
        targetTime: String(raw.targetTime || '').slice(0, 30),
        racePlan: String(raw.racePlan || '').slice(0, 500)
      };
    })
    .filter(r => /^\d{4}-\d{2}-\d{2}$/.test(r.date) && r.name)
    .sort((a, b) => a.date.localeCompare(b.date));

  props.setProperty('SEASON_RACES', JSON.stringify(clean));
  const cal = ensureTrainingCalendar_();

  if (removedRace && removedRace.date && removedRace.name) {
    const [y, m, d] = String(removedRace.date).split('-').map(Number);
    cal.getEvents(new Date(y, m - 1, d, 0, 0, 0), new Date(y, m - 1, d, 23, 59, 59)).forEach(ev => {
      if (ev.getTitle() === `[RACE] ${removedRace.name}`) ev.deleteEvent();
    });
  }

  if (syncCalendar) {
    clean.forEach(r => {
      const [y, m, d] = r.date.split('-').map(Number);
      const existing = cal.getEvents(new Date(y, m - 1, d, 0, 0, 0), new Date(y, m - 1, d, 23, 59, 59));
      if (!existing.some(ev => ev.getTitle().includes(r.name) || /\[RACE\]/i.test(ev.getTitle()))) {
        const start = new Date(y, m - 1, d, 8, 0, 0);
        const meta = { isRest: false, sport: 'Run', tier: 'KEY', intensity: 'HARD', locked: true, managed: true };
        const raceDesc = `Priority ${r.priority} (${r.type})\nGoal: ${r.goal || 'Finish strong'}` +
          (r.targetTime ? `\nTarget: ${r.targetTime}` : '') +
          (r.racePlan ? `\nPlan: ${r.racePlan}` : '');
        const calEv = cal.createEvent(`[RACE] ${r.name}`, start, new Date(start.getTime() + 7200000), {
          description: raceDesc
        });
        if (typeof calEv.setTag === 'function') calEv.setTag(Config.DEFAULTS.META_TAG_KEY, JSON.stringify(meta));
        else calEv.setDescription(`Priority ${r.priority} (${r.type})\nGoal: ${r.goal || 'Finish strong'}\n\n${Config.DEFAULTS.META_DELIMITER}\n${JSON.stringify(meta)}`);
      }
    });
  }
  return `Saved ${clean.length} race(s) on "${cal.getName()}".`;
}

function uiVerifySetup() {
  Auth.assertOwner();
  const result = verifySetup();
  const tzNote = result.timeZone.ok ? '' : ` (warning: project time zone is ${result.timeZone.timeZone} — set it to your local zone)`;
  return `All checks passed${tzNote}. Active AI models: ${result.models.join(' \u2192 ')}`;
}

function uiSetupInitialPlan() {
  Auth.assertOwner();
  const res = setupInitialPlan();
  return `Generated ${res.created} workout(s) (${res.skipped} existing day(s) kept).`;
}

function uiClearUnlockedFuturePlan() {
  Auth.assertOwner();
  const removed = CalendarRepo.clearUnlockedFuture(ensureTrainingCalendar_(), Session.getScriptTimeZone());
  return `Cleared ${removed} unlocked coach event(s). Personal events, [RACE] and [LOCKED] events were kept.`;
}

function uiRunDailyCoach() {
  Auth.assertOwner();
  return runDailyCoach();
}

function uiInstallTrigger() {
  Auth.assertOwner();
  installDailyTrigger();
  return 'Nightly 10:00 PM auto-sync enabled.';
}

/**
 * Turns the opt-in 07:00 morning reminder email on/off (also installs/removes its trigger).
 * @param {boolean} enabled
 */
function uiSetReminders(enabled) {
  Auth.assertOwner();
  if (enabled) {
    installReminderTrigger();
    return 'Morning reminder email enabled (07:00 project time, on days with calendar sessions).';
  }
  removeReminderTrigger();
  return 'Morning reminder email disabled.';
}

function uiRunSelfTests() {
  Auth.assertOwner();
  runSelfTests();
  return `All built-in unit self-tests passed (v${APP_VERSION}).`;
}

/**
 * Repairs this install's schedule: removes duplicate coach triggers and reinstalls one
 * nightly trigger (plus the reminder when enabled).
 */
function uiRepairSchedule() {
  Auth.assertOwner();
  const r = repairCoachTriggers();
  return `Schedule repaired: removed ${r.removedNightly} nightly and ${r.removedReminders} reminder trigger(s); one nightly schedule is active.`;
}

function uiGetDiagnostics() {
  Auth.assertOwner();
  const props = PropertiesService.getScriptProperties();
  return {
    appVersion: APP_VERSION,
    schemaVersion: parseInt(props.getProperty('SCHEMA_VERSION') || '0', 10) || 0,
    timeZone: Session.getScriptTimeZone(),
    auth: Auth.describe(),
    installId: installIdentity_().id,
    triggerActive: triggerInstalled_(),
    lastRun: lastRunFromProps_(props),
    metaMigrated: props.getProperty('META_TAG_MIGRATION') === 'done'
  };
}
