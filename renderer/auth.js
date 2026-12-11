// ══════════════════════════════════════════════════════════════════════════════
// Crave Station — login, roles and idle logout (Phase 2)
//
// Sign-in goes through Supabase Auth:
//   * Owner:  email + password (supabase.auth.signInWithPassword).
//   * Staff:  username + PIN through the Edge Function `crave-auth`
//             (action pin_login), which checks a bcrypt hash, locks the
//             username for 5 minutes after 5 wrong PINs and returns a session.
// What each role may read or write is decided by the database (RLS, migration
// 0003). TABLE_ACCESS below mirrors those policies so a device never tries to
// fetch or push a table its user is not allowed to touch.
//
// Works in the browser (window.CraveAuth) and in Node (module.exports).
// ══════════════════════════════════════════════════════════════════════════════
(function (root) {
  'use strict';

  var ALL = ['owner', 'manager', 'cashier', 'kitchen'];
  var FOH = ['owner', 'manager', 'cashier'];
  var MGR = ['owner', 'manager'];

  // table -> { read: roles, write: roles }. Keep in step with migration 0003.
  var TABLE_ACCESS = {
    menu_categories:  { read: ALL, write: MGR },
    menu_items:       { read: ALL, write: MGR },
    deals:            { read: ALL, write: MGR },
    settings:         { read: ALL, write: MGR },
    tables:           { read: ALL, write: FOH },
    orders:           { read: ALL, write: ALL }, // kitchen: status only (DB trigger)
    unpaid_bills:     { read: FOH, write: FOH },
    sales_ledger:     { read: FOH, write: FOH }, // cashier: last 24 h, insert only
    cancelled_orders: { read: FOH, write: FOH },
    inventory:        { read: MGR, write: MGR },
    employees:        { read: MGR, write: MGR },
    petty_cash:       { read: MGR, write: MGR },
    expense_ledger:   { read: MGR, write: MGR },
    daily_closeouts:  { read: MGR, write: MGR }
  };

  function canRead(role, table) {
    var a = TABLE_ACCESS[table];
    return !!a && a.read.indexOf(role) !== -1;
  }
  function canWrite(role, table) {
    var a = TABLE_ACCESS[table];
    return !!a && a.write.indexOf(role) !== -1;
  }
  function readableTables(role) { return Object.keys(TABLE_ACCESS).filter(function (t) { return canRead(role, t); }); }
  function writableTables(role) { return Object.keys(TABLE_ACCESS).filter(function (t) { return canWrite(role, t); }); }

  // The legacy screens know the roles 'Admin', 'Manager', 'Order Taker'
  // (cashier) and 'Kitchen'.
  var SCREEN_ROLE = { owner: 'Admin', manager: 'Manager', cashier: 'Order Taker', kitchen: 'Kitchen' };
  function screenRole(role) { return SCREEN_ROLE[role] || ''; }

  var ROLE_LABEL = { owner: 'Owner', manager: 'Manager', cashier: 'Cashier', kitchen: 'Kitchen' };
  function roleLabel(role) { return ROLE_LABEL[role] || role; }

  // Roles a signed-in user may create or manage (same rule as crave-auth).
  function manageableRoles(role) {
    if (role === 'owner') return ['manager', 'cashier', 'kitchen'];
    if (role === 'manager') return ['cashier', 'kitchen'];
    return [];
  }

  // Idle auto-logout, in minutes. settings row 'security' may override:
  // { "idleMinutes": { "cashier": 10, ... } }. 0 or less disables it.
  var DEFAULT_IDLE_MINUTES = { owner: 30, manager: 30, cashier: 15, kitchen: 120 };
  function idleMinutesFor(role, securitySettings) {
    var custom = securitySettings && securitySettings.idleMinutes;
    if (custom && custom[role] != null && isFinite(Number(custom[role]))) return Number(custom[role]);
    return DEFAULT_IDLE_MINUTES[role] != null ? DEFAULT_IDLE_MINUTES[role] : 15;
  }

  // Calls onIdle once after timeoutMs without activity. activity() restarts
  // the countdown. Timers are injectable for tests.
  function createIdleTimer(opts) {
    var timeoutMs = opts.timeoutMs;
    var setT = opts.setTimeout || setTimeout;
    var clearT = opts.clearTimeout || clearTimeout;
    var handle = null;
    var stopped = false;
    function arm() {
      if (handle) clearT(handle);
      handle = null;
      if (stopped || !(timeoutMs > 0)) return;
      handle = setT(function () {
        handle = null;
        if (stopped) return;
        stopped = true;
        opts.onIdle();
      }, timeoutMs);
    }
    arm();
    return {
      activity: function () { if (!stopped) arm(); },
      stop: function () { stopped = true; if (handle) clearT(handle); handle = null; },
      isRunning: function () { return !stopped && !!handle; }
    };
  }

  var PIN_RE = /^[0-9]{4,8}$/;
  function isValidPin(pin) { return PIN_RE.test(String(pin == null ? '' : pin)); }

  // POST to the crave-auth Edge Function. Resolves to the JSON body; rejects
  // with an Error whose message is the function's error text.
  async function callAuthFunction(client, action, payload) {
    var body = Object.assign({ action: action }, payload || {});
    var res = await client.functions.invoke('crave-auth', { body: body });
    if (!res.error) return res.data;
    var message = 'Request failed';
    var status = 0;
    try {
      var ctx = res.error.context;
      if (ctx && typeof ctx.json === 'function') {
        status = ctx.status || 0;
        var errBody = await ctx.json();
        if (errBody && errBody.error) message = errBody.error;
      } else if (res.error.message) {
        message = res.error.message;
      }
    } catch (e) { /* keep the generic message */ }
    var err = new Error(message);
    err.status = status;
    throw err;
  }

  var api = {
    TABLE_ACCESS: TABLE_ACCESS,
    canRead: canRead,
    canWrite: canWrite,
    readableTables: readableTables,
    writableTables: writableTables,
    screenRole: screenRole,
    roleLabel: roleLabel,
    manageableRoles: manageableRoles,
    DEFAULT_IDLE_MINUTES: DEFAULT_IDLE_MINUTES,
    idleMinutesFor: idleMinutesFor,
    createIdleTimer: createIdleTimer,
    isValidPin: isValidPin,
    callAuthFunction: callAuthFunction
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CraveAuth = api;
})(typeof window !== 'undefined' ? window : globalThis);
