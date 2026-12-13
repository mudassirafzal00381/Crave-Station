'use strict';
// The acceptance checklist may only claim tests that exist, and links between
// the documents must lead somewhere.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('every automatic check of docs/UAT-CHECKLIST.md names a test that exists', () => {
  const text = read('docs/UAT-CHECKLIST.md');
  const rows = text.split(/\r?\n/).filter(l => l.startsWith('| [x]'));
  assert.ok(rows.length > 45, 'the list is there');
  const files = {};
  for (const dir of ['app/e2e', 'app/db', 'app/src/lib']) for (const f of fs.readdirSync(path.join(ROOT, dir))) files[f] = `${dir}/${f}`;
  for (const row of rows) {
    const m = row.match(/`([\w-]+\.(?:[\w.]+)) › ([^`]+)`/);
    assert.ok(m, `no test named: ${row}`);
    assert.ok(files[m[1]], `no file ${m[1]}`);
    const titles = [...read(files[m[1]]).matchAll(/(?:test|it)\((['"`])(.*?)(?<!\\)\1/g)].map(x => x[2]);
    assert.ok(titles.some(t => t.startsWith(m[2])), `${m[1]} has no test "${m[2]}"`);
  }
  assert.equal((text.match(/^## \d+\. /gm) || []).length, 13, '13 areas');
});

test('links between the documents lead to files that exist', () => {
  const docs = ['README.md', 'desktop/README.md', ...fs.readdirSync(path.join(ROOT, 'docs')).filter(f => f.endsWith('.md')).map(f => `docs/${f}`)];
  for (const d of docs) {
    for (const [, target] of read(d).matchAll(/\]\((?!https?:|#|mailto:)([^)#]+)/g)) {
      assert.ok(fs.existsSync(path.join(ROOT, path.dirname(d), target)), `${d} → ${target}`);
    }
  }
});
