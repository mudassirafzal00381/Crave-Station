// Roles, screen access and idle logout (port of renderer/auth.js). What a
// role may read or write is decided by the table role_permissions and enforced
// by the database (RLS and functions, migrations 0018 and 0019); this only
// decides which screens and buttons to show.
import type { Permission, Role } from '../data/types';

/** Whoever is signed in: the role and what the database says it may do. */
export interface Who { role: Role; permissions: readonly Permission[] }

export function can(who: Who | null | undefined, permission: Permission): boolean {
  return !!who && (who.role === 'owner' || who.permissions.includes(permission));
}

export type Screen = 'tables' | 'order' | 'kitchen' | 'billing' | 'bills' | 'reports' | 'menu' | 'stock' | 'losses' | 'staff' | 'payroll' | 'permissions' | 'settings' | 'shift' | 'cash' | 'owner' | 'sync' | 'security';

const NEEDS: Record<Screen, Permission | null> = {
  tables: 'orders', order: 'orders', billing: 'orders', bills: 'orders',
  kitchen: null, sync: null, // everybody
  reports: 'reports', menu: 'menu', stock: 'costs',
  // Everybody who handles food may enter a loss; the records are for the managers.
  losses: 'losses',
  staff: 'staff', payroll: 'payroll', permissions: 'owner_settings', settings: 'settings',
  shift: 'cash', cash: 'cash_review',
  owner: 'reports', security: null, // and only owner and manager, see canUse
};

export function canUse(who: Who | null | undefined, screen: Screen): boolean {
  const p = NEEDS[screen];
  if ((screen === 'owner' || screen === 'security') && who?.role !== 'owner' && who?.role !== 'manager') return false;
  return !!who && (p === null || can(who, p));
}

/** First screen after sign-in. */
export function homeFor(who: Who): string {
  return canUse(who, 'tables') ? '/tables' : '/kitchen';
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
