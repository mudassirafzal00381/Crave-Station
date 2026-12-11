// Phase 1 #3/#4 — sync engine against an in-memory server that applies the
// same rules as the database trigger public.sync_guard() (migration 0001).
// tests/sync-live.test.js runs the same scenarios against the real database.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createCloudSync, diffTable, canonical } = require('../renderer/cloud-sync.js');

function fakeServer() {
  const tables = {};
  let clock = 0;
  const now = () => `2026-12-11T00:00:${String(++clock).padStart(2, '0')}.000000+00:00`;
  const rowsOf = (t) => (tables[t] = tables[t] || new Map());
  return {
    tables,
    adapter: {
      async upsert(table, key, rows) {
        const store = rowsOf(table);
        const accepted = [];
        for (const row of rows) {
          const k = String(row[key]);
          const current = store.get(k);
          if (row.updated_at == null) {
            if (current) continue;                 // unaware insert over an existing row: refused
            const saved = { ...row, updated_at: now() };
            store.set(k, saved); accepted.push(saved); continue;
          }
          if (!current) continue;                  // based on a row that no longer exists: not recreated
          if (current.updated_at !== row.updated_at) continue; // stale
          const saved = { ...row, updated_at: now() };
          store.set(k, saved); accepted.push(saved);
        }
        return accepted;
      }
    },
    all(table) { return [...rowsOf(table).values()].map(r => ({ ...r })); }
  };
}

// A "device": its own local menu list + its own sync engine.
function device(server) {
  const local = { items: [] };
  const sync = createCloudSync(server.adapter);
  const spec = { table: 'menu_items', key: 'id', allowDelete: true, records: () => local.items.map(i => ({ id: i.id, name: i.name, price: i.price })) };
  return {
    local, sync,
    load() {
      const live = sync.ingest('menu_items', 'id', server.all('menu_items'));
      local.items = live.map(r => ({ id: r.id, name: r.name, price: r.price }));
      sync.rebaseline('menu_items', 'id', spec.records());
    },
    push() { return sync.push([spec]); }
  };
}

test('diffTable sends only changed rows and tombstones removed ones', () => {
  const snapshot = new Map([['1', canonical({ id: 1, name: 'A' })], ['2', canonical({ id: 2, name: 'B' })]]);
  const versions = new Map([['1', 'v1'], ['2', 'v2']]);
  const d = diffTable([{ id: 1, name: 'A' }, { id: 3, name: 'C' }], snapshot, versions, 'id', { now: 'T' });
  assert.deepEqual(d.upserts.map(r => [r.id, r.updated_at]), [[3, null]]);
  assert.deepEqual(d.deletes.map(r => [r.id, r.updated_at, r.deleted_at]), [[2, 'v2', 'T']]);
});

test('financial tables never send deletes', () => {
  const snapshot = new Map([['s1', canonical({ id: 's1', total: 100 })]]);
  const d = diffTable([], snapshot, new Map([['s1', 'v']]), 'id', { allowDelete: false });
  assert.equal(d.deletes.length, 0);
});

test('#3 an item deleted on device A stays deleted on device B', async () => {
  const server = fakeServer();
  const A = device(server), B = device(server);
  A.load(); A.local.items.push({ id: 101, name: 'Zinger', price: 500 }); await A.push();
  B.load();
  assert.equal(B.local.items.length, 1, 'B sees the item');

  A.local.items = []; const r = await A.push();
  assert.equal(r.written, 1, 'A sends the delete');
  assert.ok(server.all('menu_items')[0].deleted_at, 'cloud row is tombstoned');

  // B still has the stale item and edits it: refused.
  B.local.items[0].price = 550; const rb = await B.push();
  assert.equal(rb.rejected, 1, 'stale edit is refused');
  assert.ok(server.all('menu_items')[0].deleted_at, 'still deleted');

  // B reloads: the item is gone, and B's next save does not bring it back.
  B.load(); assert.equal(B.local.items.length, 0);
  await B.push();
  assert.ok(server.all('menu_items')[0].deleted_at, 'still deleted after B saves');

  // A brand-new device with an old copy (no versions) cannot resurrect it either.
  const C = device(server); C.local.items = [{ id: 101, name: 'Zinger', price: 500 }];
  const rc = await C.push();
  assert.equal(rc.rejected, 1);
  assert.ok(server.all('menu_items')[0].deleted_at);
});

test('#4 an old device cannot overwrite newer data', async () => {
  const server = fakeServer();
  const A = device(server), B = device(server);
  A.load(); A.local.items.push({ id: 7, name: 'Fries', price: 200 }); await A.push();
  B.load();
  A.local.items[0].price = 250; await A.push();              // newer change
  B.local.items[0].name = 'Old Fries'; const rb = await B.push(); // based on the old version
  assert.equal(rb.rejected, 1);
  const row = server.all('menu_items')[0];
  assert.equal(row.price, 250); assert.equal(row.name, 'Fries');
  B.load(); B.local.items[0].name = 'Loaded Fries'; const ok = await B.push(); // after reload B can edit
  assert.equal(ok.written, 1);
  assert.equal(server.all('menu_items')[0].name, 'Loaded Fries');
  assert.equal(server.all('menu_items')[0].price, 250);
});

test('only changed rows are written', async () => {
  const server = fakeServer();
  const A = device(server);
  A.load();
  A.local.items = [1, 2, 3].map(id => ({ id, name: 'I' + id, price: id }));
  assert.equal((await A.push()).written, 3);
  assert.equal((await A.push()).written, 0, 'nothing changed');
  A.local.items[1].price = 99;
  assert.equal((await A.push()).written, 1);
});
