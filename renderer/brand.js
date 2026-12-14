// Brand / business settings for the whole app (white-label).
//
// One source of truth at run time: the business_settings row in Supabase
// (Settings → Business & Brand). Before sign-in, offline, and on a brand-new
// install, the defaults from brand.config.json are used (scripts/apply-brand.js
// writes them to renderer/brand-defaults.js as window.CRAVE_BRAND_DEFAULTS).
//
// Every screen, receipt, KOT, page title and the splash read from
// CraveBrand.current(); nothing else in the app may hard-code a business name.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CraveBrand = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const FALLBACK = {
    name: 'Restaurant', tagline: '', address: '', phone: '',
    logo: 'assets/brand/logo.png', icon: 'assets/brand/icon.png',
    currency: 'PKR', currencySymbol: 'Rs', taxPercent: 0, serviceChargePercent: 0,
    receiptFooter: 'Thank you! Please visit again.', timezone: 'Asia/Karachi',
    businessDayCutoffHour: 5, tableCount: 10,
    theme: { primary: '#D62828', accent: '#F77F00', background: '#121212' },
  };

  const HEX = /^#[0-9a-fA-F]{6}$/;
  const str = (v, max, dflt) => (typeof v === 'string' ? v.trim().slice(0, max) : dflt);
  const num = (v, lo, hi, dflt) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= lo && n <= hi ? n : dflt;
  };
  const safeLogo = (v, dflt) =>
    typeof v === 'string' && (/^https:\/\/[^\s"'<>]+$/.test(v) || /^assets\/[A-Za-z0-9_./-]+$/.test(v)) && !v.includes('..') ? v : dflt;

  // Accepts a business_settings row (snake_case) or a config object
  // (camelCase) and returns a clean brand object. Bad values fall back.
  function normalize(src, base) {
    const b = Object.assign({}, FALLBACK, base || {});
    const s = src || {};
    const pick = (camel, snake) => (s[camel] !== undefined ? s[camel] : s[snake]);
    const theme = Object.assign({}, b.theme);
    const t = s.theme && typeof s.theme === 'object' ? s.theme : {};
    for (const k of ['primary', 'accent', 'background']) if (HEX.test(t[k] || '')) theme[k] = t[k];
    return {
      name: str(pick('name'), 80, b.name) || b.name,
      tagline: str(pick('tagline'), 120, b.tagline),
      address: str(pick('address'), 200, b.address),
      phone: str(pick('phone'), 60, b.phone),
      logo: safeLogo(pick('logo', 'logo_url'), b.logo) || b.logo,
      icon: safeLogo(pick('icon'), b.icon) || b.icon,
      currency: /^[A-Z]{3}$/.test(pick('currency') || '') ? pick('currency') : b.currency,
      currencySymbol: str(pick('currencySymbol', 'currency_symbol'), 5, b.currencySymbol) || b.currencySymbol,
      taxPercent: num(pick('taxPercent', 'tax_percent'), 0, 100, b.taxPercent),
      serviceChargePercent: num(pick('serviceChargePercent', 'service_charge_percent'), 0, 100, b.serviceChargePercent),
      receiptFooter: str(pick('receiptFooter', 'receipt_footer'), 300, b.receiptFooter),
      timezone: str(pick('timezone'), 60, b.timezone) || b.timezone,
      businessDayCutoffHour: num(pick('businessDayCutoffHour', 'business_day_cutoff_hour'), 0, 23, b.businessDayCutoffHour),
      tableCount: num(pick('tableCount', 'table_count'), 0, 200, b.tableCount),
      theme,
    };
  }

  // Row shape for business_settings (owner/manager save).
  function toRow(b) {
    const n = normalize(b);
    return {
      name: n.name, tagline: n.tagline, address: n.address, phone: n.phone,
      logo_url: n.logo === FALLBACK.logo ? '' : n.logo,
      currency: n.currency, currency_symbol: n.currencySymbol,
      tax_percent: n.taxPercent, service_charge_percent: n.serviceChargePercent,
      receipt_footer: n.receiptFooter, timezone: n.timezone,
      business_day_cutoff_hour: n.businessDayCutoffHour, table_count: n.tableCount, theme: n.theme,
    };
  }

  const defaults = () =>
    normalize((typeof window !== 'undefined' && window.CRAVE_BRAND_DEFAULTS) || {});
  let state = defaults();
  const listeners = [];

  function current() { return state; }
  function set(src) {
    state = normalize(src, defaults());
    listeners.forEach(fn => { try { fn(state); } catch (e) { /* ignore */ } });
    return state;
  }
  function onChange(fn) { listeners.push(fn); }

  // Loads the live settings. Signed-in users read every column; before
  // sign-in only the public columns are readable (migration 0005).
  async function load(client) {
    if (!client) return state;
    try {
      const sess = client.auth && client.auth.getSession ? await client.auth.getSession() : null;
      if (sess && sess.data && sess.data.session) {
        const { data, error } = await client.from('business_settings').select('*').eq('id', 1).maybeSingle();
        if (!error && data) return set(data);
      }
      const pub = await client.from('business_settings').select('id,name,tagline,logo_url,theme').eq('id', 1).maybeSingle();
      if (!pub.error && pub.data) return set(Object.assign({}, state, pub.data, { logo_url: pub.data.logo_url }));
    } catch (e) { /* offline: keep defaults */ }
    return state;
  }

  // Integer paisa → "Rs 1,250" (or "Rs 1,250.50" when there are paisa).
  function money(paisa, brand) {
    const b = brand || state;
    const p = Math.round(Number(paisa) || 0);
    const neg = p < 0;
    const abs = Math.abs(p);
    const rupees = Math.floor(abs / 100);
    const rest = abs % 100;
    const txt = rupees.toLocaleString('en-US') + (rest ? '.' + String(rest).padStart(2, '0') : '');
    return (neg ? '-' : '') + b.currencySymbol + ' ' + txt;
  }

  // Writes the brand into the page: title, [data-brand] texts, logos, colours.
  function apply(doc, brand) {
    const b = brand || state;
    if (!doc) return;
    const suffix = doc.documentElement && doc.documentElement.getAttribute('data-title-suffix');
    doc.title = b.name + (suffix ? ' — ' + suffix : ' POS');
    doc.querySelectorAll('[data-brand]').forEach(el => {
      const key = el.getAttribute('data-brand');
      const val = key === 'name-upper' ? b.name.toUpperCase() : (b[key] == null ? '' : String(b[key]));
      el.textContent = val;
      if (el.hasAttribute('data-brand-hide-empty')) el.style.display = val ? '' : 'none';
    });
    doc.querySelectorAll('img[data-brand-logo]').forEach(img => {
      img.src = b.logo;
      img.alt = b.name + ' logo';
    });
    doc.querySelectorAll('link[rel~="icon"]').forEach(l => { l.href = b.icon; });
    const rootEl = doc.documentElement;
    if (rootEl && rootEl.style) {
      rootEl.style.setProperty('--brand-primary', b.theme.primary);
      rootEl.style.setProperty('--brand-accent', b.theme.accent);
      rootEl.style.setProperty('--gold', b.theme.accent);
      rootEl.style.setProperty('--gold2', b.theme.accent);
    }
  }

  return { FALLBACK, normalize, toRow, current, set, onChange, load, money, apply, defaults };
});
