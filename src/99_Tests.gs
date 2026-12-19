/**
 * 99_Tests.gs — built-in self-tests. Run from the editor (runSelfTests) or from the
 * web app ("Run Self-Tests"). The Node harness (tests/run-tests.js) exercises these too.
 */

function runSelfTests() {
  const assert = (cond, msg) => { if (!cond) throw new Error('TEST FAILED: ' + msg); };
  const tz = Session.getScriptTimeZone();
  const mockEv = (title, desc) => {
    const s = new Date(2027, 10, 19, 7, 0, 0);
    return {
      getId: () => 'e1', getTitle: () => title, getDescription: () => desc,
      getStartTime: () => s, getEndTime: () => new Date(s.getTime() + 3600000)
    };
  };

  // Fake calendar used by the calendar-repo tests.
  function makeCalendar(name) {
    let seq = 1;
    const events = [];
    const make = (title, start, end, opts) => {
      let id = 'ev_' + (seq++);
      let _title = title;
      let _desc = (opts && opts.description) || '';
      let _start = new Date(start.getTime());
      let _end = new Date(end.getTime());
      const tags = {};
      const ev = {
        getId: () => id,
        getTitle: () => _title,
        setTitle: t => { _title = t; },
        getDescription: () => _desc,
        setDescription: d => { _desc = d; },
        getStartTime: () => new Date(_start.getTime()),
        getEndTime: () => new Date(_end.getTime()),
        setTime: (s, e) => { _start = new Date(s.getTime()); _end = new Date(e.getTime()); },
        deleteEvent: () => { const i = events.indexOf(ev); if (i >= 0) events.splice(i, 1); },
        getTag: k => (tags[k] === undefined ? null : tags[k]),
        setTag: (k, v) => { tags[k] = String(v); },
        isRecurringEvent: () => false
      };
      return ev;
    };
    return {
      getName: () => name,
      getEvents: (start, end) => events.filter(e => e.getStartTime() < end && e.getEndTime() > start),
      createEvent: (title, start, end, opts) => {
        const ev = make(title, start, end, opts);
        events.push(ev);
        return ev;
      },
      getEventById: id => events.filter(e => e.getId() === id)[0] || null,
      _all: () => events
    };
  }

  const dayStr = offset => DateUtil.shift(DateUtil.format(new Date(), tz), offset);
  const atHour = (offset, hour) => {
    const [y, m, d] = dayStr(offset).split('-').map(Number);
    return new Date(y, m - 1, d, hour, 0, 0);
  };

  // 1. Year rollover & Leap Year date math
  assert(DateUtil.shift('2026-12-31', 1) === '2027-01-01', 'New Year rollover failed');
  assert(DateUtil.shift('2028-02-28', 1) === '2028-02-29', 'Leap year 2028 failed');
  assert(DateUtil.shift('2028-02-29', 1) === '2028-03-01', 'Leap day -> March failed');
  assert(DateUtil.diffDays('2027-01-01', '2027-01-11') === 10, 'diffDays failed');
  // 19 Nov 2027 is GMT, so 13:00 UTC is 13:00 in Europe/London.
  assert(DateUtil.hourInTz(new Date(Date.UTC(2027, 10, 19, 13, 0, 0)), 'Europe/London') === 13, 'hourInTz failed');

  // 2. Hybrid Event Parser & [LOCKED] (no personal GF Run artifact: BUG-20)
  const sampleTitle = '\uD83D\uDFE6 W6 HM Build: [LOCKED] Slow Jog & Upper B Gym';
  const sampleDesc = '\u2022 05:00 AM: 4.5km Slow Jog\n - Target Pace: 6:40\u20137:10/km\n - Target HR: \u2264 130 bpm strictly\n\u2022 07:00 AM: Upper B Gym (<45 min)\n\u2022 PM: Rest & Legs Recharge';
  const ev = Coach.parseEvents([mockEv(sampleTitle, sampleDesc)], 'UTC')[0];
  assert(ev.meta.isRest === false, 'Hybrid day misclassified as Rest');
  assert(ev.meta.targetKm === 4.5 && ev.meta.targetMaxHR === 130, 'Run km/HR parse failed');
  assert(ev.meta.hasGym === true && ev.meta.gymMin === 45, 'Gym parse failed');
  assert(ev.meta.locked === true, '[LOCKED] parse failed');
  assert(Coach.parseEvents([mockEv('GF Run 5km', '')], 'UTC')[0].meta.locked === false, 'Personal GF Run artifact still locked');

  // 3. BUG-02 & BUG-10: Metres parsing & Sport detection word boundaries
  const swimMeta = Coach.parseEvents([mockEv('Swim 1500m', '')], 'UTC')[0].meta;
  assert(swimMeta.targetKm === 1.5 && swimMeta.targetMin !== 500, 'BUG-02a Swim 1500m misparsed');
  const intMeta = Coach.parseEvents([mockEv('Intervals 5x1000m', 'Hard session')], 'UTC')[0].meta;
  assert(intMeta.isRest === false && intMeta.targetKm === 5, 'BUG-02b Intervals 5x1000m misclassified as Rest');
  assert(Coach.detectSport('Easy Run Save energy for tomorrow') === 'Run', 'BUG-10 detectSport failed');
  const rowMeta = Coach.parseEvents([mockEv('Easy Run 5km', 'Save energy for tomorrow')], 'UTC')[0].meta;
  assert(rowMeta.sport === 'Run', 'BUG-10 "energy/tomorrow" misclassified as Rowing');

  // 4. BUG-03, BUG-04, BUG-15: Guardrails
  const upcoming = [
    { id: '1', date: '2028-05-01', title: 'Hard Tempo', meta: { intensity: 'HARD', locked: false } },
    { id: '2', date: '2028-05-03', title: 'Easy Run', meta: { intensity: 'EASY', locked: false } },
    { id: '3', date: '2028-05-05', title: 'Heavy Lower', meta: { intensity: 'HARD', locked: false } }
  ];
  const badPatches = [
    { id: '3', action: 'update', newDate: '2028-05-02' },
    { id: '3', action: 'update', newDate: '2028-05-03' }
  ];
  assert(Coach.validatePatches(badPatches, upcoming).length === 0, 'Guardrails failed to block unsafe move');

  const raceLockCheck = Coach.validatePatches([
    { id: 'R', action: 'delete' },
    { id: 'E', action: 'update', newDate: '2027-05-03', newIntensity: 'HARD' }
  ], [
    { id: 'R', date: '2027-05-03', title: '[RACE] Half', meta: { intensity: 'HARD', locked: true } },
    { id: 'E', date: '2027-05-05', title: 'Easy', meta: { intensity: 'EASY', locked: false } }
  ], '2027-05-01', '2027-05-08');
  assert(raceLockCheck.length === 0, 'BUG-03 rejected delete freed locked race date');

  const inPlaceHard = Coach.validatePatches([
    { id: 'a', action: 'update', newIntensity: 'HARD' },
    { id: 'b', action: 'update', newIntensity: 'HARD' }
  ], [
    { id: 'a', date: '2027-05-01', title: 'Easy A', meta: { intensity: 'EASY', locked: false } },
    { id: 'b', date: '2027-05-02', title: 'Easy B', meta: { intensity: 'EASY', locked: false } }
  ], '2027-05-01', '2027-05-08');
  assert(inPlaceHard.length === 1, 'BUG-04 in-place consecutive HARD escalation not blocked');

  const pastMove = Coach.validatePatches(
    [{ id: 'a', action: 'update', newDate: '2020-01-01' }],
    [{ id: 'a', date: '2027-05-05', title: 'Run', meta: { intensity: 'EASY', locked: false } }],
    '2027-05-01', '2027-05-08'
  );
  assert(pastMove.length === 0, 'BUG-15 out-of-window date move not blocked');

  // 5. BUG-05: applyPatches syncs isRest/tier/targetKm when converting to Rest
  let capturedDesc = '';
  let capturedTag = null;
  const fakeCal = {
    getEventById: () => ({
      setTitle: () => {},
      setDescription: d => { capturedDesc = d; },
      setTag: (k, v) => { capturedTag = v; },
      setTime: () => {},
      deleteEvent: () => {},
      isRecurringEvent: () => false
    })
  };
  const origTempo = {
    id: 'a', date: '2027-05-05', title: 'Tempo 8km', desc: '',
    startTime: new Date(2027, 4, 5, 7), endTime: new Date(2027, 4, 5, 8),
    meta: { isRest: false, tier: 'KEY', sport: 'Run', targetKm: 8, targetMin: 40, intensity: 'HARD', locked: false, hasGym: false, gymMin: 0 }
  };
  CalendarRepo.applyPatches(fakeCal, [{
    id: 'a', action: 'update', newTitle: 'Rest Day', newIntensity: 'EASY', newTargetMin: 0, newDescription: 'Full rest'
  }], [origTempo]);
  assert(capturedDesc.indexOf(Config.DEFAULTS.META_DELIMITER) === -1, 'BUG-05 meta should live in tag, not description');
  const syncedMeta = JSON.parse(capturedTag);
  assert(syncedMeta.isRest === true && syncedMeta.tier === 'RECOVERY' && syncedMeta.targetKm === 0, 'BUG-05 meta desync on Rest conversion');

  // 6. BUG-06: Generated plan validator prevents back-to-back HARD & out-of-window days
  const sanePlan = Coach.validateGeneratedPlan([
    { date: '2027-05-01', sport: 'Run', intensity: 'HARD', tier: 'KEY', targetKm: 10 },
    { date: '2027-05-02', sport: 'Run', intensity: 'HARD', tier: 'KEY', targetKm: 12 },
    { date: '2027-05-20', sport: 'Run', intensity: 'EASY', tier: 'SUPPORT', targetKm: 5 }
  ], '2027-05-01', 7, []);
  assert(sanePlan.length === 2 && sanePlan[1].intensity === 'EASY', 'BUG-06 generated plan guardrails failed');

  // 7. BUG-09: Sparse ACWR history must not fake a load spike
  const store = { LOAD_HISTORY_28D: JSON.stringify([{ d: '2026-10-01', l: 400 }]) };
  const fakeProps = { getProperty: k => store[k] || null, setProperty: (k, v) => { store[k] = v; } };
  assert(Coach.updateAndComputeACWR(fakeProps, '2026-10-27', 400).acwr < 1.35, 'BUG-09 sparse ACWR false spike');

  // 8. BUG-12: 35-min Walk on Rest day keeps 0-Token Gatekeeper silent
  const restEv = {
    id: 'r', date: '2026-11-24', title: 'Rest', desc: '',
    meta: { isRest: true, tier: 'RECOVERY', sport: 'Rest', targetKm: 0, targetMin: 0, hasGym: false, gymMin: 0, intensity: 'EASY', locked: false }
  };
  const walkReasons = Coach.evaluateGatekeeper(
    [restEv],
    [{ name: 'Walk', type: 'Walk', min: 35, km: 2.5, load: 14 }],
    { evaluatedLoad: 14, acute7d: 300, chronicWeeklyAvg: 300, acwr: 1.0, daysTracked: 20 },
    new Date(2026, 10, 24, 22), { phase: 'BUILD' }, {}
  );
  assert(walkReasons.length === 0, 'BUG-12 light walk on Rest day triggered AI');
  const recRunEv = { id: 'rr', date: '2026-11-27', title: 'Recovery Run', desc: '', meta: { isRest: false, tier: 'RECOVERY', sport: 'Run', targetKm: 4, targetMin: 30, hasGym: false, gymMin: 0, intensity: 'EASY', locked: false } };
  assert(Coach.evaluateGatekeeper([recRunEv], [{ name: 'Shakeout', type: 'Run', min: 30, km: 4, load: 35 }], { evaluatedLoad: 35, acute7d: 300, chronicWeeklyAvg: 300, acwr: 1.0, daysTracked: 20 }, new Date(2026, 10, 27, 22), { phase: 'BUILD' }, {}).length === 0, 'Planned Recovery Run falsely triggered Rest-day rule');

  // 9. BUG-14: Hybrid day HR cap applies per matched workout, not across all runs
  const hrReasons = Coach.evaluateGatekeeper(
    [
      { id: 'r1', date: '2027-11-19', title: 'Easy Jog', desc: '', meta: { isRest: false, tier: 'SUPPORT', sport: 'Run', targetKm: 4.5, targetMin: 30, targetMaxHR: 130, hasGym: false, gymMin: 0 } },
      { id: 'r2', date: '2027-11-19', title: 'Tempo', desc: '', meta: { isRest: false, tier: 'KEY', sport: 'Run', targetKm: 10, targetMin: 50, targetMaxHR: null, hasGym: false, gymMin: 0 } }
    ],
    [
      { name: 'Morning Easy', type: 'Run', sport: 'Run', min: 30, km: 4.5, avgHR: 125 },
      { name: 'PM Tempo', type: 'Run', sport: 'Run', min: 50, km: 10, avgHR: 168 }
    ],
    { evaluatedLoad: 90, acute7d: 300, chronicWeeklyAvg: 300, acwr: 1.0, daysTracked: 20 },
    new Date('2027-11-19T12:00:00Z'), { phase: 'BUILD' }, {}
  );
  assert(hrReasons.length === 0, 'BUG-14 HR cap leaked across multiple runs');

  // 10. Hybrid Gatekeeper: detects missed KEY Lower Gym even when Run succeeded
  const keyLegEv = Object.assign({}, ev, { title: 'Run & Lower Gym', desc: 'Lower Gym', meta: Object.assign({}, ev.meta, { tier: 'KEY' }) });
  const legReasons = Coach.evaluateGatekeeper(
    [keyLegEv],
    [{ name: 'Run', type: 'Run', min: 32, km: 4.5, avgHR: 125 }],
    { evaluatedLoad: 30, acute7d: 100, chronicWeeklyAvg: 100, acwr: 1.0, daysTracked: 20 },
    new Date('2027-11-19T12:00:00Z'), { phase: 'BUILD' }, {}
  );
  assert(legReasons.some(r => /Strength/i.test(r)), 'Hybrid Gatekeeper missed skipped KEY Lower Gym');

  // 11. Free-Tier Hevy via Strava Description Parser
  const hevyStravaDesc = [
    'Upper A chest arms', '', 'Logged with hevyapp.com', '',
    'Incline Bench Press (Dumbbell)', 'Set 1: 28 kg x 12 @ 8 rpe', 'Set 2: 32 kg x 10', '',
    'Triceps Dip', 'Set 1: 13 reps', 'Set 2: 11 reps', '',
    'Lateral Raise (Dumbbell)', 'Set 1: 12 kg x 12', 'Set 2: 12 kg x 12', 'Set 3: 12 kg x 12', '',
    'Triceps Rope Pushdown', 'Set 1: 18 kg x 13', 'Set 2: 23 kg x 9', 'Set 3: 23 kg x 8', '',
    'Cross Body Hammer Curl', 'Set 1: 14 kg x 12', 'Set 2: 16 kg x 10', 'Set 3: 16 kg x 10', '',
    'Cable Crunch', 'Set 1: 23 kg x 12', 'Set 2: 27 kg x 10', 'Set 3: 27 kg x 10', '',
    'Knee Raise Parallel Bars', 'Set 1: 15 reps', 'Set 2: 15 reps', 'Set 3: 15 reps'
  ].join('\n');

  const parsedHevy = Providers.parseHevyStravaDescription(hevyStravaDesc);
  assert(parsedHevy.totalSets === 19, `Expected 19 sets, got ${parsedHevy.totalSets}`);
  assert(parsedHevy.totalReps === 221, `Expected 221 reps, got ${parsedHevy.totalReps}`);
  assert(parsedHevy.volumeKg === 3017, `Expected 3017 kg, got ${parsedHevy.volumeKg}`);
  assert(parsedHevy.avgRpe === 8, `Expected avgRpe 8, got ${parsedHevy.avgRpe}`);

  // 12. Metadata ownership: personal events must never look coach-managed (BUG-01)
  const personalCal = makeCalendar('Training');
  const personalEv = personalCal.createEvent('Dentist appointment', atHour(1, 9), atHour(1, 10), { description: 'Bring insurance card' });
  const personalParsed = Coach.parseEvents([personalEv], tz)[0];
  assert(personalParsed.hasAppMeta === false, 'BUG-01 personal event misidentified as coach-managed');
  assert(!personalParsed.meta.managed, 'BUG-01 personal event gained managed=true');

  const managedEv = personalCal.createEvent('Easy 5km', atHour(2, 7), atHour(2, 8), { description: 'Z2' });
  managedEv.setTag(Config.DEFAULTS.META_TAG_KEY, JSON.stringify({ managed: true, locked: false, tier: 'SUPPORT', intensity: 'EASY', isRest: false, sport: 'Run', targetKm: 5, targetMin: 30, hasGym: false, gymMin: 0 }));
  assert(Coach.parseEvents([managedEv], tz)[0].hasAppMeta === true, 'BUG-01 tagged event not recognised as coach-managed');

  // 13. BUG-01: clearUnlockedFuture must keep personal and locked events
  const clearCal = makeCalendar('Training');
  const keepPersonal = clearCal.createEvent('Dentist appointment', atHour(1, 9), atHour(1, 10), { description: 'Bring card' });
  const keepLocked = clearCal.createEvent('[RACE] City Half', atHour(3, 8), atHour(3, 10), { description: 'Priority A' });
  keepLocked.setTag(Config.DEFAULTS.META_TAG_KEY, JSON.stringify({ managed: true, locked: true, tier: 'KEY', intensity: 'HARD', isRest: false, sport: 'Run' }));
  const dropManaged = clearCal.createEvent('Easy 6km', atHour(5, 7), atHour(5, 8), { description: 'Z2 easy' });
  dropManaged.setTag(Config.DEFAULTS.META_TAG_KEY, JSON.stringify({ managed: true, locked: false, tier: 'SUPPORT', intensity: 'EASY', isRest: false, sport: 'Run', targetKm: 6, targetMin: 40, hasGym: false, gymMin: 0 }));

  const removedCount = CalendarRepo.clearUnlockedFuture(clearCal, tz);
  assert(removedCount === 1, `clearUnlockedFuture removed ${removedCount} events, expected 1`);
  assert(clearCal._all().indexOf(keepPersonal) !== -1, 'BUG-01 personal event was deleted by Clear Unlocked Plan');
  assert(clearCal._all().indexOf(keepLocked) !== -1, 'BUG-01 locked event was deleted by Clear Unlocked Plan');
  assert(clearCal._all().indexOf(dropManaged) === -1, 'BUG-01 unlocked coach event was not cleared');

  // 14. New events store metadata in the tag and keep descriptions clean (BUG-02)
  const writeCal = makeCalendar('Training');
  const writeRes = CalendarRepo.writeGeneratedDays(writeCal, [{
    date: dayStr(7), title: 'Tempo 8km', startHour: 7, durationMin: 55, sport: 'Run',
    tier: 'KEY', intensity: 'HARD', targetKm: 8, description: 'Warm-up then tempo'
  }]);
  assert(writeRes.created === 1, 'writeGeneratedDays did not create the event');
  const written = writeCal._all()[0];
  const writtenTag = written.getTag(Config.DEFAULTS.META_TAG_KEY);
  assert(!!writtenTag, 'BUG-02 writeGeneratedDays did not set the coach_meta tag');
  assert(JSON.parse(writtenTag).managed === true, 'BUG-02 generated event missing managed=true');
  assert(written.getDescription().indexOf(Config.DEFAULTS.META_DELIMITER) === -1, 'BUG-02 metadata leaked into the description');
  const repeat = CalendarRepo.writeGeneratedDays(writeCal, [{
    date: dayStr(7), title: 'Tempo 8km', startHour: 7, durationMin: 55, sport: 'Run',
    tier: 'KEY', intensity: 'HARD', targetKm: 8, description: 'Warm-up then tempo'
  }]);
  assert(repeat.skipped === 1 && repeat.created === 0, 'writeGeneratedDays did not skip an existing day');

  // 15. Legacy description metadata is migrated into tags
  const legacyCal = makeCalendar('Training');
  const legacyEv = legacyCal.createEvent('Easy 5km', atHour(9, 7), atHour(9, 8), {
    description: 'Z2 easy\n\n' + Config.DEFAULTS.META_DELIMITER + '\n' + JSON.stringify({ managed: true, locked: false, isRest: false, sport: 'Run' })
  });
  const legacyProps = { getProperty: () => null, setProperty: () => {}, deleteProperty: () => {} };
  const migrated = CalendarRepo.ensureMetaMigrated(legacyCal, legacyProps, tz);
  assert(migrated === 1, 'ensureMetaMigrated did not migrate the legacy event');
  assert(!!legacyEv.getTag(Config.DEFAULTS.META_TAG_KEY), 'ensureMetaMigrated did not write the tag');
  assert(legacyEv.getDescription().indexOf(Config.DEFAULTS.META_DELIMITER) === -1, 'ensureMetaMigrated left the delimiter in the description');

  // 16. Zones: Karvonen HR reserve + Coggan power
  const hz = Coach.hrZones(185, 55);
  assert(!!hz && hz.z1.min === 120 && hz.z5.max === 185, 'hrZones calculation wrong');
  assert(hz.z2.max > hz.z1.max && hz.z4.min < hz.z5.min, 'hrZones not monotonic');
  assert(Coach.hrZones(100, 95) === null, 'hrZones should reject an impossible reserve');
  const pz = Coach.powerZones(250);
  assert(!!pz && pz.z4.min === 228 && pz.z4.max === 263, 'powerZones calculation wrong');
  assert(Coach.powerZones(0) === null, 'powerZones should be null without FTP');

  // 17. Multisport comparison: a long ride must never mask a missed run
  const plannedRun = {
    id: 'p1', date: '2027-06-01', title: 'Easy 8km Run', desc: 'Target HR: <= 140 bpm',
    meta: { isRest: false, sport: 'Run', targetKm: 8, targetMin: 48, hasGym: false, gymMin: 0, tier: 'SUPPORT', intensity: 'MODERATE', isLong: false, locked: false }
  };
  const crossSport = Coach.evaluateGatekeeper(
    [plannedRun],
    [{ name: 'Big Ride', type: 'Ride', sport: 'Ride', min: 90, km: 40, avgHR: 135, load: 120 }],
    { evaluatedLoad: 120, acute7d: 300, chronicWeeklyAvg: 300, acwr: 1.0, daysTracked: 20 },
    new Date(2027, 5, 1, 22), { phase: 'BUILD' }, {}
  );
  assert(crossSport.some(r => /Missed .*Run/i.test(r)), 'multisport: a ride masked a missed run');

  // 18. Recovery weeks must not coach "missed" sessions
  const recoveryReasons = Coach.evaluateGatekeeper(
    [plannedRun], [],
    { evaluatedLoad: 0, acute7d: 150, chronicWeeklyAvg: 300, acwr: 0.5, daysTracked: 20 },
    new Date(2027, 5, 1, 22), { phase: 'POST_RACE_RECOVERY' }, {}
  );
  assert(recoveryReasons.length === 0, 'recovery week should not chase missed sessions');

  // 19. Illness is reported and blocks HARD patches
  const sickEv = Object.assign({}, plannedRun, { title: 'Easy 8km Run [SICK]' });
  const sickReasons = Coach.evaluateGatekeeper(
    [sickEv], [],
    { evaluatedLoad: 0, acute7d: 300, chronicWeeklyAvg: 300, acwr: 1.0, daysTracked: 20 },
    new Date(2027, 5, 1, 22), { phase: 'BUILD' }, {}
  );
  assert(sickReasons.some(r => /\[SICK\]/.test(r)), 'illness flag not reported');
  const blockedByIllness = Coach.validatePatches(
    [{ id: 'p1', action: 'update', newIntensity: 'HARD' }],
    [sickEv], '2027-05-30', '2027-06-08', { blockHardUntil: '2027-06-04' }
  );
  assert(blockedByIllness.length === 0, 'HARD patch was not blocked during illness');

  // 20. Plan validator: weekly progression clamped + rest days ensured
  const mkDay = (offset, over) => Object.assign({
    date: DateUtil.shift('2027-06-01', offset), title: 'Easy run', startHour: 7,
    durationMin: 60, sport: 'Run', tier: 'SUPPORT', intensity: 'EASY', targetKm: 8, description: 'z2'
  }, over || {});
  const twoWeeks = [];
  for (let i = 0; i < 7; i++) twoWeeks.push(mkDay(i, i === 6 ? { sport: 'Rest', durationMin: 30 } : {}));
  for (let i = 7; i < 14; i++) twoWeeks.push(mkDay(i, { durationMin: 120 }));
  const grown = Coach.validateGeneratedPlan(twoWeeks, '2027-06-01', 14, [], { phase: 'BASE_BUILD' });
  const w1 = grown.slice(0, 7).filter(d => d.sport !== 'Rest').reduce((s, d) => s + d.durationMin, 0);
  const w2 = grown.slice(7).filter(d => d.sport !== 'Rest').reduce((s, d) => s + d.durationMin, 0);
  assert(w2 <= w1 * 1.15 + 10, 'weekly progression above 15% was not clamped (' + w1 + ' -> ' + w2 + ')');
  assert(grown.filter(d => d.sport === 'Rest').length >= 6, 'rest days missing after validation (default 4 training days => 3 rest per week)');
  for (let i = 0; i <= grown.length - 4; i++) {
    assert(!(grown[i].sport === 'Run' && grown[i + 1].sport === 'Run' && grown[i + 2].sport === 'Run' && grown[i + 3].sport === 'Run'),
      'no more than 3 consecutive running days allowed');
  }

  // 21. 80/20: hard-heavy plans are rebalanced towards easy volume
  const hardHeavy = [];
  for (let i = 0; i < 7; i++) hardHeavy.push(mkDay(i, { intensity: 'HARD', tier: 'KEY', durationMin: 60 }));
  const balanced = Coach.validateGeneratedPlan(hardHeavy, '2027-06-01', 7, [], { phase: 'BUILD' });
  const totalMin = balanced.filter(d => d.sport !== 'Rest').reduce((s, d) => s + d.durationMin, 0);
  const hardMin = balanced.filter(d => d.intensity === 'HARD').reduce((s, d) => s + d.durationMin, 0);
  assert(totalMin > 0 && hardMin / totalMin <= 0.21, '80/20 distribution violated (' + hardMin + '/' + totalMin + ')');

  // 22. Taper: no HARD work in the last three days before a race
  const taperInput = [
    mkDay(0, { title: 'Tempo intervals', intensity: 'HARD', tier: 'KEY' }),
    mkDay(1, { title: 'Easy spin', sport: 'Ride', intensity: 'EASY' }),
    mkDay(2, { title: 'Easy shakeout', intensity: 'EASY' })
  ];
  const tapered = Coach.validateGeneratedPlan(taperInput, '2027-06-01', 7, [], {
    phase: 'TAPER', nextRace: { date: '2027-06-03', type: 'HalfMarathon', priority: 'A', daysAway: 2 }, raceWeek: true
  });
  assert(tapered.every(d => d.intensity !== 'HARD'), 'taper failed to remove HARD work near the race');

  // 23. Race window: no HARD escalation or moves onto race day
  const raceEv = {
    id: 'race', date: '2027-06-10', title: '[RACE] City Half', desc: '',
    meta: { isRest: false, sport: 'Run', targetKm: 21.1, targetMin: 90, hasGym: false, gymMin: 0, tier: 'KEY', intensity: 'HARD', locked: true, isLong: true }
  };
  const easyEv = {
    id: 'e1', date: '2027-06-09', title: 'Easy 5km', desc: '',
    meta: { isRest: false, sport: 'Run', targetKm: 5, targetMin: 30, hasGym: false, gymMin: 0, tier: 'SUPPORT', intensity: 'EASY', locked: false, isLong: false }
  };
  const raceWindowPatches = Coach.validatePatches([
    { id: 'e1', action: 'update', newIntensity: 'HARD' },
    { id: 'e1', action: 'update', newDate: '2027-06-10' }
  ], [raceEv, easyEv], '2027-06-05', '2027-06-17', {});
  assert(raceWindowPatches.length === 0, 'race-window HARD escalation or move was not blocked');

  // 24. Load-quality metrics: EWMA ratio and Foster monotony
  const flatHistory = [];
  for (let i = 0; i < 28; i++) flatHistory.push({ d: DateUtil.shift('2027-06-28', -i), l: 100 });
  const flatMetrics = Coach.computeACWRFromHistory(flatHistory, '2027-06-28');
  assert(flatMetrics.monotony >= 9.9, 'constant load should look monotonous');
  assert(Math.abs(flatMetrics.acwrEwma - 1) < 0.05, 'EWMA ACWR should be ~1 for a flat block');
  const variedHistory = [];
  for (let i = 0; i < 28; i++) variedHistory.push({ d: DateUtil.shift('2027-06-28', -i), l: i % 7 === 2 ? 240 : 60 });
  assert(Coach.computeACWRFromHistory(variedHistory, '2027-06-28').monotony < flatMetrics.monotony, 'varied load should be less monotonous');
  assert(typeof flatMetrics.deloadRecommended === 'boolean', 'deload recommendation flag missing');

  Logger.log('ALL SELF-TESTS PASSED!');
}
