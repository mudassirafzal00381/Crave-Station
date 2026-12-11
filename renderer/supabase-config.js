// ══════════════════════════════════════════════════════════════════════════════
// ⚡ CRAVE STATION — SUPABASE CLOUD DATABASE CONFIGURATION
// ══════════════════════════════════════════════════════════════════════════════
// The ONLY place this client's cloud project is set. Fill both values from
// Supabase Dashboard → Project Settings → API (URL + anon / publishable key).
// Left empty, the app runs offline-only (SQLite + LAN server) until set here or
// from the in-app Cloud settings screen.
window.CRAVE_SUPABASE_URL = "";
window.CRAVE_SUPABASE_KEY = "";

(function () {
  let url = '', key = '';
  try {
    url = localStorage.getItem('crave_supabase_url') || '';
    key = localStorage.getItem('crave_supabase_key') || '';
  } catch (e) {}
  window.SUPABASE_URL = url || window.CRAVE_SUPABASE_URL;
  window.SUPABASE_KEY = key || window.CRAVE_SUPABASE_KEY;
})();
