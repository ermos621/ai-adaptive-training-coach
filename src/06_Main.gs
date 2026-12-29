/**
 * 06_Main.gs — the daily coaching run.
 *
 * Guarantees:
 *  - only one instance runs at a time (LockService)
 *  - every exit path records run telemetry (LAST_RUN_*) for the dashboard
 *  - work stops before the Apps Script 6-minute ceiling and reports cleanly
 *  - failures send an error email and rethrow (so the trigger shows as failed)
 *  - one Strava window fetch supplies both the evaluated day and the 7-day sport volume
 */

function recordRun_(props, status, detail, extra) {
  const stamp = new Date();
  const info = extra || {};
  try {
    props.setProperty('APP_VERSION', APP_VERSION);
    props.setProperty('LAST_RUN_AT', stamp.toISOString());
    props.setProperty('LAST_RUN_STATUS', String(status || 'UNKNOWN'));
    props.setProperty('LAST_RUN_DETAIL', String(detail || '').slice(0, 300));
    props.setProperty('LAST_RUN_DURATION_MS', String(info.durationMs !== undefined ? info.durationMs : 0));
    if (info.tokensUsed !== undefined) props.setProperty('LAST_RUN_TOKENS', String(info.tokensUsed));
    if (info.model) props.setProperty('LAST_RUN_MODEL', String(info.model));
  } catch (e) {
    Logger.log('Run telemetry write failed: ' + e.message);
  }
  try {
    console.info('[coach-run] ' + JSON.stringify({
      version: APP_VERSION,
      status: status,
      detail: String(detail || '').slice(0, 200),
      durationMs: info.durationMs,
      tokensUsed: info.tokensUsed,
      created: info.created,
      patched: info.patched,
      triggers: info.triggers
    }));
  } catch (_) {
    Logger.log('[coach-run] ' + status + ': ' + String(detail || '').slice(0, 200));
  }
}

function notifyRunError_(now, tz, err) {
  try {
    let email = '';
    try { email = Session.getEffectiveUser().getEmail(); } catch (_) {}
    if (!email) { try { email = Session.getActiveUser().getEmail(); } catch (_) {} }
    if (!email) return;
    const stack = String((err && (err.stack || err.message)) || err).slice(0, 2000);
    MailApp.sendEmail(email, `[AI Coach Error] ${DateUtil.format(now, tz)}`, [
      `AI Adaptive Training Coach v${APP_VERSION} · install ${installIdentity_().short}`,
      '',
      stack
    ].join('\n'));
  } catch (mailErr) {
    Logger.log('Error notification email failed: ' + mailErr.message);
  }
}

function athleteMetricsFor_(cfg) {
  return {
    maxHR: cfg.maxHR,
    restingHR: cfg.restingHR,
    ftpWatts: cfg.ftpWatts,
    hrZones: Coach.hrZones(cfg.maxHR, cfg.restingHR),
    powerZones: Coach.powerZones(cfg.ftpWatts)
  };
}

