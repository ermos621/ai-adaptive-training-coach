/**
 * Static quality gate for Google Apps Script sources.
 *
 * Catches the mistakes that a manual edit is most likely to introduce:
 * syntax errors, duplicate global names (all .gs files share one global scope),
 * an undecorated script file, debug leftovers, or a new ui* endpoint without Auth.assertOwner().
 *
 * Run: node tests/check-code-quality.js
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = path.join(__dirname, '..', 'src');
const files = fs.readdirSync(SRC).filter(f => f.endsWith('.gs')).sort();
const fail = msg => { console.error('FAIL: ' + msg); process.exit(1); };

if (!files.length) fail('no .gs files found in src/');

const globalFunctions = new Map();
const globalConsts = new Map();

for (const file of files) {
  const code = fs.readFileSync(path.join(SRC, file), 'utf8');

  // 1. Syntax: compile as a script without executing.
  try {
    new vm.Script(code, { filename: file });
  } catch (err) {
    fail(`${file}: JavaScript syntax error — ${err.message}`);
  }

  // 2. File-level purpose comment (first block must be a /** ... *​/ header).
  if (!/^\s*\/\*\*[\s\S]*?\*\//.test(code)) {
    fail(`${file}: missing file-level /** ... */ purpose header`);
  }

  // 3. Comments for maintainers: at least three comment lines in every file.
  const commentLines = code.split(/\r?\n/).filter(l => /^\s*(\/\/|\/\*|\*)/.test(l)).length;
  if (commentLines < 3) fail(`${file}: expected at least 3 comment lines, found ${commentLines}`);

  // 4. No debug leftovers.
  for (const marker of ['debugger', 'console.log(', 'TODO', 'FIXME', 'XXX']) {
    if (code.includes(marker)) fail(`${file}: contains debug/leftover marker "${marker}"`);
  }

  // 5. GAS shares one global scope across files: top-level names must be unique.
  for (const m of code.matchAll(/^function\s+([A-Za-z_$][\w$]*)\s*\(/gm)) {
    const name = m[1];
    if (globalFunctions.has(name)) fail(`duplicate global function "${name}" in ${globalFunctions.get(name)} and ${file}`);
    globalFunctions.set(name, file);
  }
  for (const m of code.matchAll(/^const\s+([A-Za-z_$][\w$]*)\s*=/gm)) {
    const name = m[1];
    if (globalConsts.has(name)) fail(`duplicate global const "${name}" in ${globalConsts.get(name)} and ${file}`);
    globalConsts.set(name, file);
  }
}

// 6. Every web endpoint must fail closed for non-owners.
const webPath = path.join(SRC, '07_WebApp.gs');
const web = fs.readFileSync(webPath, 'utf8');
const endpoints = [...web.matchAll(/^function\s+((?:ui[A-Za-z0-9_]+)|getDashboardState)\s*\([^)]*\)\s*\{/gm)];
for (const m of endpoints) {
  const bodyStart = web.indexOf('{', m.index);
  const snippet = web.slice(bodyStart, bodyStart + 700);
  if (!/Auth\.assertOwner\(\)\s*;/.test(snippet)) {
    fail(`07_WebApp.gs: endpoint "${m[1]}" must call Auth.assertOwner() first`);
  }
}

// 7. Every AI route must be reachable through the router's exported surface.
const router = fs.readFileSync(path.join(SRC, '04_AIRouter.gs'), 'utf8');
for (const name of ['listAvailableModels', 'enhanceProfileText', 'generatePlan', 'adjustPlan']) {
  if (!new RegExp('function\\s+' + name + '\\s*\\(').test(router)) fail(`04_AIRouter.gs: missing ${name}()`);
  if (!new RegExp('\\b' + name + '\\b').test(router.slice(router.lastIndexOf('return {')))) {
    fail(`04_AIRouter.gs: ${name}() is not exported`);
  }
}

console.log(`code quality OK: ${files.length} scripts, ${globalFunctions.size} functions, ` +
  `${globalConsts.size} globals, ${endpoints.length} guarded endpoints`);
