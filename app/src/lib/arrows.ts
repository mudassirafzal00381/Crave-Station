// Arrow keys in a grid of buttons: to the nearest one in that direction.
export interface Box { left: number; top: number; width: number; height: number }
const KEYS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as const;
export const isArrow = (key: string): key is keyof typeof KEYS => key in KEYS;

/** Index of the next box, or -1 when there is none in that direction. */
export function nextBox(boxes: Box[], from: number, key: keyof typeof KEYS): number {
  const me = boxes[from];
  if (!me) return boxes.length ? 0 : -1;
  const [dx, dy] = KEYS[key];
  const mid = (b: Box) => [b.left + b.width / 2, b.top + b.height / 2] as const;
  const [x, y] = mid(me);
  let best = -1, bestAt = Infinity;
  boxes.forEach((b, i) => {
    const [bx, by] = mid(b);
    const along = (bx - x) * dx + (by - y) * dy, across = Math.abs(dx ? by - y : bx - x);
    if (i === from || along < 4 || (dx && across > me.height / 2)) return;
    const far = along + across * 3;
    if (far < bestAt) { bestAt = far; best = i; }
  });
  return best;
}

/** Moves the focus inside a box of buttons. True when the key was used. */
export function moveFocus(inside: HTMLElement, key: string): boolean {
  if (!isArrow(key)) return false;
  const list = [...inside.querySelectorAll<HTMLElement>('button:not(:disabled)')];
  const to = nextBox(list.map(b => b.getBoundingClientRect()), list.indexOf(document.activeElement as HTMLElement), key);
  if (to < 0) return false;
  list[to]!.focus();
  list[to]!.scrollIntoView({ block: 'nearest' });
  return true;
}
