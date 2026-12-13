const LoadStrategies = (() => {
  const STRATEGIES = [
    (act, cfg) => {
      if (act.weighted_average_watts && cfg.ftpWatts > 0 && /Ride/i.test(act.sport)) {
        const iFactor = act.weighted_average_watts / cfg.ftpWatts;
        return Math.round((act.sec * act.weighted_average_watts * iFactor) / (cfg.ftpWatts * 3600) * 100);
      }
      return null;
    },
    (act) => {
      if (/WeightTraining|Crossfit|HIIT|Workout/i.test(act.sport)) {
        const mult = act.avgRpe ? (0.7 + (act.avgRpe / 10) * 0.8) : 1.15;
        const effectiveMin = act.totalSets ? Math.max(act.min, Math.round(act.totalSets * 2)) : act.min;
        return Math.round(effectiveMin * mult);
      }
      return null;
    },
    (act, cfg) => {
      if (act.avgHR && cfg.maxHR > cfg.restingHR) {
        const hrr = Math.max(0.1, (act.avgHR - cfg.restingHR) / (cfg.maxHR - cfg.restingHR));
        return Math.round(act.min * (0.64 * Math.exp(1.92 * Math.min(hrr, 1.05))) * 0.65);
      }
      return null;
    },
    (act) => {
      if (/Yoga|Stretching|Walk/i.test(act.sport)) return Math.round(act.min * 0.4);
      if (/Swim/i.test(act.sport)) return Math.round(act.min * 1.1);
      if (/Ride/i.test(act.sport)) return Math.round(act.min * 0.85);
      return Math.round(act.min * 1.0);
    }
  ];

  function compute(normalizedRaw, cfg) {
    if ((!normalizedRaw.min || normalizedRaw.min <= 0) && !normalizedRaw.totalSets) return 0;
    for (const fn of STRATEGIES) {
      const score = fn(normalizedRaw, cfg);
      if (score !== null) return score;
    }
    return 0;
  }

  return { compute };
})();

