/**
 * Fails the build if a real-looking secret is committed. Run locally with
 * `node tests/secret-scan.js`; CI runs it on every push and pull request.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SCAN_DIRS = ['src', 'docs', 'tests'];
const SCAN_FILES = ['README.md', 'CHANGELOG.md', 'SECURITY.md', 'CONTRIBUTING.md'];

const PATTERNS = [
  { name: 'Google API key', re: /AIza[0-9A-Za-z_-]{30,}/ },
  { name: 'Private key block', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: 'Strava refresh token', re: /"refresh_token"\s*:\s*"[0-9a-f]{20,}"/i },
  { name: 'Bearer token literal', re: /Bearer\s+[A-Za-z0-9._-]{30,}/ }
];

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const files = [];
SCAN_DIRS.forEach(d => {
  const full = path.join(ROOT, d);
  if (fs.existsSync(full)) files.push(...walk(full));
});
SCAN_FILES.forEach(f => {
  const full = path.join(ROOT, f);
  if (fs.existsSync(full)) files.push(full);
});

const findings = [];
files.forEach(file => {
  const text = fs.readFileSync(file, 'utf8');
  const lines = text.split(/\r?\n/);
  lines.forEach((line, idx) => {
    PATTERNS.forEach(p => {
      if (p.re.test(line)) {
        findings.push({ file: path.relative(ROOT, file), line: idx + 1, name: p.name });
      }
    });
  });
});

if (findings.length) {
  console.error('FAIL: possible secrets committed:');
  findings.forEach(f => console.error(`  ${f.file}:${f.line} — ${f.name}`));
  process.exit(1);
}

console.log(`secret scan OK (${files.length} files scanned)`);
