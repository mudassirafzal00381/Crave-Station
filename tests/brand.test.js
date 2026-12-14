// Phase 3 — white-label brand: no old client names anywhere in the app, one
// brand config feeding package.json and the renderer, starter menu seed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const B = require('../renderer/brand.js');
const { readConfig, defaultsJs, applyToPackage } = require('../scripts/apply-brand.js');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

// Built from parts so this file does not match its own search.
const OLD_NAMES = ['dog' + 'ar', 'saj' + 'ji', 'desi[ _-]?bi' + 'tes'].join('|');

test('git grep for the old client names returns nothing (app, scripts, schema, tests)', () => {
  let out = '';
  try {
    out = execFileSync('git', ['grep', '-n', '-i', '-I', '-E', OLD_NAMES, '--', '.', ':!CLAUDE.md', ':!docs/'],
      { cwd: ROOT, encoding: 'utf8' });
  } catch (e) {
    if (e.status !== 1) throw e; // 1 = no match
  }
  assert.equal(out, '', 'old names found:\n' + out);
  const files = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' });
  assert.ok(!new RegExp(OLD_NAMES, 'i').test(files), 'no file name contains an old name');
});

test('the business name is not hard-coded in app code (it comes from the brand config)', () => {
  const name = readConfig().name;
  for (const f of ['renderer/index.html', 'renderer/splash.html', 'renderer/receipt.js', 'renderer/brand.js',
                   'main.js', 'server.js', 'ipc.js', 'index.html', 'start.bat']) {
    assert.ok(!read(f).includes(name), `${f} must read the name from the brand config`);
  }
});

test('package.json productName / appId and brand-defaults.js match brand.config.json', () => {
  const cfg = readConfig();
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.productName, cfg.productName);
  assert.equal(pkg.build.productName, cfg.productName);
  assert.equal(pkg.build.appId, cfg.appId);
  assert.deepEqual(applyToPackage(JSON.parse(JSON.stringify(pkg)), cfg), pkg, 'run `npm run config`');
  assert.equal(read('renderer/brand-defaults.js').replace(/\r\n/g, '\n'), defaultsJs(cfg), 'run `npm run config`');
});

test('brand config for this client', () => {
  const cfg = readConfig();
  assert.equal(cfg.name, 'Crave Station');
  assert.equal(cfg.address, 'Sohail Petrol Pump, Opposite Liberty Plaza');
  assert.equal(cfg.currency, 'PKR');
  assert.ok(fs.existsSync(path.join(ROOT, 'renderer', cfg.logo)), 'placeholder logo exists');
  assert.ok(fs.existsSync(path.join(ROOT, 'renderer', cfg.icon)), 'icon exists');
});

test('normalize: bad values fall back, snake_case rows are read', () => {
  const b = B.normalize({ name: 'Pizza Hub', tax_percent: 16, service_charge_percent: 150,
    theme: { primary: 'red;}body{display:none', accent: '#112233' }, logo_url: 'javascript:alert(1)',
    business_day_cutoff_hour: 4, currency: 'usd' });
  assert.equal(b.name, 'Pizza Hub');
  assert.equal(b.taxPercent, 16);
  assert.equal(b.serviceChargePercent, 0, 'out-of-range percent falls back');
  assert.equal(b.theme.accent, '#112233');
  assert.notEqual(b.theme.primary, 'red;}body{display:none', 'only #rrggbb colours');
  assert.equal(b.logo, 'assets/brand/logo.png', 'unsafe logo URL refused');
  assert.equal(b.businessDayCutoffHour, 4);
  assert.equal(b.currency, 'PKR');
  assert.equal(B.normalize({ logo_url: 'https://cdn.example.com/logo.png' }).logo, 'https://cdn.example.com/logo.png');
  assert.equal(B.normalize({ logo_url: 'assets/../../etc' }).logo, 'assets/brand/logo.png');
});

test('toRow round-trips through normalize', () => {
  const b = B.normalize({ name: 'Crave Station', taxPercent: 5, tableCount: 10 });
  const row = B.toRow(b);
  assert.equal(row.tax_percent, 5);
  assert.equal(row.table_count, 10);
  assert.equal(row.logo_url, '', 'bundled logo stored as empty');
  assert.deepEqual(B.normalize(row), b);
});

test('apply() writes name, title, logo and colours into the page', () => {
  const els = [];
  const mk = (attrs) => { const el = { attrs, textContent: '', style: {}, src: '', alt: '', href: '',
    getAttribute: k => attrs[k], hasAttribute: k => k in attrs }; els.push(el); return el; };
  const nameEl = mk({ 'data-brand': 'name' });
  const upper = mk({ 'data-brand': 'name-upper' });
  const logo = mk({ 'data-brand-logo': '' });
  const icon = mk({ rel: 'icon' });
  const props = {};
  const doc = {
    title: '', documentElement: { getAttribute: () => null, style: { setProperty: (k, v) => { props[k] = v; } } },
    querySelectorAll: (sel) => sel === '[data-brand]' ? [nameEl, upper] : sel.startsWith('img') ? [logo] : [icon],
  };
  B.apply(doc, B.normalize({ name: 'Crave Station', theme: { accent: '#F77F00' } }));
  assert.equal(doc.title, 'Crave Station POS');
  assert.equal(nameEl.textContent, 'Crave Station');
  assert.equal(upper.textContent, 'CRAVE STATION');
  assert.equal(logo.src, 'assets/brand/logo.png');
  assert.equal(icon.href, 'assets/brand/icon.png');
  assert.equal(props['--gold'], '#F77F00');
});

test('seed 0006: 8 categories, 7 pizzas x 4 sizes, all PRICE_TBD at 0, modifiers, deals, 10 tables', () => {
  const sql = read('supabase/migrations/0006_seed_crave_station_starter.sql');
  for (const c of ['Pizzas', 'Deals', 'Burgers', 'Pasta', 'Fries and Sides', 'Rolls and Wraps', 'Drinks', 'Dips and Extras']) {
    assert.ok(sql.includes(`'${c}'`), c);
  }
  for (const f of ['Chicken Tikka', 'Fajita', 'Pepperoni', 'Cheese Lover', 'Veggie Supreme', 'BBQ', 'Malai Boti']) {
    assert.ok(sql.includes(`'${f} Pizza'`), f);
  }
  for (const z of ['Small 6\\"', 'Medium 9\\"', 'Large 12\\"', 'Party 15\\"']) assert.ok(sql.includes(z), z);
  for (const m of ['Extra Cheese', 'Stuffed Crust', 'Extra Sauce']) assert.ok(sql.includes(`'${m}'`), m);
  assert.ok(/generate_series\(1, 10\)/.test(sql), '10 tables');
  assert.ok(!/price[^_]*[1-9]\d*\s*,\s*true/i.test(sql.replace(/--.*$/gm, '')), 'no non-zero seeded price');
  assert.ok(!/insert into public\.(profiles|app_users)|auth\.users/i.test(sql), 'no default users');
});
