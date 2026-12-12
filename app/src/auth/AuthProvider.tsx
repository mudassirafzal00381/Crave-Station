// Session, profile and idle logout on top of the Phase 2 backend:
//  * Owner: Supabase Auth email + password.
//  * Staff: username + PIN through the crave-auth Edge Function (bcrypt,
//    lockout after 5 wrong PINs), which returns a session.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Session } from '@supabase/supabase-js';
import { fetchProfile, fetchSecuritySettings } from '../data/api';
import type { Profile } from '../data/types';
import { createIdleTimer, idleMinutesFor, isValidPin } from '../lib/roles';
import { callAuthFunction, onSessionEnded, supabase } from '../lib/supabase';
import { useCart } from '../state/cart';
import { AuthContext, type AuthStatus, type AuthValue } from './AuthContext';

const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'wheel'] as const;

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [profile, setProfile] = useState<Profile | null>(null);
  const [endReason, setEndReason] = useState<string | null>(null);
  const loadedFor = useRef<string | null>(null);

  const signOut = useCallback(async (reason?: string) => {
    setEndReason(reason ?? null);
    loadedFor.current = null;
    // 'local': only this device. The default signs the same account out everywhere.
    await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
    setProfile(null);
    setStatus('signedOut');
    qc.clear();
  }, [qc]);

  const loadSession = useCallback(async (session: Session | null) => {
    if (!session) {
      loadedFor.current = null;
      setProfile(null);
      setStatus('signedOut');
      return;
    }
    if (loadedFor.current === session.user.id) return;
    loadedFor.current = session.user.id;
    try {
      const p = await fetchProfile(session.user.id);
      if (!p || !p.active) {
        await signOut('inactive');
        return;
      }
      setProfile(p);
      setEndReason(null);
      setStatus('signedIn');
    } catch {
      loadedFor.current = null;
      setStatus('signedOut');
    }
  }, [signOut]);

  useEffect(() => {
    let alive = true;
    supabase.auth.getSession().then(({ data }) => { if (alive) void loadSession(data.session); });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      // Do not await Supabase calls inside this callback (supabase-js deadlock).
      setTimeout(() => { if (alive) void loadSession(session); }, 0);
    });
    return () => { alive = false; sub.subscription.unsubscribe(); };
  }, [loadSession]);

  // The server no longer knows this session: show the login screen, not a dead page.
  useEffect(() => {
    onSessionEnded(() => { void signOut('expired'); });
    return () => onSessionEnded(null);
  }, [signOut]);

  // Idle logout: owner/manager 30 min, cashier 15, kitchen 120 (settings 'security' may override).
  useEffect(() => {
    if (status !== 'signedIn' || !profile) return;
    let timer: ReturnType<typeof createIdleTimer> | null = null;
    let cancelled = false;
    const onActivity = () => timer?.activity();
    fetchSecuritySettings().catch(() => null).then(security => {
      if (cancelled) return;
      const minutes = idleMinutesFor(profile.role, security);
      timer = createIdleTimer({ timeoutMs: minutes * 60_000, onIdle: () => { useCart.getState().reset(); void signOut('idle'); } });
      ACTIVITY_EVENTS.forEach(e => window.addEventListener(e, onActivity, { passive: true }));
    });
    return () => {
      cancelled = true;
      timer?.stop();
      ACTIVITY_EVENTS.forEach(e => window.removeEventListener(e, onActivity));
    };
  }, [status, profile, signOut]);

  const signInOwner = useCallback(async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
    if (error) throw new Error(error.message === 'Invalid login credentials' ? 'Wrong email or password' : error.message);
  }, []);

  const signInPin = useCallback(async (username: string, pin: string) => {
    const u = username.trim().toLowerCase();
    if (!u) throw new Error('Enter your username');
    if (!isValidPin(pin)) throw new Error('PIN must be 4 to 8 digits');
    let res: { session?: { access_token: string; refresh_token: string } };
    try {
      res = await callAuthFunction('pin_login', { username: u, pin });
    } catch (e) {
      const err = e as Error & { status?: number };
      if (err.status === 401) throw new Error('Wrong username or PIN', { cause: e });
      throw err;
    }
    if (!res.session) throw new Error('Login unavailable');
    const { error } = await supabase.auth.setSession(res.session);
    if (error) throw new Error(error.message);
  }, []);

  const value = useMemo<AuthValue>(() => ({ status, profile, endReason, signInOwner, signInPin, signOut }),
    [status, profile, endReason, signInOwner, signInPin, signOut]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
