// /owner can be installed as an app of its own: while such a page is open, the
// browser is given the owner manifest instead of the one of the POS.
export const isOwnerPath = (path: string) => path === '/owner' || path.startsWith('/owner/');
export const OWNER_MANIFEST = '/owner.webmanifest';

export function swapManifest(owner: boolean, doc: Document = document): void {
  let link = doc.querySelector<HTMLLinkElement>('link[rel="manifest"]');
  if (!link) {
    if (!owner) return;
    link = doc.createElement('link');
    link.rel = 'manifest';
    doc.head.append(link);
  }
  link.dataset.pos ??= link.getAttribute('href') ?? '';
  const want = owner ? OWNER_MANIFEST : link.dataset.pos;
  if (want && link.getAttribute('href') !== want) link.setAttribute('href', want);
}

export type OwnerRange = 'today' | 'week' | 'month' | 'custom';
/** First and last business day. A week starts on Monday; week and month end today. */
export function rangeDays(range: OwnerRange, today: string, from: string, to: string): [string, string] {
  if (range === 'custom') return from && to ? (from <= to ? [from, to] : [to, from]) : [today, today];
  if (range === 'today') return [today, today];
  if (range === 'month') return [today.slice(0, 8) + '01', today];
  const d = new Date(today + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return [d.toISOString().slice(0, 10), today];
}
