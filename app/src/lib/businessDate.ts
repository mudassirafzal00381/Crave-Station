// Business date (port of renderer/business-date.js): the day runs from the
// cutoff hour (default 05:00) in the business timezone to the same hour next day.
export const DEFAULT_CUTOFF_HOUR = 5;

const formatters = new Map<string, Intl.DateTimeFormat>();
function fmt(timeZone: string) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
    formatters.set(timeZone, f);
  }
  return f;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** 'YYYY-MM-DD' business date for `at` (default now). */
export function getBusinessDate(at: Date = new Date(), cutoffHour = DEFAULT_CUTOFF_HOUR, timeZone = 'Asia/Karachi'): string {
  if (Number.isNaN(at.getTime())) throw new Error('getBusinessDate: invalid date');
  const cutoff = Number.isInteger(cutoffHour) && cutoffHour >= 0 && cutoffHour <= 23 ? cutoffHour : DEFAULT_CUTOFF_HOUR;
  const p: Record<string, number> = {};
  for (const part of fmt(timeZone).formatToParts(at)) if (part.type !== 'literal') p[part.type] = Number(part.value);
  const d = new Date(Date.UTC(p.year ?? 1970, (p.month ?? 1) - 1, p.day ?? 1));
  if ((p.hour ?? 0) < cutoff) d.setUTCDate(d.getUTCDate() - 1);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Short local time for tickets, e.g. "02:35 pm", in the business timezone. */
export function shortTime(at: Date = new Date(), timeZone = 'Asia/Karachi'): string {
  return at.toLocaleTimeString('en-PK', { hour: '2-digit', minute: '2-digit', timeZone });
}

export function dateTimeText(at: Date = new Date(), timeZone = 'Asia/Karachi'): string {
  return at.toLocaleString('en-PK', { timeZone });
}
