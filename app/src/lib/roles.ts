// Roles, screen access and idle logout (port of renderer/auth.js). What a
// role may read or write is enforced by the database (RLS, migration 0003);
// this only decides which screens to show.
import type { Role } from '../data/types';

export type Screen = 'tables' | 'order' | 'kitchen' | 'billing' | 'bills' | 'reports' | 'menu' | 'stock' | 'losses' | 'staff' | 'settings';

const ACCESS: Record<Screen, Role[]> = {
  tables: ['owner', 'manager', 'cashier'],
  order: ['owner', 'manager', 'cashier'],
  kitchen: ['owner', 'manager', 'cashier', 'kitchen'],
  billing: ['owner', 'manager', 'cashier'],
  bills: ['owner', 'manager', 'cashier'],
  reports: ['owner', 'manager'],
  menu: ['owner', 'manager'],
  stock: ['owner', 'manager'],
  // Everybody who handles food may enter a loss; the records are for the managers.
  losses: ['owner', 'manager', 'cashier', 'kitchen'],
  staff: ['owner', 'manager'],
  settings: ['owner', 'manager'],
};

export function canUse(role: Role | null | undefined, screen: Screen): boolean {
  return !!role && ACCESS[screen].includes(role);
}

export function rolesFor(screen: Screen): Role[] {
  return ACCESS[screen];
}

/** First screen after sign-in. */
export function homeFor(role: Role): string {
  return role === 'kitchen' ? '/kitchen' : '/tables';
}

const LABEL: Record<Role, string> = { owner: 'Owner', manager: 'Manager', cashier: 'Cashier', kitchen: 'Kitchen' };
export const roleLabel = (r: Role) => LABEL[r] ?? r;

/** Roles a signed-in user may create or manage (same rule as crave-auth). */
export function manageableRoles(role: Role): Role[] {
  if (role === 'owner') return ['manager', 'cashier', 'kitchen'];
  if (role === 'manager') return ['cashier', 'kitchen'];
  return [];
}

export const DEFAULT_IDLE_MINUTES: Record<Role, number> = { owner: 30, manager: 30, cashier: 15, kitchen: 120 };

/** settings row 'security' may override: { idleMinutes: { cashier: 10 } }. ≤ 0 disables. */
export function idleMinutesFor(role: Role, security?: unknown): number {
  const custom = security && typeof security === 'object' ? (security as { idleMinutes?: Record<string, unknown> }).idleMinutes : undefined;
  const v = custom?.[role];
  if (v !== undefined && v !== null && Number.isFinite(Number(v))) return Number(v);
  return DEFAULT_IDLE_MINUTES[role] ?? 15;
}

export interface IdleTimer { activity(): void; stop(): void; isRunning(): boolean }

/** Calls onIdle once after timeoutMs without activity(). Timers injectable for tests. */
export function createIdleTimer(opts: {
  timeoutMs: number; onIdle: () => void;
  setTimeout?: (fn: () => void, ms: number) => unknown; clearTimeout?: (h: unknown) => void;
}): IdleTimer {
  const setT = opts.setTimeout ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
  const clearT = opts.clearTimeout ?? (h => globalThis.clearTimeout(h as number));
  let handle: unknown = null;
  let stopped = false;
  const arm = () => {
    if (handle) clearT(handle);
    handle = null;
    if (stopped || !(opts.timeoutMs > 0)) return;
    handle = setT(() => {
      handle = null;
      if (stopped) return;
      stopped = true;
      opts.onIdle();
    }, opts.timeoutMs);
  };
  arm();
  return {
    activity: () => { if (!stopped) arm(); },
    stop: () => { stopped = true; if (handle) clearT(handle); handle = null; },
    isRunning: () => !stopped && !!handle,
  };
}

export const isValidPin = (pin: string) => /^[0-9]{4,8}$/.test(pin);
export const isValidUsername = (u: string) => /^[a-z0-9._-]{3,32}$/.test(u);
