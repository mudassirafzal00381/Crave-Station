import { canUse, createIdleTimer, homeFor, idleMinutesFor, isValidPin, manageableRoles } from './roles';

describe('screen access by role', () => {
  it('cashier takes orders and bills, but cannot open menu admin or staff', () => {
    expect(['tables', 'order', 'kitchen', 'billing'].every(s => canUse('cashier', s as never))).toBe(true);
    expect(canUse('cashier', 'menu')).toBe(false);
    expect(canUse('cashier', 'staff')).toBe(false);
    expect(canUse('cashier', 'bills')).toBe(true);
    expect(canUse('cashier', 'reports')).toBe(false);
    expect(canUse('cashier', 'stock') || canUse('kitchen', 'stock')).toBe(false);
    // Everybody who handles food can enter a loss.
    expect(canUse('cashier', 'losses') && canUse('kitchen', 'losses')).toBe(true);
  });
  it('kitchen sees only the kitchen list', () => {
    expect(canUse('kitchen', 'kitchen')).toBe(true);
    expect(canUse('kitchen', 'billing')).toBe(false);
    expect(canUse('kitchen', 'order')).toBe(false);
    expect(homeFor('kitchen')).toBe('/kitchen');
  });
  it('owner and manager may use everything', () => {
    expect(canUse('owner', 'settings') && canUse('manager', 'menu')).toBe(true);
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
