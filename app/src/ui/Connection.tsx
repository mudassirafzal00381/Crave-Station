// Is there internet, and how many entries still wait on this device?
import { useState, type FormEvent } from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { useOutbox } from '../data/outbox';
import { useNet, useOnline } from '../lib/net';
import { isValidPin } from '../lib/roles';
import { Button } from './Button';
import { Input } from './Field';

export function ConnectionBadge() {
  const online = useOnline();
  const busy = useOutbox(s => s.busy);
  const waiting = useOutbox(s => s.entries.filter(e => e.status === 'waiting').length);
  const failed = useOutbox(s => s.entries.filter(e => e.status === 'failed').length);
  return (
    <NavLink to="/sync" className="connection" aria-label={`${online ? 'Online' : 'Offline'}, ${waiting} waiting, ${failed} failed`}>
      <span className={`badge ${online ? 'badge-green' : 'badge-red'}`} data-testid="net">{online ? 'Online' : 'Offline'}</span>
      {waiting > 0 && <span className="badge badge-amber" data-testid="pending">{busy ? 'Sending' : 'Waiting'} {waiting}</span>}
      {failed > 0 && <span className="badge badge-red" data-testid="failed">Not accepted {failed}</span>}
    </NavLink>
  );
}

/** The internet is back, but this person signed in without it: the server wants to see the PIN. */
export function PinBanner() {
  const { confirmPin, profile } = useAuth();
  const ask = useNet(s => s.reachable && s.needsSignIn);
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  if (!ask) return null;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr('');
    try { await confirmPin(pin); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); setPin(''); }
  };
  return (
    <form className="banner row wrap" onSubmit={e => void submit(e)} style={{ marginBottom: 12, alignItems: 'end' }} data-testid="pin-banner">
      <span className="grow"><strong>The internet is back.</strong> {profile?.name || profile?.username}, type your PIN once so that everything can be sent.</span>
      <Input type="password" inputMode="numeric" autoComplete="off" maxLength={8} aria-label="Your PIN" value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, ''))} style={{ width: 140 }} />
      <Button type="submit" variant="primary" busy={busy} disabled={!isValidPin(pin)}>Continue</Button>
      {err && <span className="error small" role="alert">{err}</span>}
    </form>
  );
}
