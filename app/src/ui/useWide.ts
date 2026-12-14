import { useSyncExternalStore } from 'react';

/** Room for three panes beside each other: PC and tablet held sideways. */
const query = () => window.matchMedia('(min-width: 900px)');
const subscribe = (tell: () => void) => { const q = query(); q.addEventListener('change', tell); return () => q.removeEventListener('change', tell); };
export const useWide = () => useSyncExternalStore(subscribe, () => query().matches);

/** A mouse and a keyboard: only there a field gets the focus by itself, because on a tablet that opens the keyboard. */
export const hasMouse = () => window.matchMedia('(hover: hover) and (pointer: fine)').matches;
