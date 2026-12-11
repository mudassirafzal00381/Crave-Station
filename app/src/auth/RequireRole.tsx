import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { canUse, homeFor, type Screen } from '../lib/roles';
import { useAuth } from './AuthContext';
import { Spinner } from '../ui/Spinner';

/** Route guard: signed in, and the role may use this screen. */
export function RequireRole({ screen, children }: { screen?: Screen; children: ReactNode }) {
  const { status, profile } = useAuth();
  const loc = useLocation();
  if (status === 'loading') return <Spinner label="Checking sign-in…" />;
  if (status !== 'signedIn' || !profile) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  if (screen && !canUse(profile.role, screen)) return <Navigate to={homeFor(profile.role)} replace />;
  return <>{children}</>;
}
