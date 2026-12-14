import { create } from 'zustand';
import { explain } from '../lib/errors';

export interface Toast { id: number; text: string; kind: 'ok' | 'error'; undo?: () => void }

export const useToasts = create<{ toasts: Toast[]; push(text: string, kind?: Toast['kind'], undo?: () => void): void; dismiss(id: number): void }>((set, get) => ({
  toasts: [],
  push: (text, kind = 'ok', undo) => {
    const id = Date.now() + Math.random();
    // Only the newest Undo is offered: an older one would bring back an older order.
    const old = undo ? get().toasts.filter(t => !t.undo) : get().toasts;
    set({ toasts: [...old.slice(-2), { id, text, kind, undo }] });
    setTimeout(() => get().dismiss(id), kind === 'error' || undo ? 6000 : 3000);
  },
  dismiss: id => set({ toasts: get().toasts.filter(t => t.id !== id) }),
}));

export const toast = (text: string) => useToasts.getState().push(text, 'ok');
/** Says what was done and offers to take it back. */
export const toastUndo = (text: string, undo: () => void) => useToasts.getState().push(text, 'ok', undo);
export const toastError = (e: unknown) => useToasts.getState().push(explain(e), 'error');
/** The order went somewhere else: what was taken out before cannot come back into it. */
export const dropUndo = () => { for (const t of useToasts.getState().toasts) if (t.undo) useToasts.getState().dismiss(t.id); };