function runDailyCoach() {
  const startedAt = Date.now();
  const props = PropertiesService.getScriptProperties();
  const lock = LockService.getScriptLock();
  const elapsed = () => Date.now() - startedAt;

  if (!lock.tryLock(15000)) {
    const message = 'Another instance is already running.';
    recordRun_(props, 'SKIPPED', message, { durationMs: elapsed(), tokensUsed: 0 });
    Logger.log('[coach-run] SKIPPED: ' + message);
    return { status: 'SKIPPED', message };
  }

  const tz = Session.getScriptTimeZone();
  const now = new Date();
  const deadline = startedAt + Config.DEFAULTS.RUN_BUDGET_MS;

  const toLocalMidnight = (ds) => {
    const [y, m, d] = ds.split('-').map(Number);
    return new Date(y, m - 1, d, 0, 0, 0);
  };
  const ensureBudget = (stage) => {
    if (Date.now() > deadline) {
      throw new Error(`Time budget exhausted before ${stage}. No calendar changes were made; the next run will retry.`);
    }
  };

  try {
    Migrations.runIfNeeded(props);
    const cfg = Config.get();
    const cal = ensureTrainingCalendar_();
    CalendarRepo.ensureMetaMigrated(cal, props, tz);

    // Time-zone-safe: never trust Date#getHours(), which follows the runtime locale.
    const isMorning = DateUtil.hourInTz(now, tz) < 17;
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

    // Single fetch: the last 7 days. The evaluated day is derived from it, and the same
    // data gives the dashboard and the prompt the per-sport weekly volume.
    const recent7 = Providers.fetchAllActivities(new Date(now.getTime() - 7 * 86400000), now, ctx);
    const actuals = recent7.filter(a => a && a.startMs && a.startMs >= evalStart.getTime() && a.startMs < evalEnd.getTime());
    const sportVolume = Providers.summarizeSportVolume(recent7);
    try { props.setProperty('SPORT_VOLUME_7D', JSON.stringify(sportVolume)); } catch (_) {}

    const readiness = Providers.fetchReadinessSignals(evalDateStr, ctx);
    const checkin = Athlete.getCheckin(props, todayStr) || Athlete.getCheckin(props, evalDateStr) || Athlete.latestCheckin(props);
    if (checkin) readiness.checkin = checkin;
    const hasReadiness = Object.keys(readiness).length > 0;
    const evalLoad = actuals.reduce((sum, a) => sum + a.load, 0);
    const acwr = Coach.updateAndComputeACWR(props, evalDateStr, evalLoad);

    const seasonCtx = Coach.getSeasonContext(props, horizonStartStr);
    const athleteMetrics = athleteMetricsFor_(cfg);
    const evalPlanned = Coach.parseEvents(cal.getEvents(evalStart, toLocalMidnight(DateUtil.shift(evalDateStr, 1))), tz);
    const upcoming = Coach.parseEvents(cal.getEvents(horizonStart, horizonEnd), tz);

    if (upcoming.length === 0) {
      ensureBudget('plan generation');
      const gen = AIRouter.generatePlan({
        startDate: horizonStartStr, daysCount: Config.DEFAULTS.LOOKAHEAD_DAYS,
        athleteGoals: cfg.goals, schedulePrefs: cfg.schedulePrefs,
        athleteProfile: athleteProfile_(cfg),
        trainingDaysPerWeek: cfg.trainingDays, restDaysPerWeek: 7 - cfg.trainingDays,
        athleteMetrics: athleteMetrics, includeNutrition: cfg.includeNutrition,
        seasonContext: seasonCtx, loadMetrics: acwr,
        lastEvaluatedActuals: actuals, recentSportVolume: sportVolume,
        coachMemory: props.getProperty('COACH_MEMORY') || 'Continuing training.'
      }, props.getProperty('GEMINI_API_KEY'), cfg, { deadline });

      const safeDays = Coach.validateGeneratedPlan(gen.days, horizonStartStr, Config.DEFAULTS.LOOKAHEAD_DAYS, recent7, seasonCtx, { trainingDays: cfg.trainingDays });
      ensureBudget('writing the generated plan');
      const res = CalendarRepo.writeGeneratedDays(cal, safeDays);
      if (gen.updatedMemory) props.setProperty('COACH_MEMORY', gen.updatedMemory.slice(0, 450));
      if (cfg.notifyEmail && res.created > 0) CalendarRepo.sendDigest(evalDateStr, ['Rolling microcycle'], gen.coachNote, [`Created ${res.created} events`], acwr);
      const message = `Generated ${res.created} new workouts (${seasonCtx.phase}).`;
      recordRun_(props, 'GENERATED', message, { durationMs: elapsed(), tokensUsed: 1, created: res.created });
      return { status: 'GENERATED', message };
    }

    const triggers = Coach.evaluateGatekeeper(evalPlanned, actuals, acwr, evalStart, seasonCtx, readiness);
    if (triggers.length === 0) {
      const message = `On track [${evalDateStr}] Load:${evalLoad} ACWR:${acwr.acwr}. 0 tokens used.`;
      recordRun_(props, 'OK_ZERO_TOKENS', message, { durationMs: elapsed(), tokensUsed: 0 });
      return { status: 'OK_ZERO_TOKENS', message };
    }

    ensureBudget('the AI adjustment');
    const aiPayload = {
      evaluatedDate: evalDateStr,
      triggerReasons: triggers,
      athleteGoals: cfg.goals,
      schedulePrefs: cfg.schedulePrefs,
      athleteProfile: athleteProfile_(cfg),
      trainingDaysPerWeek: cfg.trainingDays,
      restDaysPerWeek: 7 - cfg.trainingDays,
      athleteMetrics: athleteMetrics,
      seasonContext: seasonCtx,
      loadMetrics: acwr,
      recentSportVolume: sportVolume,
      coachMemory: props.getProperty('COACH_MEMORY') || 'Baseline.',
      evaluatedPlanned: evalPlanned.map(Coach.simplifyForLLM),
      evaluatedActual: actuals,
      next7Days: upcoming.map(Coach.simplifyForLLM)
    };
    const recentFeedback = Athlete.recentFeedback(props, 7);
    if (recentFeedback.length) aiPayload.athleteFeedback = recentFeedback;
    if (hasReadiness) aiPayload.readiness = readiness;

    const aiResult = AIRouter.adjustPlan(aiPayload, props.getProperty('GEMINI_API_KEY'), cfg, { deadline });

    // Illness: no HARD work for the next few days, regardless of what the model proposes.
    const hardBlocked = triggers.some(t => /\[SICK\]|Illness flagged|Injury\/pain flagged|Pain (?:[6-9]|10)\/10/i.test(t));
    const blockHardUntil = hardBlocked ? DateUtil.shift(evalDateStr, Config.DEFAULTS.ILLNESS_BLOCK_DAYS) : null;

    const safePatches = Coach.validatePatches(aiResult.patches, upcoming, horizonStartStr, horizonLastDayStr, {
      seasonCtx: seasonCtx,
      blockHardUntil: blockHardUntil
    });
    ensureBudget('applying the AI patches');
    const logs = CalendarRepo.applyPatches(cal, safePatches, upcoming);
    if (aiResult.updatedMemory) props.setProperty('COACH_MEMORY', aiResult.updatedMemory.slice(0, 450));
    if (cfg.notifyEmail && logs.length > 0) CalendarRepo.sendDigest(evalDateStr, triggers, aiResult.coachNote, logs, acwr);

    const message = `${logs.length} update(s) applied. ${aiResult.coachNote}`;
    recordRun_(props, 'ADJUSTED', message, { durationMs: elapsed(), tokensUsed: 1, patched: logs.length, triggers: triggers.length });
    return { status: 'ADJUSTED', message, triggers };
  } catch (err) {
    recordRun_(props, 'ERROR', (err && err.message) || String(err), { durationMs: elapsed(), tokensUsed: 0 });
    notifyRunError_(now, tz, err);
    throw err;
  } finally {
    lock.releaseLock();
  }
}

