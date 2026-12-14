// Two-step sign-in, recovery codes, password, signed-in devices and wrong
// sign-ins. The owner sees everybody's devices, a manager the own ones.
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthContext';
import { keys, useMySession, useSecurity } from '../data/queries';
import { changeOwnPassword, endSession, newRecoveryCodes, turnOffTwoFactor, type SecurityOverview, type SignedInDevice } from '../data/security';
import type { Role } from '../data/types';
import { timeText } from '../lib/report';
import { roleLabel } from '../lib/roles';
import { useBrand } from '../state/brand';
import { Button } from '../ui/Button';
import { Field, Input } from '../ui/Field';
import { Modal } from '../ui/Modal';
import { QueryState } from '../ui/QueryState';
import { RecoveryCodes, SetupAuthenticator } from '../ui/TwoStep';
import { toast, toastError } from '../ui/toast';

const reasonText = (r: string) => r.replace(/_/g, ' ').replace('pin', 'PIN');

function TwoStepCard({ isOwner }: { isOwner: boolean }) {
  const qc = useQueryClient();
  const s = useMySession();
  const [open, setOpen] = useState<'setup' | 'off' | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const close = () => { setOpen(null); void qc.invalidateQueries({ queryKey: keys.security }); };
  const renew = useMutation({ mutationFn: newRecoveryCodes, onSuccess: c => { setCodes(c); close(); }, onError: toastError });
  const off = useMutation({ mutationFn: () => turnOffTwoFactor(null), onSuccess: () => { toast('Two-step sign-in is off'); close(); }, onError: toastError });
  const on = s.data?.twoFactor;
  const left = s.data?.codesLeft ?? 0;
  return (
    <section className="card stack" aria-label="Two-step sign-in">
      <div className="row between"><h2>Two-step sign-in</h2>{s.data && <span className={`badge ${on ? 'badge-green' : ''}`}>{on ? 'On' : 'Off'}</span>}</div>
      <p className="small muted">{isOwner ? 'If you switch it on, you also type a code from your phone after the password. Safer: the password alone then opens nothing.' : 'After the PIN you type a code from your phone. You can switch it on for yourself. Signing in without internet then no longer works for you.'}</p>
      {s.data && !on && <Button variant="primary" onClick={() => setOpen('setup')}>Switch on</Button>}
      {on && (
        <>
          <p className="small" data-testid="codes-left">{left} of 10 recovery codes left.{left < 3 && <strong> Make new ones now.</strong>}</p>
          <div className="row wrap">
            <Button busy={renew.isPending} onClick={() => renew.mutate()}>New recovery codes</Button>
            <Button onClick={() => setOpen('setup')}>Use a new phone</Button>
            <Button variant="danger" onClick={() => setOpen('off')}>Switch off</Button>
          </div>
        </>
      )}
      {open === 'setup' && <Modal title={on ? 'Use a new phone' : 'Switch on two-step sign-in'} onClose={close}><SetupAuthenticator onDone={() => { close(); toast('Two-step sign-in is on ✓'); }} /></Modal>}
      {open === 'off' && <Modal title="Switch off two-step sign-in" onClose={close}><div className="stack"><p>From then on your {isOwner ? 'password' : 'PIN'} alone is enough to sign in.</p><Button variant="danger" size="lg" busy={off.isPending} onClick={() => off.mutate()}>Yes, switch off</Button></div></Modal>}
      {codes && <Modal title="New recovery codes" onClose={() => setCodes(null)}><RecoveryCodes codes={codes} onDone={() => setCodes(null)} /></Modal>}
    </section>
  );
}

const EMPTY = { current: '', next: '', again: '' };
function PasswordCard() {
  const [f, setF] = useState(EMPTY);
  const save = useMutation({
    mutationFn: async () => {
      if (f.next.length < 10) throw new Error('The new password must have at least 10 characters');
      if (f.next !== f.again) throw new Error('The two new passwords are not the same');
      await changeOwnPassword(f.current, f.next);
    },
    onSuccess: () => { toast('Password changed ✓'); setF(EMPTY); },
    onError: toastError,
  });
  const field = (k: keyof typeof EMPTY, label: string, complete: string) => <Field label={label}><Input type="password" autoComplete={complete} value={f[k]} onChange={e => setF({ ...f, [k]: e.target.value })} /></Field>;
  return (
    <details className="card">
      <summary>Change the password</summary>
      <form className="stack" style={{ marginTop: 12 }} onSubmit={e => { e.preventDefault(); save.mutate(); }}>
        {field('current', 'Current password', 'current-password')}
        {field('next', 'New password (10 or more characters)', 'new-password')}
        {field('again', 'New password again', 'new-password')}
        <Button type="submit" busy={save.isPending} disabled={!f.current || !f.next}>Change password</Button>
      </form>
    </details>
  );
}

