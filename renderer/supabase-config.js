// ══════════════════════════════════════════════════════════════════════════════
// Crave Station — cloud project configuration
// ══════════════════════════════════════════════════════════════════════════════
// The values come from renderer/env-config.js, which `npm run config` writes
// from environment variables (Vercel project settings, or the local .env file):
//   CRAVE_SUPABASE_URL              https://<project-ref>.supabase.co
//   CRAVE_SUPABASE_PUBLISHABLE_KEY  sb_publishable_... (public by design; data
//                                   is protected by login + RLS, never by it)
// Nothing is read from localStorage any more: a device can no longer be
// pointed at a different database from the browser.
(function () {
  var env = window.CRAVE_ENV || {};
  window.SUPABASE_URL = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
  window.SUPABASE_KEY = String(env.SUPABASE_PUBLISHABLE_KEY || '');
  window.CRAVE_SUPABASE_URL = window.SUPABASE_URL;
  window.CRAVE_SUPABASE_KEY = window.SUPABASE_KEY;
  try {
    // Values saved by older versions from the in-app Cloud settings screen.
    localStorage.removeItem('crave_supabase_url');
    localStorage.removeItem('crave_supabase_key');
  } catch (e) {}
})();
