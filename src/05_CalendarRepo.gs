/**
 * 05_CalendarRepo.gs — the only writer of coach events and coach metadata.
 *
 * Metadata lives in the `coach_meta` calendar event tag (CalendarEvent.setTag/getTag).
 * The legacy `---COACH_META---` description block is supported for reading and is
 * migrated into tags by ensureMetaMigrated().
 */

const CalendarRepo = (() => {
  const MIGRATION_FLAG = 'META_TAG_MIGRATION';
  const MIGRATION_WINDOW_PAST_DAYS = 45;
  const MIGRATION_WINDOW_FUTURE_DAYS = 180;
  const MIGRATION_MAX_EVENTS = 300;

  function metaKey_() {
    return Config.DEFAULTS.META_TAG_KEY;
  }

  function bodyOf_(description) {
    const desc = description || '';
    const idx = desc.indexOf(Config.DEFAULTS.META_DELIMITER);
    return (idx === -1 ? desc : desc.slice(0, idx)).trim();
  }

  /**
   * Writes body + metadata onto an event, preferring the tag.
   * Falls back to the description delimiter only if setTag is unavailable, so
   * metadata is never silently lost.
   */
  function writeMeta_(calEv, body, meta) {
    const json = JSON.stringify(meta);
    if (calEv && typeof calEv.setTag === 'function') {
      calEv.setDescription(body);
      calEv.setTag(metaKey_(), json);
      return 'tag';
    }
    calEv.setDescription(`${body}\n\n${Config.DEFAULTS.META_DELIMITER}\n${json}`);
    return 'description';
  }

  function buildMeta_(d) {
    const isRest = d.sport === 'Rest';
    const isStrengthOnly = (d.sport === 'WeightTraining' || d.sport === 'Crossfit') && !d.targetKm;
    return {
      isRest,
      sport: d.sport,
      targetKm: isRest ? 0 : (d.targetKm || 0),
      targetMin: (isRest || isStrengthOnly) ? 0 : (d.durationMin || 45),
      hasGym: isStrengthOnly || !!d.gymMin,
      gymMin: isStrengthOnly ? (d.gymMin || d.durationMin || 45) : (d.gymMin || 0),
      targetMaxHR: (isRest || isStrengthOnly) ? null : (d.targetMaxHR || null),
      tier: isRest ? 'RECOVERY' : d.tier,
      intensity: isRest ? 'EASY' : d.intensity,
      isLong: isRest ? false : (!!d.isLong || /long/i.test(String(d.title || '')) || (d.durationMin || 0) >= Config.DEFAULTS.LONG_SESSION_MIN),
      locked: !!d.locked,
      managed: true
    };
  }

  function writeGeneratedDays(cal, days) {
    const tz = Session.getScriptTimeZone();
    let created = 0, skipped = 0;
    days.forEach(d => {
      const [y, m, day] = d.date.split('-').map(Number);
      const existing = Coach.parseEvents(
        cal.getEvents(new Date(y, m - 1, day, 0, 0, 0), new Date(y, m - 1, day, 23, 59, 59)),
        tz
      );
      if (existing.length > 0) {
        skipped++;
        return;
      }
      const startHour = Coach.clampInt(d.startHour, 0, 23, Config.DEFAULTS.DEFAULT_START_HOUR);
      const durationMin = Coach.clampInt(d.durationMin, 5, 300, 60);
      const start = new Date(y, m - 1, day, startHour, 0, 0);
      const end = new Date(start.getTime() + durationMin * 60000);
      const title = Coach.clampTitle(d.title) || 'Training session';
      const body = Coach.clampDesc(d.description);

      const calEv = cal.createEvent(title, start, end);
      writeMeta_(calEv, body, buildMeta_(d));
      created++;
    });
    return { created, skipped };
  }

  function applyPatches(cal, patches, upcomingEvents) {
    const logs = [], map = {};
    upcomingEvents.forEach(e => { map[e.id] = e; });

    patches.forEach(p => {
      const orig = map[p.id], calEv = cal.getEventById(p.id);
      if (!orig || !calEv) return;
      if (calEv.isRecurringEvent && calEv.isRecurringEvent()) {
        logs.push(`SKIPPED RECURRING (${orig.date}): ${orig.title}`);
        return;
      }

      const origMeta = orig.meta || {};

      if (p.action === 'delete') {
        calEv.deleteEvent();
        logs.push(`DELETED (${orig.date}): ${orig.title}`);
        return;
      }
      if (p.action === 'update') {
        const newTitle = Coach.clampTitle(p.newTitle || orig.title) || orig.title;
        const rawBody = p.newDescription !== undefined ? p.newDescription : bodyOf_(orig.desc);
        const bodyText = Coach.clampDesc(bodyOf_(rawBody));

        const looksRest = /^\s*(?:\uD83D[\uDFE6\uDFE9\uDFE7\uDFE5]|\u2B1C)?\s*(?:W\d+[^:]*:\s*)?(?:Full\s*)?Rest(?:\s*Day)?\b/i.test(newTitle)
          || /\bRest\s*Day\b/i.test(newTitle)
          || (p.newTargetMin === 0 && !p.newTargetKm && !origMeta.hasGym);

        let updatedMeta;
        if (looksRest) {
          updatedMeta = Object.assign({}, origMeta, {
            isRest: true,
            sport: 'Rest',
            tier: 'RECOVERY',
            intensity: 'EASY',
            targetKm: 0,
            targetMin: 0,
            hasGym: false,
            gymMin: 0,
            targetMaxHR: null
          });
        } else {
          const tagMeta = (typeof calEv.getTag === 'function') ? calEv.getTag(metaKey_()) : null;
          const baseMeta = p.newDescription !== undefined
            ? Coach.extractMeta(newTitle, bodyText, tagMeta)
            : Object.assign({}, origMeta, { sport: Coach.detectSport(newTitle + ' ' + bodyText) });
          const nextIntensity = p.newIntensity || baseMeta.intensity;
          const nextTier = nextIntensity === 'HARD' ? 'KEY' : (baseMeta.isRest ? 'RECOVERY' : 'SUPPORT');
          updatedMeta = Object.assign({}, baseMeta, {
            isRest: false,
            locked: !!origMeta.locked,
            managed: true,
            intensity: nextIntensity,
            tier: nextTier,
            targetKm: p.newTargetKm !== undefined ? p.newTargetKm : baseMeta.targetKm,
            targetMin: p.newTargetMin !== undefined ? p.newTargetMin : baseMeta.targetMin
          });
        }

        if (p.newTitle) calEv.setTitle(newTitle);
        writeMeta_(calEv, bodyText, updatedMeta);

        if (p.newDate && p.newDate !== orig.date) {
          const [y, m, d] = p.newDate.split('-').map(Number);
          const newStart = new Date(orig.startTime.getTime());
          newStart.setFullYear(y, m - 1, d);
          calEv.setTime(newStart, new Date(newStart.getTime() + (orig.endTime.getTime() - orig.startTime.getTime())));
        }
        logs.push(`UPDATED (${orig.date} -> ${p.newDate || orig.date}): ${newTitle}`);
      }
    });
    return logs;
  }

  /**
   * Deletes coach-managed, unlocked future events.
   * Only events that carry coach metadata (`managed: true`, a `coach_meta` tag, or the
   * legacy delimiter) are eligible — personal events typed by the user are never touched.
   */
  function clearUnlockedFuture(cal, tz) {
    const todayStr = DateUtil.format(new Date(), tz);
    const [y, m, d] = todayStr.split('-').map(Number);
    const start = new Date(y, m - 1, d, 0, 0, 0);
    const endStr = DateUtil.shift(todayStr, 90);
    const [ey, em, ed] = endStr.split('-').map(Number);
    const end = new Date(ey, em - 1, ed, 0, 0, 0);

    let removed = 0;
    Coach.parseEvents(cal.getEvents(start, end), tz).forEach(ev => {
      const meta = ev.meta || {};
      const isAppManaged = !!meta.managed || !!ev.hasAppMeta;
      if (!isAppManaged || meta.locked) return;
      const calEv = cal.getEventById(ev.id);
      if (calEv && !(calEv.isRecurringEvent && calEv.isRecurringEvent())) {
        calEv.deleteEvent();
        removed++;
      }
    });
    return removed;
  }

  /** Finds a coach-managed event and parses its metadata; rejects personal/race/locked edits. */
  function editable_(cal, eventId, tz) {
    const calEv = cal.getEventById(eventId);
    if (!calEv) throw new Error('Session not found in the training calendar.');
    if (typeof calEv.isRecurringEvent === 'function' && calEv.isRecurringEvent()) {
      throw new Error('Recurring events cannot be edited from the coach.');
    }
    const parsed = Coach.parseEvents([calEv], tz)[0];
    if (!parsed || !parsed.hasAppMeta || !parsed.meta || !parsed.meta.managed) {
      throw new Error('Only coach-managed sessions can be edited.');
    }
    if (/\[RACE\]/i.test(calEv.getTitle() || '') || parsed.meta.isRace) {
      throw new Error('Race events are protected; remove the race in Season & Races instead.');
    }
    return { calEv: calEv, parsed: parsed };
  }

  function setEventLock(cal, eventId, locked) {
    const tz = Session.getScriptTimeZone();
    const found = editable_(cal, eventId, tz);
    const meta = Object.assign({}, found.parsed.meta, { locked: !!locked });
    writeMeta_(found.calEv, bodyOf_(found.calEv.getDescription()), meta);
    return { title: found.parsed.title, date: found.parsed.date, locked: !!locked };
  }

  function deleteCoachEvent(cal, eventId) {
    const tz = Session.getScriptTimeZone();
    const found = editable_(cal, eventId, tz);
    if (found.parsed.meta.locked) throw new Error('Unlock the session first, then delete it.');
    const title = found.parsed.title, date = found.parsed.date;
    found.calEv.deleteEvent();
    return { title: title, date: date };
  }

  function moveCoachEvent(cal, eventId, newDateStr) {
    const tz = Session.getScriptTimeZone();
    const dayRe = /^\d{4}-\d{2}-\d{2}$/;
    if (!dayRe.test(String(newDateStr || ''))) throw new Error('New date must be YYYY-MM-DD.');
    const today = DateUtil.format(new Date(), tz);
    if (newDateStr < today) throw new Error('Cannot move a session into the past.');
    const found = editable_(cal, eventId, tz);
    if (found.parsed.meta.locked) throw new Error('Unlock the session first, then move it.');
    if (newDateStr === found.parsed.date) return { title: found.parsed.title, date: newDateStr };

    const [y, m, d] = newDateStr.split('-').map(Number);
    const start = found.parsed.startTime;
    const end = found.parsed.endTime;
    const newStart = new Date(y, m - 1, d, start.getHours(), start.getMinutes(), 0);
    const durationMs = Math.max(5 * 60000, end.getTime() - start.getTime());
    const newEnd = new Date(newStart.getTime() + durationMs);
    const dayEvents = cal.getEvents(
      new Date(y, m - 1, d, 0, 0, 0),
      new Date(y, m - 1, d, 23, 59, 59)
    );
    if (dayEvents.some(ev => ev.getId() !== eventId)) {
      throw new Error('That day already has a calendar event. Choose an empty day.');
    }
    found.calEv.setTime(newStart, newEnd);
    return { title: found.parsed.title, date: newDateStr };
  }

  /**
   * One-time v1 -> v2 migration: move coach metadata out of event descriptions and into
   * the `coach_meta` tag, keeping descriptions clean. Idempotent and safe to call often
   * (it short-circuits on a property flag).
   */
  function ensureMetaMigrated(cal, props, tz) {
    if (props.getProperty(MIGRATION_FLAG) === 'done') return 0;
    if (!cal) return 0;

    const todayStr = DateUtil.format(new Date(), tz);
    const startStr = DateUtil.shift(todayStr, -MIGRATION_WINDOW_PAST_DAYS);
    const endStr = DateUtil.shift(todayStr, MIGRATION_WINDOW_FUTURE_DAYS);
    const toDate = ds => {
      const [y, m, d] = ds.split('-').map(Number);
      return new Date(y, m - 1, d, 0, 0, 0);
    };

    let scanned = 0, migrated = 0, failed = 0;
    try {
      const events = cal.getEvents(toDate(startStr), toDate(endStr)).slice(0, MIGRATION_MAX_EVENTS);
      events.forEach(ev => {
        scanned++;
        const desc = ev.getDescription() || '';
        if (desc.indexOf(Config.DEFAULTS.META_DELIMITER) === -1) return;
        if (typeof ev.setTag !== 'function') { failed++; return; }

        let parsed = null;
        try {
          parsed = JSON.parse(desc.split(Config.DEFAULTS.META_DELIMITER)[1].trim());
        } catch (_) {
          return; // leave unparseable legacy blocks untouched
        }
        try {
          ev.setTag(metaKey_(), JSON.stringify(parsed));
          ev.setDescription(bodyOf_(desc));
          migrated++;
        } catch (e) {
          failed++;
          Logger.log('Meta migration failed for event ' + ev.getId() + ': ' + e.message);
        }
      });
    } catch (e) {
      Logger.log('Meta migration scan warning: ' + e.message);
      return 0;
    }

    if (failed === 0) {
      props.setProperty(MIGRATION_FLAG, 'done');
      if (migrated > 0) Logger.log(`Meta migration complete: ${migrated} event(s) moved to the coach_meta tag.`);
    } else {
      const attempts = (parseInt(props.getProperty('META_TAG_MIGRATION_ATTEMPTS') || '0', 10) || 0) + 1;
      props.setProperty('META_TAG_MIGRATION_ATTEMPTS', String(attempts));
      Logger.log(`Meta migration incomplete: ${migrated} migrated, ${failed} failed (attempt ${attempts}).`);
      if (attempts >= 3) {
        // Stop scanning on every dashboard load; legacy metadata stays readable from descriptions.
        props.setProperty(MIGRATION_FLAG, 'done');
        Logger.log('Meta migration stopped after 3 attempts; legacy description metadata remains supported.');
      }
    }
    return migrated;
  }

  function sendDigest(dateStr, reasons, note, logs, acwr) {
    let email = '';
    try { email = Session.getEffectiveUser().getEmail() || Session.getActiveUser().getEmail(); } catch (_) {}
    if (!email) {
      Logger.log('Digest email skipped: no user email available in trigger context.');
      return false;
    }
    MailApp.sendEmail(email, `[AI Coach] Plan Updated (${dateStr})`, [
      `AI Adaptive Training Coach v${APP_VERSION} · install ${installIdentity_().short}`,
      `Triggers: ${reasons.join(' | ')}`,
      `Load: Eval=${acwr.evaluatedLoad} | 7d=${acwr.acute7d} | 28d Avg=${acwr.chronicWeeklyAvg} | ACWR=${acwr.acwr}`,
      `\nCoach Note:\n${String(note || '').slice(0, 1200)}`,
      `\nUpdates:\n- ${logs.slice(0, 40).join('\n- ')}`,
      `\nProject: https://script.google.com/d/${installIdentity_().id}/edit`
    ].join('\n'));
    return true;
  }

  return {
    writeGeneratedDays,
    applyPatches,
    clearUnlockedFuture,
    setEventLock,
    deleteCoachEvent,
    moveCoachEvent,
    ensureMetaMigrated,
    sendDigest
  };
})();
