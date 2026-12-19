/**
 * 02_Providers.gs — activity sources (Strava, Hevy Pro), load computation, health checks.
 */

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
  const STRAVA_PAGE_SIZE = 50;
  const STRAVA_MAX_PAGES = 10;
  const HEVY_MAX_PAGES = 5;
  const TOKEN_SAFETY_MS = 120000;
  const DETAIL_CACHE_SECONDS = 21600;

  function cache_() {
    return CacheService.getScriptCache();
  }

  /**
   * Returns a Strava access token, reusing the cached one until it is close to expiry.
   * @param {Object} props script properties
   * @param {boolean} [forceRefresh] ignore the cached token
   */
  function getStravaAccessToken(props, forceRefresh) {
    if (!forceRefresh) {
      const cached = props.getProperty('STRAVA_ACCESS_TOKEN');
      const expiresAt = parseInt(props.getProperty('STRAVA_TOKEN_EXPIRES_AT') || '0', 10);
      if (cached && Number.isFinite(expiresAt) && expiresAt - TOKEN_SAFETY_MS > Date.now()) {
        return cached;
      }
    }
    const data = refreshStravaToken(props);
    return data.accessToken;
  }

  function refreshStravaToken(props) {
    const refreshToken = props.getProperty('STRAVA_REFRESH_TOKEN');
    if (!refreshToken) throw new Error('Strava is not connected. Use API Connections -> Connect Strava.');
    const res = Http.fetchWithRetry('https://www.strava.com/oauth/token', {
      method: 'post',
      payload: {
        client_id: props.getProperty('STRAVA_CLIENT_ID'),
        client_secret: props.getProperty('STRAVA_CLIENT_SECRET'),
        refresh_token: refreshToken,
        grant_type: 'refresh_token'
      }
    });
    const data = JSON.parse(res.getContentText());
    if (data && data.error) throw new Error('Strava refresh error: ' + (data.error_description || data.error));
    if (!data || !data.access_token) throw new Error('Strava refresh response missing access_token');
    if (data.refresh_token) props.setProperty('STRAVA_REFRESH_TOKEN', data.refresh_token);

    const expiresInSec = parseInt(data.expires_in, 10);
    const expiresIn = Number.isFinite(expiresInSec) && expiresInSec > 0 ? expiresInSec : 21600;
    props.setProperty('STRAVA_ACCESS_TOKEN', data.access_token);
    props.setProperty('STRAVA_TOKEN_EXPIRES_AT', String(Date.now() + expiresIn * 1000));
    return { accessToken: data.access_token, expiresIn };
  }

  /** GET against Strava with one automatic re-auth on 401 (expired/revoked token). */
  function stravaGet(url, props) {
    const attempt = (force) => Http.fetchWithRetry(url, {
      headers: { Authorization: 'Bearer ' + getStravaAccessToken(props, force) }
    });
    try {
      return attempt(false);
    } catch (err) {
      if (!/HTTP 401/.test(String(err && err.message))) throw err;
      Logger.log('Strava returned 401; refreshing access token and retrying once.');
      return attempt(true);
    }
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

  function cachedHevyParse(activityId, description) {
    const key = 'HEVY_DESC_' + activityId;
    try {
      const hit = cache_().get(key);
      if (hit) return JSON.parse(hit);
    } catch (_) {}
    const parsed = parseHevyStravaDescription(description);
    if (parsed) {
      try { cache_().put(key, JSON.stringify(parsed), DETAIL_CACHE_SECONDS); } catch (_) {}
    }
    return parsed;
  }

  const StravaAdapter = {
    name: 'Strava',
    isEnabled: (ctx) => !!ctx.props.getProperty('STRAVA_REFRESH_TOKEN'),
    healthCheck: (ctx) => { getStravaAccessToken(ctx.props, true); },
    fetchActivities: (startDate, endDate, ctx) => {
      const after = Math.floor(startDate.getTime() / 1000);
      const before = Math.floor(endDate.getTime() / 1000);
      const fetchPage = (cursor) => {
        const url = `${ctx.cfg.stravaApiBase}/athlete/activities?after=${cursor}&before=${before}&per_page=${STRAVA_PAGE_SIZE}`;
        return JSON.parse(stravaGet(url, ctx.props).getContentText());
      };

      const raw = [];
      let cursor = after;
      for (let page = 0; page < STRAVA_MAX_PAGES; page++) {
        const batch = fetchPage(cursor);
        if (!Array.isArray(batch) || batch.length === 0) break;
        raw.push(...batch);
        if (batch.length < STRAVA_PAGE_SIZE) break;

        // Advance past the newest start time seen so far (never backwards, never +1s).
        let maxStart = 0;
        batch.forEach(a => {
          if (a && a.start_date) {
            const ms = new Date(a.start_date).getTime();
            if (Number.isFinite(ms) && ms > maxStart) maxStart = ms;
          }
        });
        if (!maxStart) break;
        const nextCursor = Math.floor(maxStart / 1000) + 1;
        if (nextCursor <= cursor) break;
        cursor = nextCursor;
      }
      if (raw.length >= STRAVA_PAGE_SIZE * STRAVA_MAX_PAGES) {
        Logger.log('Strava pagination stopped at the page cap; older activities in this window may be missing.');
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

        if (isStrength && a.id) {
          try {
            const detailUrl = `${ctx.cfg.stravaApiBase}/activities/${a.id}?include_all_efforts=false`;
            const detail = JSON.parse(stravaGet(detailUrl, ctx.props).getContentText());
            const hevyParsed = cachedHevyParse(a.id, detail.description);
            if (hevyParsed) {
              base.source = 'strava-hevy';
              base.hasHevyPro = hasHevyPro;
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

        while (page <= pageCount && page <= HEVY_MAX_PAGES) {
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

  // Imported file rows (CSV from any service, including Apple Health exports converted to CSV).
  const ImportedAdapter = {
    name: 'Imported',
    isEnabled: (ctx) => !!ctx.props.getProperty('IMPORTED_ACTIVITIES'),
    fetchActivities: (startDate, endDate, ctx) => {
      try {
        const list = JSON.parse(ctx.props.getProperty('IMPORTED_ACTIVITIES') || '[]');
        if (!Array.isArray(list)) return [];
        const tz = Session.getScriptTimeZone();
        const startStr = DateUtil.format(startDate, tz);
        const endStr = DateUtil.format(endDate, tz);
        return list.filter(r => r && r.date >= startStr && r.date <= endStr).map(r => {
          const startMs = new Date(r.date + 'T12:00:00').getTime();
          const min = Math.max(1, Math.round(Number(r.min) || 0));
          const base = {
            source: 'imported', importedSource: String(r.source || 'Other'),
            name: String(r.name || 'Imported workout'), type: String(r.sport || 'Workout'),
            sport: String(r.sport || 'Workout'), startMs: startMs, date: r.date,
            sec: min * 60, min: min, km: +(Number(r.km) || 0).toFixed(1),
            avgHR: r.avgHR ? Math.round(Number(r.avgHR)) : null
          };
          base.load = LoadStrategies.compute(base, ctx.cfg);
          return base;
        });
      } catch (e) {
        Logger.log('Imported activity read warning: ' + e.message);
        return [];
      }
    }
  };

  const REGISTRY = [StravaAdapter, HevyAdapter, ImportedAdapter];

  function fetchAllActivities(startDate, endDate, ctx) {
    let all = [];
    REGISTRY.forEach(adapter => {
      if (adapter.isEnabled(ctx) && adapter.fetchActivities) {
        all = all.concat(adapter.fetchActivities(startDate, endDate, ctx));
      }
    });
    const hevyTimes = all.filter(a => a.source === 'hevy' && a.startMs).map(a => a.startMs);
    const tz = Session.getScriptTimeZone();
    const covered = {};
    all.filter(a => a.source !== 'imported' && a.startMs).forEach(a => {
      covered[DateUtil.format(new Date(a.startMs), tz) + '|' + Coach.sportFamily(a.sport || a.type)] = true;
    });
    let out = hevyTimes.length ? all.filter(a => {
      if (!a.source.startsWith('strava')) return true;
      const isStravaStrength = /WeightTraining/i.test(a.type) || (/Workout/i.test(a.type) && (a.km || 0) === 0);
      if (!isStravaStrength) return true;
      if (!a.startMs) return false;
      return !hevyTimes.some(ht => Math.abs(ht - a.startMs) <= 15 * 60000);
    }) : all;
    // Imports only fill gaps: skip an imported row when Strava/Hevy already covers that day+sport.
    out = out.filter(a => {
      if (a.source !== 'imported') return true;
      return !covered[(a.date || DateUtil.format(new Date(a.startMs), tz)) + '|' + Coach.sportFamily(a.sport || a.type)];
    });
    return out;
  }

  /**
   * Per-sport volume summary for the last N days, used by the dashboard and the AI prompt.
   * @param {Array} activities normalized activities
   * @returns {Object} e.g. { Run: {sessions, km, min}, Ride: {...}, Strength: {...} }
   */
  function summarizeSportVolume(activities) {
    const out = {};
    (activities || []).forEach(a => {
      if (!a) return;
      const fam = Coach.sportFamily(a.sport || a.type);
      const bucket = out[fam] || (out[fam] = { sessions: 0, km: 0, min: 0 });
      bucket.sessions += 1;
      bucket.km += a.km || 0;
      bucket.min += a.min || 0;
    });
    Object.keys(out).forEach(k => {
      out[k].km = +out[k].km.toFixed(1);
      out[k].min = Math.round(out[k].min);
    });
    return out;
  }

  /**
   * Extension point: providers may implement fetchReadiness(dateStr, ctx).
   * No provider implements it yet, so this returns {} and the coach treats readiness
   * as unavailable (it is only sent to the model when non-empty).
   */
  function fetchReadinessSignals(dateStr, ctx) {
    const signals = {};
    REGISTRY.forEach(adapter => {
      if (adapter.isEnabled(ctx) && typeof adapter.fetchReadiness === 'function') {
        try { signals[adapter.name] = adapter.fetchReadiness(dateStr, ctx); } catch (e) {
          Logger.log(`Readiness fetch warning (${adapter.name}): ${e.message}`);
        }
      }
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

  function resetStravaTokenCache(props) {
    props.deleteProperty('STRAVA_ACCESS_TOKEN');
    props.deleteProperty('STRAVA_TOKEN_EXPIRES_AT');
  }

  return {
    fetchAllActivities,
    fetchReadinessSignals,
    summarizeSportVolume,
    healthCheckAll,
    parseHevyStravaDescription,
    getStravaAccessToken,
    resetStravaTokenCache
  };
})();
