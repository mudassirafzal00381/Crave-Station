// The second step of signing in: the code of an authenticator app (Google
// Authenticator, Microsoft Authenticator, …), or one of the recovery codes.
// The same parts are used on the Security screen.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '../auth/AuthContext';
import { cleanCode, finishEnrolment, signInWithCode, signInWithRecoveryCode, startEnrolment, type Enrolment } from '../data/security';
import { useBrand } from '../state/brand';
import { Button } from './Button';
import { Field, Input } from './Field';
import { Spinner } from './Spinner';

const text = (e: unknown) => (e instanceof Error ? e.message : String(e));

function CodeField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return <Field label="Code from the app"><Input className="code-input" inputMode="numeric" autoComplete="one-time-code" autoFocus value={value} onChange={e => onChange(cleanCode(e.target.value))} /></Field>;
}

/** Shown once. The database keeps only fingerprints of them. */
export function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const brand = useBrand();
  const [saved, setSaved] = useState(false);
  const download = () => {
    const list = `${brand.name} POS: recovery codes\r\nEach code works once, when the phone with the authenticator app is lost.\r\n\r\n${codes.join('\r\n')}\r\n`;
    const url = URL.createObjectURL(new Blob([list], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'recovery-codes.txt'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  return (
    <div className="stack" data-testid="recovery-codes">
      <h2>Your recovery codes</h2>
      <p className="small">If you lose your phone, one of these codes lets you sign in. Write them down or print them, and keep them away from the phone. <strong>They are shown only now.</strong></p>
      <ol className="code-list">{codes.map(c => <li key={c}><code>{c}</code></li>)}</ol>
      <Button onClick={download}>Save as a file</Button>
      <label className="row"><input type="checkbox" checked={saved} onChange={e => setSaved(e.target.checked)} /> <span>I have kept the codes in a safe place</span></label>
      <Button variant="primary" size="lg" block disabled={!saved} onClick={onDone}>Continue</Button>
    </div>
  );
}

/** QR code, first code, recovery codes. */
export function SetupAuthenticator({ onDone }: { onDone: () => void }) {
  const brand = useBrand();
  const [e, setE] = useState<Enrolment | null>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return; // one new authenticator per visit
    started.current = true;
    startEnrolment(brand.name).then(setE, x => setErr(text(x)));
  }, [brand.name]);
  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!e) return;
    setErr(''); setBusy(true);
    try { setCodes(await finishEnrolment(e.factorId, code)); } catch (x) { setErr(text(x)); setCode(''); } finally { setBusy(false); }
  };
  const again = () => { setErr(''); startEnrolment(brand.name).then(setE, x => setErr(text(x))); };
  if (codes) return <RecoveryCodes codes={codes} onDone={onDone} />;
  if (!e) return err ? <div className="stack"><div className="error-box" role="alert">{err}</div><Button onClick={again}>Try again</Button></div> : <Spinner label="Preparing…" />;
  return (
    <form className="stack" onSubmit={ev => void submit(ev)}>
      <ol className="steps">
        <li>Install an authenticator app on your phone, for example Google Authenticator.</li>
        <li>In the app tap + and scan this picture.</li>
        <li>Type the 6 digits that the app shows.</li>
      </ol>
      <img className="qr" src={e.qr} alt="QR code for the authenticator app" width={200} height={200} />
      <details className="small">
        <summary>This is the phone itself, or the picture cannot be scanned</summary>
        <p><a className="btn" href={e.uri}>Open the authenticator app</a></p>
        <p>Or choose “Enter a setup key” in the app and type: <code data-testid="totp-secret" className="secret">{e.secret}</code></p>
      </details>
      <CodeField value={code} onChange={setCode} />
      {err && <div className="error-box" role="alert">{err}</div>}
      <Button type="submit" variant="primary" size="lg" block busy={busy} disabled={code.length !== 6}>Confirm</Button>
    </form>
  );
}

function EnterCode() {
  const { recheck } = useAuth();
  const [lost, setLost] = useState(false);
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr(''); setBusy(true);
    try { await (lost ? signInWithRecoveryCode(code) : signInWithCode(code)); await recheck(); } catch (x) { setErr(text(x)); setCode(''); } finally { setBusy(false); }
  };
  const other = () => { setLost(!lost); setCode(''); setErr(''); };
  return (
    <form className="stack" onSubmit={e => void submit(e)}>
      <h2>{lost ? 'Sign in with a recovery code' : 'Enter the code'}</h2>
      {lost
        ? <><p className="small muted">The authenticator app on the lost phone stops working, every other device is signed out, and you set up the app again.</p>
          <Field label="Recovery code"><Input value={code} autoFocus autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={20} onChange={e => setCode(e.target.value.toUpperCase())} /></Field></>
        : <><p className="small muted">Open the authenticator app on your phone and type the 6 digits.</p><CodeField value={code} onChange={setCode} /></>}
      {err && <div className="error-box" role="alert">{err}</div>}
      <Button type="submit" variant="primary" size="xl" block busy={busy} disabled={lost ? code.replace(/[^0-9A-Z]/g, '').length !== 10 : code.length !== 6}>Continue</Button>
      <button type="button" className="text-button" onClick={other}>{lost ? 'Use the authenticator app' : 'I do not have my phone'}</button>
    </form>
  );
}

/** On the sign-in screen, between the password and the app. */
export function TwoStep({ setup }: { setup: boolean }) {
  const { recheck, signOut } = useAuth();
  return (
    <div className="stack" data-testid="two-step">
      {setup && <><h2>Set up two-step sign-in</h2><p className="small muted">The owner sees and changes everything, so a password alone is not enough. This takes about two minutes, once.</p></>}
      {setup ? <SetupAuthenticator onDone={() => void recheck()} /> : <EnterCode />}
      <button type="button" className="text-button" onClick={() => void signOut()}>Cancel and sign out</button>
    </div>
  );
}
