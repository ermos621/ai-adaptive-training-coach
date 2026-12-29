/**
 * 01_SetupAndAuth.gs — calendar provisioning, Strava OAuth, setup verification, triggers.
 */

function ensureTrainingCalendar_() {
  const props = PropertiesService.getScriptProperties();
  const cfg = Config.get();

  const savedId = props.getProperty('TRAINING_CALENDAR_ID');
  if (savedId) {
    const byId = CalendarApp.getCalendarById(savedId);
    if (byId && byId.isOwnedByMe()) return byId;
  }

  const matching = CalendarApp.getCalendarsByName(cfg.calendarName).filter(c => c.isOwnedByMe());
  if (matching.length > 0) {
    props.setProperty('TRAINING_CALENDAR_ID', matching[0].getId());
    return matching[0];
  }

  const newCal = CalendarApp.createCalendar(cfg.calendarName, {
    summary: 'AI Adaptive Training Plan (Auto-managed)',
    timeZone: Session.getScriptTimeZone(),
    color: CalendarApp.Color.RED
  });
  props.setProperty('TRAINING_CALENDAR_ID', newCal.getId());
  return newCal;
}

function getStravaAuthUrl() {
  const props = PropertiesService.getScriptProperties();
  const clientId = props.getProperty('STRAVA_CLIENT_ID');
  if (!clientId) throw new Error('Set STRAVA_CLIENT_ID first.');
  const state = Utilities.getUuid();
  props.setProperty('STRAVA_OAUTH_STATE', state);
  return 'https://www.strava.com/oauth/authorize'
    + `?client_id=${encodeURIComponent(clientId)}`
    + '&response_type=code'
    + '&redirect_uri=http://localhost/exchange_token'
    + '&approval_prompt=force'
    + '&access_type=offline'
    + `&state=${encodeURIComponent(state)}`
    + '&scope=activity:read_all';
}

/**
 * Exchanges an authorization code for a refresh token.
 * @param {string} authCode code (or full redirect URL — callers may pass either).
 * @param {string} state OAuth state echoed back by Strava — required on the redirect URL.
 */
function exchangeStravaCode(authCode, state) {
  if (!authCode) throw new Error('Authorization code required.');
  const props = PropertiesService.getScriptProperties();

  const expectedState = props.getProperty('STRAVA_OAUTH_STATE');
  if (!expectedState) {
    throw new Error('No Strava authorisation is in progress. Open "Open Strava authorisation" and use the new URL.');
  }
  if (!state || state !== expectedState) {
    throw new Error('Strava authorisation state is missing or does not match. Copy the full localhost URL from the address bar and try again.');
  }

  const res = Http.fetchWithRetry('https://www.strava.com/oauth/token', {
    method: 'post',
    payload: {
      client_id: props.getProperty('STRAVA_CLIENT_ID'),
      client_secret: props.getProperty('STRAVA_CLIENT_SECRET'),
      code: String(authCode).trim(),
      grant_type: 'authorization_code'
    }
  });
  const data = JSON.parse(res.getContentText());
  if (data && data.error) throw new Error('Strava token error: ' + (data.error_description || data.error));
  if (!data.refresh_token) throw new Error('No refresh_token returned. Approve access and try again.');

  const scope = String(data.scope || '');
  if (scope && scope.indexOf('activity:read_all') === -1 && scope.indexOf('activity:read') === -1) {
    throw new Error('Strava did not grant activity access (scope: ' + scope + '). Re-connect and tick the activity permission.');
  }

  props.setProperty('STRAVA_REFRESH_TOKEN', data.refresh_token);
  props.setProperty('STRAVA_SCOPE', scope || 'unknown');
  props.setProperty('STRAVA_CONNECTED_AT', new Date().toISOString());
  props.deleteProperty('STRAVA_ACCESS_TOKEN');
  props.deleteProperty('STRAVA_TOKEN_EXPIRES_AT');
  props.deleteProperty('STRAVA_OAUTH_STATE');
}

function timezoneStatus_() {
  const tz = Session.getScriptTimeZone();
  const utcLike = !tz || tz === 'Etc/UTC' || tz === 'Etc/GMT' || tz === 'UTC';
  return { timeZone: tz, ok: !utcLike, utcLike };
}

function verifySetup() {
  const props = PropertiesService.getScriptProperties();
  const cfg = Config.get();
  const missing = ['STRAVA_CLIENT_ID', 'STRAVA_CLIENT_SECRET', 'STRAVA_REFRESH_TOKEN', 'GEMINI_API_KEY']
    .filter(k => !props.getProperty(k));
  if (missing.length) throw new Error(`Missing required settings: ${missing.join(', ')}`);

  const tzStatus = timezoneStatus_();
  if (!tzStatus.ok) {
    Logger.log('[WARN] Project time zone is ' + tzStatus.timeZone + '. Set Project Settings -> Time Zone to your local zone.');
  }

  const cal = ensureTrainingCalendar_();
  Logger.log(`[PASS] Calendar: ${cal.getName()} (${Session.getScriptTimeZone()})`);
  Providers.healthCheckAll({ props, cfg });
  const models = AIRouter.resolveCandidateModels(props.getProperty('GEMINI_API_KEY'), cfg);
  Logger.log(`[PASS] AI Router resolved models: ${models.join(' -> ')}`);
  return { timeZone: tzStatus, models, calendarName: cal.getName() };
}

