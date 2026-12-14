import { useEffect, useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { swapManifest } from '../lib/ownerApp';
import { canUse, homeFor } from '../lib/roles';
import { callAuthFunction } from '../lib/supabase';
import { useBrand } from '../state/brand';
import { BrandLogo } from '../ui/BrandLogo';
import { Button } from '../ui/Button';
import { Field, Input } from '../ui/Field';
import { TwoStep } from '../ui/TwoStep';

const END_TEXT: Record<string, string> = {
  idle: 'You were signed out after a period of no activity.',
  expired: 'Your sign-in has ended. Please sign in again.',
  remote: 'This device was signed out from another device. Please sign in again.',
  internet: 'No internet connection. This sign-in was not finished; finish it when the internet is back.',
  inactive: 'This account is switched off. Ask the manager.',
};

/** err stands where the dots are: a wrong PIN is cleared, so the place is free and nothing moves. */
function PinPad({ pin, setPin, err }: { pin: string; setPin: (p: string) => void; err: string }) {
  const press = (k: string) => {
    if (k === 'clear') setPin('');
    else if (k === 'back') setPin(pin.slice(0, -1));
    else if (pin.length < 8) setPin(pin + k);
  };
  return (
    <div className="stack">
      {err && !pin ? <div className="error-box" role="alert">{err}</div> : <div className="pin-dots" aria-label={`${pin.length} digits entered`}>{[...pin].map((_, i) => <span key={i} />)}</div>}
      <div className="pinpad">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'back'].map(k => (
          <Button key={k} onClick={() => press(k)} aria-label={k === 'back' ? 'Delete digit' : k === 'clear' ? 'Clear PIN' : k}>
            {k === 'back' ? '⌫' : k === 'clear' ? 'C' : k}
          </Button>
        ))}
      </div>
    </div>
  );
}

function FirstRunSetup({ onDone }: { onDone: () => void }) {
  const brand = useBrand();
  const [f, setF] = useState({ name: '', email: '', password: '', confirm: '', business: brand.name, address: brand.address, phone: brand.phone });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    if (!f.name.trim()) return setErr('Owner name is required.');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim())) return setErr('Enter a valid email.');
    if (f.password.length < 10) return setErr('Password must be at least 10 characters.');
    if (f.password !== f.confirm) return setErr('The two passwords are not the same.');
    setBusy(true);
    try {
      await callAuthFunction('setup_owner', {
        owner: { name: f.name.trim(), email: f.email.trim(), password: f.password },
        business: { name: f.business.trim(), address: f.address.trim(), phone: f.phone.trim() },
      });
      onDone();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : String(ex));
    } finally { setBusy(false); }
  };
  return (
    <form className="stack" onSubmit={submit}>
      <div><h2>First-time setup</h2>
        <p className="muted small" style={{ margin: 0 }}>Create the Owner account. This screen appears only once.</p></div>
      <div className="setup-fields">
      <Field label="Owner name"><Input value={f.name} onChange={set('name')} autoComplete="name" /></Field>
      <Field label="Owner email"><Input type="email" value={f.email} onChange={set('email')} autoComplete="email" /></Field>
      <Field label="Password (10+ characters)"><Input type="password" value={f.password} onChange={set('password')} autoComplete="new-password" /></Field>
      <Field label="Repeat password"><Input type="password" value={f.confirm} onChange={set('confirm')} autoComplete="new-password" /></Field>
      <Field label="Business name"><Input value={f.business} onChange={set('business')} /></Field>
      <Field label="Phone"><Input value={f.phone} onChange={set('phone')} /></Field>
      <div className="wide"><Field label="Address"><Input value={f.address} onChange={set('address')} /></Field></div>
      </div>
      {err && <div className="error-box" role="alert">{err}</div>}
      <Button type="submit" variant="primary" size="lg" block busy={busy}>Create owner account</Button>
    </form>
  );
}

/** ownerApp: the sign-in of the owner app, which goes on to the dashboard. */
export function LoginPage({ ownerApp = false }: { ownerApp?: boolean }) {
  const { status, profile, endReason, signInOwner, signInPin } = useAuth();
  const brand = useBrand();
  const [mode, setMode] = useState<'pin' | 'owner'>(ownerApp ? 'owner' : 'pin');
  const [username, setUsername] = useState('');
  const [pin, setPin] = useState('');
    const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [setupDone, setSetupDone] = useState(false);

  useEffect(() => {
    callAuthFunction<{ needsSetup?: boolean }>('setup_status').then(r => setNeedsSetup(!!r.needsSetup)).catch(() => setNeedsSetup(false));
  }, [setupDone]);

  useEffect(() => { swapManifest(ownerApp); }, [ownerApp]);

  if (status === 'signedIn' && profile) return <Navigate to={ownerApp && canUse(profile, 'owner') ? '/owner' : homeFor(profile)} replace />;

  const run = async (fn: () => Promise<void>) => {
    setErr(''); setBusy(true);
    try { await fn(); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); setPin(''); } finally { setBusy(false); }
  };

  return (
    <div className="login-wrap">
      <div className={'card login-card' + (needsSetup && status !== 'code' ? ' login-setup' : '')}>
        <div className="login-brand">
          <BrandLogo />
          <h1 className="sr-only" data-testid="brand-name">{brand.name}</h1>
          {brand.tagline && <div className="muted login-tagline">{brand.tagline}</div>}
        </div>
        <div className="login-form stack">
        {endReason && END_TEXT[endReason] && <div className="banner small">{END_TEXT[endReason]}</div>}
        {setupDone && <div className="banner small">Owner account created. Sign in with the username "owner" and your password.</div>}
        {status === 'code' ? <TwoStep /> : needsSetup ? (
          <FirstRunSetup onDone={() => { setNeedsSetup(false); setSetupDone(true); setMode('owner'); }} />
        ) : (
          <>
            <div className="row">
              <Button className="grow" selected={mode === 'pin'} onClick={() => { setMode('pin'); setErr(''); }}>Staff PIN</Button>
              <Button className="grow" selected={mode === 'owner'} onClick={() => { setMode('owner'); setErr(''); }}>Owner</Button>
            </div>
            {mode === 'pin' ? (
              <form className="stack" onSubmit={e => { e.preventDefault(); void run(() => signInPin(username, pin)); }}>
                <Field label="Username">
                  <Input value={username} onChange={e => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} />
                </Field>
                <PinPad pin={pin} setPin={setPin} err={err} />
                <Button type="submit" variant="primary" size="xl" block busy={busy} disabled={pin.length < 4 || !username}>Sign in</Button>
              </form>
            ) : (
              <form className="stack" onSubmit={e => { e.preventDefault(); void run(() => signInOwner(username, password)); }}>
                <Field label="Username"><Input value={username} onChange={e => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} /></Field>
                <Field label="Password"><Input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" /></Field>
                {err && <div className="error-box" role="alert">{err}</div>}
                <Button type="submit" variant="primary" size="xl" block busy={busy} disabled={!username || !password}>Sign in</Button>
              </form>
            )}
          </>
        )}
        </div>
      </div>
    </div>
  );
}
