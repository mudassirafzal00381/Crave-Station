import { create } from 'zustand';

export interface Toast { id: number; text: string; kind: 'ok' | 'error' }

export const useToasts = create<{ toasts: Toast[]; push(text: string, kind?: Toast['kind']): void; dismiss(id: number): void }>((set, get) => ({
  toasts: [],
  push: (text, kind = 'ok') => {
    const id = Date.now() + Math.random();
    set({ toasts: [...get().toasts, { id, text, kind }] });
    setTimeout(() => get().dismiss(id), kind === 'error' ? 6000 : 3000);
  },
  dismiss: id => set({ toasts: get().toasts.filter(t => t.id !== id) }),
}));

export const toast = (text: string) => useToasts.getState().push(text, 'ok');
export const toastError = (e: unknown) => useToasts.getState().push(e instanceof Error ? e.message : String(e), 'error');
