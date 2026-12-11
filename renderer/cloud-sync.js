// ══════════════════════════════════════════════════════════════════════════════
// Cloud sync engine (Supabase) — row-level, versioned, delete-aware.
//
// Fixes two sync bugs of the old "upsert every array" approach:
//  * Deletes reappeared: a row removed on device A was re-uploaded by device B
//    (or by A's own stale cache). Now a delete is sent as a tombstone
//    (deleted_at set), loads skip tombstoned rows, and a table that exists in
//    the cloud (even only as tombstones) is never "re-seeded" from local data.
//  * Stale overwrite: an old device overwrote newer data. Now only rows that
//    changed since the last sync are written, each carrying the updated_at it
//    was based on; the database trigger public.sync_guard() (migration
//    0001_sync_versioning) silently skips a write whose base updated_at is not
//    the current one. Skipped writes are reported so the caller reloads.
//
// Per table the engine keeps, in memory:
//   versions: key -> updated_at last seen from the server (incl. tombstones)
//   snapshot: key -> canonical JSON of the record as last synced
//
// Works in the browser (window.CloudSync) and in Node (module.exports).
// ══════════════════════════════════════════════════════════════════════════════
(function (root) {
  'use strict';

  // JSON with sorted object keys, so equal records always compare equal.
  function canonical(value) {
    if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
    if (value && typeof value === 'object') {
      return '{' + Object.keys(value).sort().filter(function (k) { return value[k] !== undefined; })
        .map(function (k) { return JSON.stringify(k) + ':' + canonical(value[k]); }).join(',') + '}';
    }
    return JSON.stringify(value === undefined ? null : value);
  }

  function keyOf(record, keyField) { return String(record[keyField]); }

  // Pure: which rows to write for one table.
  //   records:  current local records (already in cloud column shape)
  //   snapshot: Map key -> canonical JSON of last synced record
  //   versions: Map key -> updated_at last seen on the server
  // Returns { upserts: [row], deletes: [row] } where each row includes
  // updated_at (the base version, or null for a brand-new row) and deleted_at.
  function diffTable(records, snapshot, versions, keyField, options) {
    var allowDelete = !options || options.allowDelete !== false;
    var nowIso = (options && options.now) || new Date().toISOString();
    var seen = new Set();
    var upserts = [];
    records.forEach(function (rec) {
      var k = keyOf(rec, keyField);
      if (seen.has(k)) return; // duplicate key in local data: first one wins
      seen.add(k);
      if (snapshot.get(k) === canonical(rec)) return; // unchanged
      var row = Object.assign({}, rec);
      row.updated_at = versions.has(k) ? versions.get(k) : null;
      row.deleted_at = null;
      upserts.push(row);
    });
    var deletes = [];
    if (allowDelete) {
      snapshot.forEach(function (json, k) {
        if (seen.has(k)) return;
        var row = JSON.parse(json);
        row.updated_at = versions.has(k) ? versions.get(k) : null;
        row.deleted_at = nowIso;
        deletes.push(row);
      });
    }
    return { upserts: upserts, deletes: deletes };
  }

  function createCloudSync(adapter) {
    var state = {}; // table -> { versions: Map, snapshot: Map }
    var queue = Promise.resolve();

    function tableState(table) {
      if (!state[table]) state[table] = { versions: new Map(), snapshot: new Map() };
      return state[table];
    }

    // Record what the server holds (call with ALL rows, tombstones included).
    // Returns only the live (not deleted) rows.
    function ingest(table, keyField, rows) {
      var st = tableState(table);
      (rows || []).forEach(function (r) {
        if (r && r.updated_at) st.versions.set(keyOf(r, keyField), r.updated_at);
      });
      return (rows || []).filter(function (r) { return r && !r.deleted_at; });
    }

    // After local arrays were rebuilt from the cloud, remember them as synced.
    function rebaseline(table, keyField, records) {
      var st = tableState(table);
      st.snapshot = new Map();
      (records || []).forEach(function (rec) { st.snapshot.set(keyOf(rec, keyField), canonical(rec)); });
    }

    function hasBaseline(table) { return !!state[table] && state[table].snapshot.size > 0; }

    // Forget what was synced (versions are kept), so the next push offers every
    // local row again. Rows whose version is stale are still refused by the
    // server, so this can never overwrite newer cloud data.
    function resetSnapshots() {
      Object.keys(state).forEach(function (t) { state[t].snapshot = new Map(); });
    }

    async function pushTable(spec) {
      var st = tableState(spec.table);
      var records = spec.records();
      var d = diffTable(records, st.snapshot, st.versions, spec.key, { allowDelete: spec.allowDelete });
      var rows = d.upserts.concat(d.deletes);
      if (rows.length === 0) return { table: spec.table, written: 0, rejected: 0 };
      var accepted = await adapter.upsert(spec.table, spec.key, rows);
      var acceptedByKey = new Map();
      (accepted || []).forEach(function (r) { acceptedByKey.set(keyOf(r, spec.key), r); });
      var rejected = 0;
      rows.forEach(function (row) {
        var k = keyOf(row, spec.key);
        var ok = acceptedByKey.get(k);
        if (!ok) {
          // A skipped delete means the row is already gone or someone changed
          // it after we last saw it; either way stop tracking it locally — the
          // next load shows the server's version. A skipped upsert is stale.
          if (row.deleted_at) st.snapshot.delete(k); else rejected++;
          return;
        }
        st.versions.set(k, ok.updated_at);
        if (row.deleted_at) {
          st.snapshot.delete(k);
        } else {
          var rec = Object.assign({}, row);
          delete rec.updated_at; delete rec.deleted_at;
          st.snapshot.set(k, canonical(rec));
        }
      });
      return { table: spec.table, written: rows.length - rejected, rejected: rejected };
    }

    // Push every table's changes. Calls are serialized so two saves in a row
    // never send the same row with the same base version.
    function push(specs) {
      var run = queue.then(async function () {
        var result = { written: 0, rejected: 0, failed: [], tables: [] };
        for (var i = 0; i < specs.length; i++) {
          try {
            var r = await pushTable(specs[i]);
            result.written += r.written; result.rejected += r.rejected;
            if (r.written || r.rejected) result.tables.push(r);
          } catch (err) {
            result.failed.push({ table: specs[i].table, error: String(err && err.message || err) });
          }
        }
        return result;
      });
      queue = run.catch(function () {});
      return run;
    }

    return { ingest: ingest, rebaseline: rebaseline, hasBaseline: hasBaseline, resetSnapshots: resetSnapshots, push: push, _state: state };
  }

  // Adapter over a supabase-js v2 client.
  function supabaseAdapter(client) {
    return {
      upsert: async function (table, keyField, rows) {
        var res = await client.from(table)
          .upsert(rows, { onConflict: keyField })
          .select(keyField + ',updated_at,deleted_at');
        if (res.error) throw new Error(res.error.message || 'upsert failed');
        return res.data || [];
      }
    };
  }

  var api = { canonical: canonical, diffTable: diffTable, createCloudSync: createCloudSync, supabaseAdapter: supabaseAdapter };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CloudSync = api;
})(typeof window !== 'undefined' ? window : globalThis);
