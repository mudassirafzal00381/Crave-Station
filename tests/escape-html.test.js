// Phase 1 #5 — escapeHtml / jsArg, taken from renderer/index.html itself.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '../renderer/index.html'), 'utf8');
const grab = (name) => {
  const m = html.match(new RegExp(`function ${name}\\(value\\) \\{[\\s\\S]*?\\n\\}`));
  assert.ok(m, `${name} not found in index.html`);
  return m[0];
};
// eslint-disable-next-line no-new-func
const { escapeHtml, jsArg } = new Function(`${grab('escapeHtml')}\n${grab('jsArg')}\nreturn { escapeHtml, jsArg };`)();

test('escapeHtml neutralises markup and attribute breakouts', () => {
  assert.equal(escapeHtml('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
  assert.equal(escapeHtml(`" onmouseover="x' \``), '&quot; onmouseover=&quot;x&#39; &#96;');
  assert.equal(escapeHtml('Tom & Jerry'), 'Tom &amp; Jerry');
  assert.equal(escapeHtml(null), ''); assert.equal(escapeHtml(undefined), ''); assert.equal(escapeHtml(42), '42');
});

test('jsArg makes a safe JS string literal inside a double-quoted handler', () => {
  const evil = `Pizza'); alert(1); ('`;
  const attr = jsArg(evil);
  assert.ok(!attr.includes('"') && !attr.includes("'"), 'no raw quotes reach the attribute');
  // What the browser does: decode the attribute, then run it as JS.
  const decoded = attr.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#96;/g, '`');
  // eslint-disable-next-line no-new-func
  assert.equal(new Function(`return ${decoded};`)(), evil, 'the handler receives the exact original string');
});

test('no inline handler in index.html still interpolates inside quotes', () => {
  const offenders = html.split('\n').filter(l => /\son(click|change|input|submit|keyup|keydown)="[^"]*'\$\{/.test(l));
  assert.deepEqual(offenders, []);
});
