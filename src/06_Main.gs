function runDailyCoach() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return { status: 'SKIPPED', message: 'Another instance is already running.' };

  const props = PropertiesService.getScriptProperties();
  Migrations.runIfNeeded(props);
  const cfg = Config.get();
  const tz = Session.getScriptTimeZone();
  const now = new Date();

  const toLocalMidnight = (ds) => {
    const [y, m, d] = ds.split('-').map(Number);
    return new Date(y, m - 1, d, 0, 0, 0);
  };

  try {
    const cal = ensureTrainingCalendar_();
    const isMorning = now.getHours() < 17;
    const todayStr = DateUtil.format(now, tz);
    const evalDateStr = isMorning ? DateUtil.shift(todayStr, -1) : todayStr;
    const horizonStartStr = isMorning ? todayStr : DateUtil.shift(todayStr, 1);
    const horizonEndStr = DateUtil.shift(horizonStartStr, Config.DEFAULTS.LOOKAHEAD_DAYS);
    const horizonLastDayStr = DateUtil.shift(horizonStartStr, Config.DEFAULTS.LOOKAHEAD_DAYS - 1);

    const evalStart = toLocalMidnight(evalDateStr);
    const evalEnd = isMorning ? toLocalMidnight(todayStr) : now;
    const horizonStart = toLocalMidnight(horizonStartStr);
    const horizonEnd = toLocalMidnight(horizonEndStr);
    const ctx = { props, cfg };

    const actuals = Providers.fetchAllActivities(evalStart, evalEnd, ctx);
    const readiness = Providers.fetchReadinessSignals(evalDateStr, ctx);
    const evalLoad = actuals.reduce((sum, a) => sum + a.load, 0);
    const acwr = Coach.updateAndComputeACWR(props, evalDateStr, evalLoad);

    const seasonCtx = Coach.getSeasonContext(props, horizonStartStr);
    const evalPlanned = Coach.parseEvents(cal.getEvents(evalStart, toLocalMidnight(DateUtil.shift(evalDateStr, 1))), tz);
    const upcoming = Coach.parseEvents(cal.getEvents(horizonStart, horizonEnd), tz);

    if (upcoming.length === 0) {
      const gen = AIRouter.generatePlan({
        startDate: horizonStartStr, daysCount: Config.DEFAULTS.LOOKAHEAD_DAYS,
        athleteGoals: cfg.goals, schedulePrefs: cfg.schedulePrefs, athleteMetrics: { maxHR: cfg.maxHR, restingHR: cfg.restingHR, ftpWatts: cfg.ftpWatts }, includeNutrition: cfg.includeNutrition,
        seasonContext: seasonCtx, loadMetrics: acwr, lastEvaluatedActuals: actuals,
        coachMemory: props.getProperty('COACH_MEMORY') || 'Continuing training.'
      }, props.getProperty('GEMINI_API_KEY'), cfg);

      const safeDays = Coach.validateGeneratedPlan(gen.days, horizonStartStr, Config.DEFAULTS.LOOKAHEAD_DAYS, actuals);
      const res = CalendarRepo.writeGeneratedDays(cal, safeDays);
      if (gen.updatedMemory) props.setProperty('COACH_MEMORY', gen.updatedMemory.slice(0, 450));
      if (cfg.notifyEmail && res.created > 0) CalendarRepo.sendDigest(evalDateStr, ['Rolling microcycle'], gen.coachNote, [`Created ${res.created} events`], acwr);
      return { status: 'GENERATED', message: `Generated ${res.created} new workouts (${seasonCtx.phase}).` };
    }

    const triggers = Coach.evaluateGatekeeper(evalPlanned, actuals, acwr, evalStart, seasonCtx, readiness);
    if (triggers.length === 0) {
      return { status: 'OK_ZERO_TOKENS', message: `On track [${evalDateStr}] Load:${evalLoad} ACWR:${acwr.acwr}. 0 tokens used.` };
    }

    const aiResult = AIRouter.adjustPlan({
      evaluatedDate: evalDateStr, triggerReasons: triggers, athleteGoals: cfg.goals, schedulePrefs: cfg.schedulePrefs, athleteMetrics: { maxHR: cfg.maxHR, restingHR: cfg.restingHR, ftpWatts: cfg.ftpWatts },
      seasonContext: seasonCtx, loadMetrics: acwr, readiness, coachMemory: props.getProperty('COACH_MEMORY') || 'Baseline.',
      evaluatedPlanned: evalPlanned.map(Coach.simplifyForLLM), evaluatedActual: actuals,
      next7Days: upcoming.map(Coach.simplifyForLLM)
    }, props.getProperty('GEMINI_API_KEY'), cfg);

    const safePatches = Coach.validatePatches(aiResult.patches, upcoming, horizonStartStr, horizonLastDayStr);
    const logs = CalendarRepo.applyPatches(cal, safePatches, upcoming);
    if (aiResult.updatedMemory) props.setProperty('COACH_MEMORY', aiResult.updatedMemory.slice(0, 450));
    if (cfg.notifyEmail && logs.length > 0) CalendarRepo.sendDigest(evalDateStr, triggers, aiResult.coachNote, logs, acwr);

    return { status: 'ADJUSTED', message: `${logs.length} update(s) applied. ${aiResult.coachNote}`, triggers };
  } catch (err) {
    try {
      let email = '';
      try { email = Session.getEffectiveUser().getEmail(); } catch (_) {}
      if (!email) { try { email = Session.getActiveUser().getEmail(); } catch (_) {} }
      if (email) MailApp.sendEmail(email, `[AI Coach Error] ${DateUtil.format(now, tz)}`, err.stack || err.message);
    } catch (mailErr) {
      Logger.log('Error notification email failed: ' + mailErr.message);
    }
    throw err;
  } finally {
    lock.releaseLock();
  }
}
