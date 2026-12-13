// Numbers for the charts of the owner app.
/** 1, 2 or 5 times a power of ten: at most four steps up to the largest value. */
export function axisTop(max: number): { top: number; step: number } {
  if (max <= 0) return { top: 1, step: 1 };
  const raw = max / 3;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map(f => f * power).find(s => s >= raw)!;
  return { top: Math.ceil(max / step) * step, step };
}
export const compact = (n: number) =>
  Math.abs(n) >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}M` : Math.abs(n) >= 10_000 ? `${+(n / 1000).toFixed(1)}K` : n.toLocaleString('en-US');

/** The hours from the first to the last sale, at least eight of them. */
export function busyHours<T extends { bills: number }>(points: T[]): T[] {
  let a = points.findIndex(p => p.bills > 0);
  if (a < 0) return points.slice(6, 22);
  let b = points.length - 1 - [...points].reverse().findIndex(p => p.bills > 0);
  while (b - a < 7) { if (a > 0) a--; if (b < points.length - 1 && b - a < 7) b++; }
  return points.slice(a, b + 1);
}
