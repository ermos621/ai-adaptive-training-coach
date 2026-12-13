/**
 * Compiles the inline <script> block(s) of src/Index.html so a syntax error cannot ship
 * behind a green test run. Executed by CI and locally (`node tests/check-ui-syntax.js`).
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const htmlPath = path.join(__dirname, '..', 'src', 'Index.html');
const html = fs.readFileSync(htmlPath, 'utf8');
const blocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];

if (!blocks.length) {
  console.error('FAIL: no inline <script> block found in src/Index.html');
  process.exit(1);
}

blocks.forEach((block, i) => {
  try {
    new vm.Script(block[1], { filename: `Index.html#${i}` });
  } catch (err) {
    console.error(`FAIL: inline script #${i} has a syntax error: ${err.message}`);
    process.exit(1);
  }
});

// Cheap structural checks for the accessibility contract the audit required.
const required = [
  ['lang attribute', /<html\s+lang="[a-z-]+"/i],
  ['aria-live toast', /id="toast"[^>]*aria-live=/],
  ['tab semantics', /role="tablist"/],
  ['focus-visible styles', /:focus-visible/],
  ['colour scheme', /color-scheme:\s*dark/]
];
required.forEach(([label, re]) => {
  if (!re.test(html)) {
    console.error(`FAIL: missing ${label} in src/Index.html`);
    process.exit(1);
  }
});

console.log(`inline JS OK (${blocks.length} block) + a11y contract OK`);
