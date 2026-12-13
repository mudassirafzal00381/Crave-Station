// Session, profile and idle logout on top of the Phase 2 backend:
//  * Owner: email + password through crave-auth (which counts wrong ones), then
//    always the code of the authenticator app; managers may switch that on too.
//    The database gives no rights before that (migration 0027); my_session says
//    which step is missing, and also when another device has ended this session.
//  * Staff: username + PIN through the crave-auth Edge Function (bcrypt,
//    lockout after 5 wrong PINs), which returns a session.
//  * Without internet: whoever is signed in stays signed in, also after a
//    reload; staff can sign in with a PIN used here in the last 24 hours
//    (offlineLogin.ts). Such a session works on this device only, until the
//    server has checked the PIN.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Session } from '@supabase/supabase-js';
import { fetchProfile, fetchSecuritySettings } from '../data/api';
import { refreshBilling } from '../data/queries';
import { onSynced, registerDevice, setOutboxUser, startOutbox, sync } from '../data/outbox';
import { fetchMySession, type SessionState } from '../data/security';
import type { Profile } from '../data/types';
import { isNoInternet, setNeedsSignIn, useNet } from '../lib/net';
import { createIdleTimer, idleMinutesFor, isValidPin } from '../lib/roles';
import { callAuthFunction, forgetSession, fullSession, onSessionEnded, storedSession, supabase } from '../lib/supabase';
import { useCart } from '../state/cart';
import { AuthContext, type AuthStatus, type AuthValue } from './AuthContext';
import { checkPin, cleanStaff, forgetStaff, offlineSession, rememberPin, updateStaff } from './offlineLogin';

