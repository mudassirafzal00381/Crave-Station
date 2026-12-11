// ══════════════════════════════════════════════════════════════════════════════
// Business date for Crave Station.
//
// A "business day" runs from the cutoff hour (default 05:00) Pakistan time
// until the same hour the next day, so a sale at 02:00 PKT belongs to the
// previous day's books. Never use new Date().toISOString().split('T')[0] for
// business dates: that is the UTC calendar date.
//
// Cutoff hour (0–23) is configurable, first match wins:
//   1. window.CRAVE_BUSINESS_DAY_CUTOFF_HOUR
//   2. localStorage 'crave_business_day_cutoff_hour'
//   3. DEFAULT_CUTOFF_HOUR (5)
//
// Works in the browser (window.BusinessDate + globals) and in Node
// (module.exports) so the Electron main process and tests can use it.
// ══════════════════════════════════════════════════════════════════════════════
(function (root) {
  'use strict';

  var TIME_ZONE = 'Asia/Karachi';
  var DEFAULT_CUTOFF_HOUR = 5;

  var partsFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', hourCycle: 'h23'
  });

  function validHour(value) {
    var n = Number(value);
    return Number.isInteger(n) && n >= 0 && n <= 23 ? n : null;
  }

  function getCutoffHour() {
    var fromWindow = validHour(root && root.CRAVE_BUSINESS_DAY_CUTOFF_HOUR);
    if (fromWindow !== null) return fromWindow;
    try {
      var stored = root && root.localStorage && root.localStorage.getItem('crave_business_day_cutoff_hour');
      var fromStorage = stored === null || stored === undefined || stored === '' ? null : validHour(stored);
      if (fromStorage !== null) return fromStorage;
    } catch (e) { /* storage blocked */ }
    return DEFAULT_CUTOFF_HOUR;
  }

  function karachiParts(at) {
    var out = {};
    partsFormatter.formatToParts(at).forEach(function (p) { out[p.type] = p.value; });
    return { year: Number(out.year), month: Number(out.month), day: Number(out.day), hour: Number(out.hour) };
  }

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function formatUtcDate(d) {
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  }

  // 'YYYY-MM-DD' business date for the given moment (default: now).
  function getBusinessDate(at, cutoffHour) {
    var moment = at instanceof Date ? at : (at === undefined || at === null ? new Date() : new Date(at));
    if (isNaN(moment.getTime())) throw new Error('getBusinessDate: invalid date');
    var cutoff = validHour(cutoffHour);
    if (cutoff === null) cutoff = getCutoffHour();
    var p = karachiParts(moment);
    // Calendar date in Karachi, stepped back one day before the cutoff hour.
    var d = new Date(Date.UTC(p.year, p.month - 1, p.day));
    if (p.hour < cutoff) d.setUTCDate(d.getUTCDate() - 1);
    return formatUtcDate(d);
  }

  // Pure calendar arithmetic on 'YYYY-MM-DD' strings (no timezone involved).
  function addDays(dateStr, days) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr));
    if (!m) throw new Error('addDays: expected YYYY-MM-DD, got ' + dateStr);
    var d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + Number(days)));
    return formatUtcDate(d);
  }

  // 0 = Sunday … 6 = Saturday for a 'YYYY-MM-DD' string.
  function dayOfWeek(dateStr) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr));
    if (!m) throw new Error('dayOfWeek: expected YYYY-MM-DD, got ' + dateStr);
    return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
  }

  // Short weekday label ('Mon', …) for a 'YYYY-MM-DD' string.
  function weekdayLabel(dateStr, locale) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr));
    if (!m) return '';
    var d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
    return d.toLocaleDateString(locale || 'en-PK', { weekday: 'short', timeZone: 'UTC' });
  }

  var api = {
    TIME_ZONE: TIME_ZONE,
    DEFAULT_CUTOFF_HOUR: DEFAULT_CUTOFF_HOUR,
    getCutoffHour: getCutoffHour,
    getBusinessDate: getBusinessDate,
    addDays: addDays,
    dayOfWeek: dayOfWeek,
    weekdayLabel: weekdayLabel
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.BusinessDate = api;
    root.getBusinessDate = getBusinessDate;
  }
})(typeof window !== 'undefined' ? window : globalThis);
