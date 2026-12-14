/**
 * Validates the one-command installer scripts (install-appsscript.*) so a syntax error
 * can never ship behind a green test run. Also checks the repo wiring they depend on.
 *
 * Run locally: `node tests/check-installers.js`
 * CI runs it on Ubuntu (bash + pwsh are preinstalled there).
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const fail = (msg) => { console.error('FAIL: ' + msg); process.exit(1); };
const ok = (msg) => console.log('  OK  ' + msg);

const required = [
  ['install-appsscript.ps1', 1000],
  ['install-appsscript.sh', 1000],
  ['install-appsscript.cmd', 100]
];
for (const [file, minBytes] of required) {
  const full = path.join(ROOT, file);
  if (!fs.existsSync(full)) fail(`missing installer ${file}`);
  if (fs.statSync(full).size < minBytes) fail(`${file} looks empty`);
}
ok('installer files present');

const ps1 = fs.readFileSync(path.join(ROOT, 'install-appsscript.ps1'), 'utf8');
const sh = fs.readFileSync(path.join(ROOT, 'install-appsscript.sh'), 'utf8');
const cmd = fs.readFileSync(path.join(ROOT, 'install-appsscript.cmd'), 'utf8');

// Both installers must do the same four things.
for (const [name, text] of [['ps1', ps1], ['sh', sh]]) {
  for (const token of ['login', 'push', 'deploy', 'rootDir', 'scriptId', 'clasp']) {
    if (!text.toLowerCase().includes(token.toLowerCase())) fail(`${name} does not reference "${token}"`);
  }
  if (!/\.clasp\.json/.test(text)) fail(`${name} does not write .clasp.json`);
  if (!/00_Core\.gs/.test(text)) fail(`${name} does not validate src/ files`);
}
ok('installers upload, deploy and write .clasp.json');

// The installer downloads and executes clasp from npm: pin the version instead of @latest.
if (!/\[string\]\$ClaspTag\s*=\s*'\d+\.\d+\.\d+'/.test(ps1)) fail('ps1 installer must pin a clasp version, not latest');
if (!/CLASP_TAG="\$\{CLASP_TAG:-\d+\.\d+\.\d+\}"/.test(sh)) fail('sh installer must pin a clasp version, not latest');
if (/@google\/clasp@latest/.test(ps1 + sh)) fail('installers must not use @google/clasp@latest');
ok('clasp version pinned in both installers');

if (!/install-appsscript\.ps1/.test(cmd)) fail('install-appsscript.cmd does not call the PowerShell installer');
ok('Windows wrapper points at the PowerShell installer');

// No secrets may ever live in installer scripts.
const secretPatterns = [/AIza[0-9A-Za-z_-]{30,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /refresh_token\s*[:=]\s*['"][^'"]{10,}/];
for (const [name, text] of [['ps1', ps1], ['sh', sh], ['cmd', cmd]]) {
  if (secretPatterns.some(re => re.test(text))) fail(`${name} appears to contain a secret`);
}
ok('no secrets in installers');

// The repo must ignore the local project binding.
const gitignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
if (!/^\.clasp\.json$/m.test(gitignore)) fail('.gitignore does not ignore .clasp.json');
if (!/^\.clasprc\.json$/m.test(gitignore)) fail('.gitignore does not ignore .clasprc.json');
ok('.clasp.json and .clasprc.json are gitignored');

// --- syntax checks ---------------------------------------------------------
function tryExec(bin, args) {
  try {
    execFileSync(bin, args, { cwd: ROOT, stdio: 'pipe' });
    return { ok: true };
  } catch (e) {
    if (e.code === 'ENOENT') return { ok: false, skipped: true };
    return { ok: false, output: String(e.stdout || '') + String(e.stderr || e.message) };
  }
}

const bashCandidates = [process.env.BASH_BIN, 'bash', 'C:/Program Files/Git/bin/bash.exe'].filter(Boolean);
let bashResult = { skipped: true };
for (const bin of bashCandidates) {
  const r = tryExec(bin, ['-n', path.join(ROOT, 'install-appsscript.sh')]);
  if (r.ok) { bashResult = r; break; }
  if (!r.skipped) { fail(`bash syntax error in install-appsscript.sh:\n${r.output}`); }
}
if (bashResult.ok) ok('install-appsscript.sh syntax OK (bash -n)');
else console.log('  ..  bash not available, shell syntax check skipped');

const psParse = "$e=$null;$t=$null;[System.Management.Automation.Language.Parser]::ParseFile('" +
  path.join(ROOT, 'install-appsscript.ps1').replace(/\\/g, '/') +
  "',[ref]$t,[ref]$e)|Out-Null;if($e.Count){$e|ForEach-Object{Write-Error $_.Message};exit 1}else{exit 0}";
const psCandidates = ['pwsh', 'powershell'];
let psResult = { skipped: true };
for (const bin of psCandidates) {
  const r = tryExec(bin, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psParse]);
  if (r.ok) { psResult = r; break; }
  if (!r.skipped) { fail(`PowerShell syntax error in install-appsscript.ps1:\n${r.output}`); }
}
if (psResult.ok) ok('install-appsscript.ps1 syntax OK (PowerShell parser)');
else console.log('  ..  PowerShell not available, parser check skipped');

console.log('\ninstaller checks passed');
