/**
 * Theme, accessibility and contrast regression checks for src/Index.html.
 * Run with `node tests/check-ui-theme.js` (also wired into CI).
 */

const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'Index.html'), 'utf8');

function fail(message) {
  console.error('FAIL: ' + message);
  process.exit(1);
}

function cssVariables(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = html.match(new RegExp(escaped + '\\s*\\{([^}]*)\\}'));
  if (!match) fail(`missing CSS block ${selector}`);
  const vars = {};
  for (const part of match[1].split(';')) {
    const m = part.match(/--([\w-]+)\s*:\s*(#[0-9a-f]{6})\b/i);
    if (m) vars[m[1]] = m[2].toLowerCase();
  }
  return vars;
}

function luminance(hex) {
  const channels = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const linear = channels.map(c => c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrast(a, b) {
  const l1 = luminance(a);
  const l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

const textPairs = [
  ['text', 'bg'],
  ['text', 'surface'],
  ['muted', 'surface'],
  ['muted', 'surface-alt'],
  ['on-primary', 'primary'],
  ['link', 'surface'],
  ['ok-text', 'ok-bg'],
  ['warn-text', 'warn-bg'],
  ['danger-text', 'danger-bg'],
  ['ok-text', 'surface'],
  ['warn-text', 'surface'],
  ['danger-text', 'surface']
];
const controlPairs = [
  ['focus', 'surface'],
  ['control-border', 'surface'],
  ['primary', 'surface']
];

for (const [theme, selector] of [['light', ':root'], ['dark', ':root[data-theme="dark"]']]) {
  const vars = cssVariables(selector);
  for (const [fg, bg] of textPairs) {
    if (!vars[fg] || !vars[bg]) fail(`${theme}: missing --${fg} or --${bg}`);
    const ratio = contrast(vars[fg], vars[bg]);
    if (ratio < 4.5) fail(`${theme}: ${fg}/${bg} contrast ${ratio.toFixed(2)}:1 is below WCAG AA 4.5:1`);
  }
  for (const [fg, bg] of controlPairs) {
    const ratio = contrast(vars[fg], vars[bg]);
    if (ratio < 3) fail(`${theme}: ${fg}/${bg} control contrast ${ratio.toFixed(2)}:1 is below 3:1`);
  }
  console.log(`${theme}: text >= 4.5:1 and controls >= 3:1 (${textPairs.length + controlPairs.length} pairs checked)`);
}

const required = [
  ['light colour scheme', /:root\s*\{[^}]*color-scheme:\s*light/s],
  ['dark colour scheme', /:root\[data-theme="dark"\]\s*\{[^}]*color-scheme:\s*dark/s],
  ['system dark preference', /prefers-color-scheme:\s*dark/],
  ['theme toggle', /id="themeToggle"[^>]*onclick="toggleTheme\(\)"/],
  ['theme persistence', /localStorage\.setItem\('coachTheme'/],
  ['five-stage text-size bar', /class="size-control"[^>]*role="group"/],
  ['text-size persistence', /localStorage\.setItem\('coachTextSize'/],
  ['text-size setter', /function setTextSize\(/],
  ['pre-paint preferences', /Set preferences before painting/],
  ['48px controls', /\.btn\s*\{[^}]*min-height:\s*48px/s],
  ['52px form fields', /input, select, textarea\s*\{[^}]*min-height:\s*52px/s],
  ['24px checkboxes', /\.checkline input\[type="checkbox"\]\s*\{[^}]*width:\s*24px/s],
  ['visible keyboard focus', /:focus-visible\s*\{[^}]*outline:\s*3px/s],
  ['reduced motion', /prefers-reduced-motion:\s*reduce/],
  ['skip link', /class="skip-link" href="#main"/],
  ['dismissible toast', /id="toastClose"[^>]*aria-label="Dismiss notification"/],
  ['persistent errors', /Errors remain visible until dismissed/],
  ['semantic buttons', /<button class="btn btn-primary primary-action js-action"/],
  ['friendly workout dates', /function friendlyDate\(/],
  ['main landmark', /<main id="main">/],
  ['serif display type', /--font-serif:\s*"Cormorant Garamond"/],
  ['hero sport photograph', /class="hero-photo"[\s\S]*?pexels-photo-5733614[\s\S]*?alt="A runner on a sunlit mountain trail"/],
  ['photo referrer protection', /referrerpolicy="no-referrer"/],
  ['photo credit', /Gr&eacute;gory Costa \/ Pexels/],
  ['hero scrim for contrast', /--hero-scrim:/],
  ['goals improve button', /onclick="enhanceField\('goals'/],
  ['schedule improve button', /onclick="enhanceField\('schedule'/],
  ['improve handler', /function enhanceField\(/],
  ['model list loader', /function loadAvailableModels\(/],
  ['model status region', /id="modelsStatus"[^>]*role="status"/],
  ['dynamic model options', /function renderModelOptions\(/],
  ['access tier note', /id="planNote"/],
  ['Strava data card', /id="stravaActivities"/],
  ['Strava data loader', /function loadStravaActivities\(/],
  ['Strava data summary', /function renderStravaActivities\(/],
  ['training days selector', /id="profTrainingDays"/],
  ['training days saved', /trainingDays: document\.getElementById\('profTrainingDays'\)\.value/],
  ['daily check-in card', /Daily check-in/],
  ['check-in saver', /function saveCheckin\(/],
  ['feedback saver', /function saveFeedback\(/],
  ['optional profile card', /id="profAge"/],
  ['optional profile read', /function renderReadiness\(/],
  ['load trend chart', /id="loadChart"/],
  ['trend renderer', /function renderTrends\(/],
  ['plan move control', /function moveSession\(/],
  ['plan lock control', /function toggleSessionLock\(/],
  ['plan delete control', /function deleteSession\(/],
  ['backup download', /function downloadBackup\(/],
  ['morning reminder button', /id="reminderBtn"/],
  ['data sources grid', /id="sourcesGrid"/],
  ['CSV import input', /id="activityFile"/],
  ['CSV import handler', /function importActivities\(/],
  ['source renderer', /function renderSources\(/],
  ['full description toggle', /function toggleDescription\(/],
  ['full description button', /Show full session/],
  ['today card', /id="todaySession"/],
  ['check-in accordion', /id="checkinDetails"/],
  ['sticky profile save', /class="sticky-save"/],
  ['collapsible insights', /id="insightsDetails"/],
  ['collapsible race form', /id="addRaceDetails"/],
  ['repair nightly schedule', /Repair nightly schedule/]
];
for (const [label, re] of required) {
  if (!re.test(html)) fail(`missing ${label}`);
}

const sizeButtons = (html.match(/class="size-btn"/g) || []).length;
if (sizeButtons !== 5) fail(`expected 5 text-size buttons, found ${sizeButtons}`);
for (const stage of ['1', '2', '3', '4', '5']) {
  if (!html.includes(`data-size="${stage}"`)) fail(`missing text-size stage ${stage}`);
}
if (!/:root\[data-text-size="5"\]\s*\{[^}]*font-size:\s*150%/s.test(html)) {
  fail('text-size stage 5 does not reach 150%');
}

// The old dark-only, small-type, bright-blue contract must not return.
if (/font-size:\s*0\.[0-6][0-9]*rem/.test(html)) fail('text below 0.7rem found');
if (/--accent:\s*#38bdf8/.test(html)) fail('legacy dark-only accent palette found');
if (/#075fa8|#7dd3fc/i.test(html)) fail('old bright-blue "AI" palette found');

console.log('theme controls, 5-stage text size, hero photo, accessibility structure and responsive targets OK');
