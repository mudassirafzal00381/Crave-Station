// The frame of the owner app (/owner): made for a phone, only for looking. None
// of the POS parts run here, so a phone never takes part in printing or billing.
import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import { watchOwner } from '../../data/owner';
import { keys } from '../../data/queries';
import { swapManifest } from '../../lib/ownerApp';
import { isStandalone } from '../../lib/push';
import { useBrand } from '../../state/brand';
import { ErrorBoundary } from '../../ui/ErrorBoundary';

export default function OwnerLayout() {
  const { signOut } = useAuth();
  const brand = useBrand();
  const loc = useLocation();
  const qc = useQueryClient();
  const [live, setLive] = useState(false);
  useEffect(() => watchOwner(qc, keys.owner, setLive), [qc]);
  useEffect(() => { swapManifest(true); return () => swapManifest(false); }, []);
  return (
    <div className="owner">
      <header className="owner-bar">
        <img src={brand.logo} alt="" onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }} />
        <strong className="grow ellipsis">{brand.name}</strong>
        <span className={'live' + (live ? ' on' : '')} data-testid="live">{live ? 'Live' : 'Connecting…'}</span>
      </header>
      <main className="owner-main">
        <ErrorBoundary resetKey={loc.pathname}><Outlet context={live} /></ErrorBoundary>
        <div className="row between small" style={{ padding: '4px 4px 12px' }}>
          {isStandalone() ? <span /> : <Link to="/tables" className="owner-link">Open the POS</Link>}
          <Link to="/owner/security" className="owner-link">Security</Link>
          <button type="button" className="btn btn-ghost" onClick={() => void signOut()}>Sign out</button>
        </div>
      </main>
      <nav className="owner-tabs" aria-label="Owner">
        <NavLink to="/owner" end>Dashboard</NavLink>
        <NavLink to="/owner/reports">Reports</NavLink>
      </nav>
    </div>
  );
}