/** How soon a device notices that it was signed out from elsewhere (the database refuses it at once). */
const LOOK_MS = 60_000;
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'wheel'] as const;

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [profile, setProfile] = useState<Profile | null>(null);
  const [endReason, setEndReason] = useState<string | null>(null);
  const loadedFor = useRef<string | null>(null);
  /** The PIN typed without internet, only in memory: the server checks it as soon as it answers. */
  const typedPin = useRef<string | null>(null);
  const reachable = useNet(s => s.reachable);
  const needsSignIn = useNet(s => s.needsSignIn);

  const signOut = useCallback(async (reason?: string) => {
    setEndReason(reason ?? null);
    loadedFor.current = null;
    typedPin.current = null;
    offlineSession.set(null);
    setNeedsSignIn(false);
    setOutboxUser(null);
    // 'local': only this device. The default signs the same account out everywhere.
    await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
    forgetSession(); // without internet Supabase leaves it
    fullSession.forget();
    setProfile(null);
    setStatus('signedOut');
    qc.clear();
  }, [qc]);

  const enter = useCallback((p: Profile) => {
    setOutboxUser(p);
    setProfile(p);
    setEndReason(null);
    setStatus('signedIn');
  }, []);

  const loadSession = useCallback(async (given: Session | null) => {
    if (offlineSession.get() && !given) return;
    // An old token that could not be renewed without internet is not a sign-out.
    const session = given ?? (useNet.getState().reachable ? null : storedSession());
    if (!session) {
      loadedFor.current = null;
      setOutboxUser(null);
      setProfile(null);
      setStatus('signedOut');
      return;
    }
    if (loadedFor.current === session.user.id) return;
    loadedFor.current = session.user.id;
    try {
      let state: SessionState;
      try {
        state = (await fetchMySession()).state;
      } catch (e) {
        if (!isNoInternet(e)) throw e;
        // Without internet only a sign-in that was complete before goes on.
        if (!fullSession.is(session)) { loadedFor.current = null; setEndReason('internet'); setStatus('signedOut'); return; }
        state = 'ok';
      }
      if (state === 'ended') { await signOut('expired'); return; }
      if (state !== 'ok') {
        // From now on this account needs the code, and that needs the internet.
        void forgetStaff(session.user.id).catch(() => undefined);
        setOutboxUser(null);
        setProfile(null);
        setEndReason(null);
        setStatus(state === 'setup_needed' ? 'setup' : 'code');
        return;
      }
      fullSession.remember(session);
      // The live connection still has the token from before the code, which may read nothing.
      await supabase.realtime.setAuth().catch(() => undefined);
      const p = await fetchProfile(session.user.id);
      if (!p || !p.active) {
        await signOut('inactive');
        return;
      }
      enter(p);
      void updateStaff(p).catch(() => undefined);
      // What waits from before can go now.
      void registerDevice().catch(() => undefined).then(sync);
    } catch {
      loadedFor.current = null;
      setStatus('signedOut');
    }
  }, [signOut, enter]);

  const recheck = useCallback(async () => {
    loadedFor.current = null;
    const { data } = await supabase.auth.getSession();
    await loadSession(data.session);
  }, [loadSession]);

  // Sends what waits, for as long as the app is open.
  useEffect(() => startOutbox(), []);
  useEffect(() => { void cleanStaff().catch(() => undefined); }, []);

  useEffect(() => {
    let alive = true;
    const offline = offlineSession.get();
    if (offline) {
      setNeedsSignIn(true);
      void Promise.resolve(offline).then(p => { if (alive) enter(p); });
    } else supabase.auth.getSession().then(({ data }) => { if (alive) void loadSession(data.session); });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      // Do not await Supabase calls inside this callback (supabase-js deadlock).
      setTimeout(() => { if (alive) void loadSession(session); }, 0);
    });
    return () => { alive = false; sub.subscription.unsubscribe(); };
  }, [loadSession, enter]);

  // The server no longer knows this session: show the login screen, not a dead page.
  useEffect(() => {
    onSessionEnded(reason => { void signOut(reason); });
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
    const res = await callAuthFunction<{ session?: { access_token: string; refresh_token: string } }>('owner_login', { email: email.trim().toLowerCase(), password });
    if (!res.session) throw new Error('Login unavailable');
    const { error } = await supabase.auth.setSession(res.session);
    if (error) throw new Error(error.message);
  }, []);

  /** The server checks the PIN and gives a session. */
  const serverPin = useCallback(async (u: string, pin: string) => {
    let res: { session?: { access_token: string; refresh_token: string } };
    try {
      res = await callAuthFunction('pin_login', { username: u, pin });
    } catch (e) {
      const err = e as Error & { status?: number };
      if (err.status === 401) throw new Error('Wrong username or PIN', { cause: e });
      throw err;
    }
    if (!res.session) throw new Error('Login unavailable');
    const { data, error } = await supabase.auth.setSession(res.session);
    if (error) throw new Error(error.message);
    offlineSession.set(null);
    setNeedsSignIn(false);
    // With a second step switched on, the PIN alone is not enough, also not offline.
    if (!data.user || (await fetchMySession().catch(() => null))?.state !== 'ok') return;
    const p = await fetchProfile(data.user.id).catch(() => null);
    if (p?.active) await rememberPin(p, pin).catch(() => undefined);
  }, []);

  const signInPin = useCallback(async (username: string, pin: string) => {
    const u = username.trim().toLowerCase();
    if (!u) throw new Error('Enter your username');
    if (!isValidPin(pin)) throw new Error('PIN must be 4 to 8 digits');
    try {
      await serverPin(u, pin);
    } catch (e) {
      if (!isNoInternet(e)) throw e;
      const p = await checkPin(u, pin);
      typedPin.current = pin;
      offlineSession.set(p);
      setNeedsSignIn(true);
      enter(p);
    }
  }, [serverPin, enter]);

  const confirmPin = useCallback(async (pin: string) => {
    if (!profile) return;
    await serverPin(profile.username, pin);
    typedPin.current = null;
  }, [profile, serverPin]);

  // The internet is back after a sign-in without it.
  useEffect(() => {
    if (!reachable || !needsSignIn || !typedPin.current) return;
    const pin = typedPin.current;
    confirmPin(pin).catch(e => {
      if (isNoInternet(e)) return;
      // The PIN was changed or the account switched off: ask on the screen.
      typedPin.current = null;
    });
  }, [reachable, needsSignIn, confirmPin]);

  // After the internet was away, every screen asks the server again.
  const online = reachable && !needsSignIn;
  const wasOnline = useRef(online);
  useEffect(() => {
    if (online && !wasOnline.current) void qc.invalidateQueries();
    wasOnline.current = online;
  }, [online, qc]);
  // Signed out from another device, or the owner now asks for a code?
  useEffect(() => {
    if (status !== 'signedIn' || !online) return;
    const look = () => {
      if (document.visibilityState === 'hidden') return;
      fetchMySession().then(s => {
        if (s.state === 'ended') void signOut('remote');
        else if (s.state !== 'ok') void recheck();
      }).catch(() => undefined);
    };
    const timer = setInterval(look, LOOK_MS);
    document.addEventListener('visibilitychange', look);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', look); };
  }, [status, online, signOut, recheck]);
  useEffect(() => { onSynced(() => void refreshBilling(qc)); return () => onSynced(null); }, [qc]);

  const value = useMemo<AuthValue>(() => ({ status, profile, endReason, signInOwner, signInPin, signOut, confirmPin, recheck }),
    [status, profile, endReason, signInOwner, signInPin, signOut, confirmPin, recheck]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
