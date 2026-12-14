// Windows and drawers lie on top of each other: Escape closes only the top one,
// and the keys of the screen below are quiet while one is open.
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

const layers: symbol[] = [];
export const layerOpen = () => layers.length > 0;

/** Returns a test: is this the top window now? */
export function useLayer(box: RefObject<HTMLElement | null>, onClose: () => void): () => boolean {
  const close = useRef(onClose);
  const me = useRef<symbol | null>(null);
  useEffect(() => { close.current = onClose; });
  useLayoutEffect(() => { // before the window can be seen, so that a fast key is not lost
    const id = Symbol('layer');
    me.current = id;
    layers.push(id);
    const before = document.activeElement as HTMLElement | null;
    if (!box.current?.contains(before)) box.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || layers.at(-1) !== id) return;
      e.preventDefault();
      close.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      layers.splice(layers.indexOf(id), 1);
      if (before?.isConnected) before.focus?.({ preventScroll: true });
    };
  }, [box]);
  return () => layers.at(-1) === me.current;
}
