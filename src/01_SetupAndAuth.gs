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
  const clientId = PropertiesService.getScriptProperties().getProperty('STRAVA_CLIENT_ID');
  if (!clientId) throw new Error('Set STRAVA_CLIENT_ID first.');
  return 'https://www.strava.com/oauth/authorize'
    + `?client_id=${encodeURIComponent(clientId)}`
    + '&response_type=code'
    + '&redirect_uri=http://localhost/exchange_token'
    + '&approval_prompt=force'
    + '&access_type=offline'
    + '&scope=activity:read_all';
}

function exchangeStravaCode(authCode) {
  if (!authCode) throw new Error('Authorization code required.');
  const props = PropertiesService.getScriptProperties();
  const res = Http.fetchWithRetry('https://www.strava.com/oauth/token', {
    method: 'post',
    payload: {
      client_id: props.getProperty('STRAVA_CLIENT_ID'),
      client_secret: props.getProperty('STRAVA_CLIENT_SECRET'),
      code: authCode.trim(),
      grant_type: 'authorization_code'
    }
  });
  const data = JSON.parse(res.getContentText());
  if (data && data.error) throw new Error('Strava token error: ' + (data.error_description || data.error));
  if (!data.refresh_token) throw new Error('No refresh_token returned.');
  props.setProperty('STRAVA_REFRESH_TOKEN', data.refresh_token);
}

function verifySetup() {
  const props = PropertiesService.getScriptProperties();
  const cfg = Config.get();
  const missing = ['STRAVA_CLIENT_ID', 'STRAVA_CLIENT_SECRET', 'STRAVA_REFRESH_TOKEN', 'GEMINI_API_KEY']
    .filter(k => !props.getProperty(k));
  if (missing.length) throw new Error(`Missing required settings: ${missing.join(', ')}`);

  const cal = ensureTrainingCalendar_();
  Logger.log(`[PASS] Calendar: ${cal.getName()} (${Session.getScriptTimeZone()})`);
  Providers.healthCheckAll({ props, cfg });
  const models = AIRouter.resolveCandidateModels(props.getProperty('GEMINI_API_KEY'), cfg);
  Logger.log(`[PASS] AI Router resolved free models: ${models.join(' -> ')}`);
}

function installDailyTrigger() {
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === 'runDailyCoach') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('runDailyCoach').timeBased().everyDays(1).atHour(22).create();
}

function setupInitialPlan() {
  const props = PropertiesService.getScriptProperties();
  const cfg = Config.get();
  const cal = ensureTrainingCalendar_();
  const tz = Session.getScriptTimeZone();
  const now = new Date();
  const startStr = DateUtil.format(now, tz);

  const recent7d = Providers.fetchAllActivities(new Date(now.getTime() - 7 * 86400000), now, { props, cfg });
  const seasonCtx = Coach.getSeasonContext(props, startStr);

  const generated = AIRouter.generatePlan({
    startDate: startStr,
    daysCount: Config.DEFAULTS.PLAN_BLOCK_DAYS,
    athleteGoals: cfg.goals,
    athleteMetrics: { maxHR: cfg.maxHR, restingHR: cfg.restingHR, ftpWatts: cfg.ftpWatts },
    schedulePrefs: cfg.schedulePrefs,
    includeNutrition: cfg.includeNutrition,
    seasonContext: seasonCtx,
    recent7DaysActuals: recent7d,
    coachMemory: props.getProperty('COACH_MEMORY') || 'Initial onboarding block.'
  }, props.getProperty('GEMINI_API_KEY'), cfg);

  const safeDays = Coach.validateGeneratedPlan(
    generated.days,
    startStr,
    Config.DEFAULTS.PLAN_BLOCK_DAYS,
    recent7d
  );
  const res = CalendarRepo.writeGeneratedDays(cal, safeDays);
  if (generated.updatedMemory) props.setProperty('COACH_MEMORY', generated.updatedMemory.slice(0, 450));
  return res;
}
