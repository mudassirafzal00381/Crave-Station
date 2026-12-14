// The frame of every screen: a bar on top, notices under it, the page below.
// The frame has the height of the window and never scrolls; only the page inside
// does, and on the order screen only its panels (UI rules in CLAUDE.md).
import { useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { useIngredients } from '../data/queries';
import { canUse, homeFor, roleLabel, type Screen } from '../lib/roles';
import { useBrand } from '../state/brand';
import { ConnectionBadge, PinBanner } from './Connection';
import { Drawer } from './Drawer';
import { ErrorBoundary } from './ErrorBoundary';
import { KeepCopy } from './KeepCopy';
import { KitchenLive } from './KitchenLive';
import { OfflineTickets } from './OfflineTickets';
import { OwnerAlerts } from './OwnerAlerts';
import { ReadyWatch } from './ReadyOrders';
import { ShiftBanner } from './ShiftBanner';

/** Everything that is not the order screen. The kitchen role only has the kitchen. */
const LINKS: { to: string; label: string; screen: Screen }[] = [
  { to: '/pos', label: 'Order screen', screen: 'pos' },
  { to: '/bills', label: 'Bills', screen: 'bills' },
  { to: '/shift', label: 'Shift', screen: 'shift' },
  { to: '/losses', label: 'Losses', screen: 'losses' },
  { to: '/kitchen', label: 'Kitchen', screen: 'kitchen' },
  { to: '/reports', label: 'Reports', screen: 'reports' },
  { to: '/owner', label: 'Dashboard', screen: 'owner' },
  { to: '/menu', label: 'Menu', screen: 'menu' },
  { to: '/stock', label: 'Stock', screen: 'stock' },
  { to: '/staff', label: 'Staff', screen: 'staff' },
  { to: '/settings', label: 'Business', screen: 'settings' },
  { to: '/security', label: 'Security', screen: 'security' },
];

export function AppShell() {
  const { profile, signOut } = useAuth();
  const brand = useBrand();
  const { pathname } = useLocation();
  const stock = useIngredients(canUse(profile, 'stock'));
  const alerts = (stock.data ?? []).filter(i => i.active && i.status !== 'ok').length;
  const [more, setMore] = useState(false);
  if (!profile) return null;
  // A cashier sees kitchen orders in the drawer of the order screen, not as a screen of its own.
  const links = LINKS.filter(l => canUse(profile, l.screen) && !(l.screen === 'kitchen' && profile.role === 'cashier'));
  const home = homeFor(profile);
  const name = profile.name || profile.username;
  const onPos = pathname === '/pos';
  return (
    <div className="shell">
      <header className="topbar">
        <Link to={home} className="brand-mark" aria-label={`${brand.name}: ${home === '/pos' ? 'order screen' : 'kitchen'}`}>
          <img src={brand.logo} alt="" onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }} />
          <span className="hide-phone">{brand.name}</span>
        </Link>
        {!onPos && home === '/pos' && <Link to="/pos" className="btn btn-primary">← Orders</Link>}
        <span className="grow" />
        <ConnectionBadge />
        <span className="hide-phone" data-testid="who">{name} · {roleLabel(profile.role)}</span>
        <button type="button" className="btn" onClick={() => setMore(true)}>☰ More{alerts > 0 && <span className="badge badge-amber hide-phone" title="Low or below zero">Stock {alerts}</span>}</button>
      </header>
      <div className="notices">
        {profile.role === 'owner' && <OwnerAlerts />}
        <PinBanner />
        <KitchenLive />
        <OfflineTickets />
        {canUse(profile, 'pos') && <><KeepCopy /><ShiftBanner /><ReadyWatch /></>}
      </div>
      <main className={onPos ? 'main main-fixed' : 'main'}>
        <div className="page"><ErrorBoundary resetKey={pathname}><Outlet /></ErrorBoundary></div>
      </main>
      {more && (
        <Drawer title={`${name} · ${roleLabel(profile.role)}`} side="right" onClose={() => setMore(false)}
          footer={<button type="button" className="btn btn-lg btn-block" onClick={() => void signOut()}>Sign out</button>}>
          <nav className="more-links" aria-label="Main">
            {links.map(l => (
              <NavLink key={l.to} to={l.to} onClick={() => setMore(false)}>
                {l.label}{l.screen === 'stock' && alerts > 0 && <span className="badge badge-amber">{alerts} low</span>}
              </NavLink>
            ))}
          </nav>
        </Drawer>
      )}
    </div>
  );
}
