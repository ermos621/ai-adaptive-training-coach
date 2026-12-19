/**
 * 03_CoachEngine.gs — coaching domain logic: sport detection, metadata, load science,
 * season periodisation, gatekeeper rules, and the two validators that constrain the AI.
 *
 * Design intent (v1.1.0 "multisport 10/10" pass):
 *  - Load is compared per sport, so a long ride can never mask a missed run.
 *  - Zones are computed from the athlete's own HR/FTP and handed to the model.
 *  - Plans are constrained by weekly progression, 80/20 intensity distribution, rest days,
 *    hard-session density/spacing, long-session caps, taper and recovery rules.
 *  - Recovery phases suppress "missed session" coaching; illness blocks HARD work.
 */

const Coach = (() => {
  const FAMILY_BY_SPORT = {
    Run: 'Run', Ride: 'Ride', Swim: 'Swim', Rowing: 'Row', Row: 'Row',
    WeightTraining: 'Strength', Crossfit: 'Strength', Yoga: 'Mobility', Rest: 'Rest'
  };

  function sportFamily(sport) {
    const key = String(sport || '').trim();
    if (FAMILY_BY_SPORT[key]) return FAMILY_BY_SPORT[key];
    if (/run|jog/i.test(key)) return 'Run';
    if (/ride|bike|cycl|zwift/i.test(key)) return 'Ride';
    if (/swim/i.test(key)) return 'Swim';
    if (/row|erg/i.test(key)) return 'Row';
    if (/weight|lift|strength|crossfit|hiit|workout/i.test(key)) return 'Strength';
    if (/yoga|mobility|stretch/i.test(key)) return 'Mobility';
    return 'Other';
  }

  function detectSport(text) {
    const t = text || '';
    if (/\bswim(?:ming)?\b/i.test(t)) return 'Swim';
    if (/\b(?:ride|bike|biking|cycling|zwift)\b/i.test(t)) return 'Ride';
    if (/\b(?:crossfit|wod|hyrox)\b/i.test(t)) return 'Crossfit';
    if (/\b(?:row|rowing|erg|ergometer)\b/i.test(t)) return 'Rowing';
    if (/\b(?:yoga|mobility)\b/i.test(t)) return 'Yoga';
    if (/\b(?:gym|lift|lifting|strength)\b/i.test(t) && !/\b(?:run|running|jog|jogging|km)\b/i.test(t)) return 'WeightTraining';
    return 'Run';
  }

  // ---------------------------------------------------------------- zones

  /**
   * Karvonen (heart-rate reserve) zones from the athlete's own max/resting HR.
   * Returns null when the inputs cannot produce a sensible reserve.
   */
  function hrZones(maxHR, restingHR) {
    const max = parseInt(maxHR, 10);
    const rest = parseInt(restingHR, 10);
    if (!Number.isFinite(max) || !Number.isFinite(rest)) return null;
    const reserve = max - rest;
    if (reserve < 40) return null;
    const z = (lo, hi) => ({
      min: Math.round(rest + reserve * lo / 100),
      max: Math.round(rest + reserve * hi / 100)
    });
    return {
      method: 'Karvonen (heart-rate reserve)',
      maxHR: max,
      restingHR: rest,
      z1: z(50, 60),
      z2: z(60, 70),
      z3: z(70, 80),
      z4: z(80, 90),
      z5: z(90, 100)
    };
  }

  /** Coggan-style power zones from FTP. Returns null when FTP is unset. */
  function powerZones(ftpWatts) {
    const ftp = parseInt(ftpWatts, 10);
    if (!Number.isFinite(ftp) || ftp <= 0) return null;
    const z = (lo, hi) => ({ min: Math.round(ftp * lo / 100), max: Math.round(ftp * hi / 100) });
    return {
      method: 'Coggan (% of FTP)',
      ftpWatts: ftp,
      z1: z(0, 55),
      z2: z(56, 75),
      z3: z(76, 90),
      z4: z(91, 105),
      z5: z(106, 120),
      z6: z(121, 150),
      z7: z(151, 200)
    };
  }

  // ---------------------------------------------------------------- metadata

  function extractMeta(title, desc, tagMeta) {
    if (tagMeta) {
      try { return JSON.parse(tagMeta); } catch (_) {}
    }
    if (desc && desc.includes(Config.DEFAULTS.META_DELIMITER)) {
      try { return JSON.parse(desc.split(Config.DEFAULTS.META_DELIMITER)[1].trim()); } catch (_) {}
    }

    const safeTitle = title || '';
    const safeDesc = desc || '';
    const blob = safeTitle + ' ' + safeDesc;
    const sport = detectSport(blob);

    const kmMatch = blob.match(/(\d+(?:\.\d+)?)\s*km\b/i);
    const repMetresMatch = blob.match(/(\d+)\s*[x\u00d7]\s*(\d{2,5})\s*m\b(?![a-z])/i);
    const metresMatch = blob.match(/(?:^|[\s:(,<\u2013-])(\d{3,5})\s*m\b(?![a-z])/i);

    let runKm = 0;
    if (kmMatch) {
      runKm = parseFloat(kmMatch[1]);
    } else if (repMetresMatch) {
      runKm = +((parseInt(repMetresMatch[1], 10) * parseInt(repMetresMatch[2], 10)) / 1000).toFixed(2);
    } else if (metresMatch) {
      runKm = +(parseInt(metresMatch[1], 10) / 1000).toFixed(2);
    }

    const hrMatch = safeDesc.match(/(?:Target\s*HR|HR)\s*:\s*[\u2264<=~]?\s*(\d{2,3})(?:\s*[\u2013-]\s*(\d{2,3}))?\s*bpm/i);
    const targetMaxHR = hrMatch ? parseInt(hrMatch[2] || hrMatch[1], 10) : null;

    const hasGym = /\b(?:Gym|LIFT|Upper\s*[AB]?|Lower\s*[AB]?|Full\s*Body|Strength)\b/i.test(safeTitle + '\n' + safeDesc)
      && !/\bNo\s*Gym\b/i.test(safeTitle + '\n' + safeDesc);
    const gymMinMatch = safeDesc.match(/(?:Gym|LIFT|Strength|Upper|Lower|Full\s*Body)[^\n]*?[<(]?\s*(\d{2,3})\s*min/i);
    const gymMin = hasGym ? (gymMinMatch ? parseInt(gymMinMatch[1], 10) : 45) : 0;

    let runMin = 0;
    const explicitMinMatch = blob.match(/(\d{1,3})\s*(?:min|mins|minutes)\b/i);
    const shortMinMatch = blob.match(/(?:^|[\s:(,<\u2013-])(\d{1,3})\s*m\b(?![a-z0-9])/i);
    const shortMinVal = shortMinMatch ? parseInt(shortMinMatch[1], 10) : 0;
    const isLikelyDistanceM = shortMinVal >= 200
      || (metresMatch && shortMinMatch && parseInt(metresMatch[1], 10) === shortMinVal);

    if (explicitMinMatch && !hasGym) {
      runMin = parseInt(explicitMinMatch[1], 10);
    } else if (runKm > 0) {
      const paceMatch = safeDesc.match(/(\d):(\d{2})\s*[\u2013-]\s*(\d):(\d{2})\/km/i);
      let avgPace = 6.0;
      if (paceMatch) {
        avgPace = ((+paceMatch[1] + +paceMatch[2] / 60) + (+paceMatch[3] + +paceMatch[4] / 60)) / 2;
      } else if (sport === 'Swim') {
        avgPace = 22.0;
      } else if (sport === 'Ride') {
        avgPace = 2.4;
      } else if (sport === 'Rowing') {
        avgPace = 4.5;
      }
      runMin = Math.round(runKm * avgPace);
    } else if (!hasGym && shortMinMatch && !isLikelyDistanceM) {
      runMin = shortMinVal;
    }

    // Intensity words are about *effort*. A long easy session is a KEY session by duration,
    // not a hard session by intensity — keeping those separate is what makes the 80/20 guard work.
    const hardRe = /\b(?:tempo|threshold|intervals?|vo2|ftp|sprint|race|heavy|lower)\b/i;
    const longRe = /\blong(?:\s*(?:run|ride|swim|row))?\b|endurance/i;
    const isHard = hardRe.test(blob);
    const isLong = longRe.test(blob) || runMin >= 120;

    const isRest = /^\s*(?:\uD83D[\uDFE6\uDFE9\uDFE7\uDFE5]|\u2B1C)?\s*(?:W\d+[^:]*:\s*)?(?:Full\s*)?Rest(?:\s*Day)?\b/i.test(safeTitle)
      || (runKm === 0 && runMin === 0 && !hasGym);

    return {
      isRest,
      sport: isRest ? 'Rest' : sport,
      targetKm: isRest ? 0 : runKm,
      targetMin: isRest ? 0 : runMin,
      hasGym: isRest ? false : hasGym,
      gymMin: isRest ? 0 : gymMin,
      targetMaxHR: isRest ? null : targetMaxHR,
      tier: isRest ? 'RECOVERY' : ((isHard || isLong) ? 'KEY' : 'SUPPORT'),
      intensity: isRest ? 'EASY' : (isHard ? 'HARD' : 'MODERATE'),
      isLong: isRest ? false : isLong,
      locked: /\[RACE\]|\[LOCKED\]/i.test(blob)
    };
  }

  function clampText(value, maxLen) {
    return String(value === null || value === undefined ? '' : value).trim().slice(0, maxLen);
  }

  function clampTitle(value) {
    return clampText(value, Config.DEFAULTS.MAX_TITLE_LEN);
  }

  function clampDesc(value) {
    return clampText(value, Config.DEFAULTS.MAX_DESC_LEN);
  }

  function clampInt(value, min, max, fallback) {
    const n = parseInt(value, 10);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  /**
   * A race day is an event the user marked `[RACE]` (the app creates races that way).
   * `[LOCKED]` is a user-protected training session, not a race, so it must not disable
   * the planned-vs-actual comparison.
   */
  function isRaceEvent(e) {
    if (!e) return false;
    return /\[RACE\]/i.test(e.title || '');
  }

  /**
   * Parses calendar events into the coach's internal shape.
   * `hasAppMeta` is true only when the event actually carries coach metadata
   * (a `coach_meta` tag, or the legacy description delimiter) — personal events
   * typed by the user must stay untouched by destructive coach operations.
   */
  function parseEvents(events, tz) {
    return events
      .filter(e => !/\[NOTE\]|\[IGNORE\]/i.test(e.getTitle()))
      .map(e => {
        const desc = e.getDescription() || '';
        const tagMeta = (typeof e.getTag === 'function') ? e.getTag(Config.DEFAULTS.META_TAG_KEY) : null;
        const hasAppMeta = !!tagMeta || desc.indexOf(Config.DEFAULTS.META_DELIMITER) !== -1;
        const meta = extractMeta(e.getTitle(), desc, tagMeta);
        // Events written before v1.1.0 have no isLong flag; derive it so the long-session
        // guardrails work on existing calendars too.
        if (meta && meta.isLong === undefined) {
          meta.isLong = /long/i.test(e.getTitle() || '') || (meta.targetMin || 0) >= Config.DEFAULTS.LONG_SESSION_MIN;
        }
        return {
          id: e.getId(), date: DateUtil.format(e.getStartTime(), tz),
          startTime: e.getStartTime(), endTime: e.getEndTime(),
          title: e.getTitle(), desc,
          meta,
          hasAppMeta
        };
      });
  }

  function simplifyForLLM(e) {
    return {
      id: e.id, date: e.date, title: e.title, meta: e.meta,
      desc: e.desc.split(Config.DEFAULTS.META_DELIMITER)[0].trim().slice(0, 1200)
    };
  }

  // ---------------------------------------------------------------- load science

  function rollingACWR(history, refDateStr) {
    const cutoff28 = DateUtil.shift(refDateStr, -27);
    const cutoff7 = DateUtil.shift(refDateStr, -6);
    const windowed = (history || [])
      .filter(item => item && item.d >= cutoff28 && item.d <= refDateStr)
      .sort((a, b) => a.d.localeCompare(b.d));

    const acute7 = windowed.filter(x => x.d >= cutoff7).reduce((s, x) => s + x.l, 0);
    const total28 = windowed.reduce((s, x) => s + x.l, 0);
    const daysTracked = windowed.length;
    const effectiveDays = Math.min(28, Math.max(7, daysTracked));
    const chronicWeeklyAvg = Math.round(total28 / (effectiveDays / 7));
    const acwr = chronicWeeklyAvg > 0 ? +(acute7 / chronicWeeklyAvg).toFixed(2) : 1.0;

    return { acute7d: acute7, chronicWeeklyAvg, acwr, daysTracked };
  }

  /** 28-day daily load series ending on refDateStr (missing days count as 0). */
  function dailySeries(history, refDateStr, days) {
    const byDate = {};
    (history || []).forEach(item => {
      if (!item || !/^\d{4}-\d{2}-\d{2}$/.test(String(item.d))) return;
      byDate[item.d] = (byDate[item.d] || 0) + (Number(item.l) || 0);
    });
    const series = [];
    for (let i = (days || 28) - 1; i >= 0; i--) {
      const d = DateUtil.shift(refDateStr, -i);
      series.push({ d, l: byDate[d] || 0 });
    }
    return series;
  }

  function ewma(values, span) {
    if (!values || !values.length) return 0;
    const alpha = 2 / (span + 1);
    let out = values[0];
    for (let i = 1; i < values.length; i++) out = values[i] * alpha + out * (1 - alpha);
    return out;
  }

  /**
   * Extra load-quality metrics used by the gatekeeper and the dashboard:
   *  - acwrEwma: exponentially weighted 7d/28d ratio (less sensitive to rest-day artefacts)
   *  - monotony/strain: Foster's training monotony and strain over the last 7 days
   *  - highAcwrStreakDays: consecutive days with rolling ACWR > 1.2 (deload signal)
   */
  function computeLoadInsights(history, refDateStr) {
    const series = dailySeries(history, refDateStr, 28);
    const loads = series.map(x => x.l);
    const acute = ewma(loads.slice(-7), 7);
    const chronic = ewma(loads, 28);
    const acwrEwma = chronic > 0 ? +(acute / chronic).toFixed(2) : 1.0;

    const last7 = loads.slice(-7);
    const mean = last7.reduce((a, b) => a + b, 0) / 7;
    const variance = last7.reduce((s, x) => s + Math.pow(x - mean, 2), 0) / 7;
    const sd = Math.sqrt(variance);
    const monotony = mean > 0 ? (sd === 0 ? 10 : +(mean / sd).toFixed(2)) : 0;
    const weeklyLoad = Math.round(mean * 7);
    const strain = Math.round(weeklyLoad * monotony);

    let streak = 0;
    for (let i = 0; i < 28; i++) {
      const dStr = DateUtil.shift(refDateStr, -i);
      if (rollingACWR(history, dStr).acwr > 1.2) streak++;
      else break;
    }

    return {
      acwrEwma: acwrEwma,
      monotony: monotony,
      strain: strain,
      weeklyLoad: weeklyLoad,
      highAcwrStreakDays: streak,
      deloadRecommended: streak >= 14,
      daysTracked: series.filter(x => x.l > 0).length
    };
  }

  function computeACWRFromHistory(history, refDateStr) {
    return Object.assign(rollingACWR(history, refDateStr), computeLoadInsights(history, refDateStr));
  }

  function updateAndComputeACWR(props, evalDateStr, evalLoad) {
    let history = [];
    try {
      history = JSON.parse(props.getProperty('LOAD_HISTORY_28D') || '[]');
      if (!Array.isArray(history)) history = [];
    } catch (_) {
      history = [];
    }
    history = history.filter(item => item && item.d !== evalDateStr);
    history.push({ d: evalDateStr, l: evalLoad });

    const cutoff28 = DateUtil.shift(evalDateStr, -27);
    history = history.filter(item => item.d >= cutoff28).sort((a, b) => a.d.localeCompare(b.d));
    props.setProperty('LOAD_HISTORY_28D', JSON.stringify(history));

    const metrics = computeACWRFromHistory(history, evalDateStr);
    return Object.assign({ evaluatedLoad: evalLoad }, metrics);
  }

  // ---------------------------------------------------------------- season

  const TAPER_DAYS_BY_TYPE = {
    Ultra: 21, Marathon: 14, HalfMarathon: 10, Triathlon: 10,
    Cycling: 10, '10K': 7, '5K': 5, Strength: 5
  };

  function primarySportFor(race) {
    if (!race) return 'Run';
    if (/Triathlon/i.test(race.type)) return 'Multisport';
    if (/Cycling/i.test(race.type)) return 'Ride';
    if (/Strength/i.test(race.type)) return 'Strength';
    return 'Run';
  }

  function taperDaysFor(race) {
    const base = TAPER_DAYS_BY_TYPE[race.type] || 10;
    const priority = race.priority === 'A' ? 1 : 0.6;
    return Math.max(4, Math.round(base * priority));
  }

  function getSeasonContext(props, refDateStr) {
    const raw = props.getProperty('SEASON_RACES');
    const empty = {
      phase: 'GENERAL_BUILD', nextRace: null, followingRace: null, lastRace: null,
      primarySport: 'Run', raceWeek: false, daysToNext: null
    };
    if (!raw) return empty;

    let races = [];
    try {
      races = JSON.parse(raw).filter(r => r && r.date).sort((a, b) => a.date.localeCompare(b.date));
    } catch (_) {
      return empty;
    }

    const archiveCutoff = DateUtil.shift(refDateStr, -90);
    const freshRaces = races.filter((r, i) => r.date >= archiveCutoff || i === races.length - 1);
    if (freshRaces.length < races.length) {
      props.setProperty('SEASON_RACES', JSON.stringify(freshRaces));
      races = freshRaces;
    }

    const nextRace = races.find(r => r.date >= refDateStr) || null;
    const pastRaces = races.filter(r => r.date < refDateStr);
    const lastRace = pastRaces.length ? pastRaces[pastRaces.length - 1] : null;
    const followingRace = nextRace ? (races.find(r => r.date > nextRace.date) || null) : null;

    const daysSinceLast = lastRace ? DateUtil.diffDays(lastRace.date, refDateStr) : 999;
    const daysToNext = nextRace ? DateUtil.diffDays(refDateStr, nextRace.date) : 999;

    let phase = 'BUILD';
    if (lastRace && /Ultra|Marathon/i.test(lastRace.type) && daysSinceLast <= (/Ultra/i.test(lastRace.type) ? 14 : 7)) {
      phase = 'POST_ULTRA_OR_MARATHON_RECOVERY';
    } else if (lastRace && daysSinceLast <= 5) {
      phase = 'POST_RACE_RECOVERY';
    } else if (nextRace) {
      const taperDays = taperDaysFor(nextRace);
      if (daysToNext === 0) phase = 'RACE_DAY';
      else if (daysToNext <= taperDays) phase = 'TAPER';
      else if (daysToNext <= 42) phase = 'PEAK_SPECIFICITY';
      else phase = 'BASE_BUILD';
    }

    return {
      phase,
      nextRace: nextRace ? Object.assign({}, nextRace, { daysAway: daysToNext }) : null,
      followingRace,
      lastRace: lastRace ? Object.assign({}, lastRace, { daysAgo: daysSinceLast }) : null,
      primarySport: primarySportFor(nextRace || lastRace),
      raceWeek: !!(nextRace && daysToNext <= 6),
      daysToNext: nextRace ? daysToNext : null
    };
  }

  // ---------------------------------------------------------------- HR drift

  function findDriftedHR(plannedEndurance, enduranceActual) {
    const capped = plannedEndurance.filter(e => e.meta.targetMaxHR);
    if (!capped.length || !enduranceActual.length) return null;

    if (capped.length === 1 && enduranceActual.length === 1) {
      const act = enduranceActual[0];
      const cap = capped[0].meta.targetMaxHR;
      if (act.avgHR && act.avgHR > cap + Config.DEFAULTS.HR_DRIFT_TOLERANCE_BPM) {
        return { act, cap };
      }
      return null;
    }

    const usedIdx = {};
    for (let i = 0; i < capped.length; i++) {
      const ev = capped[i];
      let bestIdx = -1, bestScore = Infinity;
      for (let j = 0; j < enduranceActual.length; j++) {
        if (usedIdx[j]) continue;
        const a = enduranceActual[j];
        const sportOk = !ev.meta.sport || ev.meta.sport === 'Run' ? /Run/i.test(a.sport || a.type) : new RegExp(ev.meta.sport, 'i').test(a.sport || a.type);
        if (!sportOk) continue;
        const kmDiff = ev.meta.targetKm ? Math.abs((a.km || 0) - ev.meta.targetKm) : 0;
        const minDiff = ev.meta.targetMin ? Math.abs(a.min - ev.meta.targetMin) * 0.1 : 0;
        const score = kmDiff + minDiff;
        if (score < bestScore) { bestScore = score; bestIdx = j; }
      }
      if (bestIdx >= 0) {
        usedIdx[bestIdx] = true;
        const matched = enduranceActual[bestIdx];
        if (matched.avgHR && matched.avgHR > ev.meta.targetMaxHR + Config.DEFAULTS.HR_DRIFT_TOLERANCE_BPM) {
          return { act: matched, cap: ev.meta.targetMaxHR };
        }
      }
    }
    return null;
  }

  // ---------------------------------------------------------------- comparison

  /**
   * Compares planned endurance work with what was actually uploaded, PER SPORT FAMILY.
   * This is the multisport-correct comparison: a 60 km ride cannot "cover" a missed 10 km run.
   * @returns {string[]} reasons
   */
  function comparePlannedVsActual(plannedEndurance, enduranceActual) {
    const plannedByFam = {};
    plannedEndurance.forEach(e => {
      const fam = sportFamily(e.meta.sport);
      const bucket = plannedByFam[fam] || (plannedByFam[fam] = { km: 0, min: 0, key: false });
      bucket.km += e.meta.targetKm || 0;
      bucket.min += e.meta.targetMin || 0;
      if (e.meta.tier === 'KEY') bucket.key = true;
    });

    const actualByFam = {};
    (enduranceActual || []).forEach(a => {
      const fam = sportFamily(a.sport || a.type);
      const bucket = actualByFam[fam] || (actualByFam[fam] = { km: 0, min: 0 });
      bucket.km += a.km || 0;
      bucket.min += a.min || 0;
    });

    const reasons = [];
    Object.keys(plannedByFam).forEach(fam => {
      const p = plannedByFam[fam];
      const a = actualByFam[fam] || { km: 0, min: 0 };
      const didNothing = a.min === 0 && a.km === 0;

      if (didNothing) {
        if (p.key) reasons.push(`Missed KEY ${fam} session`);
        else if (p.km > 0 || p.min > 0) reasons.push(`Missed ${fam} session`);
        return;
      }
      if (p.km > 0 && a.km > 0) {
        const off = Math.abs(a.km - p.km) / p.km;
        if (off > Config.DEFAULTS.DISTANCE_TOLERANCE) {
          reasons.push(`${fam} distance off: planned ${+p.km.toFixed(1)}km, logged ${+a.km.toFixed(1)}km`);
        }
      } else if (p.km === 0 && p.min > 0) {
        const off = Math.abs(a.min - p.min) / p.min;
        if (off > Config.DEFAULTS.DURATION_TOLERANCE) {
          reasons.push(`${fam} duration off: planned ${p.min}m, logged ${a.min}m`);
        }
      }
    });

    return reasons;
  }

  // ---------------------------------------------------------------- gatekeeper

  const GATEKEEPER_RULES = [
    (ctx) => {
      if (ctx.evalDateObj.getDay() !== 0) return null;
      let msg = 'Weekly Sunday lookahead review';
      const a = ctx.acwr || {};
      if (a.monotony > 2.5) msg += ` (monotony ${a.monotony} — add variety)`;
      if (a.deloadRecommended) msg += ' — deload week recommended';
      return msg;
    },
    (ctx) => {
      if (/\[SICK\]/i.test(ctx.combinedText)) return 'Illness flagged ([SICK]) — rest, no HARD sessions until symptoms clear';
      if (/\[TIRED\]|\[SORE\]/i.test(ctx.combinedText)) return 'Athlete flagged fatigue/soreness ([TIRED]/[SORE])';
      return null;
    },
    (ctx) => {
      const c = ctx.readiness && ctx.readiness.checkin;
      if (!c) return null;
      const signals = [];
      if (c.sick) signals.push('Illness flagged in daily check-in — rest, no HARD sessions until symptoms clear');
      else if (c.injured) signals.push('Injury/pain flagged in daily check-in — no HARD sessions');
      if (c.pain >= 6) signals.push(`Pain ${c.pain}/10 reported — protect the area and reduce load`);
      if (c.soreness >= 4 || c.energy <= 2) signals.push(`Low readiness (soreness ${c.soreness}/5, energy ${c.energy}/5) — reduce load`);
      if (c.travel) signals.push('Travel mode — keep sessions short and equipment-free');
      return signals.length ? signals.join('; ') : null;
    },
    (ctx) => {
      const isRecovering = ctx.seasonCtx && /RECOVERY|TAPER/.test(ctx.seasonCtx.phase);
      const tracked = ctx.acwr.daysTracked !== undefined ? ctx.acwr.daysTracked : 28;
      if (tracked < 14 || ctx.acwr.chronicWeeklyAvg <= 50) return null;
      if (ctx.acwr.acwr > Config.DEFAULTS.ACWR_HIGH_THRESHOLD) return `Load spike (ACWR ${ctx.acwr.acwr})`;
      if (!isRecovering && ctx.acwr.acwr < Config.DEFAULTS.ACWR_LOW_THRESHOLD && ctx.evalDateObj.getDay() === 3) {
        return `Midweek load drop (ACWR ${ctx.acwr.acwr})`;
      }
      return null;
    },
    (ctx) => (ctx.planned.every(e => e.meta.isRest) && ctx.unplannedActiveMin > 25 ? `Unplanned ${ctx.unplannedActiveMin}m workout on Rest day` : null),
    (ctx) => {
      if (!ctx.patternCompareEnabled) return null;
      const reasons = comparePlannedVsActual(ctx.plannedEndurance, ctx.enduranceActual);
      if (ctx.taperOnlyOverreach) {
        return reasons.filter(r => /off:/i.test(r))[0] || null;
      }
      return reasons[0] || null;
    },
    (ctx) => {
      if (!ctx.patternCompareEnabled) return null;
      if (ctx.actionable.length === 0 || ctx.plannedGymMin === 0) return null;
      if (ctx.strengthActual.length === 0) {
        return (ctx.hasKey || /Lower/i.test(ctx.combinedText)) ? `Missed planned Strength session (~${ctx.plannedGymMin}m)` : null;
      }
      if (Math.abs(ctx.actualGymMin - ctx.plannedGymMin) / ctx.plannedGymMin > 0.40) {
        return `Gym duration off: planned ${ctx.plannedGymMin}m, did ${ctx.actualGymMin}m`;
      }
      return null;
    },
    (ctx) => {
      if (!ctx.patternCompareEnabled) return null;
      const drifted = findDriftedHR(ctx.plannedEndurance, ctx.enduranceActual);
      if (drifted) return `HR drift on ${drifted.act.name}: ${drifted.act.avgHR} bpm > target <= ${drifted.cap} bpm`;
      return null;
    }
  ];

  function evaluateGatekeeper(planned, actuals, acwr, evalDateObj, seasonCtx, readiness) {
    const phase = (seasonCtx && seasonCtx.phase) || 'BUILD';
    const inRecovery = /RECOVERY/.test(phase);
    const inTaper = /TAPER/.test(phase);
    const raceDay = (planned || []).some(isRaceEvent);

    const actionable = planned.filter(e => !e.meta.isRest && e.meta.tier !== 'RECOVERY');
    const isStrengthOnlyEvent = e => /WeightTraining|Crossfit/i.test(e.meta.sport) && (e.meta.targetKm || 0) === 0;
    const plannedEndurance = actionable.filter(e => !isStrengthOnlyEvent(e));

    const isStrengthAct = a => /WeightTraining|Crossfit/i.test(a.type) || (/Workout/i.test(a.type) && (a.km || 0) === 0);
    const strengthActual = actuals.filter(isStrengthAct);
    const enduranceActual = actuals.filter(a => !isStrengthAct(a) && !/Yoga|Stretching|Walk/i.test(a.type));

    const unplannedActiveMin = actuals
      .filter(a => !/Walk|Yoga|Stretching/i.test(a.type) && (a.load === undefined || a.load >= 20))
      .reduce((s, a) => s + a.min, 0);

    const ctx = {
      planned, actuals, acwr, evalDateObj, seasonCtx, readiness,
      actionable, plannedEndurance, enduranceActual, strengthActual, unplannedActiveMin,
      combinedText: planned.map(e => e.title + ' ' + e.desc).join(' '),
      hasKey: actionable.some(e => e.meta.tier === 'KEY'),
      plannedKm: plannedEndurance.reduce((s, e) => s + (e.meta.targetKm || 0), 0),
      plannedEnduranceMin: plannedEndurance.reduce((s, e) => s + (e.meta.targetMin || 0), 0),
      plannedGymMin: actionable.reduce((s, e) => s + (e.meta.gymMin || (isStrengthOnlyEvent(e) ? 45 : 0)), 0),
      actualKm: enduranceActual.reduce((s, a) => s + (a.km || 0), 0),
      actualEnduranceMin: enduranceActual.reduce((s, a) => s + a.min, 0),
      actualGymMin: strengthActual.reduce((s, a) => s + a.min, 0),
      // Recovery weeks and race days are expected to deviate from the plan; only flag
      // genuine safety signals (illness, load spikes) plus over-reaching in a taper.
      patternCompareEnabled: !inRecovery && !raceDay,
      taperOnlyOverreach: inTaper
    };

    return GATEKEEPER_RULES.map(rule => rule(ctx)).filter(Boolean);
  }

  // ---------------------------------------------------------------- validators

  /**
   * Validates AI patch proposals.
   * @param {Array} patches
   * @param {Array} upcomingEvents parsed events
   * @param {string} horizonStartStr
   * @param {string} horizonEndStr
   * @param {{seasonCtx?: Object, blockHardUntil?: string}} [options]
   */
  function validatePatches(patches, upcomingEvents, horizonStartStr, horizonEndStr, options) {
    if (!patches || !patches.length) return [];
    const opts = options || {};
    const raceDates = (upcomingEvents || []).filter(isRaceEvent).map(e => e.date);
    const protectDays = Config.DEFAULTS.RACE_PROTECT_DAYS;

    // A date is protected if it sits within [-1, +protectDays] of a race day.
    const inRaceWindow = (dateStr) => raceDates.some(rd => {
      const diff = DateUtil.diffDays(dateStr, rd);
      return diff >= -1 && diff <= protectDays;
    });

    const byId = {}, day = {};
    upcomingEvents.forEach(e => {
      byId[e.id] = e;
      (day[e.date] = day[e.date] || []).push({ id: e.id, intensity: e.meta.intensity, sport: sportFamily(e.meta.sport) });
    });

    const put = (d, item) => { (day[d] = day[d] || []).push(item); };
    const pull = (d, id) => {
      if (!day[d]) return;
      day[d] = day[d].filter(x => x.id !== id);
      if (!day[d].length) delete day[d];
    };
    const hardOn = d => (day[d] || []).some(x => x.intensity === 'HARD');
    const hardOnFamily = (d, fam) => (day[d] || []).some(x => x.intensity === 'HARD' && x.sport === fam);

    const accepted = [];
    patches.forEach(p => {
      const t = byId[p.id];
      if (!t || (p.action !== 'delete' && p.action !== 'update')) return;

      if (p.newTitle && /\[RACE\]|\[LOCKED\]/i.test(p.newTitle)) {
        Logger.log('Guardrail blocked: AI tried to create a locked/race title');
        return;
      }

      const moved = p.action === 'update' && !!p.newDate && p.newDate !== t.date;
      if (t.meta.locked && (p.action === 'delete' || moved)) return;

      const dest = moved ? p.newDate : t.date;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dest)) return;
      if (horizonStartStr && horizonEndStr && (dest < horizonStartStr || dest > horizonEndStr)) return;

      // Never reshuffle race week, and never move work into the race window.
      if ((moved || p.action === 'delete') && (inRaceWindow(t.date) || inRaceWindow(dest))) {
        Logger.log(`Guardrail blocked: race-window change for ${t.title}`);
        return;
      }

      const intensity = p.newIntensity || t.meta.intensity;
      const escalatedToHard = intensity === 'HARD' && t.meta.intensity !== 'HARD';

      if (intensity === 'HARD') {
        if (inRaceWindow(dest)) {
          Logger.log(`Guardrail blocked: HARD session inside race window (${dest})`);
          return;
        }
        if (opts.blockHardUntil && dest < opts.blockHardUntil) {
          Logger.log(`Guardrail blocked: HARD session during illness block (${dest})`);
          return;
        }
      }

      pull(t.date, t.id);

      if (p.action === 'delete') {
        accepted.push(p);
        return;
      }

      const fam = sportFamily(t.meta.sport || 'Run');
      const collision = moved && (day[dest] || []).length > 0;
      const checkHard = intensity === 'HARD' && (moved || escalatedToHard);
      const hardClash = checkHard && (
        hardOn(dest)
        || hardOn(DateUtil.shift(dest, -1))
        || hardOn(DateUtil.shift(dest, 1))
      );
      // Same-sport high intensity needs ~48h of separation.
      const sameSportClash = checkHard && (
        hardOnFamily(dest, fam)
        || hardOnFamily(DateUtil.shift(dest, -2), fam)
        || hardOnFamily(DateUtil.shift(dest, -1), fam)
      );

      if (collision || hardClash || sameSportClash) {
        put(t.date, { id: t.id, intensity: t.meta.intensity, sport: fam });
        Logger.log(`Guardrail blocked: ${t.title} -> ${dest}`);
        return;
      }

      put(dest, { id: t.id, intensity, sport: fam });
      accepted.push(p);
    });

    return accepted;
  }

  function toRest(day) {
    day.sport = 'Rest';
    day.intensity = 'EASY';
    day.tier = 'RECOVERY';
    day.targetKm = 0;
    day.durationMin = 30;
    day.gymMin = 0;
    day.isLong = false;
  }

  // Keep the day active but make it genuine recovery when a run streak is too long.
  function toRecovery(day) {
    day.sport = 'Yoga';
    day.title = 'Recovery mobility';
    day.intensity = 'EASY';
    day.tier = 'RECOVERY';
    day.targetKm = 0;
    day.durationMin = Math.min(Math.max(day.durationMin || 30, 10), 30);
    day.gymMin = 0;
    day.isLong = false;
    day.description = 'Easy mobility, stretching and breathwork. Keep it light — this is recovery, not a workout.';
  }

  function applyPhaseRules(kept, phase, seasonCtx) {
    const raceDate = seasonCtx && seasonCtx.nextRace ? seasonCtx.nextRace.date : null;
    kept.forEach(d => {
      if (d.sport === 'Rest') return;
      if (/POST_ULTRA/.test(phase)) {
        d.intensity = 'EASY';
        d.tier = 'RECOVERY';
        if (d.durationMin > 60) d.durationMin = 60;
        if (d.targetKm) d.targetKm = +(d.targetKm * 0.6).toFixed(1);
        return;
      }
      if (/RECOVERY/.test(phase)) {
        d.intensity = 'EASY';
        d.tier = 'RECOVERY';
        if (d.durationMin > 60) d.durationMin = 60;
        if (d.targetKm) d.targetKm = +(d.targetKm * 0.7).toFixed(1);
        return;
      }
      if (raceDate && /TAPER/.test(phase)) {
        const toRace = DateUtil.diffDays(d.date, raceDate);
        if (toRace >= 0 && toRace <= 3) {
          if (d.intensity === 'HARD') { d.intensity = 'EASY'; d.tier = 'SUPPORT'; }
          if (d.durationMin > 60) d.durationMin = 60;
        }
        return;
      }
      if (raceDate && seasonCtx && seasonCtx.raceWeek) {
        const toRace = DateUtil.diffDays(d.date, raceDate);
        if (toRace >= 0 && toRace <= 2) {
          if (d.intensity === 'HARD') { d.intensity = 'EASY'; d.tier = 'SUPPORT'; }
          if (d.durationMin > 60) d.durationMin = 60;
        }
      }
    });
    return kept;
  }

  function ensureRestDays(kept, trainingDays) {
    if (kept.length < 7) return kept;
    const targetDays = clampInt(trainingDays, 1, 7, Config.DEFAULTS.TRAINING_DAYS_PER_WEEK);

    // No more than 3 consecutive running days; convert excess runs to active recovery
    // (Yoga) rather than deleting the training day the user explicitly asked for.
    let runStreak = 0;
    kept.forEach(d => {
      if (d.sport === 'Run') {
        runStreak++;
        if (runStreak > Config.DEFAULTS.MAX_CONSECUTIVE_RUN_DAYS) {
          toRecovery(d);
          runStreak = 0;
        }
      } else {
        runStreak = 0;
      }
    });

    // Cap running days per rolling 7 (default max 5) so high-frequency users still
    // get non-running recovery/cross-training days.
    const maxRuns = Math.ceil((kept.length / 7) * Config.DEFAULTS.MAX_RUN_DAYS_PER_WEEK);
    let runCount = kept.filter(d => d.sport === 'Run').length;
    for (let i = kept.length - 1; i >= 0 && runCount > maxRuns; i--) {
      if (kept[i].sport !== 'Run' || kept[i].isLong) continue;
      toRecovery(kept[i]);
      runCount--;
    }

    let streak = 0;
    kept.forEach(d => {
      if (d.sport === 'Rest' || d.tier === 'RECOVERY') { streak = 0; return; }
      streak++;
      if (streak > Config.DEFAULTS.MAX_CONSECUTIVE_TRAINING_DAYS) {
        toRest(d);
        streak = 0;
      }
    });

    // Rest count follows the athlete's chosen training days (1-7). Default 4 training
    // days means 3 full rest days per 7; choosing 7 only works because the run rules
    // above convert part of the week to non-running recovery.
    const restPerWeek = 7 - targetDays;
    const needed = Math.ceil((kept.length / 7) * restPerWeek);
    let restCount = kept.filter(d => d.sport === 'Rest').length;
    while (restCount < needed) {
      let idx = -1, best = Infinity;
      kept.forEach((d, i) => {
        if (d.sport === 'Rest' || d.isLong) return;
        const cost = (d.durationMin || 0) + (d.tier === 'KEY' ? 1000 : 0) + (d.gymMin || 0);
        if (cost < best) { best = cost; idx = i; }
      });
      if (idx < 0) break;
      toRest(kept[idx]);
      restCount++;
    }
    return kept;
  }

  function applyWeeklyProgression(kept) {
    if (kept.length < 8) return kept;
    const startDate = kept[0].date;
    const weeks = {};
    kept.forEach(d => {
      const idx = Math.floor(DateUtil.diffDays(startDate, d.date) / 7);
      (weeks[idx] = weeks[idx] || []).push(d);
    });

    const idxs = Object.keys(weeks).map(Number).sort((a, b) => a - b);
    for (let i = 1; i < idxs.length; i++) {
      const prev = weeks[idxs[i - 1]].filter(d => d.sport !== 'Rest');
      const cur = weeks[idxs[i]].filter(d => d.sport !== 'Rest');
      const prevLoad = prev.reduce((s, d) => s + (d.durationMin || 0), 0);
      const curLoad = cur.reduce((s, d) => s + (d.durationMin || 0), 0);
      if (prevLoad <= 0 || curLoad <= 0) continue;
      const cap = prevLoad * Config.DEFAULTS.WEEK_LOAD_GROWTH_MAX;
      if (curLoad > cap) {
        const ratio = cap / curLoad;
        cur.forEach(d => {
          d.durationMin = Math.max(20, Math.round(d.durationMin * ratio));
          if (d.targetKm) d.targetKm = +(d.targetKm * ratio).toFixed(1);
        });
      }
    }
    return kept;
  }

  function applyIntensityDistribution(kept) {
    const training = kept.filter(d => d.sport !== 'Rest');
    // Enforce 80/20 on any plan with 3+ sessions; 1-2 day plans keep their quality session.
    if (training.length < 3) return kept;
    const total = training.reduce((s, d) => s + (d.durationMin || 0), 0);
    if (total <= 0) return kept;

    const maxHardMin = total * (1 - Config.DEFAULTS.EASY_INTENSITY_SHARE_MIN);
    const hardDays = training.filter(d => d.intensity === 'HARD');
    let hardMin = hardDays.reduce((s, d) => s + (d.durationMin || 0), 0);
    if (hardMin <= maxHardMin) return kept;

    // Trim from the end of the block until the 80/20 cap is met (safety beats keeping a key day).
    const ordered = hardDays.slice().sort((a, b) => b.date.localeCompare(a.date));
    for (const d of ordered) {
      if (hardMin <= maxHardMin) break;
      d.intensity = 'EASY';
      d.tier = 'SUPPORT';
      hardMin -= d.durationMin || 0;
    }
    return kept;
  }

  /**
   * Constrains AI-generated plans with the coaching guardrails the prompt asks for.
   * @param {Array} days
   * @param {string} startStr
   * @param {number} daysCount
   * @param {Array} recentActuals
   * @param {Object} [seasonCtx]
   * @param {Object} [opts] { trainingDays: 1..7 }
   */
  function validateGeneratedPlan(days, startStr, daysCount, recentActuals, seasonCtx, opts) {
    if (!Array.isArray(days) || !days.length) return [];
    const count = daysCount || Config.DEFAULTS.PLAN_BLOCK_DAYS;
    const phase = (seasonCtx && seasonCtx.phase) || 'BUILD';
    const endStr = DateUtil.shift(startStr, count - 1);

    const recentMaxKm = { Run: 0, Ride: 0, Swim: 0, Row: 0 };
    let recentMaxMin = 0;
    (recentActuals || []).forEach(a => {
      const fam = sportFamily(a.sport || a.type);
      if (recentMaxKm[fam] !== undefined) recentMaxKm[fam] = Math.max(recentMaxKm[fam], a.km || 0);
      recentMaxMin = Math.max(recentMaxMin, a.min || 0);
    });

    const seenDates = {};
    const kept = [];
    const hardDates = [];
    const hardByFamily = {};
    const longDates = [];

    days
      .filter(d => d && /^\d{4}-\d{2}-\d{2}$/.test(d.date) && d.date >= startStr && d.date <= endStr)
      .sort((a, b) => a.date.localeCompare(b.date))
      .forEach(d => {
        if (seenDates[d.date] || kept.length >= count) return;
        seenDates[d.date] = true;

        const copy = Object.assign({}, d);
        copy.title = clampTitle(copy.title) || 'Training session';
        copy.description = clampDesc(copy.description);
        copy.startHour = clampInt(copy.startHour, 0, 23, Config.DEFAULTS.DEFAULT_START_HOUR);
        copy.durationMin = clampInt(copy.durationMin, 5, 300, 45);
        copy.gymMin = clampInt(copy.gymMin, 0, 240, 0);
        copy.isLong = !!copy.isLong || /long/i.test(copy.title) || copy.durationMin >= 120;
        if (copy.targetKm !== undefined && copy.targetKm !== null) {
          const km = parseFloat(copy.targetKm);
          copy.targetKm = Number.isFinite(km) ? Math.min(100, Math.max(0, +km.toFixed(2))) : 0;
        }
        if (copy.sport === 'Rest') {
          copy.intensity = 'EASY';
          copy.tier = 'RECOVERY';
          copy.targetKm = 0;
          copy.isLong = false;
        }

        const fam = sportFamily(copy.sport);

        if (copy.intensity === 'HARD') {
          const sameSport = hardByFamily[fam] || [];
          const tooClose = sameSport.some(dt => Math.abs(DateUtil.diffDays(dt, copy.date)) < 2);
          const weekHard = hardDates.filter(dt => Math.abs(DateUtil.diffDays(dt, copy.date)) < 7).length;
          const maxHard = /TAPER|RECOVERY/.test(phase) ? 2 : Config.DEFAULTS.HARD_MAX_PER_WEEK;
          const nextToLong = longDates.some(dt => Math.abs(DateUtil.diffDays(dt, copy.date)) <= 1);
          if (tooClose || weekHard >= maxHard || nextToLong) {
            // Safety first: an unsafe hard day becomes easy aerobic work, not "medium".
            copy.intensity = 'EASY';
            copy.tier = 'SUPPORT';
          } else {
            hardDates.push(copy.date);
            (hardByFamily[fam] = sameSport).push(copy.date);
          }
        }

        if (copy.isLong && copy.sport !== 'Rest') {
          const consecutiveLong = longDates.some(dt => Math.abs(DateUtil.diffDays(dt, copy.date)) < 2);
          if (consecutiveLong) {
            copy.isLong = false;
          } else {
            const minCapByFamily = { Run: 10, Ride: 30, Swim: 2, Row: 5 };
            const floor = minCapByFamily[fam] || 10;
            const capKm = recentMaxKm[fam] ? Math.max(floor, +(recentMaxKm[fam] * 1.35).toFixed(1)) : null;
            if (capKm && copy.targetKm > capKm) copy.targetKm = capKm;
            if (recentMaxMin > 0 && copy.durationMin > recentMaxMin * 1.5) {
              copy.durationMin = Math.round(recentMaxMin * 1.5);
            }
            longDates.push(copy.date);
          }
        }

        if (recentMaxKm.Run > 0 && fam === 'Run' && copy.targetKm) {
          const capKm = Math.max(10, +(recentMaxKm.Run * 1.35).toFixed(1));
          if (copy.targetKm > capKm) copy.targetKm = capKm;
        }

        kept.push(copy);
      });

    const trainingDays = clampInt(opts && opts.trainingDays, 1, 7, Config.get().trainingDays);
    ensureRestDays(kept, trainingDays);
    applyWeeklyProgression(kept);
    applyIntensityDistribution(kept);
    applyPhaseRules(kept, phase, seasonCtx);

    return kept;
  }

  return {
    detectSport,
    sportFamily,
    hrZones,
    powerZones,
    extractMeta,
    parseEvents,
    simplifyForLLM,
    isRaceEvent,
    computeACWRFromHistory,
    updateAndComputeACWR,
    computeLoadInsights,
    dailySeries,
    comparePlannedVsActual,
    getSeasonContext,
    evaluateGatekeeper,
    validatePatches,
    validateGeneratedPlan,
    clampTitle,
    clampDesc,
    clampInt
  };
})();
