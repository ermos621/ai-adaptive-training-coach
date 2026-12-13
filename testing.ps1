$ErrorActionPreference = 'Stop'

$RootDir = 'C:\Users\ermos\Documents\app strava'
$TestsDir = Join-Path $RootDir 'tests'
$WorkflowDir = Join-Path $RootDir '.github\workflows'

New-Item -ItemType Directory -Force -Path $TestsDir | Out-Null
New-Item -ItemType Directory -Force -Path $WorkflowDir | Out-Null

$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
function Write-AsciiFile {
    param([string]$Path, [string]$Content)
    $Normalized = ($Content.TrimStart("`r", "`n") -replace "`r?`n", "`r`n") + "`r`n"
    [System.IO.File]::WriteAllText($Path, $Normalized, $Utf8NoBom)
    Write-Host "Created: $Path" -ForegroundColor Green
}

Write-AsciiFile (Join-Path $TestsDir 'run-tests.js') @'
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

function createMockEnv() {
  const propsStore = new Map();
  const cacheStore = new Map();
  const calendars = [];
  const sentEmails = [];
  const triggers = [];
  const fetchCalls = [];
  let fetchRouter = () => ({ status: 200, body: '{}' });
  let eventSeq = 1;

  function makeEvent(cal, title, start, end, opts = {}) {
    let _id = `ev_${eventSeq++}`;
    let _title = title;
    let _desc = opts.description || '';
    let _start = new Date(start.getTime());
    let _end = new Date(end.getTime());
    let _deleted = false;

    const ev = {
      getId: () => _id,
      getTitle: () => _title,
      setTitle: (t) => { _title = t; },
      getDescription: () => _desc,
      setDescription: (d) => { _desc = d; },
      getStartTime: () => new Date(_start.getTime()),
      getEndTime: () => new Date(_end.getTime()),
      setTime: (s, e) => { _start = new Date(s.getTime()); _end = new Date(e.getTime()); },
      deleteEvent: () => { _deleted = true; cal._remove(_id); },
      isRecurringEvent: () => false,
      _isDeleted: () => _deleted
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
      formatDate: (date, tz, fmt) => {
        const parts = new Intl.DateTimeFormat('en-CA', {
          timeZone: tz || 'Europe/London',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit'
        }).formatToParts(date);
        const get = (t) => parts.find(p => p.type === t).value;
        if (fmt === 'yyyy-MM-dd') return `${get('year')}-${get('month')}-${get('day')}`;
        return `${get('year')}-${get('month')}-${get('day')}`;
      }
    },
    Session: {
      getScriptTimeZone: () => 'Europe/London',
      getActiveUser: () => ({ getEmail: () => 'athlete@example.com' }),
      getEffectiveUser: () => ({ getEmail: () => 'athlete@example.com' })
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
      })
    },
    UrlFetchApp: {
      fetch: (url, opts) => {
        fetchCalls.push({ url, opts });
        const res = fetchRouter(url, opts);
        return {
          getResponseCode: () => res.status || 200,
          getContentText: () => (typeof res.body === 'string' ? res.body : JSON.stringify(res.body))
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
    fetchCalls,
    setFetchRouter: (fn) => { fetchRouter = fn; }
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
    const { sandbox, propsStore, fetchCalls, sentEmails } = env;
    propsStore.set('STRAVA_CLIENT_ID', 'cid');
    propsStore.set('STRAVA_CLIENT_SECRET', 'csec');
    propsStore.set('STRAVA_REFRESH_TOKEN', 'rtok');
    propsStore.set('GEMINI_API_KEY', 'gkey');

    const now = new Date();
    const isMorning = now.getHours() < 17;
    const tz = 'Europe/London';
    const todayStr = sandbox.Utilities.formatDate(now, tz, 'yyyy-MM-dd');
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
        return { status: 200, body: { access_token: 'acc_123' } };
      }
      if (url.includes('/athlete/activities')) {
        return {
          status: 200,
          body: [{
            id: 101, name: 'Morning Easy', sport_type: 'Run',
            moving_time: 1800, elapsed_time: 1800, distance: 5000, average_heartrate: 132
          }]
        };
      }
      throw new Error(`Unexpected external call (AI should not fire): ${url}`);
    });

    const res = vm.runInContext('runDailyCoach()', sandbox);
    assert.strictEqual(res.status, 'OK_ZERO_TOKENS');
    assert.strictEqual(fetchCalls.some(c => c.url.includes('generativelanguage')), false);
    assert.strictEqual(sentEmails.length, 0);
  });

  test('3. runDailyCoach() missed KEY session triggers Gemini patch & avoids BUG-05 loop next day', () => {
    const env = createMockEnv();
    const { sandbox, propsStore, sentEmails } = env;
    propsStore.set('STRAVA_CLIENT_ID', 'cid');
    propsStore.set('STRAVA_CLIENT_SECRET', 'csec');
    propsStore.set('STRAVA_REFRESH_TOKEN', 'rtok');
    propsStore.set('GEMINI_API_KEY', 'gkey');

    const now = new Date();
    const isMorning = now.getHours() < 17;
    const tz = 'Europe/London';
    const todayStr = sandbox.Utilities.formatDate(now, tz, 'yyyy-MM-dd');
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
      if (url.includes('strava.com/oauth/token')) return { status: 200, body: { access_token: 'acc_123' } };
      if (url.includes('/athlete/activities')) return { status: 200, body: [] };
      if (url.includes('/v1beta/models?')) {
        return {
          status: 200,
          body: {
            models: [
              { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] }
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
    assert.strictEqual(futureEv.getTitle(), 'Rest Day');
    const parsedMeta = JSON.parse(futureEv.getDescription().split('---COACH_META---')[1].trim());
    assert.strictEqual(parsedMeta.isRest, true);
    assert.strictEqual(parsedMeta.tier, 'RECOVERY');
    assert.strictEqual(parsedMeta.targetKm, 0);
  });

  test('4. Providers.fetchAllActivities() deduplicates Hevy Pro vs Strava by timestamp overlap', () => {
    const env = createMockEnv();
    const { sandbox, propsStore } = env;
    propsStore.set('STRAVA_CLIENT_ID', 'cid');
    propsStore.set('STRAVA_CLIENT_SECRET', 'csec');
    propsStore.set('STRAVA_REFRESH_TOKEN', 'rtok');
    propsStore.set('HEVY_API_KEY', 'hkey');

    env.setFetchRouter((url) => {
      if (url.includes('strava.com/oauth/token')) return { status: 200, body: { access_token: 'acc_123' } };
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
  });

  console.log(`\nALL ${passed} TEST SUITES PASSED!`);
}

runSuite();
'@

Write-AsciiFile (Join-Path $WorkflowDir 'test.yml') @'
name: Coach Test Suite

on:
  push:
    branches: [ main ]
  pull_request:
    branches: [ main ]

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '20'
      - name: Run GAS Sandbox & Integration Tests
        run: node tests/run-tests.js
'@

Write-Host "`nTesting environment created! Run: node tests/run-tests.js" -ForegroundColor Cyan