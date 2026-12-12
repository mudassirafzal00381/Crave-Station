// The thin desktop program (Phase 8): where it goes, what it prints with, and
// that it gives the web app nothing more than printing.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DEFAULT_URL, appUrl, sameOrigin, printOptions, mayAsk } = require('../desktop/rules');

test('opens the live app, or a test address given on purpose', () => {
  assert.equal(appUrl(undefined, ['electron', '.']), DEFAULT_URL);
  assert.equal(appUrl('https://preview.example.com/', []), 'https://preview.example.com/');
  assert.equal(appUrl('https://a.example.com/', ['--url=http://localhost:5173/']), 'http://localhost:5173/');
  for (const bad of ['http://example.com', 'file:///C:/x.html', 'javascript:alert(1)', 'nonsense']) assert.equal(appUrl(bad, []), DEFAULT_URL);
});

test('another site is not the app', () => {
  assert.equal(sameOrigin('https://crave-station.vercel.app/kitchen', DEFAULT_URL), true);
  for (const other of ['https://crave-station.vercel.app.evil.test/', 'http://crave-station.vercel.app/', 'about:blank', '']) assert.equal(sameOrigin(other, DEFAULT_URL), false);
});

test('prints silently on the chosen printer', () => {
  assert.deepEqual(printOptions('Kitchen-80'), { silent: true, printBackground: true, margins: { marginType: 'none' }, deviceName: 'Kitchen-80' });
  assert.equal('deviceName' in printOptions(''), false);
  assert.deepEqual(['screen-wake-lock', 'media', 'geolocation', 'notifications'].map(mayAsk), [true, false, false, false]);
});

test('the bridge offers printing only', () => {
  const src = fs.readFileSync(path.join(__dirname, '../desktop/preload.js'), 'utf8');
  assert.deepEqual([...src.matchAll(/invoke\('([^']+)'/g)].map(m => m[1]).sort(), ['print', 'printers']);
  const main = fs.readFileSync(path.join(__dirname, '../desktop/main.js'), 'utf8');
  assert.match(main, /contextIsolation: true, nodeIntegration: false, sandbox: true/);
  assert.doesNotMatch(main, /better-sqlite3|require\('\.\.\//);
});
