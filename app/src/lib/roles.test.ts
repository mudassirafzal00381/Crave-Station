import { can, canUse, createIdleTimer, homeFor, idleMinutesFor, isValidPin, manageableRoles, type Who } from './roles';
import type { Permission, Role } from '../data/types';

// The database's starting values (0018).
const P: Partial<Record<Role, Permission[]>> = {
  manager: ['orders', 'cash', 'losses', 'menu', 'recipes', 'purchases', 'stock', 'costs', 'reports', 'cash_review', 'payroll', 'staff', 'settings'],
  cashier: ['orders', 'cash', 'losses'], kitchen: [],
};
const who = (role: Role): Who => ({ role, permissions: P[role] ?? [] });

describe('screen access by role', () => {
  it('cashier takes orders and bills, but cannot open menu admin or staff', () => {
    expect(['tables', 'order', 'kitchen', 'billing'].every(s => canUse(who('cashier'), s as never))).toBe(true);
    expect(canUse(who('cashier'), 'menu')).toBe(false);
    expect(canUse(who('cashier'), 'staff')).toBe(false);
    expect(canUse(who('cashier'), 'bills')).toBe(true);
    expect(canUse(who('cashier'), 'reports')).toBe(false);
    expect(canUse(who('cashier'), 'stock') || canUse(who('kitchen'), 'stock')).toBe(false);
    // Everybody who handles food can enter a loss.
    expect(canUse(who('cashier'), 'losses')).toBe(true);
    expect(canUse(who('kitchen'), 'losses')).toBe(false);
  });
  it('kitchen sees only the kitchen list', () => {
    expect(canUse(who('kitchen'), 'kitchen')).toBe(true);
    expect(canUse(who('kitchen'), 'billing')).toBe(false);
    expect(canUse(who('kitchen'), 'order')).toBe(false);
    expect(homeFor(who('kitchen'))).toBe('/kitchen');
  });
  it('owner and manager may use everything', () => {
    expect(canUse(who('owner'), 'settings') && canUse(who('manager'), 'menu')).toBe(true);
    expect(canUse(who('owner'), 'permissions')).toBe(true);
    expect(canUse(who('manager'), 'permissions')).toBe(false);
  });
  it('what the owner switched off disappears', () => {
    const m: Who = { role: 'manager', permissions: ['orders'] };
    expect(can(m, 'menu') || canUse(m, 'reports') || canUse(m, 'shift')).toBe(false);
    expect(homeFor({ role: 'cashier', permissions: [] })).toBe('/kitchen');
  });
  it('nobody signed in may use nothing', () => {
    expect(canUse(null, 'kitchen')).toBe(false);
  });
  it('owner manages manager/cashier/kitchen; manager only cashier/kitchen', () => {
    expect(manageableRoles('owner')).toEqual(['manager', 'cashier', 'kitchen']);
    expect(manageableRoles('manager')).toEqual(['cashier', 'kitchen']);
    expect(manageableRoles('cashier')).toEqual([]);
  });
});

describe('idle logout', () => {
  it('defaults: cashier 15, owner 30, kitchen 120; settings can override', () => {
    expect(idleMinutesFor('cashier')).toBe(15);
    expect(idleMinutesFor('owner')).toBe(30);
    expect(idleMinutesFor('kitchen')).toBe(120);
    expect(idleMinutesFor('cashier', { idleMinutes: { cashier: 5 } })).toBe(5);
  });
  it('fires once after the timeout and activity restarts the countdown', () => {
    vi.useFakeTimers();
    const onIdle = vi.fn();
    const t = createIdleTimer({ timeoutMs: 1000, onIdle });
    vi.advanceTimersByTime(900);
    t.activity();
    vi.advanceTimersByTime(900);
    expect(onIdle).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(onIdle).toHaveBeenCalledTimes(1);
    t.activity();
    vi.advanceTimersByTime(5000);
    expect(onIdle).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
  it('0 minutes disables it', () => {
    vi.useFakeTimers();
    const onIdle = vi.fn();
    const t = createIdleTimer({ timeoutMs: 0, onIdle });
    vi.advanceTimersByTime(1e9);
    expect(onIdle).not.toHaveBeenCalled();
    expect(t.isRunning()).toBe(false);
    vi.useRealTimers();
  });
  it('PIN is 4 to 8 digits', () => {
    expect(['1234', '12345678'].every(isValidPin)).toBe(true);
    expect(['123', '123456789', '12a4', ''].some(isValidPin)).toBe(false);
  });
});
