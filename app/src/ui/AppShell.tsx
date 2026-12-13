import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { useIngredients } from '../data/queries';
import { canUse, roleLabel, type Screen } from '../lib/roles';
import { useBrand } from '../state/brand';
import { ConnectionBadge, PinBanner } from './Connection';
import { ErrorBoundary } from './ErrorBoundary';
import { KeepCopy } from './KeepCopy';
import { KitchenLive } from './KitchenLive';
import { OfflineTickets } from './OfflineTickets';
import { OwnerAlerts } from './OwnerAlerts';
import { ReadyOrders } from './ReadyOrders';
import { ShiftBanner } from './ShiftBanner';

const LINKS: { to: string; label: string; screen: Screen }[] = [
  { to: '/tables', label: 'Tables', screen: 'tables' },
  { to: '/order', label: 'Take Order', screen: 'order' },
  { to: '/kitchen', label: 'Kitchen', screen: 'kitchen' },
  { to: '/billing', label: 'Billing', screen: 'billing' },
  { to: '/bills', label: 'Bills', screen: 'bills' },
  { to: '/shift', label: 'Shift', screen: 'shift' },
  { to: '/reports', label: 'Reports', screen: 'reports' },
  { to: '/owner', label: 'Dashboard', screen: 'owner' },
  { to: '/menu', label: 'Menu', screen: 'menu' },
  { to: '/stock', label: 'Stock', screen: 'stock' },
  { to: '/losses', label: 'Losses', screen: 'losses' },
  { to: '/staff', label: 'Staff', screen: 'staff' },
  { to: '/settings', label: 'Business', screen: 'settings' },
  { to: '/security', label: 'Security', screen: 'security' },
];

export function AppShell() {
  const { profile, signOut } = useAuth();
  const brand = useBrand();
  const loc = useLocation();
  const stock = useIngredients(canUse(profile, 'stock'));
  const alerts = (stock.data ?? []).filter(i => i.active && i.status !== 'ok').length;
  if (!profile) return null;
  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand-mark">
          <img src={brand.logo} alt="" onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }} />
          <span className="hide-phone">{brand.name}</span>
        </div>
        <nav className="nav" aria-label="Main">
          {LINKS.filter(l => canUse(profile, l.screen)).map(l => (
            <NavLink key={l.to} to={l.to}>
              {l.label}{l.screen === 'stock' && alerts > 0 && <span className="badge badge-amber" style={{ marginLeft: 6 }} title="Low or below zero">{alerts}</span>}
            </NavLink>
          ))}
        </nav>
        <div className="row">
          <ConnectionBadge />
          <span className="small muted hide-phone" data-testid="who">{profile.name || profile.username}<br />{roleLabel(profile.role)}</span>
          <button type="button" className="btn btn-ghost" onClick={() => void signOut()}>Sign out</button>
        </div>
      </header>
      <main className="main">
        {profile.role === 'owner' && <OwnerAlerts />}
        <PinBanner />
        <KitchenLive />
        <OfflineTickets />
        {canUse(profile, 'tables') && <><KeepCopy /><ShiftBanner /><ReadyOrders /></>}
        <ErrorBoundary resetKey={loc.pathname}><Outlet /></ErrorBoundary>
      </main>
    </div>
  );
}
