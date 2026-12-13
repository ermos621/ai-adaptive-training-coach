/**
 * Documentation link checker: verifies relative links/anchors in README.md and docs/*.md.
 * Run with `node tests/check-docs.js` (also wired into CI).
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DOC_FILES = ['README.md', 'CHANGELOG.md', 'CONTRIBUTING.md', 'SECURITY.md', 'docs/USER_GUIDE.md', 'docs/UPDATE.md'];

function slug(text) {
  // Mirrors GitHub's slugger: strip markdown/punctuation, then turn *each* space into a
  // hyphen (no collapsing), so "Step 1 — Create" becomes "step-1--create".
  return text
    .toLowerCase()
    .replace(/[`*_~]/g, '')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s/g, '-');
}

function anchorsOf(markdown) {
  const anchors = new Set();
  markdown.split(/\r?\n/).forEach(line => {
    const m = line.match(/^#{1,6}\s+(.+?)\s*$/);
    if (m) anchors.add(slug(m[1]));
  });
  return anchors;
}

let problems = 0;
let checked = 0;

DOC_FILES.forEach(rel => {
  const file = path.join(ROOT, rel);
  if (!fs.existsSync(file)) {
    console.error(`FAIL: missing document ${rel}`);
    problems++;
    return;
  }
  const text = fs.readFileSync(file, 'utf8');
  const linkRe = /\[[^\]]*\]\(([^)\s]+)\)/g;
  let m;
  while ((m = linkRe.exec(text))) {
    const target = m[1];
    if (/^(https?:|mailto:|#)/.test(target)) {
      if (target.startsWith('#')) {
        checked++;
        const anchor = target.slice(1);
        if (!anchorsOf(text).has(anchor)) {
          console.error(`FAIL: ${rel} -> broken anchor ${target}`);
          problems++;
        }
      }
      continue;
    }
    checked++;
    const [filePart, anchor] = target.split('#');
    const resolved = path.resolve(path.dirname(file), filePart);
    if (!fs.existsSync(resolved)) {
      console.error(`FAIL: ${rel} -> missing file ${target}`);
      problems++;
      continue;
    }
    if (anchor) {
      const targetText = fs.readFileSync(resolved, 'utf8');
      if (!anchorsOf(targetText).has(anchor)) {
        console.error(`FAIL: ${rel} -> missing anchor ${target}`);
        problems++;
      }
    }
  }
});

// README must stay a complete install guide.
const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
const requiredSections = [
  'Before you start',
  'Create your Strava API application',
  'Create your free Gemini API key',
  'Create your Google Apps Script project',
  'Configure the project',
  'Add the 11 code files',
  'Deploy the private web app',
  'Connect your API keys',
  'Connect Strava',
  'Build your first plan',
  'Turn on the nightly coach',
  'Troubleshooting',
  'FAQ',
  'Updating to a new version',
  'Uninstall',
  'Privacy'
];
requiredSections.forEach(section => {
  if (!readme.toLowerCase().includes(section.toLowerCase())) {
    console.error(`FAIL: README is missing the "${section}" section`);
    problems++;
  }
});

if (problems) {
  console.error(`\n${problems} documentation problem(s) found`);
  process.exit(1);
}

console.log(`docs OK (${checked} links/anchors checked, ${requiredSections.length} required sections present)`);
