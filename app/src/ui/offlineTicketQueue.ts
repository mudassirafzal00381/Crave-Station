import { create } from 'zustand';
import type { Order } from '../data/types';

/** Orders taken without internet whose kitchen ticket is not on paper yet. key: the outbox entry. */
export const useOfflineTickets = create<{ jobs: { key: string; order: Order }[]; add(key: string, order: Order): void; done(key: string): void }>(set => ({
  jobs: [],
  add: (key, order) => set(s => ({ jobs: [...s.jobs.filter(j => j.key !== key), { key, order }] })),
  done: key => set(s => ({ jobs: s.jobs.filter(j => j.key !== key) })),
}));
