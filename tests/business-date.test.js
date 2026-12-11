// Phase 1 #1 — business date in Asia/Karachi with a configurable cutoff hour.
const test = require('node:test');
const assert = require('node:assert/strict');
const { getBusinessDate, addDays, dayOfWeek, weekdayLabel, DEFAULT_CUTOFF_HOUR } = require('../renderer/business-date.js');

// Pakistan is UTC+5 all year (no DST): 02:00 PKT on 12 Dec = 21:00 UTC on 11 Dec.
const pkt = (iso) => new Date(iso + '+05:00');

test('default cutoff is 05:00', () => {
  assert.equal(DEFAULT_CUTOFF_HOUR, 5);
});

test('a sale at 02:00 PKT belongs to the previous business day', () => {
  assert.equal(getBusinessDate(pkt('2026-12-12T02:00:00')), '2026-12-11');
});

test('04:59 PKT is still the previous day, 05:00 PKT starts the new day', () => {
  assert.equal(getBusinessDate(pkt('2026-12-12T04:59:59')), '2026-12-11');
  assert.equal(getBusinessDate(pkt('2026-12-12T05:00:00')), '2026-12-12');
});

test('late evening sale stays on the same day', () => {
  assert.equal(getBusinessDate(pkt('2026-12-11T23:30:00')), '2026-12-11');
});

test('result does not depend on the device time zone', () => {
  // Same instant expressed in UTC: 2026-12-11T21:00:00Z == 02:00 PKT on the 12th.
  assert.equal(getBusinessDate(new Date('2026-12-11T21:00:00Z')), '2026-12-11');
});

test('cutoff hour is configurable', () => {
  const at = pkt('2026-12-12T02:00:00');
  assert.equal(getBusinessDate(at, 0), '2026-12-12', 'midnight cutoff: calendar date');
  assert.equal(getBusinessDate(at, 3), '2026-12-11', '03:00 cutoff: previous day');
  assert.equal(getBusinessDate(pkt('2026-12-12T03:30:00'), 3), '2026-12-12');
});

test('cutoff can come from window.CRAVE_BUSINESS_DAY_CUTOFF_HOUR', () => {
  globalThis.CRAVE_BUSINESS_DAY_CUTOFF_HOUR = 0;
  try {
    assert.equal(getBusinessDate(pkt('2026-12-12T02:00:00')), '2026-12-12');
  } finally {
    delete globalThis.CRAVE_BUSINESS_DAY_CUTOFF_HOUR;
  }
});

test('month and year boundaries roll back correctly', () => {
  assert.equal(getBusinessDate(pkt('2027-01-01T01:00:00')), '2026-12-31');
  assert.equal(getBusinessDate(pkt('2028-03-01T04:00:00')), '2028-02-29'); // leap year
});

test('date helpers used by reports', () => {
  assert.equal(addDays('2026-12-11', -1), '2026-12-10');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(dayOfWeek('2026-12-11'), 5); // Friday
  assert.equal(weekdayLabel('2026-12-11', 'en-US'), 'Fri');
});
