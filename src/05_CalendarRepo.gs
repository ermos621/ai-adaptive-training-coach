const CalendarRepo = (() => {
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
      const start = new Date(y, m - 1, day, typeof d.startHour === 'number' ? d.startHour : Config.DEFAULTS.DEFAULT_START_HOUR, 0, 0);
      const end = new Date(start.getTime() + Math.max(30, d.durationMin || 60) * 60000);
      const isRest = d.sport === 'Rest';
      const isStrengthOnly = (d.sport === 'WeightTraining' || d.sport === 'Crossfit') && !d.targetKm;
      const meta = {
        isRest,
        sport: d.sport,
        targetKm: isRest ? 0 : (d.targetKm || 0),
        targetMin: (isRest || isStrengthOnly) ? 0 : (d.durationMin || 45),
        hasGym: isStrengthOnly || !!d.gymMin,
        gymMin: isStrengthOnly ? (d.gymMin || d.durationMin || 45) : (d.gymMin || 0),
        targetMaxHR: (isRest || isStrengthOnly) ? null : (d.targetMaxHR || null),
        tier: isRest ? 'RECOVERY' : d.tier,
        intensity: isRest ? 'EASY' : d.intensity,
        locked: !!d.locked,
        managed: true
      };
      cal.createEvent(d.title, start, end, {
        description: `${d.description}\n\n${Config.DEFAULTS.META_DELIMITER}\n${JSON.stringify(meta)}`
      });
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

      if (p.action === 'delete') {
        calEv.deleteEvent();
        logs.push(`DELETED (${orig.date}): ${orig.title}`);
        return;
      }
      if (p.action === 'update') {
        const newTitle = p.newTitle || orig.title;
        const rawBody = p.newDescription !== undefined
          ? p.newDescription
          : orig.desc.split(Config.DEFAULTS.META_DELIMITER)[0];
        const bodyText = rawBody.split(Config.DEFAULTS.META_DELIMITER)[0].trim();

        const looksRest = /^\s*(?:\uD83D[\uDFE6\uDFE9\uDFE7\uDFE5]|\u2B1C)?\s*(?:W\d+[^:]*:\s*)?(?:Full\s*)?Rest(?:\s*Day)?\b/i.test(newTitle)
          || /\bRest\s*Day\b/i.test(newTitle)
          || (p.newTargetMin === 0 && !p.newTargetKm && !orig.meta.hasGym);

        let updatedMeta;
        if (looksRest) {
          updatedMeta = Object.assign({}, orig.meta, {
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
          const tagMeta = (typeof calEv.getTag === 'function') ? calEv.getTag('coach_meta') : null;
          const baseMeta = p.newDescription !== undefined
            ? Coach.extractMeta(newTitle, bodyText, tagMeta)
            : Object.assign({}, orig.meta, { sport: Coach.detectSport(newTitle + ' ' + bodyText) });
          const nextIntensity = p.newIntensity || baseMeta.intensity;
          const nextTier = nextIntensity === 'HARD' ? 'KEY' : (baseMeta.isRest ? 'RECOVERY' : 'SUPPORT');
          updatedMeta = Object.assign({}, baseMeta, {
            isRest: false,
            locked: orig.meta.locked,
            managed: orig.meta.managed,
            intensity: nextIntensity,
            tier: nextTier,
            targetKm: p.newTargetKm !== undefined ? p.newTargetKm : baseMeta.targetKm,
            targetMin: p.newTargetMin !== undefined ? p.newTargetMin : baseMeta.targetMin
          });
        }

        if (p.newTitle) calEv.setTitle(newTitle);
        calEv.setDescription(bodyText);
        if (typeof calEv.setTag === 'function') calEv.setTag('coach_meta', JSON.stringify(updatedMeta));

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

  function clearUnlockedFuture(cal, tz) {
    const todayStr = DateUtil.format(new Date(), tz);
    const [y, m, d] = todayStr.split('-').map(Number);
    const start = new Date(y, m - 1, d, 0, 0, 0);
    const endStr = DateUtil.shift(todayStr, 90);
    const [ey, em, ed] = endStr.split('-').map(Number);
    const end = new Date(ey, em - 1, ed, 0, 0, 0);

    let removed = 0;
    Coach.parseEvents(cal.getEvents(start, end), tz).forEach(ev => {
      const isAppManaged = (!!ev.meta && !!ev.meta.managed) || !!ev.hasTagMeta || ev.desc.includes(Config.DEFAULTS.META_DELIMITER);
      if ((!ev.meta || !ev.meta.locked) && isAppManaged) {
        const calEv = cal.getEventById(ev.id);
        if (calEv && !(calEv.isRecurringEvent && calEv.isRecurringEvent())) {
          calEv.deleteEvent();
          removed++;
        }
      }
    });
    return removed;
  }

  function sendDigest(dateStr, reasons, note, logs, acwr) {
    const email = Session.getEffectiveUser().getEmail() || Session.getActiveUser().getEmail();
    if (!email) {
      Logger.log('Digest email skipped: no user email available in trigger context.');
      return;
    }
    MailApp.sendEmail(email, `[AI Coach] Plan Updated (${dateStr})`, [
      `Triggers: ${reasons.join(' | ')}`,
      `Load: Eval=${acwr.evaluatedLoad} | 7d=${acwr.acute7d} | 28d Avg=${acwr.chronicWeeklyAvg} | ACWR=${acwr.acwr}`,
      `\nCoach Note:\n${note}`, `\nUpdates:\n- ${logs.join('\n- ')}`
    ].join('\n'));
  }

  return { writeGeneratedDays, applyPatches, clearUnlockedFuture, sendDigest };
})();
