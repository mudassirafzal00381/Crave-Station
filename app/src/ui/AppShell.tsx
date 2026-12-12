import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { canUse, roleLabel, type Screen } from '../lib/roles';
import { useBrand } from '../state/brand';
import { ErrorBoundary } from './ErrorBoundary';

const LINKS: { to: string; label: string; screen: Screen }[] = [
  { to: '/tables', label: 'Tables', screen: 'tables' },
  { to: '/order', label: 'Take Order', screen: 'order' },
  { to: '/kitchen', label: 'Kitchen', screen: 'kitchen' },
  { to: '/billing', label: 'Billing', screen: 'billing' },
  { to: '/bills', label: 'Bills', screen: 'bills' },
  { to: '/reports', label: 'Reports', screen: 'reports' },
  { to: '/menu', label: 'Menu', screen: 'menu' },
  { to: '/staff', label: 'Staff', screen: 'staff' },
  { to: '/settings', label: 'Business', screen: 'settings' },
];

export function AppShell() {
  const { profile, signOut } = useAuth();
  const brand = useBrand();
  const loc = useLocation();
  if (!profile) return null;
  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand-mark">
          <img src={brand.logo} alt="" onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }} />
          <span className="hide-phone">{brand.name}</span>
        </div>
        <nav className="nav" aria-label="Main">
          {LINKS.filter(l => canUse(profile.role, l.screen)).map(l => (
            <NavLink key={l.to} to={l.to}>{l.label}</NavLink>
          ))}
        </nav>
        <div className="row">
          <span className="small muted hide-phone" data-testid="who">{profile.name || profile.username} · {roleLabel(profile.role)}</span>
          <button type="button" className="btn btn-ghost" onClick={() => void signOut()}>Sign out</button>
        </div>
      </header>
      <main className="main">
        <ErrorBoundary resetKey={loc.pathname}><Outlet /></ErrorBoundary>
      </main>
    </div>
  );
}