function installDailyTrigger() {
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === 'runDailyCoach') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('runDailyCoach').timeBased().everyDays(1).atHour(22).create();
  PropertiesService.getScriptProperties().setProperty('TRIGGER_INSTALLED_AT', new Date().toISOString());
}

/** Installs the 07:00 reminder email trigger (opt-in; sendMorningReminder checks the flag). */
function installReminderTrigger() {
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === 'sendMorningReminder') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('sendMorningReminder').timeBased().everyDays(1).atHour(7).create();
  PropertiesService.getScriptProperties().setProperty('MORNING_REMINDER', 'true');
}

function removeReminderTrigger() {
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === 'sendMorningReminder') ScriptApp.deleteTrigger(t);
  });
  PropertiesService.getScriptProperties().setProperty('MORNING_REMINDER', 'false');
}

/**
 * Removes every coach trigger and installs exactly one nightly trigger (plus one reminder
 * if MORNING_REMINDER is on). Use this if duplicate emails come from the same install.
 * @returns {{removedNightly:number, removedReminders:number}}
 */
function repairCoachTriggers() {
  const props = PropertiesService.getScriptProperties();
  let removedNightly = 0;
  let removedReminders = 0;
  ScriptApp.getProjectTriggers().forEach(t => {
    const fn = t.getHandlerFunction();
    if (fn === 'runDailyCoach') { ScriptApp.deleteTrigger(t); removedNightly++; }
    else if (fn === 'sendMorningReminder') { ScriptApp.deleteTrigger(t); removedReminders++; }
  });
  installDailyTrigger();
  if ((props.getProperty('MORNING_REMINDER') || 'false').toLowerCase() === 'true') {
    installReminderTrigger();
  }
  return { removedNightly: removedNightly, removedReminders: removedReminders };
}

function triggerInstalled_() {
  return ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'runDailyCoach');
}

function reminderTriggerInstalled_() {
  return ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'sendMorningReminder');
}

function setupInitialPlan() {
  const props = PropertiesService.getScriptProperties();
  const cfg = Config.get();
  const cal = ensureTrainingCalendar_();
  const tz = Session.getScriptTimeZone();
  const now = new Date();
  const startStr = DateUtil.format(now, tz);
  const deadline = Date.now() + Config.DEFAULTS.RUN_BUDGET_MS;

  CalendarRepo.ensureMetaMigrated(cal, props, tz);

  const recent7d = Providers.fetchAllActivities(new Date(now.getTime() - 7 * 86400000), now, { props, cfg });
  const seasonCtx = Coach.getSeasonContext(props, startStr);
  const athleteMetrics = {
    maxHR: cfg.maxHR, restingHR: cfg.restingHR, ftpWatts: cfg.ftpWatts,
    hrZones: Coach.hrZones(cfg.maxHR, cfg.restingHR),
    powerZones: Coach.powerZones(cfg.ftpWatts)
  };
  const sportVolume = Providers.summarizeSportVolume(recent7d);

  const generated = AIRouter.generatePlan({
    startDate: startStr,
    daysCount: Config.DEFAULTS.PLAN_BLOCK_DAYS,
    athleteGoals: cfg.goals,
    athleteMetrics: athleteMetrics,
    schedulePrefs: cfg.schedulePrefs,
    athleteProfile: athleteProfile_(cfg),
    trainingDaysPerWeek: cfg.trainingDays,
    restDaysPerWeek: 7 - cfg.trainingDays,
    includeNutrition: cfg.includeNutrition,
    seasonContext: seasonCtx,
    recent7DaysActuals: recent7d,
    recentSportVolume: sportVolume,
    coachMemory: props.getProperty('COACH_MEMORY') || 'Initial onboarding block.'
  }, props.getProperty('GEMINI_API_KEY'), cfg, { deadline });

  const safeDays = Coach.validateGeneratedPlan(
    generated.days,
    startStr,
    Config.DEFAULTS.PLAN_BLOCK_DAYS,
    recent7d,
    seasonCtx,
    { trainingDays: cfg.trainingDays }
  );
  const res = CalendarRepo.writeGeneratedDays(cal, safeDays);
  if (generated.updatedMemory) props.setProperty('COACH_MEMORY', generated.updatedMemory.slice(0, 450));
  return res;
}
