// White-label brand (port of renderer/brand.js). Live values come from the
// business_settings row; the build-time defaults come from brand.config.json.
import type { Tables } from './database.types';

export interface Brand {
  name: string; tagline: string; address: string; phone: string;
  logo: string; icon: string; currency: string; currencySymbol: string;
  taxPercent: number; serviceChargePercent: number; receiptFooter: string;
  /** Discounts above this % of the subtotal need a manager (enforced by the database). */
  discountApprovalPercent: number;
  /** Rupees of cost above which a stock loss needs a manager. */
  lossApprovalValue: number;
  /** Rupees a shift may be short before the owner gets an alert. */
  cashShortageLimit: number;
  expiryWarningDays: number;
  /** An unfinished kitchen ticket turns red after this. */
  kitchenLateMinutes: number;
  timezone: string; businessDayCutoffHour: number; tableCount: number;
  theme: { primary: string; accent: string; background: string };
}

export const FALLBACK: Brand = {
  name: 'Restaurant', tagline: '', address: '', phone: '',
  logo: '/logo.svg', icon: '/icon.png', currency: 'PKR', currencySymbol: 'Rs', taxPercent: 0,
  serviceChargePercent: 0, receiptFooter: 'Thank you! Please visit again.', timezone: 'Asia/Karachi',
  businessDayCutoffHour: 5, tableCount: 10, discountApprovalPercent: 10, lossApprovalValue: 500, cashShortageLimit: 500, expiryWarningDays: 7, kitchenLateMinutes: 15,
  theme: { primary: '#D62828', accent: '#F77F00', background: '#121212' },
};

const HEX = /^#[0-9a-fA-F]{6}$/;
const str = (v: unknown, max: number, d: string) => (typeof v === 'string' ? v.trim().slice(0, max) : d);
const num = (v: unknown, lo: number, hi: number, d: number) => {
  if (v === null || v === undefined || v === '') return d;
  const n = Number(v);
  return Number.isFinite(n) && n >= lo && n <= hi ? n : d;
};

/** Only https:// URLs or bundled files; "assets/brand/x" (legacy) maps to "/x". */
export function safeLogo(v: unknown, d: string): string {
  if (typeof v !== 'string' || v.includes('..')) return d;
  if (/^https:\/\/[^\s"'<>]+$/.test(v)) return v;
  const m = /^\/?(?:assets\/brand\/)?([A-Za-z0-9_.-]+\.(?:svg|png|jpg|jpeg|webp))$/.exec(v);
  return m ? '/' + m[1] : d;
}

type Src = Partial<Record<string, unknown>> & { theme?: unknown };

/** Accepts a business_settings row (snake_case) or brand.config.json (camelCase). */
export function normalizeBrand(src: Src | null | undefined, base: Brand = FALLBACK): Brand {
  const s = src ?? {};
  const pick = (camel: string, snake?: string) => (s[camel] !== undefined ? s[camel] : snake ? s[snake] : undefined);
  const theme = { ...base.theme };
  const t = s.theme && typeof s.theme === 'object' ? (s.theme as Record<string, unknown>) : {};
  for (const k of ['primary', 'accent', 'background'] as const) if (HEX.test(String(t[k] ?? ''))) theme[k] = String(t[k]);
  const currency = String(pick('currency') ?? '');
  return {
    name: str(pick('name'), 80, base.name) || base.name,
    tagline: str(pick('tagline'), 120, base.tagline),
    address: str(pick('address'), 200, base.address),
    phone: str(pick('phone'), 60, base.phone),
    logo: safeLogo(pick('logo', 'logo_url'), base.logo),
    icon: safeLogo(pick('icon'), base.icon),
    currency: /^[A-Z]{3}$/.test(currency) ? currency : base.currency,
    currencySymbol: str(pick('currencySymbol', 'currency_symbol'), 5, base.currencySymbol) || base.currencySymbol,
    taxPercent: num(pick('taxPercent', 'tax_percent'), 0, 100, base.taxPercent),
    serviceChargePercent: num(pick('serviceChargePercent', 'service_charge_percent'), 0, 100, base.serviceChargePercent),
    receiptFooter: str(pick('receiptFooter', 'receipt_footer'), 300, base.receiptFooter),
    timezone: str(pick('timezone'), 60, base.timezone) || base.timezone,
    businessDayCutoffHour: num(pick('businessDayCutoffHour', 'business_day_cutoff_hour'), 0, 23, base.businessDayCutoffHour),
    tableCount: num(pick('tableCount', 'table_count'), 0, 200, base.tableCount),
    discountApprovalPercent: num(pick('discountApprovalPercent', 'discount_approval_percent'), 0, 100, base.discountApprovalPercent),
    lossApprovalValue: num(pick('lossApprovalValue', 'loss_approval_value'), 0, 1_000_000, base.lossApprovalValue),
    cashShortageLimit: num(pick('cashShortageLimit', 'cash_shortage_limit'), 0, 1_000_000, base.cashShortageLimit),
    expiryWarningDays: num(pick('expiryWarningDays', 'expiry_warning_days'), 0, 365, base.expiryWarningDays),
    kitchenLateMinutes: num(pick('kitchenLateMinutes', 'kitchen_late_minutes'), 1, 240, base.kitchenLateMinutes),
    theme,
  };
}

/** business_settings update row (owner/manager save). */
export function brandToRow(b: Brand): Partial<Tables<'business_settings'>> {
  const n = normalizeBrand(b as unknown as Src);
  return {
    name: n.name, tagline: n.tagline, address: n.address, phone: n.phone,
    logo_url: n.logo.startsWith('https://') ? n.logo : '',
    currency: n.currency, currency_symbol: n.currencySymbol, tax_percent: n.taxPercent,
    service_charge_percent: n.serviceChargePercent, receipt_footer: n.receiptFooter, timezone: n.timezone,
    business_day_cutoff_hour: n.businessDayCutoffHour, table_count: n.tableCount, discount_approval_percent: n.discountApprovalPercent,
    loss_approval_value: n.lossApprovalValue, cash_shortage_limit: n.cashShortageLimit, expiry_warning_days: n.expiryWarningDays,
    kitchen_late_minutes: n.kitchenLateMinutes, theme: n.theme,
  };
}

/** Defaults baked in at build time from brand.config.json. */
export function buildDefaults(): Brand {
  const raw = typeof __BRAND_DEFAULTS__ === 'object' && __BRAND_DEFAULTS__ ? __BRAND_DEFAULTS__ : {};
  return normalizeBrand(raw as Src);
}

/** Writes brand colours into CSS variables and the page title. */
export function applyBrandToDocument(b: Brand, doc: Document = document): void {
  doc.title = `${b.name} POS`;
  const s = doc.documentElement.style;
  s.setProperty('--brand-primary', b.theme.primary);
  s.setProperty('--brand-accent', b.theme.accent);
  s.setProperty('--brand-bg', b.theme.background);
  doc.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]').forEach(l => { l.href = b.icon; });
}
