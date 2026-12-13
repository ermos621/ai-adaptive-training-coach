function doGet() {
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

function getDashboardState() {
  const props = PropertiesService.getScriptProperties();
  Migrations.runIfNeeded(props);
  const cfg = Config.get();
  const tz = Session.getScriptTimeZone();
  const todayStr = DateUtil.format(new Date(), tz);

  let cal = null, upcoming = [];
  try {
    cal = ensureTrainingCalendar_();
    const [y, m, d] = todayStr.split('-').map(Number);
    const start = new Date(y, m - 1, d, 0, 0, 0);
    const endStr = DateUtil.shift(todayStr, 7);
    const [ey, em, ed] = endStr.split('-').map(Number);
    const end = new Date(ey, em - 1, ed, 0, 0, 0);

      upcoming = Coach.parseEvents(cal.getEvents(start, end), tz).map(e => ({
        date: e.date, title: e.title, tier: e.meta ? e.meta.tier : 'UNKNOWN',
        intensity: e.meta ? e.meta.intensity : 'UNKNOWN', locked: !!(e.meta && e.meta.locked),
        preview: e.desc.split(Config.DEFAULTS.META_DELIMITER)[0].trim().slice(0, 140)
      }));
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

  return {
    todayStr, scriptTimeZone: tz,
    calendarName: cal ? cal.getName() : cfg.calendarName,
    triggerActive: ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'runDailyCoach'),
    secretsSet: {
      gemini: !!props.getProperty('GEMINI_API_KEY'),
      stravaClient: !!props.getProperty('STRAVA_CLIENT_ID') && !!props.getProperty('STRAVA_CLIENT_SECRET'),
      stravaConnected: !!props.getProperty('STRAVA_REFRESH_TOKEN'),
      hevy: !!props.getProperty('HEVY_API_KEY')
    },
    profile: {
      calendarName: cfg.calendarName, goals: cfg.goals, schedulePrefs: cfg.schedulePrefs,
      maxHR: cfg.maxHR, restingHR: cfg.restingHR, ftpWatts: cfg.ftpWatts,
      llmModel: cfg.llmModel, autoModelFallback: cfg.autoModelFallback,
      includeNutrition: cfg.includeNutrition, notifyEmail: cfg.notifyEmail
    },
    races: safeJsonArray(props.getProperty('SEASON_RACES')),
    seasonCtx: Coach.getSeasonContext(props, todayStr),
    metrics: {
      acute7d: metrics.acute7d,
      chronicAvg: metrics.chronicWeeklyAvg,
      acwr: metrics.acwr,
      daysTracked: metrics.daysTracked
    },
    coachMemory: props.getProperty('COACH_MEMORY') || 'No coach memory saved yet.',
    upcoming7Days: upcoming
  };
}

function uiSaveApiKeys(keys) {
  const props = PropertiesService.getScriptProperties();
  if (keys.geminiKey && keys.geminiKey.trim()) props.setProperty('GEMINI_API_KEY', keys.geminiKey.trim());
  if (keys.stravaClientId && keys.stravaClientId.trim()) props.setProperty('STRAVA_CLIENT_ID', keys.stravaClientId.trim());
  if (keys.stravaClientSecret && keys.stravaClientSecret.trim()) props.setProperty('STRAVA_CLIENT_SECRET', keys.stravaClientSecret.trim());
  if (keys.hevyKey && keys.hevyKey.trim()) props.setProperty('HEVY_API_KEY', keys.hevyKey.trim());
  return 'API keys saved securely.';
}

function uiClearHevyKey() {
  PropertiesService.getScriptProperties().deleteProperty('HEVY_API_KEY');
  return 'Hevy API key removed (Free Hevy via Strava mode active).';
}

function uiClearGeminiKey() {
  PropertiesService.getScriptProperties().deleteProperty('GEMINI_API_KEY');
  return 'Gemini API key removed.';
}

function uiClearStrava() {
  const props = PropertiesService.getScriptProperties();
  props.deleteProperty('STRAVA_CLIENT_ID');
  props.deleteProperty('STRAVA_CLIENT_SECRET');
  props.deleteProperty('STRAVA_REFRESH_TOKEN');
  return 'Strava connection removed (client id, secret and refresh token deleted).';
}

function uiSaveProfile(p) {
  const props = PropertiesService.getScriptProperties();
  const prevCalName = Config.get().calendarName;
  const nextCalName = (p.calendarName || 'Training').trim();
  if (nextCalName !== prevCalName) {
    props.deleteProperty('TRAINING_CALENDAR_ID');
  }

  props.setProperty('CALENDAR_NAME', nextCalName);
  props.setProperty('USER_GOALS', (p.goals || '').trim());
  props.setProperty('SCHEDULE_PREFS', (p.schedulePrefs || '').trim());
  props.setProperty('USER_MAX_HR', String(parseInt(p.maxHR, 10) || 185));
  props.setProperty('USER_RESTING_HR', String(parseInt(p.restingHR, 10) || 55));
  props.setProperty('USER_FTP_WATTS', String(parseInt(p.ftpWatts, 10) || 0));
  props.setProperty('LLM_MODEL', p.llmModel || 'auto');
  props.setProperty('AUTO_MODEL_FALLBACK', String(!!p.autoModelFallback));
  props.setProperty('INCLUDE_NUTRITION', String(!!p.includeNutrition));
  props.setProperty('NOTIFY_EMAIL_ON_EDIT', String(!!p.notifyEmail));
  return 'Athlete profile & AI preferences saved.';
}

function uiGetStravaOAuthLink() { return getStravaAuthUrl(); }

function uiConnectStrava(redirectUrlOrCode) {
  if (!redirectUrlOrCode || !redirectUrlOrCode.trim()) throw new Error('Paste the redirected URL or code.');
  let code = redirectUrlOrCode.trim();
  const match = code.match(/[?&]code=([^&]+)/);
  if (match) code = decodeURIComponent(match[1]);
  exchangeStravaCode(code);
  return 'Strava connected! Refresh token saved.';
}

function uiSaveRaces(races, syncCalendar, removedRace) {
  const props = PropertiesService.getScriptProperties();
  const clean = (races || []).filter(r => r.date && r.name && /^\d{4}-\d{2}-\d{2}$/.test(r.date)).sort((a, b) => a.date.localeCompare(b.date));
  props.setProperty('SEASON_RACES', JSON.stringify(clean));
  const cal = ensureTrainingCalendar_();

  if (removedRace && removedRace.date && removedRace.name) {
    const [y, m, d] = removedRace.date.split('-').map(Number);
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
        cal.createEvent(`[RACE] ${r.name}`, start, new Date(start.getTime() + 7200000), {
          description: `Priority ${r.priority} (${r.type})\nGoal: ${r.goal || 'Finish strong'}\n\n${Config.DEFAULTS.META_DELIMITER}\n${JSON.stringify(meta)}`
        });
      }
    });
  }
  return `Saved ${clean.length} race(s) on "${cal.getName()}".`;
}

function uiVerifySetup() {
  verifySetup();
  const models = AIRouter.resolveCandidateModels(PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY'), Config.get());
  return `All checks passed! Active AI models: ${models.join(' \u2192 ')}`;
}
function uiSetupInitialPlan() {
  const res = setupInitialPlan();
  return `Generated ${res.created} workout(s) (${res.skipped} existing day(s) kept).`;
}
function uiClearUnlockedFuturePlan() {
  const removed = CalendarRepo.clearUnlockedFuture(ensureTrainingCalendar_(), Session.getScriptTimeZone());
  return `Cleared ${removed} unlocked managed event(s). [RACE], [LOCKED] & personal events kept.`;
}
function uiRunDailyCoach() { return runDailyCoach(); }
function uiInstallTrigger() { installDailyTrigger(); return 'Nightly 10:00 PM auto-sync enabled.'; }
function uiRunSelfTests() { runSelfTests(); return 'All built-in unit self-tests passed!'; }
