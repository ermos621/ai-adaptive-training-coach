const Coach = (() => {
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

    const isRest = /^\s*(?:\uD83D[\uDFE6\uDFE9\uDFE7\uDFE5]|\u2B1C)?\s*(?:W\d+[^:]*:\s*)?(?:Full\s*)?Rest(?:\s*Day)?\b/i.test(safeTitle)
      || (runKm === 0 && runMin === 0 && !hasGym);
    const isHard = /\b(?:tempo|threshold|interval|intervals|vo2|ftp|sprint|race|long\s*run|long\s*ride|heavy|lower)\b/i.test(blob);

    return {
      isRest,
      sport: isRest ? 'Rest' : sport,
      targetKm: isRest ? 0 : runKm,
      targetMin: isRest ? 0 : runMin,
      hasGym: isRest ? false : hasGym,
      gymMin: isRest ? 0 : gymMin,
      targetMaxHR: isRest ? null : targetMaxHR,
      tier: isRest ? 'RECOVERY' : (isHard ? 'KEY' : 'SUPPORT'),
      intensity: isRest ? 'EASY' : (isHard ? 'HARD' : 'MODERATE'),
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

  function computeACWRFromHistory(history, refDateStr) {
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

  function updateAndComputeACWR(props, evalDateStr, evalLoad) {
    let history = JSON.parse(props.getProperty('LOAD_HISTORY_28D') || '[]');
    history = history.filter(item => item.d !== evalDateStr);
    history.push({ d: evalDateStr, l: evalLoad });

    const cutoff28 = DateUtil.shift(evalDateStr, -27);
    history = history.filter(item => item.d >= cutoff28).sort((a, b) => a.d.localeCompare(b.d));
    props.setProperty('LOAD_HISTORY_28D', JSON.stringify(history));

    const metrics = computeACWRFromHistory(history, evalDateStr);
    return Object.assign({ evaluatedLoad: evalLoad }, metrics);
  }

  function getSeasonContext(props, refDateStr) {
    const raw = props.getProperty('SEASON_RACES');
    if (!raw) return { phase: 'GENERAL_BUILD', nextRace: null, followingRace: null, lastRace: null };

    let races = [];
    try {
      races = JSON.parse(raw).filter(r => r && r.date).sort((a, b) => a.date.localeCompare(b.date));
    } catch (_) {
      return { phase: 'GENERAL_BUILD', nextRace: null, followingRace: null, lastRace: null };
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
      const taperDays = /Ultra/i.test(nextRace.type) ? 21 : (nextRace.priority === 'A' ? 12 : 5);
      if (daysToNext === 0) phase = 'RACE_DAY';
      else if (daysToNext <= taperDays) phase = 'TAPER';
      else if (daysToNext <= 42) phase = 'PEAK_SPECIFICITY';
      else phase = 'BASE_BUILD';
    }

    return {
      phase,
      nextRace: nextRace ? Object.assign({}, nextRace, { daysAway: daysToNext }) : null,
      followingRace,
      lastRace: lastRace ? Object.assign({}, lastRace, { daysAgo: daysSinceLast }) : null
    };
  }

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

  const GATEKEEPER_RULES = [
    (ctx) => (ctx.evalDateObj.getDay() === 0 ? 'Weekly Sunday lookahead review' : null),
    (ctx) => (/\[TIRED\]|\[SORE\]|\[SICK\]/i.test(ctx.combinedText) ? 'Athlete flagged fatigue/soreness ([TIRED]/[SORE])' : null),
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
      if (ctx.actionable.length === 0 || (ctx.plannedKm === 0 && ctx.plannedEnduranceMin === 0)) return null;
      if (ctx.enduranceActual.length === 0) return ctx.hasKey ? 'Missed KEY endurance session' : null;
      if (ctx.plannedKm > 0 && ctx.actualKm > 0) {
        if (Math.abs(ctx.actualKm - ctx.plannedKm) / ctx.plannedKm > Config.DEFAULTS.DISTANCE_TOLERANCE) {
          return `Distance off: planned ${ctx.plannedKm}km, logged ${ctx.actualKm.toFixed(1)}km`;
        }
      } else if (ctx.plannedEnduranceMin > 0) {
        if (Math.abs(ctx.actualEnduranceMin - ctx.plannedEnduranceMin) / ctx.plannedEnduranceMin > Config.DEFAULTS.DURATION_TOLERANCE) {
          return `Endurance duration off: planned ${ctx.plannedEnduranceMin}m, logged ${ctx.actualEnduranceMin}m`;
        }
      }
      const drifted = findDriftedHR(ctx.plannedEndurance, ctx.enduranceActual);
      if (drifted) return `HR drift on ${drifted.act.name}: ${drifted.act.avgHR} bpm > target <= ${drifted.cap} bpm`;
      return null;
    },
    (ctx) => {
      if (ctx.actionable.length === 0 || ctx.plannedGymMin === 0) return null;
      if (ctx.strengthActual.length === 0) {
        return (ctx.hasKey || /Lower/i.test(ctx.combinedText)) ? `Missed planned Strength session (~${ctx.plannedGymMin}m)` : null;
      }
      if (Math.abs(ctx.actualGymMin - ctx.plannedGymMin) / ctx.plannedGymMin > 0.40) {
        return `Gym duration off: planned ${ctx.plannedGymMin}m, did ${ctx.actualGymMin}m`;
      }
      return null;
    }
  ];

  function evaluateGatekeeper(planned, actuals, acwr, evalDateObj, seasonCtx, readiness) {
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
      actualGymMin: strengthActual.reduce((s, a) => s + a.min, 0)
    };

    return GATEKEEPER_RULES.map(rule => rule(ctx)).filter(Boolean);
  }

  function validatePatches(patches, upcomingEvents, horizonStartStr, horizonEndStr) {
    if (!patches || !patches.length) return [];
    const byId = {}, day = {};
    upcomingEvents.forEach(e => {
      byId[e.id] = e;
      (day[e.date] = day[e.date] || []).push({ id: e.id, intensity: e.meta.intensity });
    });

    const put = (d, item) => { (day[d] = day[d] || []).push(item); };
    const pull = (d, id) => {
      if (!day[d]) return;
      day[d] = day[d].filter(x => x.id !== id);
      if (!day[d].length) delete day[d];
    };
    const hardOn = d => (day[d] || []).some(x => x.intensity === 'HARD');

    const accepted = [];
    patches.forEach(p => {
      const t = byId[p.id];
      if (!t || (p.action !== 'delete' && p.action !== 'update')) return;

      const moved = p.action === 'update' && !!p.newDate && p.newDate !== t.date;
      if (t.meta.locked && (p.action === 'delete' || moved)) return;

      const dest = moved ? p.newDate : t.date;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dest)) return;
      if (horizonStartStr && horizonEndStr && (dest < horizonStartStr || dest > horizonEndStr)) return;

      const intensity = p.newIntensity || t.meta.intensity;
      const escalatedToHard = intensity === 'HARD' && t.meta.intensity !== 'HARD';

      pull(t.date, t.id);

      if (p.action === 'delete') {
        accepted.push(p);
        return;
      }

      const collision = moved && (day[dest] || []).length > 0;
      const checkHard = intensity === 'HARD' && (moved || escalatedToHard);
      const hardClash = checkHard && (hardOn(dest) || hardOn(DateUtil.shift(dest, -1)) || hardOn(DateUtil.shift(dest, 1)));

      if (collision || hardClash) {
        put(t.date, { id: t.id, intensity: t.meta.intensity });
        Logger.log(`Guardrail blocked: ${t.title} -> ${dest}`);
        return;
      }

      put(dest, { id: t.id, intensity });
      accepted.push(p);
    });

    return accepted;
  }

  function validateGeneratedPlan(days, startStr, daysCount, recentActuals) {
    if (!Array.isArray(days) || !days.length) return [];
    const endStr = DateUtil.shift(startStr, (daysCount || Config.DEFAULTS.PLAN_BLOCK_DAYS) - 1);
    const maxRecentRunKm = (recentActuals || [])
      .filter(a => /Run/i.test(a.sport || a.type))
      .reduce((m, a) => Math.max(m, a.km || 0), 0);

    const seenDates = {};
    const sane = [];
    let lastHardDate = null;

    days
      .filter(d => d && /^\d{4}-\d{2}-\d{2}$/.test(d.date) && d.date >= startStr && d.date <= endStr)
      .sort((a, b) => a.date.localeCompare(b.date))
      .forEach(d => {
        if (seenDates[d.date] || sane.length >= (daysCount || Config.DEFAULTS.PLAN_BLOCK_DAYS)) return;
        seenDates[d.date] = true;

        const copy = Object.assign({}, d);
        copy.title = clampTitle(copy.title) || 'Training session';
        copy.description = clampDesc(copy.description);
        copy.startHour = clampInt(copy.startHour, 0, 23, Config.DEFAULTS.DEFAULT_START_HOUR);
        copy.durationMin = clampInt(copy.durationMin, 5, 300, 45);
        if (copy.gymMin !== undefined) copy.gymMin = clampInt(copy.gymMin, 0, 240, 0);
        if (copy.targetKm !== undefined && copy.targetKm !== null) {
          const km = parseFloat(copy.targetKm);
          copy.targetKm = Number.isFinite(km) ? Math.min(100, Math.max(0, +km.toFixed(2))) : 0;
        }
        if (copy.sport === 'Rest') {
          copy.intensity = 'EASY';
          copy.tier = 'RECOVERY';
          copy.targetKm = 0;
        } else if (copy.intensity === 'HARD') {
          if (lastHardDate && DateUtil.diffDays(lastHardDate, copy.date) <= 1) {
            copy.intensity = 'EASY';
            copy.tier = 'SUPPORT';
          } else {
            lastHardDate = copy.date;
          }
        }
        if (maxRecentRunKm > 0 && /Run/i.test(copy.sport) && copy.targetKm) {
          const capKm = Math.max(10, +(maxRecentRunKm * 1.35).toFixed(1));
          if (copy.targetKm > capKm) copy.targetKm = capKm;
        }
        sane.push(copy);
      });

    return sane;
  }

  return {
    detectSport,
    extractMeta,
    parseEvents,
    simplifyForLLM,
    computeACWRFromHistory,
    updateAndComputeACWR,
    getSeasonContext,
    evaluateGatekeeper,
    validatePatches,
    validateGeneratedPlan,
    clampTitle,
    clampDesc,
    clampInt
  };
})();