/**
 * 07:00 opt-in reminder: emails today's planned sessions from the Training calendar.
 * Does nothing unless MORNING_REMINDER is true (set by uiSetReminders(true)).
 */
function sendMorningReminder() {
  const props = PropertiesService.getScriptProperties();
  if ((props.getProperty('MORNING_REMINDER') || 'false').toLowerCase() !== 'true') return;
  let email = '';
  try { email = Session.getEffectiveUser().getEmail() || Session.getActiveUser().getEmail(); } catch (_) {}
  if (!email) return;
  try {
    const tz = Session.getScriptTimeZone();
    const today = DateUtil.format(new Date(), tz);
    const [y, m, d] = today.split('-').map(Number);
    const cal = ensureTrainingCalendar_();
    const events = Coach.parseEvents(cal.getEvents(
      new Date(y, m - 1, d, 0, 0, 0),
      new Date(y, m - 1, d, 23, 59, 59)
    ), tz);
    if (!events.length) return;
    const lines = events.map(e => {
      const body = (e.desc || '').split(Config.DEFAULTS.META_DELIMITER)[0].trim().slice(0, 500);
      return `- ${e.title}${e.meta && e.meta.isRest ? ' (rest day)' : ''}${body ? '\n  ' + body.replace(/\n/g, '\n  ') : ''}`;
    }).join('\n');
    MailApp.sendEmail(email, `[AI Coach] Today's training (${today})`, [
      `AI Adaptive Training Coach v${APP_VERSION} · install ${installIdentity_().short}`,
      `Today (${today}):`,
      lines,
      '',
      'Open your coach for the full plan. Reply not monitored.'
    ].join('\n'));
  } catch (e) {
    Logger.log('Morning reminder warning: ' + e.message);
  }
}
