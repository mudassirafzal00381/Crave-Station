import { useEffect, useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { swapManifest } from '../lib/ownerApp';
import { canUse, homeFor } from '../lib/roles';
import { callAuthFunction } from '../lib/supabase';
import { useBrand } from '../state/brand';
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

function PinPad({ pin, setPin }: { pin: string; setPin: (p: string) => void }) {
  const press = (k: string) => {
    if (k === 'clear') setPin('');
    else if (k === 'back') setPin(pin.slice(0, -1));
    else if (pin.length < 8) setPin(pin + k);
  };
  return (
    <div className="stack">
      <div className="pin-dots" aria-label={`${pin.length} digits entered`}>{[...pin].map((_, i) => <span key={i} />)}</div>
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
      <h2>First-time setup</h2>
      <p className="muted small">Create the Owner account. This screen appears only once.</p>
      <Field label="Owner name"><Input value={f.name} onChange={set('name')} autoComplete="name" /></Field>
      <Field label="Owner email"><Input type="email" value={f.email} onChange={set('email')} autoComplete="email" /></Field>
      <Field label="Password (10+ characters)"><Input type="password" value={f.password} onChange={set('password')} autoComplete="new-password" /></Field>
      <Field label="Repeat password"><Input type="password" value={f.confirm} onChange={set('confirm')} autoComplete="new-password" /></Field>
      <Field label="Business name"><Input value={f.business} onChange={set('business')} /></Field>
      <Field label="Address"><Input value={f.address} onChange={set('address')} /></Field>
      <Field label="Phone"><Input value={f.phone} onChange={set('phone')} /></Field>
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
  const [email, setEmail] = useState('');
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
      <div className="card login-card stack">
        <div className="center stack" style={{ alignItems: 'center' }}>
          <img src={brand.logo} alt={`${brand.name} logo`} style={{ maxHeight: 90 }} />
          <h1 data-testid="brand-name">{brand.name}</h1>
          {brand.tagline && <div className="muted">{brand.tagline}</div>}
        </div>
        {endReason && END_TEXT[endReason] && <div className="banner small">{END_TEXT[endReason]}</div>}
        {setupDone && <div className="banner small">Owner account created. Sign in with your email and password.</div>}
        {status === 'code' || status === 'setup' ? <TwoStep setup={status === 'setup'} /> : needsSetup ? (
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
                <PinPad pin={pin} setPin={setPin} />
                {err && <div className="error-box" role="alert">{err}</div>}
                <Button type="submit" variant="primary" size="xl" block busy={busy} disabled={pin.length < 4 || !username}>Sign in</Button>
              </form>
            ) : (
              <form className="stack" onSubmit={e => { e.preventDefault(); void run(() => signInOwner(email, password)); }}>
                <Field label="Email"><Input type="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="username" /></Field>
                <Field label="Password"><Input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" /></Field>
                {err && <div className="error-box" role="alert">{err}</div>}
                <Button type="submit" variant="primary" size="xl" block busy={busy} disabled={!email || !password}>Sign in</Button>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
}
