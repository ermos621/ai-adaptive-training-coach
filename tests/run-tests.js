/**
 * Node test harness for the Google Apps Script project.
 *
 * Loads every src/*.gs file into a VM sandbox with mocks for the GAS services, then
 * runs the built-in self-tests plus integration tests for the risky paths.
 * Deterministic in any host time zone (CI runs a TZ matrix).
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

// Apps Script runs JavaScript in the *script* time zone, so `new Date(y, m, d)` and
// `date.getHours()` inside production code follow `Session.getScriptTimeZone()`.
// The harness pins its own zone to the project's manifest time zone to reproduce that
// semantics, which also makes the suite independent of the developer's machine.
process.env.TZ = 'Europe/London';

function createMockEnv() {
  const propsStore = new Map();
  const cacheStore = new Map();
  const calendars = [];
  const sentEmails = [];
  const triggers = [];
  const fetchCalls = [];
  let fetchRouter = () => ({ status: 200, body: '{}' });
  let eventSeq = 1;
  let activeEmail = 'athlete@example.com';
  let effectiveEmail = 'athlete@example.com';

  function makeEvent(cal, title, start, end, opts = {}) {
    const _id = `ev_${eventSeq++}`;
    let _title = title;
    let _desc = opts.description || '';
    let _start = new Date(start.getTime());
    let _end = new Date(end.getTime());
    const _tags = new Map();

    const ev = {
      getId: () => _id,
      getTitle: () => _title,
      setTitle: (t) => { _title = t; },
      getDescription: () => _desc,
      setDescription: (d) => { _desc = d; },
      getStartTime: () => new Date(_start.getTime()),
      getEndTime: () => new Date(_end.getTime()),
      setTime: (s, e) => { _start = new Date(s.getTime()); _end = new Date(e.getTime()); },
      deleteEvent: () => { cal._remove(_id); },
      getTag: (k) => (_tags.has(k) ? _tags.get(k) : null),
      setTag: (k, v) => { _tags.set(k, String(v)); },
      isRecurringEvent: () => false
    };
    return ev;
  }

  function makeCalendar(name, id) {
    let events = [];
    const cal = {
      getId: () => id,
      getName: () => name,
      isOwnedByMe: () => true,
      getEvents: (start, end) => events.filter(e => {
        const s = e.getStartTime().getTime();
        const en = e.getEndTime().getTime();
        return s < end.getTime() && en > start.getTime();
      }),
      createEvent: (title, start, end, opts) => {
        const ev = makeEvent(cal, title, start, end, opts);
        events.push(ev);
        return ev;
      },
      getEventById: (evId) => events.find(e => e.getId() === evId) || null,
      _remove: (evId) => { events = events.filter(e => e.getId() !== evId); },
      _all: () => events
    };
    return cal;
  }

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    RegExp,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Error,
    parseInt,
    parseFloat,
    isNaN,
    encodeURIComponent,
    decodeURIComponent,
    Logger: {
      logs: [],
      log: (msg) => { sandbox.Logger.logs.push(String(msg)); }
    },
    Utilities: {
      sleep: () => {},
      getUuid: () => '00000000-0000-4000-8000-000000000000',
      formatDate: (date, tz, fmt) => {
        const parts = new Intl.DateTimeFormat('en-CA', {
          timeZone: tz || 'Europe/London',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          hourCycle: 'h23'
        }).formatToParts(date);
        const get = (t) => {
          const found = parts.find(p => p.type === t);
          return found ? found.value : '';
        };
        const ymd = `${get('year')}-${get('month')}-${get('day')}`;
        if (fmt === 'H') return get('hour');
        return ymd;
      }
    },
    Session: {
      getScriptTimeZone: () => 'Europe/London',
      getActiveUser: () => ({ getEmail: () => activeEmail }),
      getEffectiveUser: () => ({ getEmail: () => effectiveEmail })
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (propsStore.has(k) ? propsStore.get(k) : null),
        setProperty: (k, v) => { propsStore.set(k, String(v)); },
        deleteProperty: (k) => { propsStore.delete(k); }
      })
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
        put: (k, v) => { cacheStore.set(k, String(v)); },
        remove: (k) => { cacheStore.delete(k); }
      })
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => true,
        releaseLock: () => {}
      })
    },
    ScriptApp: {
      getScriptId: () => 'SCRIPT-1234567890ABC',
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: (t) => {
        const idx = triggers.indexOf(t);
        if (idx >= 0) triggers.splice(idx, 1);
      },
      newTrigger: (fn) => ({
        timeBased: () => ({
          everyDays: () => ({
            atHour: () => ({
              create: () => { triggers.push({ getHandlerFunction: () => fn }); }
            })
          })
        })
      })
    },
    CalendarApp: {
      Color: { RED: 'RED' },
      getCalendarById: (id) => calendars.find(c => c.getId() === id) || null,
      getCalendarsByName: (name) => calendars.filter(c => c.getName() === name),
      createCalendar: (name) => {
        const cal = makeCalendar(name, `cal_${calendars.length + 1}`);
        calendars.push(cal);
        return cal;
      }
    },
    MailApp: {
      sendEmail: (to, subject, body) => { sentEmails.push({ to, subject, body }); }
    },
    HtmlService: {
      createHtmlOutputFromFile: () => ({
        setTitle: function () { return this; },
        addMetaTag: function () { return this; }
      }),
      createHtmlOutput: (html) => ({
        html,
        setTitle: function () { return this; },
        addMetaTag: function () { return this; }
      })
    },
    UrlFetchApp: {
      fetch: (url, opts) => {
        fetchCalls.push({ url, opts });
        const res = fetchRouter(url, opts);
        return {
          getResponseCode: () => res.status || 200,
          getContentText: () => (typeof res.body === 'string' ? res.body : JSON.stringify(res.body)),
          getAllHeaders: () => res.headers || {}
        };
      }
    }
  };

  vm.createContext(sandbox);
  const srcDir = path.join(__dirname, '..', 'src');
  const files = fs.readdirSync(srcDir).filter(f => f.endsWith('.gs')).sort();
  files.forEach(file => {
    const code = fs.readFileSync(path.join(srcDir, file), 'utf8');
    vm.runInContext(code, sandbox, { filename: file });
  });

  return {
    sandbox,
    propsStore,
    sentEmails,
    triggers,
    fetchCalls,
    setFetchRouter: (fn) => { fetchRouter = fn; },
    setActiveEmail: (email) => { activeEmail = email; },
    setEffectiveEmail: (email) => { effectiveEmail = email; }
  };
}

function assertNoDateObjects(val, keyPath = 'root') {
  assert(!(val instanceof Date), `Date object leaked to UI at ${keyPath}`);
  if (Array.isArray(val)) {
    val.forEach((item, i) => assertNoDateObjects(item, `${keyPath}[${i}]`));
  } else if (val && typeof val === 'object') {
    Object.keys(val).forEach(k => assertNoDateObjects(val[k], `${keyPath}.${k}`));
  }
}

function freezeSandboxClock(sandbox) {
  // Pin "now" to a UTC instant that is 12:00 in Europe/London (winter).
  // 12:00 < the 17:00 cutoff, so the run evaluates "yesterday" — and because the
  // production code derives the hour via Utilities.formatDate, this is stable in
  // any host time zone (CI runs UTC and Asia/Tokyo).
  vm.runInContext(`
    (function () {
      var RealDate = Date;
      var fixedMs = RealDate.UTC(2027, 0, 5, 12, 0, 0);
      function FakeDate() {
        if (arguments.length === 0) return new RealDate(fixedMs);
        if (arguments.length === 1) return new RealDate(arguments[0]);
        if (arguments.length === 2) return new RealDate(arguments[0], arguments[1]);
        if (arguments.length === 3) return new RealDate(arguments[0], arguments[1], arguments[2]);
        if (arguments.length === 4) return new RealDate(arguments[0], arguments[1], arguments[2], arguments[3]);
        if (arguments.length === 5) return new RealDate(arguments[0], arguments[1], arguments[2], arguments[3], arguments[4]);
        if (arguments.length === 6) return new RealDate(arguments[0], arguments[1], arguments[2], arguments[3], arguments[4], arguments[5]);
        return new RealDate(arguments[0], arguments[1], arguments[2], arguments[3], arguments[4], arguments[5], arguments[6]);
      }
      FakeDate.now = function () { return fixedMs; };
      FakeDate.parse = RealDate.parse;
      FakeDate.UTC = RealDate.UTC;
      FakeDate.prototype = RealDate.prototype;
      globalThis.Date = FakeDate;
    })();
  `, sandbox);
}

function seedKeys(propsStore) {
  propsStore.set('STRAVA_CLIENT_ID', 'cid');
  propsStore.set('STRAVA_CLIENT_SECRET', 'csec');
  propsStore.set('STRAVA_REFRESH_TOKEN', 'rtok');
  propsStore.set('GEMINI_API_KEY', 'gkey');
}

function runSuite() {
  let passed = 0;
  function test(name, fn) {
    fn();
    passed++;
    console.log(`PASS  ${name}`);
  }

  test('1. Built-in 99_Tests.gs runSelfTests()', () => {
    const env = createMockEnv();
    vm.runInContext('runSelfTests()', env.sandbox);
  });

  test('2. runDailyCoach() 0-Token Gatekeeper path spends 0 AI tokens', () => {
    const env = createMockEnv();
    const { sandbox, propsStore, fetchCalls } = env;
    seedKeys(propsStore);

    freezeSandboxClock(sandbox);
    const tz = 'Europe/London';
    const todayStr = vm.runInContext(`DateUtil.format(new Date(), '${tz}')`, sandbox);
    const isMorning = vm.runInContext(`DateUtil.hourInTz(new Date(), '${tz}') < 17`, sandbox);
    assert.strictEqual(isMorning, true, 'frozen clock should be before 17:00');
    const evalDateStr = vm.runInContext(`DateUtil.shift('${todayStr}', ${isMorning ? -1 : 0})`, sandbox);
    const nextDateStr = vm.runInContext(`DateUtil.shift('${todayStr}', ${isMorning ? 0 : 1})`, sandbox);

    const cal = sandbox.CalendarApp.createCalendar('Training');
    const [ey, em, ed] = evalDateStr.split('-').map(Number);
    cal.createEvent('Easy 5km Run', new Date(ey, em - 1, ed, 7, 0, 0), new Date(ey, em - 1, ed, 7, 35, 0), {
      description: 'Target HR: <= 140 bpm'
    });
    const [ny, nm, nd] = nextDateStr.split('-').map(Number);
    cal.createEvent('Rest Day', new Date(ny, nm - 1, nd, 7, 0, 0), new Date(ny, nm - 1, nd, 8, 0, 0), {
      description: 'Recovery'
    });

    env.setFetchRouter((url) => {
      if (url.includes('strava.com/oauth/token')) {
        return { status: 200, body: { access_token: 'acc_123', expires_in: 21600 } };
      }
      if (url.includes('/athlete/activities')) {
        return {
          status: 200,
          body: [{
            id: 101, name: 'Morning Easy', sport_type: 'Run',
            start_date: `${evalDateStr}T07:00:00Z`,
            moving_time: 1800, elapsed_time: 1800, distance: 5000, average_heartrate: 132
          }]
        };
      }
      throw new Error(`Unexpected external call (AI should not fire): ${url}`);
    });

    const res = vm.runInContext('runDailyCoach()', sandbox);
    assert.strictEqual(res.status, 'OK_ZERO_TOKENS');
    assert.strictEqual(fetchCalls.some(c => c.url.includes('generativelanguage')), false);
    assert.strictEqual(env.sentEmails.length, 0);
  });

  test('3. runDailyCoach() missed KEY session triggers Gemini patch & avoids BUG-05 loop next day', () => {
    const env = createMockEnv();
    const { sandbox, propsStore, sentEmails } = env;
    seedKeys(propsStore);

    freezeSandboxClock(sandbox);
    const tz = 'Europe/London';
    const todayStr = vm.runInContext(`DateUtil.format(new Date(), '${tz}')`, sandbox);
    const isMorning = vm.runInContext(`DateUtil.hourInTz(new Date(), '${tz}') < 17`, sandbox);
    const evalDateStr = vm.runInContext(`DateUtil.shift('${todayStr}', ${isMorning ? -1 : 0})`, sandbox);
    const nextDateStr = vm.runInContext(`DateUtil.shift('${todayStr}', ${isMorning ? 0 : 1})`, sandbox);

    const cal = sandbox.CalendarApp.createCalendar('Training');
    const [ey, em, ed] = evalDateStr.split('-').map(Number);
    cal.createEvent('Tempo 8km', new Date(ey, em - 1, ed, 7, 0, 0), new Date(ey, em - 1, ed, 8, 0, 0), {
      description: 'Key threshold session'
    });
    const [ny, nm, nd] = nextDateStr.split('-').map(Number);
    const futureEv = cal.createEvent('Tempo 10km', new Date(ny, nm - 1, nd, 7, 0, 0), new Date(ny, nm - 1, nd, 8, 0, 0), {
      description: 'Key build'
    });

    env.setFetchRouter((url) => {
      if (url.includes('strava.com/oauth/token')) return { status: 200, body: { access_token: 'acc_123', expires_in: 21600 } };
      if (url.includes('/athlete/activities')) return { status: 200, body: [] };
      if (url.includes('/v1beta/models?')) {
        return {
          status: 200,
          body: {
            models: [
              { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-2.5-flash-lite', supportedGenerationMethods: ['generateContent'] }
            ]
          }
        };
      }
      if (url.includes(':generateContent')) {
        return {
          status: 200,
          body: {
            candidates: [{
              content: {
                parts: [{
                  text: JSON.stringify({
                    coachNote: 'Converting tomorrow to Rest after missed session.',
                    updatedMemory: 'Athlete missed key tempo.',
                    patches: [{
                      id: futureEv.getId(),
                      action: 'update',
                      newTitle: 'Rest Day',
                      newIntensity: 'EASY',
                      newTargetMin: 0,
                      newDescription: 'Full rest'
                    }]
                  })
                }]
              }
            }]
          }
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const res = vm.runInContext('runDailyCoach()', sandbox);
    assert.strictEqual(res.status, 'ADJUSTED');
    assert.strictEqual(sentEmails.length, 1);
    assert.ok(/v1\.10\.2 · install SCRIPT-123/.test(sentEmails[0].body), 'digest must show version + install');
    assert.ok(/Project: https:\/\/script\.google\.com\/d\/SCRIPT-1234567890ABC\/edit/.test(sentEmails[0].body), 'digest must link the install project');
    assert.strictEqual(futureEv.getTitle(), 'Rest Day');
    assert.strictEqual(futureEv.getDescription().includes('---COACH_META---'), false);
    const parsedMeta = JSON.parse(futureEv.getTag('coach_meta'));
    assert.strictEqual(parsedMeta.isRest, true);
    assert.strictEqual(parsedMeta.tier, 'RECOVERY');
    assert.strictEqual(parsedMeta.targetKm, 0);
  });

  test('4. Providers.fetchAllActivities() deduplicates Hevy Pro vs Strava by timestamp overlap', () => {
    const env = createMockEnv();
    const { sandbox, propsStore } = env;
    seedKeys(propsStore);
    propsStore.set('HEVY_API_KEY', 'hkey');

    env.setFetchRouter((url) => {
      if (url.includes('strava.com/oauth/token')) return { status: 200, body: { access_token: 'acc_123', expires_in: 21600 } };
      if (url.includes('/athlete/activities')) {
        return {
          status: 200,
          body: [
            { id: 1, name: 'Morning Run', sport_type: 'Run', start_date: '2026-11-24T06:00:00Z', moving_time: 1800, elapsed_time: 1800, distance: 5000 },
            { id: 2, name: 'Hevy Synced Lift', sport_type: 'WeightTraining', start_date: '2026-11-24T07:00:00Z', moving_time: 2400, elapsed_time: 2700, distance: 0 },
            { id: 3, name: 'Manual Evening Mobility/Lift', sport_type: 'WeightTraining', start_date: '2026-11-24T18:00:00Z', moving_time: 1800, elapsed_time: 1800, distance: 0 }
          ]
        };
      }
      if (url.includes('api.hevyapp.com')) {
        return {
          status: 200,
          body: {
            page_count: 1,
            events: [{
              type: 'updated',
              workout: {
                id: 'w1',
                title: 'Upper A',
                start_time: '2026-11-24T07:05:00Z',
                end_time: '2026-11-24T07:50:00Z',
                exercises: [{ title: 'Bench Press', sets: [{ reps: 10, weight_kg: 60, rpe: 8 }] }]
              }
            }]
          }
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const acts = vm.runInContext(
      `Providers.fetchAllActivities(new Date('2026-11-24T00:00:00Z'), new Date('2026-11-25T00:00:00Z'), { props: PropertiesService.getScriptProperties(), cfg: Config.get() })`,
      sandbox
    );
    assert.strictEqual(acts.length, 3);
    assert.strictEqual(acts.some(a => a.source === 'hevy' && a.name === 'Upper A'), true);
    assert.strictEqual(acts.some(a => a.name === 'Manual Evening Mobility/Lift'), true);
    assert.strictEqual(acts.some(a => a.name === 'Hevy Synced Lift'), false);
  });

  test('5. getDashboardState() returns JSON-safe payload with zero Date instances', () => {
    const env = createMockEnv();
    const state = vm.runInContext('getDashboardState()', env.sandbox);
    assertNoDateObjects(state);
    assert.strictEqual(typeof state.todayStr, 'string');
    assert.strictEqual(state.appVersion, '1.10.2');
    assert.ok(state.limits, 'dashboard must expose profile limits');
    assert.ok(Object.prototype.hasOwnProperty.call(state, 'lastRun'));
    assert.ok(state.zones && state.zones.hr, 'dashboard must expose HR zones');
    assert.ok(state.zones.hr.z1.min > 0 && state.zones.hr.z5.max >= 180, 'HR zones look wrong');
    assert.ok(typeof state.metrics.acwrEwma === 'number', 'dashboard must expose EWMA ACWR');
    assert.ok(state.metrics.monotony !== undefined && state.metrics.strain !== undefined, 'dashboard must expose monotony/strain');
    assert.strictEqual(typeof state.metrics.deloadRecommended, 'boolean');
    assert.strictEqual(typeof state.sportVolume7d, 'object');
    assert.ok(Array.isArray(state.trends) && state.trends.length === 28, 'dashboard must expose 28-day load series');
    assert.ok(Object.prototype.hasOwnProperty.call(state.upcoming7Days, 'length'));
  });

  test('6. clearUnlockedFuture() keeps personal events and clears only coach events', () => {
    const env = createMockEnv();
    const { sandbox } = env;
    const tz = vm.runInContext('Session.getScriptTimeZone()', sandbox);
    const todayStr = vm.runInContext(`DateUtil.format(new Date(), '${tz}')`, sandbox);
    const cal = sandbox.CalendarApp.createCalendar('Training');

    const mk = (offset, hour, title, desc) => {
      const ds = vm.runInContext(`DateUtil.shift('${todayStr}', ${offset})`, sandbox);
      const [y, m, d] = ds.split('-').map(Number);
      return cal.createEvent(title, new Date(y, m - 1, d, hour, 0, 0), new Date(y, m - 1, d, hour + 1, 0, 0), { description: desc });
    };

    const personal = mk(1, 9, 'Dentist appointment', 'Bring insurance card');
    const race = mk(3, 8, '[RACE] City Half', 'Priority A');
    race.setTag('coach_meta', JSON.stringify({ managed: true, locked: true, tier: 'KEY', intensity: 'HARD' }));
    const coach = mk(5, 7, 'Easy 6km', 'Z2 easy');
    coach.setTag('coach_meta', JSON.stringify({ managed: true, locked: false, tier: 'SUPPORT', intensity: 'EASY', sport: 'Run' }));

    const removed = vm.runInContext(`CalendarRepo.clearUnlockedFuture(cal, '${tz}')`, Object.assign(sandbox, { cal }));
    assert.strictEqual(removed, 1, `expected 1 removal, got ${removed}`);
    assert.ok(cal._all().includes(personal), 'personal event must survive');
    assert.ok(cal._all().includes(race), 'locked [RACE] must survive');
    assert.ok(!cal._all().includes(coach), 'unlocked coach event must be cleared');
  });

  test('7. runDailyCoach() records run telemetry surfaced on the dashboard', () => {
    const env = createMockEnv();
    const { sandbox, propsStore } = env;
    seedKeys(propsStore);
    freezeSandboxClock(sandbox);
    const tz = 'Europe/London';
    const todayStr = vm.runInContext(`DateUtil.format(new Date(), '${tz}')`, sandbox);
    const isMorning = vm.runInContext(`DateUtil.hourInTz(new Date(), '${tz}') < 17`, sandbox);
    const evalDateStr = vm.runInContext(`DateUtil.shift('${todayStr}', ${isMorning ? -1 : 0})`, sandbox);

    const cal = sandbox.CalendarApp.createCalendar('Training');
    const [ey, em, ed] = evalDateStr.split('-').map(Number);
    cal.createEvent('Easy 5km Run', new Date(ey, em - 1, ed, 7, 0, 0), new Date(ey, em - 1, ed, 7, 35, 0), {
      description: 'Target HR: <= 140 bpm'
    });
    const [ny, nm, nd] = todayStr.split('-').map(Number);
    cal.createEvent('Rest Day', new Date(ny, nm - 1, nd, 7, 0, 0), new Date(ny, nm - 1, nd, 8, 0, 0), { description: 'Recovery' });

    env.setFetchRouter((url) => {
      if (url.includes('strava.com/oauth/token')) return { status: 200, body: { access_token: 'acc_123', expires_in: 21600 } };
      if (url.includes('/athlete/activities')) {
        return { status: 200, body: [{ id: 1, name: 'Morning Easy', sport_type: 'Run', start_date: `${evalDateStr}T07:00:00Z`, moving_time: 1800, elapsed_time: 1800, distance: 5000, average_heartrate: 132 }] };
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const res = vm.runInContext('runDailyCoach()', sandbox);
    assert.strictEqual(res.status, 'OK_ZERO_TOKENS');
    assert.strictEqual(propsStore.get('LAST_RUN_STATUS'), 'OK_ZERO_TOKENS');
    assert.strictEqual(propsStore.get('LAST_RUN_TOKENS'), '0');
    assert.ok(propsStore.get('LAST_RUN_AT'), 'LAST_RUN_AT must be recorded');

    const state = vm.runInContext('getDashboardState()', sandbox);
    assert.ok(state.lastRun, 'dashboard must expose lastRun');
    assert.strictEqual(state.lastRun.status, 'OK_ZERO_TOKENS');
    assert.ok(propsStore.get('SPORT_VOLUME_7D'), 'per-sport weekly volume must be stored');
    const volume = JSON.parse(propsStore.get('SPORT_VOLUME_7D'));
    assert.ok(volume.Run && volume.Run.sessions === 1, 'weekly volume should count the run');
  });

  test('8. multisport: a ride does not mask a missed run (AI is engaged)', () => {
    const env = createMockEnv();
    const { sandbox, propsStore, fetchCalls } = env;
    seedKeys(propsStore);
    freezeSandboxClock(sandbox);
    const tz = 'Europe/London';
    const todayStr = vm.runInContext(`DateUtil.format(new Date(), '${tz}')`, sandbox);
    const isMorning = vm.runInContext(`DateUtil.hourInTz(new Date(), '${tz}') < 17`, sandbox);
    const evalDateStr = vm.runInContext(`DateUtil.shift('${todayStr}', ${isMorning ? -1 : 0})`, sandbox);
    const nextDateStr = vm.runInContext(`DateUtil.shift('${todayStr}', ${isMorning ? 0 : 1})`, sandbox);

    const cal = sandbox.CalendarApp.createCalendar('Training');
    const [ey, em, ed] = evalDateStr.split('-').map(Number);
    cal.createEvent('Easy 8km Run', new Date(ey, em - 1, ed, 7, 0, 0), new Date(ey, em - 1, ed, 7, 45, 0), {
      description: 'Target HR: <= 140 bpm'
    });
    const [ny, nm, nd] = nextDateStr.split('-').map(Number);
    cal.createEvent('Easy 6km Run', new Date(ny, nm - 1, nd, 7, 0, 0), new Date(ny, nm - 1, nd, 7, 40, 0), {
      description: 'Z2'
    });

    // Only a long ride was uploaded: the planned run did not happen.
    env.setFetchRouter((url) => {
      if (url.includes('strava.com/oauth/token')) return { status: 200, body: { access_token: 'acc_123', expires_in: 21600 } };
      if (url.includes('/athlete/activities')) {
        return {
          status: 200,
          body: [{
            id: 55, name: 'Big Ride', sport_type: 'Ride', start_date: `${evalDateStr}T06:00:00Z`,
            moving_time: 5400, elapsed_time: 5400, distance: 40000, average_heartrate: 135
          }]
        };
      }
      if (url.includes('/v1beta/models?')) {
        return { status: 200, body: { models: [{ name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }] } };
      }
      if (url.includes(':generateContent')) {
        return {
          status: 200,
          body: { candidates: [{ content: { parts: [{ text: JSON.stringify({ coachNote: 'Missed run noted', updatedMemory: 'ok', patches: [] }) }] } }] }
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const res = vm.runInContext('runDailyCoach()', sandbox);
    assert.strictEqual(res.status, 'ADJUSTED', 'a ride masked a missed run');
    assert.ok(fetchCalls.some(c => c.url.includes(':generateContent')), 'AI should have been consulted');
    assert.ok(res.triggers.some(t => /Missed .*Run/i.test(t)), 'trigger reasons should name the missed run, not the ride');
  });

  test('9. illness blocks HARD escalation patches', () => {
    const env = createMockEnv();
    const { sandbox, propsStore } = env;
    seedKeys(propsStore);
    freezeSandboxClock(sandbox);
    const tz = 'Europe/London';
    const todayStr = vm.runInContext(`DateUtil.format(new Date(), '${tz}')`, sandbox);
    const isMorning = vm.runInContext(`DateUtil.hourInTz(new Date(), '${tz}') < 17`, sandbox);
    const evalDateStr = vm.runInContext(`DateUtil.shift('${todayStr}', ${isMorning ? -1 : 0})`, sandbox);
    const nextDateStr = vm.runInContext(`DateUtil.shift('${todayStr}', ${isMorning ? 0 : 1})`, sandbox);

    const cal = sandbox.CalendarApp.createCalendar('Training');
    const [ey, em, ed] = evalDateStr.split('-').map(Number);
    cal.createEvent('Easy 5km Run [SICK]', new Date(ey, em - 1, ed, 7, 0, 0), new Date(ey, em - 1, ed, 7, 30, 0), {
      description: 'Target HR: <= 140 bpm'
    });
    const [ny, nm, nd] = nextDateStr.split('-').map(Number);
    const tomorrow = cal.createEvent('Easy 8km', new Date(ny, nm - 1, nd, 7, 0, 0), new Date(ny, nm - 1, nd, 8, 0, 0), {
      description: 'Easy aerobic'
    });

    env.setFetchRouter((url) => {
      if (url.includes('strava.com/oauth/token')) return { status: 200, body: { access_token: 'acc_123', expires_in: 21600 } };
      if (url.includes('/athlete/activities')) {
        return {
          status: 200,
          body: [{ id: 77, name: 'Easy 5km', sport_type: 'Run', start_date: `${evalDateStr}T07:00:00Z`, moving_time: 1800, elapsed_time: 1800, distance: 5000, average_heartrate: 132 }]
        };
      }
      if (url.includes('/v1beta/models?')) {
        return { status: 200, body: { models: [{ name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }] } };
      }
      if (url.includes(':generateContent')) {
        return {
          status: 200,
          body: {
            candidates: [{
              content: {
                parts: [{
                  text: JSON.stringify({
                    coachNote: 'Illness noted',
                    updatedMemory: 'Athlete ill',
                    patches: [{
                      id: tomorrow.getId(),
                      action: 'update',
                      newTitle: 'Threshold 8km',
                      newIntensity: 'HARD',
                      newDescription: 'Threshold intervals'
                    }]
                  })
                }]
              }
            }]
          }
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const res = vm.runInContext('runDailyCoach()', sandbox);
    assert.strictEqual(res.status, 'ADJUSTED');
    assert.ok(res.triggers.some(t => /\[SICK\]/.test(t)), 'illness should be a trigger');
    assert.strictEqual(tomorrow.getTitle(), 'Easy 8km', 'HARD patch should have been blocked during illness');
    const meta = JSON.parse(tomorrow.getTag('coach_meta') || '{}');
    assert.notStrictEqual(meta.intensity, 'HARD', 'illness block failed: event became HARD');
  });

  test('10. trainer guardrails are wired through the runtime (zones + EWMA + monotony)', () => {
    const env = createMockEnv();
    const { sandbox } = env;
    const zones = vm.runInContext('Coach.hrZones(185, 55)', sandbox);
    assert.strictEqual(zones.z1.min, 120);
    assert.strictEqual(zones.z5.max, 185);
    const power = vm.runInContext('Coach.powerZones(300)', sandbox);
    assert.strictEqual(power.z4.min, 273);
    const history = [];
    for (let i = 0; i < 28; i++) history.push({ d: vm.runInContext(`DateUtil.shift('2027-06-28', ${-i})`, sandbox), l: 120 });
    const metrics = vm.runInContext('Coach.computeACWRFromHistory(' + JSON.stringify(history) + ", '2027-06-28')", sandbox);
    assert.ok(Math.abs(metrics.acwrEwma - 1) < 0.05, 'EWMA should be ~1 on constant load');
    assert.ok(metrics.monotony >= 9.9, 'constant load should be maximally monotonous');
    assert.strictEqual(metrics.highAcwrStreakDays >= 0, true);
  });

  test('11. web app endpoints reject a non-owner caller', () => {
    const env = createMockEnv();
    const { sandbox } = env;
    env.setActiveEmail('intruder@example.com');

    assert.throws(() => vm.runInContext('getDashboardState()', sandbox), /Not authorised/);
    assert.throws(() => vm.runInContext('uiSaveApiKeys({ geminiKey: "x" })', sandbox), /Not authorised/);
    assert.throws(() => vm.runInContext('uiClearStrava()', sandbox), /Not authorised/);
    assert.throws(() => vm.runInContext('uiRunDailyCoach()', sandbox), /Not authorised/);
    assert.throws(() => vm.runInContext("uiEnhanceProfileText('goals', 'run faster')", sandbox), /Not authorised/);
    assert.throws(() => vm.runInContext('uiGetAvailableModels()', sandbox), /Not authorised/);
    assert.throws(() => vm.runInContext('uiSaveCheckin({})', sandbox), /Not authorised/);
    assert.throws(() => vm.runInContext('uiSaveWorkoutFeedback({})', sandbox), /Not authorised/);

    // Fail closed when the owner identity cannot be resolved (never trust "active exists").
    env.setActiveEmail('athlete@example.com');
    env.setEffectiveEmail('');
    assert.throws(() => vm.runInContext('getDashboardState()', sandbox), /Not authorised/);
  });

  test('12. AIRouter falls through a model-specific 400 to the next candidate', () => {
    const env = createMockEnv();
    const { sandbox, propsStore } = env;
    propsStore.set('GEMINI_API_KEY', 'gkey');

    let generateCalls = 0;
    env.setFetchRouter((url) => {
      if (url.includes('/v1beta/models?')) {
        return {
          status: 200,
          body: {
            models: [
              { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-2.5-flash-lite', supportedGenerationMethods: ['generateContent'] }
            ]
          }
        };
      }
      if (url.includes(':generateContent')) {
        generateCalls++;
        const isLite = url.includes('flash-lite');
        if (!isLite) {
          return { status: 400, body: { error: { code: 400, message: 'Invalid JSON payload received. Unknown name "responseSchema".' } } };
        }
        return {
          status: 200,
          body: { candidates: [{ content: { parts: [{ text: JSON.stringify({ coachNote: 'ok', updatedMemory: 'ok', patches: [] }) }] } }] }
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const out = vm.runInContext('AIRouter.adjustPlan({}, "gkey", Config.get(), {})', sandbox);
    assert.strictEqual(out.coachNote, 'ok');
    assert.strictEqual(generateCalls, 2, 'should try both models before succeeding');
  });

  test('13. AIRouter aborts immediately when the API key itself is rejected', () => {
    const env = createMockEnv();
    const { sandbox, propsStore } = env;
    propsStore.set('GEMINI_API_KEY', 'badkey');
    let generateCalls = 0;

    env.setFetchRouter((url) => {
      if (url.includes('/v1beta/models?')) {
        return {
          status: 200,
          body: { models: [{ name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }] }
        };
      }
      if (url.includes(':generateContent')) {
        generateCalls++;
        return { status: 401, body: { error: { code: 401, message: 'API key not valid.' } } };
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    assert.throws(() => vm.runInContext('AIRouter.adjustPlan({}, "badkey", Config.get(), {})', sandbox), /API key/i);
    assert.strictEqual(generateCalls, 1, 'must not retry other models with a rejected key');
  });

  test('14. appsscript.json is valid JSON and pins private web app access', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'appsscript.json'), 'utf8'));
    assert.strictEqual(manifest.runtimeVersion, 'V8');
    assert.strictEqual(manifest.webapp.access, 'MYSELF');
    assert.strictEqual(manifest.webapp.executeAs, 'USER_DEPLOYING');
    assert.ok(manifest.oauthScopes.includes('https://www.googleapis.com/auth/calendar'));
  });

  test('15. morning/evening split is derived in the script time zone (17:00 boundary)', () => {
    const env = createMockEnv();
    const { sandbox } = env;
    // 16:30 and 17:30 UTC are 16:30 / 17:30 in London (GMT): either side of the cutoff.
    const before = vm.runInContext(`DateUtil.hourInTz(new Date(Date.UTC(2027, 0, 5, 16, 30)), 'Europe/London')`, sandbox);
    const after = vm.runInContext(`DateUtil.hourInTz(new Date(Date.UTC(2027, 0, 5, 17, 30)), 'Europe/London')`, sandbox);
    assert.strictEqual(before, 16);
    assert.strictEqual(after, 17);
    assert.strictEqual(before < 17, true, '16:30 local must evaluate "yesterday"');
    assert.strictEqual(after < 17, false, '17:30 local must evaluate "today"');
  });

  test('16. listAvailableModels() returns every generateContent model, free first, including paid tiers', () => {
    const env = createMockEnv();
    const { sandbox, propsStore } = env;
    seedKeys(propsStore);
    const models = [
      { name: 'models/gemini-3.5-pro', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-4-hydrogen', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-flash-latest', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-flash-lite-latest', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] }
    ];
    env.setFetchRouter((url) => {
      if (url.includes('/v1beta/models?')) return { status: 200, body: { models } };
      throw new Error(`Unexpected URL: ${url}`);
    });

    const ids = vm.runInContext("AIRouter.listAvailableModels('gkey', { refresh: true })", sandbox);
    assert.ok(ids.includes('gemini-3.5-pro'), 'paid pro model missing');
    assert.ok(ids.includes('gemini-4-hydrogen'), 'premium model missing');
    assert.ok(ids.includes('gemini-flash-latest'), 'free flash model missing');
    assert.strictEqual(ids.includes('text-embedding-004'), false, 'embedding-only model should be excluded');
    assert.strictEqual(ids[0], 'gemini-flash-latest', 'free Flash should be listed first');
    const autoCandidates = vm.runInContext("AIRouter.resolveCandidateModels('gkey', { llmModel: 'auto', autoModelFallback: true })", sandbox);
    assert.strictEqual(autoCandidates[0], 'gemini-4-hydrogen', 'Auto should use the newest premium model when paid access is detected');
    assert.ok(autoCandidates.includes('gemini-flash-latest'));

    const api = vm.runInContext('uiGetAvailableModels(true)', sandbox);
    assert.ok(Array.isArray(api.models) && api.models.includes('gemini-3.5-pro'), 'endpoint should return fetched models');
    assert.strictEqual(api.plan, 'paid', 'plan detection should be paid when premium models are present');
    assert.strictEqual(api.autoModel, 'gemini-4-hydrogen');

    // Free-only key: Auto stays on Flash and the detected tier is free.
    const freeEnv = createMockEnv();
    seedKeys(freeEnv.propsStore);
    freeEnv.setFetchRouter((url) => {
      if (url.includes('/v1beta/models?')) {
        return { status: 200, body: { models: [
          { name: 'models/gemini-flash-latest', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-flash-lite-latest', supportedGenerationMethods: ['generateContent'] }
        ] } };
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    const freeApi = vm.runInContext('uiGetAvailableModels(true)', freeEnv.sandbox);
    assert.strictEqual(freeApi.plan, 'free');
    assert.strictEqual(freeApi.autoModel, 'gemini-flash-latest');
    const freeAuto = vm.runInContext("AIRouter.resolveCandidateModels('gkey', { llmModel: 'auto', autoModelFallback: true })", freeEnv.sandbox);
    assert.strictEqual(freeAuto[0], 'gemini-flash-latest');
  });

  test('17. uiEnhanceProfileText() rewrites notes with the selected model and validates input', () => {
    const env = createMockEnv();
    const { sandbox, propsStore, fetchCalls } = env;
    seedKeys(propsStore);
    propsStore.set('LLM_MODEL', 'gemini-3.5-pro');
    env.setFetchRouter((url) => {
      if (url.includes('/v1beta/models?')) {
        return { status: 200, body: { models: [{ name: 'models/gemini-flash-latest', supportedGenerationMethods: ['generateContent'] }] } };
      }
      if (url.includes(':generateContent')) {
        return {
          status: 200,
          body: { candidates: [{ content: { parts: [{ text: JSON.stringify({ enhanced: 'Build half-marathon fitness with three runs and two strength sessions each week; finish under 1:50 while staying injury-free.' }) }] } }] }
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const enhanced = vm.runInContext("uiEnhanceProfileText('goals', 'run a half marathon faster and get stronger')", sandbox);
    assert.ok(/half-marathon/.test(enhanced), 'enhanced text not returned');
    assert.ok(fetchCalls.some(c => c.url.includes('gemini-3.5-pro:generateContent')), 'selected model was not used');

    const schedule = vm.runInContext("uiEnhanceProfileText('schedule', 'Mon Wed Fri mornings, long run Sunday')", sandbox);
    assert.ok(/half-marathon/.test(schedule), 'schedule enhancement not returned');

    assert.throws(() => vm.runInContext("uiEnhanceProfileText('bogus', 'some notes')", sandbox), /Unknown profile field/);
    assert.throws(() => vm.runInContext("uiEnhanceProfileText('goals', 'hi')", sandbox), /Write a few words/);
  });

  test('18. Strava OAuth requires the matching state and stores only the refresh token', () => {
    const env = createMockEnv();
    const { sandbox, propsStore } = env;
    seedKeys(propsStore);
    let tokenCalls = 0;
    env.setFetchRouter((url) => {
      if (url.includes('strava.com/oauth/token')) {
        tokenCalls++;
        return { status: 200, body: { access_token: 'a1', refresh_token: 'rotated-rtok', scope: 'activity:read_all' } };
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const authUrl = vm.runInContext('getStravaAuthUrl()', sandbox);
    const state = authUrl.match(/[?&]state=([^&]+)/)[1];
    assert.throws(() => vm.runInContext("exchangeStravaCode('abc', 'wrong-state')", sandbox), /state/i);
    assert.throws(() => vm.runInContext("exchangeStravaCode('abc', '')", sandbox), /state/i);
    assert.throws(() => vm.runInContext("uiConnectStrava('http://localhost/exchange_token?code=abc')", sandbox), /full redirected|state/i);
    assert.strictEqual(tokenCalls, 0, 'no token exchange may happen without the matching state');

    vm.runInContext(`uiConnectStrava('http://localhost/exchange_token?state=${state}&code=abc')`, sandbox);
    assert.strictEqual(tokenCalls, 1);
    assert.strictEqual(propsStore.get('STRAVA_REFRESH_TOKEN'), 'rotated-rtok');
    assert.strictEqual(propsStore.has('STRAVA_OAUTH_STATE'), false, 'state must be consumed after use');
  });

  test('19. model ids are validated/safe and model cache is cleared when the Gemini key changes', () => {
    const env = createMockEnv();
    const { sandbox, propsStore, fetchCalls } = env;
    seedKeys(propsStore);
    env.setFetchRouter((url) => {
      if (url.includes('/v1beta/models?')) {
        return { status: 200, body: { models: [{ name: 'models/gemini-3.5-pro', supportedGenerationMethods: ['generateContent'] }] } };
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    vm.runInContext("AIRouter.listAvailableModels('gkey', { refresh: true })", sandbox);
    const afterFirst = fetchCalls.length;
    vm.runInContext("AIRouter.listAvailableModels('gkey', {})", sandbox);
    assert.strictEqual(fetchCalls.length, afterFirst, 'second call should hit the cache');

    assert.throws(() => vm.runInContext(
      "uiSaveProfile({ calendarName: 'Training', goals: 'x', schedulePrefs: 'y', maxHR: 185, restingHR: 55, ftpWatts: 0, llmModel: '../../evil' })",
      sandbox
    ), /AI model id is invalid/);
    vm.runInContext(
      "uiSaveProfile({ calendarName: 'Training', goals: 'x', schedulePrefs: 'y', maxHR: 185, restingHR: 55, ftpWatts: 0, llmModel: 'gemini-3.5-pro' })",
      sandbox
    );
    assert.strictEqual(propsStore.get('LLM_MODEL'), 'gemini-3.5-pro');

    vm.runInContext("uiSaveApiKeys({ geminiKey: 'AIzaSyA12345678901234567890' })", sandbox);
    vm.runInContext("AIRouter.listAvailableModels('gkey', {})", sandbox);
    assert.ok(fetchCalls.length > afterFirst, 'saving a new Gemini key must invalidate the model cache');
  });

  test('20. uiGetRecentActivities() returns last-7-days Strava activities with stats', () => {
    const env = createMockEnv();
    const { sandbox, propsStore } = env;
    seedKeys(propsStore);
    const yesterday = new Date(Date.now() - 86400000).toISOString();
    env.setFetchRouter((url) => {
      if (url.includes('strava.com/oauth/token')) {
        return { status: 200, body: { access_token: 'acc_123', expires_in: 21600 } };
      }
      if (url.includes('/athlete/activities')) {
        return { status: 200, body: [
          { id: 1, name: 'Morning Easy', sport_type: 'Run', start_date: yesterday, moving_time: 1800, elapsed_time: 1800, distance: 5000, average_heartrate: 132 },
          { id: 2, name: 'Evening Ride', sport_type: 'Ride', start_date: yesterday, moving_time: 3600, elapsed_time: 3600, distance: 20000, average_heartrate: 140 }
        ] };
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const res = vm.runInContext('uiGetRecentActivities(true)', sandbox);
    assert.strictEqual(res.count, 2, 'should return both Strava activities');
    assert.strictEqual(res.activities[0].sport, 'Run');
    assert.strictEqual(res.activities[0].km, 5);
    assert.strictEqual(res.activities[0].min, 30);
    assert.strictEqual(res.activities[0].avgHR, 132);
    assert.ok(res.activities[0].load > 0, 'load should be calculated');
    assert.strictEqual(res.totals.km, 25);
    assert.ok(typeof res.fetchedAt === 'string' && res.fetchedAt.length > 0);
    assertNoDateObjects(res);

    propsStore.delete('STRAVA_REFRESH_TOKEN');
    assert.throws(() => vm.runInContext('uiGetRecentActivities(true)', sandbox), /Connect Strava/);
  });

  test('21. trainingDaysPerWeek (1-7) is saved and drives plan frequency/effort', () => {
    const env = createMockEnv();
    const { sandbox, propsStore } = env;
    seedKeys(propsStore);
    const saved = vm.runInContext(`uiSaveProfile({
      calendarName: 'Training', goals: 'Build strength and run a 10K',
      schedulePrefs: 'weekday mornings', trainingDays: '5',
      maxHR: 185, restingHR: 55, ftpWatts: 0, llmModel: 'auto'
    })`, sandbox);
    assert.ok(/saved/i.test(saved));
    assert.strictEqual(propsStore.get('TRAINING_DAYS_PER_WEEK'), '5');
    const state = vm.runInContext('getDashboardState()', sandbox);
    assert.strictEqual(state.profile.trainingDays, 5);
    assert.strictEqual(JSON.stringify(state.limits.trainingDays), JSON.stringify([1, 7]));
    assert.throws(() => vm.runInContext(`uiSaveProfile({
      calendarName: 'Training', goals: '', schedulePrefs: '',
      maxHR: 185, restingHR: 55, ftpWatts: 0, llmModel: 'auto', trainingDays: 8
    })`, sandbox), /Training days per week/);

    const planResult = vm.runInContext(`(function () {
      const mk = i => ({
        date: DateUtil.shift('2027-06-01', i), title: 'Easy run', startHour: 7,
        durationMin: 60, sport: 'Run', tier: 'SUPPORT', intensity: 'EASY',
        targetKm: 8, description: 'z2'
      });
      const days = [0, 1, 2, 3, 4, 5, 6].map(mk);
      const three = Coach.validateGeneratedPlan(days, '2027-06-01', 7, [], { phase: 'BASE_BUILD' }, { trainingDays: 3 });
      const seven = Coach.validateGeneratedPlan(days, '2027-06-01', 7, [], { phase: 'BASE_BUILD' }, { trainingDays: 7 });
      return JSON.stringify({
        threeRest: three.filter(d => d.sport === 'Rest').length,
        sevenRest: seven.filter(d => d.sport === 'Rest').length,
        sevenActive: seven.filter(d => d.sport !== 'Rest').length,
        sevenRecovery: seven.filter(d => d.tier === 'RECOVERY' && d.sport !== 'Rest').length,
        sevenRunStreak: (function () {
          let best = 0, cur = 0;
          seven.forEach(d => { if (d.sport === 'Run') { cur++; best = Math.max(best, cur); } else cur = 0; });
          return best;
        })()
      });
    })()`, sandbox);
    const plan = JSON.parse(planResult);
    assert.strictEqual(plan.threeRest, 4, '3 training days/week should leave 4 rest days');
    assert.strictEqual(plan.sevenRest, 0, '7 training days/week should not add full rest days');
    assert.strictEqual(plan.sevenActive, 7, '7 training days should stay 7 active days');
    assert.ok(plan.sevenRecovery >= 2, '7-day plan needs at least two non-running recovery days');
    assert.ok(plan.sevenRunStreak <= 3, '7-day plan must cap consecutive running days');
  });

  test('22. optional profile fields, readiness check-in and session feedback feed the coach', () => {
    const env = createMockEnv();
    const { sandbox, propsStore } = env;
    seedKeys(propsStore);
    vm.runInContext(`uiSaveProfile({
      calendarName: 'Training', goals: 'Run a fast half', schedulePrefs: 'mornings',
      trainingDays: '4', age: '42', weightKg: '72.5', heightCm: '178', sex: 'male',
      sportFocus: 'Run', maxSessionMin: '120', preferredLongDay: 'Sunday',
      preferredRestDays: ['Mon', 'Fri'], equipment: ['Gym', 'Treadmill', 'BadValue'],
      injuryNotes: 'left calf tightness', maxHR: 185, restingHR: 55, ftpWatts: 0,
      llmModel: 'auto'
    })`, sandbox);
    assert.strictEqual(propsStore.get('ATHLETE_AGE'), '42');
    assert.strictEqual(propsStore.get('ATHLETE_WEIGHT_KG'), '72.5');
    assert.strictEqual(propsStore.get('SPORT_FOCUS'), 'Run');
    assert.strictEqual(propsStore.get('PREFERRED_LONG_DAY'), 'Sunday');
    assert.strictEqual(propsStore.get('MAX_SESSION_MIN'), '120');
    assert.strictEqual(JSON.parse(propsStore.get('PREFERRED_REST_DAYS')).join(','), 'Mon,Fri');
    assert.strictEqual(JSON.parse(propsStore.get('EQUIPMENT')).join(','), 'Gym,Treadmill');

    const state = vm.runInContext('getDashboardState()', sandbox);
    assert.strictEqual(state.profile.age, 42);
    assert.strictEqual(state.profile.sportFocus, 'Run');
    assert.strictEqual(state.profile.preferredLongDay, 'Sunday');
    assert.strictEqual(state.profile.maxSessionMin, 120);

    const checkin = vm.runInContext(`uiSaveCheckin({
      sleepHours: '7.5', energy: '2', soreness: '4', stress: '3', pain: '3',
      restingHR: '48', sick: false, injured: false, travel: false, note: 'poor sleep'
    })`, sandbox);
    assert.strictEqual(checkin.sleepHours, 7.5);
    assert.strictEqual(checkin.energy, 2);
    const feedback = vm.runInContext(`uiSaveWorkoutFeedback({
      rpe: '8', feel: 'tired', pain: '2', missed: true, reason: 'work', note: 'late meeting'
    })`, sandbox);
    assert.strictEqual(feedback.rpe, 8);
    assert.strictEqual(feedback.missed, true);
    assert.strictEqual(feedback.reason, 'work');
    const after = vm.runInContext('getDashboardState()', sandbox);
    assert.strictEqual(after.readiness.checkin.energy, 2);
    assert.strictEqual(after.readiness.recentFeedback.length, 1);
    assert.strictEqual(after.readiness.recentFeedback[0].feel, 'tired');
    assertNoDateObjects(after);

    const sickTriggers = vm.runInContext(`Coach.evaluateGatekeeper([], [], { acwr: 1 }, new Date(), { phase: 'BUILD' }, { checkin: { sick: true } })`, sandbox);
    assert.ok(sickTriggers.some(t => /Illness flagged in daily check-in/.test(t)), 'sick check-in must trigger rest');
    const injuryTriggers = vm.runInContext(`Coach.evaluateGatekeeper([], [], { acwr: 1 }, new Date(), { phase: 'BUILD' }, { checkin: { injured: true, pain: 7 } })`, sandbox);
    assert.ok(injuryTriggers.some(t => /Injury\/pain flagged/.test(t)), 'injured check-in must trigger protection');
    assert.ok(injuryTriggers.some(t => /Pain 7\/10/.test(t)), 'high pain must trigger protection');
    assert.throws(() => vm.runInContext(`uiSaveProfile({
      calendarName: 'Training', goals: '', schedulePrefs: '', trainingDays: 4, age: '5',
      maxHR: 185, restingHR: 55, ftpWatts: 0, llmModel: 'auto'
    })`, sandbox), /Age/);
    assert.throws(() => vm.runInContext(`uiSaveCheckin({ energy: 9 })`, sandbox), /Energy/);
  });

  test('23. plan editing (lock/move/delete) protects races/personal events and export omits secrets', () => {
    const env = createMockEnv();
    const { sandbox, propsStore } = env;
    seedKeys(propsStore);
    const ids = vm.runInContext(`(function () {
      const cal = CalendarApp.createCalendar('Training');
      const make = (date, title, meta) => {
        const [y, m, d] = date.split('-').map(Number);
        const ev = cal.createEvent(title, new Date(y, m - 1, d, 7, 0), new Date(y, m - 1, d, 8, 0));
        if (meta) ev.setTag('coach_meta', JSON.stringify(meta));
        return ev.getId();
      };
      return JSON.stringify({
        editable: make('2027-01-10', 'Easy Run', { managed: true, locked: false, tier: 'SUPPORT', sport: 'Run', intensity: 'EASY' }),
        conflict: make('2027-01-12', 'Easy Ride', { managed: true, locked: false, tier: 'SUPPORT', sport: 'Ride', intensity: 'EASY' }),
        personal: make('2027-01-13', 'Dentist', null)
      });
    })()`, sandbox);
    const { editable, conflict, personal } = JSON.parse(ids);

    const locked = vm.runInContext(`uiSetSessionLock(${JSON.stringify(editable)}, true)`, sandbox);
    assert.strictEqual(locked.locked, true);
    assert.throws(() => vm.runInContext(`uiMoveSession(${JSON.stringify(editable)}, '2027-01-11')`, sandbox), /Unlock/);
    assert.throws(() => vm.runInContext(`uiDeleteSession(${JSON.stringify(editable)})`, sandbox), /Unlock/);
    vm.runInContext(`uiSetSessionLock(${JSON.stringify(editable)}, false)`, sandbox);

    const moved = vm.runInContext(`uiMoveSession(${JSON.stringify(editable)}, '2027-01-11')`, sandbox);
    assert.strictEqual(moved.date, '2027-01-11');
    assert.throws(() => vm.runInContext(`uiMoveSession(${JSON.stringify(editable)}, '2027-01-12')`, sandbox), /already has/);
    assert.throws(() => vm.runInContext(`uiMoveSession(${JSON.stringify(editable)}, '2026-12-01')`, sandbox), /past/);
    assert.throws(() => vm.runInContext(`uiDeleteSession(${JSON.stringify(personal)})`, sandbox), /coach-managed/);
    const deleted = vm.runInContext(`uiDeleteSession(${JSON.stringify(editable)})`, sandbox);
    assert.strictEqual(deleted.title, 'Easy Run');

    const backup = vm.runInContext('uiExportData()', sandbox);
    assert.strictEqual(backup.appVersion, '1.10.2');
    assert.ok(backup.profile && typeof backup.profile.goals === 'string');
    assert.ok(Array.isArray(backup.checkins) && Array.isArray(backup.feedback));
    assert.strictEqual(JSON.stringify(backup).includes('GEMINI_API_KEY'), false, 'backup must not include keys');
    assert.strictEqual(JSON.stringify(backup).includes('gkey'), false, 'backup must not include key values');
  });

  test('24. race execution fields (target time, race-day plan) are saved and exported', () => {
    const env = createMockEnv();
    const { sandbox } = env;
    const msg = vm.runInContext(`uiSaveRaces([{
      date: '2027-05-02', name: 'Spring Half', type: 'HalfMarathon', priority: 'A',
      goal: 'Steady build', targetTime: 'sub-1:50', racePlan: 'Even splits; gel at 35 and 70 min'
    }], false, null)`, sandbox);
    assert.ok(/Saved 1 race/.test(msg));
    const state = vm.runInContext('getDashboardState()', sandbox);
    assert.strictEqual(state.races[0].targetTime, 'sub-1:50');
    assert.strictEqual(state.races[0].racePlan, 'Even splits; gel at 35 and 70 min');
    const backup = vm.runInContext('uiExportData()', sandbox);
    assert.strictEqual(backup.races[0].targetTime, 'sub-1:50');
  });

  test('25. morning reminders are opt-in and email today\'s sessions', () => {
    const env = createMockEnv();
    const { sandbox, propsStore, sentEmails } = env;
    seedKeys(propsStore);
    vm.runInContext(`(function () {
      const now = new Date();
      const cal = CalendarApp.createCalendar('Training');
      cal.createEvent('Easy Run', new Date(now.getFullYear(), now.getMonth(), now.getDate(), 7, 0),
        new Date(now.getFullYear(), now.getMonth(), now.getDate(), 8, 0));
    })()`, sandbox);
    const on = vm.runInContext('uiSetReminders(true)', sandbox);
    assert.ok(/enabled/i.test(on));
    assert.strictEqual(propsStore.get('MORNING_REMINDER'), 'true');
    const before = sentEmails.length;
    vm.runInContext('sendMorningReminder()', sandbox);
    assert.ok(sentEmails.length > before, 'reminder email should be sent');
    assert.ok(/Today's training/i.test(sentEmails[sentEmails.length - 1].subject));
    assert.ok(/Easy Run/.test(sentEmails[sentEmails.length - 1].body));
    assert.ok(/v1\.10\.2 · install SCRIPT-123/.test(sentEmails[sentEmails.length - 1].body),
      'mails must name their version and install; got: ' + sentEmails[sentEmails.length - 1].body.split('\n')[0]);
    const diag = vm.runInContext('uiGetDiagnostics()', sandbox);
    assert.strictEqual(diag.installId, 'SCRIPT-1234567890ABC');
    vm.runInContext('uiSetReminders(false)', sandbox);
    assert.strictEqual(propsStore.get('MORNING_REMINDER'), 'false');
    const count = sentEmails.length;
    vm.runInContext('sendMorningReminder()', sandbox);
    assert.strictEqual(sentEmails.length, count, 'disabled reminder must not send');
  });

  test('26. data sources save and CSV-imported activities merge as fallback', () => {
    const env = createMockEnv();
    const { sandbox, propsStore } = env;
    seedKeys(propsStore);
    vm.runInContext("uiSaveSources(['Strava', 'Garmin', 'Apple Health', 'Nope'])", sandbox);
    assert.strictEqual(JSON.parse(propsStore.get('DATA_SOURCES')).join(','), 'Strava,Garmin,Apple Health');
    const today = vm.runInContext(`DateUtil.format(new Date(), Session.getScriptTimeZone())`, sandbox);
    const msg = vm.runInContext(`uiImportActivities([{
      date: '${today}', sport: 'Run', name: 'Imported Run', min: 35, km: 6.2, avgHR: 141
    }], 'Garmin')`, sandbox);
    assert.ok(/Imported 1 Garmin/.test(msg));
    const stored = JSON.parse(propsStore.get('IMPORTED_ACTIVITIES'));
    assert.strictEqual(stored.length, 1);
    assert.strictEqual(stored[0].source, 'Garmin');
    propsStore.delete('STRAVA_REFRESH_TOKEN');
    const acts = vm.runInContext(`(function () {
      const now = new Date();
      return Providers.fetchAllActivities(new Date(now.getTime() - 86400000), new Date(now.getTime() + 86400000),
        { props: PropertiesService.getScriptProperties(), cfg: Config.get() })
        .filter(a => a.source === 'imported');
    })()`, sandbox);
    assert.strictEqual(acts.length, 1);
    assert.strictEqual(acts[0].importedSource, 'Garmin');
    assert.strictEqual(acts[0].km, 6.2);
    assert.ok(acts[0].load > 0, 'imported activity load should be calculated');
    const state = vm.runInContext('getDashboardState()', sandbox);
    assert.strictEqual(state.profile.dataSources.length, 3);
    assert.strictEqual(state.profile.dataSources[1], 'Garmin');
  });

  test('27. long session descriptions are preserved and previewed cleanly', () => {
    const env = createMockEnv();
    const { sandbox } = env;
    vm.runInContext(`(function () {
      const cal = CalendarApp.createCalendar('Training');
      const now = new Date();
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 7, 0);
      const desc = 'Warm-up: 10 min easy. Main Set: ' +
        Array(60).fill('steady aerobic running').join(' ') + ' Cooldown: 5 min.';
      const ev = cal.createEvent('Long Session', start, new Date(start.getTime() + 3600000));
      ev.setDescription(desc);
    })()`, sandbox);
    const state = vm.runInContext('getDashboardState()', sandbox);
    const ev = state.upcoming7Days[0];
    assert.strictEqual(ev.truncated, true);
    assert.ok(ev.description.length > 300, 'full description should be returned');
    assert.ok(/Cooldown: 5 min\./.test(ev.description));
    assert.ok(/…$/.test(ev.preview), 'preview should end with an ellipsis');
    assert.ok(ev.preview.length <= 262, 'preview should be bounded');
    assert.ok(ev.preview.startsWith('Warm-up: 10 min easy.'), 'preview should keep the start');
    assert.ok(['steady', 'aerobic', 'running'].includes(ev.preview.replace(/…$/, '').trim().split(/\s+/).pop()), 'preview must end on a whole word');
    assertNoDateObjects(state);
  });

  test('28. CSV-only users can check recent activities and export imports', () => {
    const env = createMockEnv();
    const { sandbox } = env;
    const today = vm.runInContext(`DateUtil.format(new Date(), Session.getScriptTimeZone())`, sandbox);
    vm.runInContext(`uiImportActivities([{
      date: '${today}', sport: 'Run', name: 'Imported Run', min: 30, km: 5, avgHR: 140
    }], 'Apple Health')`, sandbox);
    const data = vm.runInContext('uiGetRecentActivities(true)', sandbox);
    assert.strictEqual(data.count, 1);
    assert.strictEqual(data.activities[0].source, 'Apple Health');
    const backup = vm.runInContext('uiExportData()', sandbox);
    assert.ok(Array.isArray(backup.importedActivities) && backup.importedActivities.length === 1);
  });

  test('29. imported rows fill only gaps and keep at most 40', () => {
    const env = createMockEnv();
    const { sandbox, propsStore } = env;
    seedKeys(propsStore);
    const iso = new Date().toISOString();
    env.setFetchRouter((url) => {
      if (url.includes('strava.com/oauth/token')) return { status: 200, body: { access_token: 'acc_123', expires_in: 21600 } };
      if (url.includes('/athlete/activities')) {
        return { status: 200, body: [{ id: 1, name: 'Strava Run', sport_type: 'Run', start_date: iso, moving_time: 1800, elapsed_time: 1800, distance: 5000 }] };
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    const today = vm.runInContext(`DateUtil.format(new Date(), Session.getScriptTimeZone())`, sandbox);
    vm.runInContext(`uiImportActivities([
      { date: '${today}', sport: 'Run', name: 'Imported Run', min: 30, km: 5 },
      { date: '${today}', sport: 'Ride', name: 'Imported Ride', min: 60, km: 20 }
    ], 'Garmin')`, sandbox);
    const acts = vm.runInContext(`(function () {
      const now = new Date();
      return Providers.fetchAllActivities(new Date(now.getTime() - 86400000), new Date(now.getTime() + 86400000),
        { props: PropertiesService.getScriptProperties(), cfg: Config.get() })
        .map(a => ({ source: a.source, importedSource: a.importedSource || '', name: a.name }));
    })()`, sandbox);
    assert.ok(acts.some(a => a.name === 'Strava Run'));
    assert.ok(acts.some(a => a.name === 'Imported Ride'), 'uncovered Ride import should be included');
    assert.strictEqual(acts.some(a => a.name === 'Imported Run'), false, 'covered Run import should be dropped');

    const many = [];
    for (let i = 1; i <= 45; i++) many.push({ date: today, sport: 'Swim', name: 'Swim ' + i, min: i, km: 1, avgHR: 130 });
    vm.runInContext(`uiImportActivities(${JSON.stringify(many)}, 'COROS')`, sandbox);
    const stored = JSON.parse(propsStore.get('IMPORTED_ACTIVITIES'));
    assert.strictEqual(stored.length, 40, 'imports should be capped at the most recent 40 rows');
  });

  test('30. Repair nightly schedule removes duplicate coach triggers', () => {
    const env = createMockEnv();
    const { sandbox, propsStore, triggers } = env;
    seedKeys(propsStore);
    triggers.push(
      { getHandlerFunction: () => 'runDailyCoach' },
      { getHandlerFunction: () => 'runDailyCoach' },
      { getHandlerFunction: () => 'sendMorningReminder' }
    );
    propsStore.set('MORNING_REMINDER', 'true');
    const msg = vm.runInContext('uiRepairSchedule()', sandbox);
    assert.ok(/removed 2 nightly and 1 reminder/.test(msg), msg);
    assert.strictEqual(triggers.filter(t => t.getHandlerFunction() === 'runDailyCoach').length, 1);
    assert.strictEqual(triggers.filter(t => t.getHandlerFunction() === 'sendMorningReminder').length, 1);
    propsStore.set('MORNING_REMINDER', 'false');
    vm.runInContext('uiRepairSchedule()', sandbox);
    assert.strictEqual(triggers.filter(t => t.getHandlerFunction() === 'runDailyCoach').length, 1);
    assert.strictEqual(triggers.filter(t => t.getHandlerFunction() === 'sendMorningReminder').length, 0);
  });

  console.log(`\nALL ${passed} TEST SUITES PASSED!`);
}

runSuite();