const Providers = (() => {
  function refreshStravaToken(props) {
    const res = Http.fetchWithRetry('https://www.strava.com/oauth/token', {
      method: 'post',
      payload: {
        client_id: props.getProperty('STRAVA_CLIENT_ID'),
        client_secret: props.getProperty('STRAVA_CLIENT_SECRET'),
        refresh_token: props.getProperty('STRAVA_REFRESH_TOKEN'),
        grant_type: 'refresh_token'
      }
    });
    const data = JSON.parse(res.getContentText());
    if (data && data.error) throw new Error('Strava refresh error: ' + (data.error_description || data.error));
    if (!data || !data.access_token) throw new Error('Strava refresh response missing access_token');
    if (data.refresh_token) props.setProperty('STRAVA_REFRESH_TOKEN', data.refresh_token);
    return data.access_token;
  }

  function parseHevyStravaDescription(desc) {
    if (!desc || !/Set\s+\d+\s*:/i.test(desc)) return null;
    const lines = desc.replace(/\r\n/g, '\n').split('\n').map(l => l.trim());
    let pendingExercise = null;
    const exercises = [];
    let totalSets = 0, totalReps = 0, totalVolumeKg = 0, rpeSum = 0, rpeCount = 0;

    for (const line of lines) {
      if (!line || /^Logged with hevyapp\.com/i.test(line)) continue;
      const setMatch = line.match(/^Set\s+\d+\s*:\s*(.+)$/i);
      if (setMatch) {
        if (pendingExercise && exercises[exercises.length - 1] !== pendingExercise) {
          exercises.push(pendingExercise);
        }
        totalSets++;
        const body = setMatch[1];
        const rpeMatch = body.match(/@\s*(\d+(?:\.\d+)?)\s*rpe/i);
        if (rpeMatch) { rpeSum += parseFloat(rpeMatch[1]); rpeCount++; }

        const weighted = body.match(/(\d+(?:\.\d+)?)\s*(kg|lbs?)\s*[x\u00d7]\s*(\d+)/i);
        if (weighted) {
          let wt = parseFloat(weighted[1]);
          if (/lb/i.test(weighted[2])) wt *= 0.453592;
          const reps = parseInt(weighted[3], 10);
          totalReps += reps;
          totalVolumeKg += wt * reps;
        } else {
          const bwReps = body.match(/(\d+)\s*reps?\b/i);
          if (bwReps) totalReps += parseInt(bwReps[1], 10);
        }
      } else {
        pendingExercise = line;
      }
    }

    if (totalSets === 0) return null;
    return {
      totalSets,
      totalReps,
      volumeKg: Math.round(totalVolumeKg),
      avgRpe: rpeCount > 0 ? +(rpeSum / rpeCount).toFixed(1) : null,
      topExercises: exercises.slice(0, 6)
    };
  }

  const StravaAdapter = {
    name: 'Strava',
    isEnabled: (ctx) => !!ctx.props.getProperty('STRAVA_REFRESH_TOKEN'),
    healthCheck: (ctx) => { refreshStravaToken(ctx.props); },
    fetchActivities: (startDate, endDate, ctx) => {
      const token = refreshStravaToken(ctx.props);
      const after = Math.floor(startDate.getTime() / 1000);
      const before = Math.floor(endDate.getTime() / 1000);
      const fetchPage = (cursor) => {
        const url = `${ctx.cfg.stravaApiBase}/athlete/activities?after=${cursor}&before=${before}&per_page=50`;
        return JSON.parse(Http.fetchWithRetry(url, { headers: { Authorization: `Bearer ${token}` } }).getContentText());
      };
      const raw = [];
      let cursor = after;
      for (;;) {
        const page = fetchPage(cursor);
        if (!Array.isArray(page) || page.length === 0) break;
        raw.push(...page);
        if (page.length < 50) break;
        const last = page[page.length - 1];
        if (!last || !last.start_date) break;
        cursor = String(Math.floor(new Date(last.start_date).getTime() / 1000) + 1);
      }
      const hasHevyPro = !!ctx.props.getProperty('HEVY_API_KEY');

      return raw.map(a => {
        const sport = a.sport_type || a.type || 'Workout';
        const isStrength = /WeightTraining|Crossfit|HIIT|Workout/i.test(sport);
        const sec = isStrength ? Math.max(a.moving_time || 0, a.elapsed_time || 0) : (a.moving_time || a.elapsed_time || 0);

        const base = {
          source: 'strava',
          name: a.name,
          type: sport,
          sport: sport,
          startMs: a.start_date ? new Date(a.start_date).getTime() : null,
          sec: sec,
          min: Math.round(sec / 60),
          km: +((a.distance || 0) / 1000).toFixed(1),
          elevM: Math.round(a.total_elevation_gain || 0),
          avgHR: a.average_heartrate ? Math.round(a.average_heartrate) : null,
          weighted_average_watts: a.weighted_average_watts ? Math.round(a.weighted_average_watts) : null
        };

        if (isStrength && !hasHevyPro && a.id) {
          try {
            const detailUrl = `${ctx.cfg.stravaApiBase}/activities/${a.id}?include_all_efforts=false`;
            const detail = JSON.parse(Http.fetchWithRetry(detailUrl, { headers: { Authorization: `Bearer ${token}` } }, 2).getContentText());
            const hevyParsed = parseHevyStravaDescription(detail.description);
            if (hevyParsed) {
              base.source = 'strava-hevy';
              base.totalSets = hevyParsed.totalSets;
              base.totalReps = hevyParsed.totalReps;
              base.volumeKg = hevyParsed.volumeKg;
              base.avgRpe = hevyParsed.avgRpe;
              base.topExercises = hevyParsed.topExercises;
              if (base.min < 15 && hevyParsed.totalSets >= 8) base.min = Math.round(hevyParsed.totalSets * 2);
            }
          } catch (e) {
            Logger.log(`DetailedActivity fetch skipped for ${a.id}: ${e.message}`);
          }
        }

        base.load = LoadStrategies.compute(base, ctx.cfg);
        return base;
      });
    }
  };

  const HevyAdapter = {
    name: 'HevyPro',
    isEnabled: (ctx) => !!ctx.props.getProperty('HEVY_API_KEY'),
    healthCheck: (ctx) => {
      const key = ctx.props.getProperty('HEVY_API_KEY');
      const since = encodeURIComponent(new Date(Date.now() - 86400000).toISOString());
      Http.fetchWithRetry(`https://api.hevyapp.com/v1/workouts/events?page=1&pageSize=1&since=${since}`, {
        headers: { 'api-key': key, accept: 'application/json' }
      });
    },
    fetchActivities: (startDate, endDate, ctx) => {
      try {
        const key = ctx.props.getProperty('HEVY_API_KEY');
        const since = encodeURIComponent(startDate.toISOString());
        const sMs = startDate.getTime(), eMs = endDate.getTime();
        const byWorkoutId = {};
        let page = 1, pageCount = 1;

        while (page <= pageCount && page <= 5) {
          const res = Http.fetchWithRetry(`https://api.hevyapp.com/v1/workouts/events?page=${page}&pageSize=10&since=${since}`, {
            headers: { 'api-key': key, accept: 'application/json' }
          });
          const data = JSON.parse(res.getContentText());
          pageCount = data.page_count || 1;
          (data.events || []).forEach(ev => {
            if (ev.type === 'deleted' || !ev.workout || !ev.workout.start_time) return;
            const w = ev.workout;
            if (w.id && byWorkoutId[w.id]) return;
            const t = new Date(w.start_time).getTime();
            if (t >= sMs && t < eMs) byWorkoutId[w.id || `${t}`] = w;
          });
          page++;
        }

        return Object.keys(byWorkoutId).map(id => {
          const w = byWorkoutId[id];
          const startMs = new Date(w.start_time).getTime();
          const min = (w.start_time && w.end_time) ? Math.max(10, Math.round((new Date(w.end_time) - startMs) / 60000)) : 45;
          let vol = 0, totalSets = 0, totalReps = 0, rpeSum = 0, rpeCount = 0;
          const exercises = (w.exercises || []).map(ex => {
            (ex.sets || []).forEach(s => {
              totalSets++;
              if (s.reps) totalReps += s.reps;
              if (s.weight_kg && s.reps) vol += s.weight_kg * s.reps;
              if (s.rpe) { rpeSum += s.rpe; rpeCount++; }
            });
            return ex.title;
          });
          const avgRpe = rpeCount > 0 ? +(rpeSum / rpeCount).toFixed(1) : null;
          const item = {
            source: 'hevy', name: w.title || 'Strength Session', type: 'WeightTraining',
            sport: 'WeightTraining', startMs, min, km: 0, totalSets, totalReps,
            volumeKg: Math.round(vol), avgRpe, topExercises: exercises.slice(0, 6)
          };
          item.load = LoadStrategies.compute(item, ctx.cfg);
          return item;
        });
      } catch (e) {
        Logger.log(`Hevy fetch warning (Strava fallback): ${e.message}`);
        return [];
      }
    }
  };

  const REGISTRY = [StravaAdapter, HevyAdapter];

  function fetchAllActivities(startDate, endDate, ctx) {
    let all = [];
    REGISTRY.forEach(adapter => {
      if (adapter.isEnabled(ctx) && adapter.fetchActivities) {
        all = all.concat(adapter.fetchActivities(startDate, endDate, ctx));
      }
    });
    const hevyTimes = all.filter(a => a.source === 'hevy' && a.startMs).map(a => a.startMs);
    if (!hevyTimes.length) return all;

    return all.filter(a => {
      if (!a.source.startsWith('strava')) return true;
      const isStravaStrength = /WeightTraining/i.test(a.type) || (/Workout/i.test(a.type) && (a.km || 0) === 0);
      if (!isStravaStrength) return true;
      if (!a.startMs) return false;
      return !hevyTimes.some(ht => Math.abs(ht - a.startMs) <= 15 * 60000);
    });
  }

  function fetchReadinessSignals(dateStr, ctx) {
    const signals = {};
    REGISTRY.forEach(adapter => {
      if (adapter.isEnabled(ctx) && adapter.fetchReadiness) signals[adapter.name] = adapter.fetchReadiness(dateStr, ctx);
    });
    return signals;
  }

  function healthCheckAll(ctx) {
    REGISTRY.forEach(adapter => {
      if (adapter.isEnabled(ctx) && adapter.healthCheck) {
        adapter.healthCheck(ctx);
        Logger.log(`[PASS] Provider connected: ${adapter.name}`);
      }
    });
  }

  return { fetchAllActivities, fetchReadinessSignals, healthCheckAll, parseHevyStravaDescription };
})();
