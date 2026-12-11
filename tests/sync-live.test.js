// Phase 1 #3/#4 against the REAL Supabase database and its sync_guard trigger.
//
// Runs only when CRAVE_SUPABASE_URL and CRAVE_SUPABASE_KEY are set (publishable
// key). It creates its own menu_items rows with ids >= 9_900_000_000 and
// removes exactly those rows at the end.
//
//   CRAVE_SUPABASE_URL=https://<ref>.supabase.co CRAVE_SUPABASE_KEY=sb_publishable_... \
//     node --test tests/sync-live.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { createCloudSync } = require('../renderer/cloud-sync.js');

const URL_ = process.env.CRAVE_SUPABASE_URL;
const KEY = process.env.CRAVE_SUPABASE_KEY;
const skip = !URL_ || !KEY ? 'CRAVE_SUPABASE_URL / CRAVE_SUPABASE_KEY not set' : false;

const BASE_ID = 9_900_000_000 + Math.floor(Math.random() * 1_000_000) * 10;
const headers = { apikey: KEY, 'Content-Type': 'application/json' };
const rest = (p) => `${URL_}/rest/v1/${p}`;

const adapter = {
  async upsert(table, key, rows) {
    const res = await fetch(rest(`${table}?on_conflict=${key}&select=${key},updated_at,deleted_at`), {
      method: 'POST',
      headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify(rows)
    });
    if (!res.ok) throw new Error(`upsert ${res.status}: ${await res.text()}`);
    return res.json();
  }
};

async function cloudRows() {
  const res = await fetch(rest(`menu_items?select=*&id=gte.${BASE_ID}&id=lt.${BASE_ID + 10}&order=id`), { headers });
  if (!res.ok) throw new Error(`select ${res.status}: ${await res.text()}`);
  return res.json();
}

// A device = its local menu + its own sync engine; load() mirrors
// loadFromLocal() in index.html (ingest all rows, keep live ones, rebaseline).
function device() {
  const local = { items: [] };
  const sync = createCloudSync(adapter);
  const spec = {
    table: 'menu_items', key: 'id', allowDelete: true,
    records: () => local.items.map(i => ({ id: i.id, name: i.name, cat: '', price: i.price, discount: 0, desc_text: '', img: '', available: true, variants: [] }))
  };
  return {
    local,
    async load() {
      const live = sync.ingest('menu_items', 'id', await cloudRows());
      local.items = live.map(r => ({ id: Number(r.id), name: r.name, price: Number(r.price) }));
      sync.rebaseline('menu_items', 'id', spec.records());
    },
    push: () => sync.push([spec])
  };
}

test('live: delete on device A stays deleted on device B', { skip }, async () => {
  const id = BASE_ID + 1;
  const A = device(), B = device();
  await A.load();
  A.local.items.push({ id, name: 'Phase1 Test Zinger', price: 500 });
  assert.equal((await A.push()).written, 1, 'A creates the item');

  await B.load();
  assert.equal(B.local.items.length, 1, 'B sees the item');

  A.local.items = [];
  const del = await A.push();
  assert.equal(del.written, 1, 'A deletes it');
  let [row] = await cloudRows();
  assert.ok(row.deleted_at, 'cloud row is a tombstone');

  B.local.items[0].price = 550;
  const stale = await B.push();
  assert.equal(stale.rejected, 1, 'B\'s stale edit is refused by the database');
  [row] = await cloudRows();
  assert.ok(row.deleted_at, 'still deleted after B\'s stale save');

  await B.load();
  assert.equal(B.local.items.length, 0, 'B no longer shows the item after reload');
  await B.push();
  [row] = await cloudRows();
  assert.ok(row.deleted_at, 'still deleted after B saves again');

  const C = device(); // a device with an old copy and no versions (old auto-seed)
  C.local.items = [{ id, name: 'Phase1 Test Zinger', price: 500 }];
  assert.equal((await C.push()).rejected, 1, 'unaware re-insert is refused');
  [row] = await cloudRows();
  assert.ok(row.deleted_at, 'still deleted after an unaware device saves');
});

test('live: an old device cannot overwrite newer data', { skip }, async () => {
  const id = BASE_ID + 2;
  const A = device(), B = device();
  await A.load();
  A.local.items.push({ id, name: 'Phase1 Test Fries', price: 200 });
  await A.push();
  await B.load();
  const bItem = () => B.local.items.find(i => i.id === id);

  A.local.items.find(i => i.id === id).price = 250;
  assert.equal((await A.push()).written, 1, 'A saves a newer price');
  bItem().name = 'Phase1 Old Name';
  assert.equal((await B.push()).rejected, 1, 'B, based on the old version, is refused');
  let row = (await cloudRows()).find(r => Number(r.id) === id);
  assert.equal(Number(row.price), 250); assert.equal(row.name, 'Phase1 Test Fries');

  await B.load();
  bItem().name = 'Phase1 Loaded Fries';
  assert.equal((await B.push()).written, 1, 'after reloading, B can edit');
  row = (await cloudRows()).find(r => Number(r.id) === id);
  assert.equal(row.name, 'Phase1 Loaded Fries'); assert.equal(Number(row.price), 250);
});

test.after(async () => {
  if (skip) return;
  // Remove only the rows this test created.
  await fetch(rest(`menu_items?id=gte.${BASE_ID}&id=lt.${BASE_ID + 10}`), { method: 'DELETE', headers });
  const left = await cloudRows();
  assert.equal(left.length, 0, 'test rows cleaned up');
});