function Devices({ d }: { d: SecurityOverview }) {
  const brand = useBrand();
  const qc = useQueryClient();
  const { profile } = useAuth();
  const [ask, setAsk] = useState<SignedInDevice | 'others' | null>(null);
  const end = useMutation({
    mutationFn: (x: SignedInDevice | 'others') => endSession(x === 'others' ? null : x.id),
    onSuccess: n => { toast(n ? `${n} device${n === 1 ? '' : 's'} signed out ✓` : 'It was signed out already'); setAsk(null); },
    onError: toastError,
    onSettled: () => qc.invalidateQueries({ queryKey: keys.security }),
  });
  const mine = d.devices.some(x => x.userId === profile?.userId && !x.current);
  return (
    <section className="card stack" aria-label="Signed-in devices">
      <h2>Signed-in devices</h2>
      <ul className="plain-list">
        {d.devices.map(x => (
          <li key={x.id} data-testid="device">
            <div className="row between wrap">
              <span><strong>{x.name}</strong>, {roleLabel(x.role as Role)} {x.current && <span className="badge badge-green">This device</span>}<br />
                <span className="small muted">{[x.device, x.browser, x.ip].filter(Boolean).join(', ') || 'Unknown device'}<br />Signed in {timeText(x.startedAt, brand.timezone)}, last used {timeText(x.lastSeen, brand.timezone)}</span></span>
              {!x.current && <Button onClick={() => setAsk(x)} aria-label={`Sign out ${x.name} on ${x.device || 'unknown device'}`}>Sign out</Button>}
            </div>
          </li>
        ))}
      </ul>
      {mine && <Button variant="danger" onClick={() => setAsk('others')}>Sign out all my other devices</Button>}
      {ask && (
        <Modal title="Sign out" onClose={() => setAsk(null)}>
          <div className="stack">
            <p>{ask === 'others' ? 'All your other devices are signed out at once.' : `${ask.name} is signed out on ${ask.device || 'that device'} at once. Entries that wait there for the internet are kept until somebody signs in again.`}</p>
            <Button variant="danger" size="lg" busy={end.isPending} onClick={() => end.mutate(ask)}>Yes, sign out</Button>
          </div>
        </Modal>
      )}
    </section>
  );
}

type Person = NonNullable<SecurityOverview['people']>[number];
function Managers({ people }: { people: Person[] }) {
  const qc = useQueryClient();
  const [ask, setAsk] = useState<Person | null>(null);
  const reset = useMutation({ mutationFn: (p: Person) => turnOffTwoFactor(p.userId), onSuccess: () => { toast('Switched off ✓'); setAsk(null); }, onError: toastError, onSettled: () => qc.invalidateQueries({ queryKey: keys.security }) });
  const managers = people.filter(p => p.role === 'manager');
  if (!managers.length) return null;
  return (
    <section className="card stack" aria-label="Managers">
      <h2>Managers</h2>
      <ul className="plain-list">
        {managers.map(p => (
          <li key={p.userId}><div className="row between"><span><strong>{p.name}</strong> <span className={`badge ${p.twoFactor ? 'badge-green' : ''}`}>{p.twoFactor ? 'Two steps' : 'PIN only'}</span></span>
            {p.twoFactor && <Button onClick={() => setAsk(p)}>Phone lost</Button>}</div></li>
        ))}
      </ul>
      {ask && <Modal title={`${ask.name}: phone lost`} onClose={() => setAsk(null)}><div className="stack"><p>The PIN alone is enough for {ask.name} until two-step sign-in is set up again. Do this only if you are sure who is asking.</p>
        <Button variant="danger" size="lg" busy={reset.isPending} onClick={() => reset.mutate(ask)}>Switch off for {ask.name}</Button></div></Modal>}
    </section>
  );
}

export default function SecurityPage() {
  const { profile } = useAuth();
  const brand = useBrand();
  const q = useSecurity();
  if (!profile) return null;
  const isOwner = profile.role === 'owner';
  return (
    <div className="stack" style={{ maxWidth: 760 }}>
      <h1>Security</h1>
      <TwoStepCard isOwner={isOwner} />
      {isOwner && <PasswordCard />}
      <QueryState isLoading={q.isLoading} error={q.error} onRetry={() => void q.refetch()}>
        {q.data && (
          <>
            <Devices d={q.data} />
            {q.data.people && <Managers people={q.data.people} />}
            {q.data.failed && (
              <section className="card stack" aria-label="Wrong sign-ins">
                <h2>Wrong sign-ins, last 30 days</h2>
                {q.data.failed.length === 0 ? <p className="small muted">None.</p> : (
                  <ul className="plain-list scroll-list">{q.data.failed.map((f, i) => (
                    <li key={i}><div className="row between"><span><strong>{f.username}</strong>: {reasonText(f.reason)}</span><span className="small muted">{timeText(f.at, brand.timezone)}</span></div>{f.ip && <span className="small muted">from {f.ip}</span>}</li>
                  ))}</ul>
                )}
              </section>
            )}
          </>
        )}
      </QueryState>
    </div>
  );
}
