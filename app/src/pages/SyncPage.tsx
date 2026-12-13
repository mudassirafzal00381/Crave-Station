// Entries of this device that the server does not have yet: what they are, why
// the server refused one, and sending them again. Managers also see every
// device with bill numbers that never arrived.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { removeEntry, sync, useOutbox, type Entry } from '../data/outbox';
import { useDevices } from '../data/queries';
import { PAYMENT_LABEL } from '../data/types';
import { dateTimeText } from '../lib/businessDate';
import { useOnline } from '../lib/net';
import { can } from '../lib/roles';
import { useBrand } from '../state/brand';
import { Button } from '../ui/Button';
import { useMoney } from '../ui/money';
import { QueryState } from '../ui/QueryState';
import { ReasonPrompt } from '../ui/ReasonPrompt';
import { toast } from '../ui/toast';

const KIND: Record<Entry['kind'], string> = { order: 'Order', bill: 'Bill', payment: 'Payment of a bill', cash: 'Cash expense', shift: 'Shift opened' };

function Row({ e, onRemove }: { e: Entry; onRemove?: () => void }) {
  const brand = useBrand();
  const money = useMoney();
  const lines = e.order?.lines ?? e.bill?.bill.lines ?? [];
  const payments = e.payments ?? e.bill?.payments ?? [];
  const server = e.status === 'sent' ? e.bill?.bill.invoiceNo : '';
  return (
    <li className="card stack" data-testid={`entry-${e.status}`}>
      <div className="row between wrap">
        <span><strong>{e.label}</strong> <span className="muted">{KIND[e.kind]}{server && ` · ${server}`}</span></span>
        <strong>{money(e.amount)}</strong>
      </div>
      <div className="small muted">{dateTimeText(new Date(e.madeAt), brand.timezone)} · {e.madeByName}{e.tries > 0 && e.status === 'failed' && ` · tried ${e.tries}×`}</div>
      {e.error && <div className={e.status === 'failed' ? 'error-box' : 'small'} role={e.status === 'failed' ? 'alert' : undefined}>{e.error}</div>}
      {e.error.startsWith('No shift is open') && <div><Link className="btn" to="/shift">Open shift</Link></div>}
      <details>
        <summary>Details</summary>
        <ul className="small">
          {lines.map((l, i) => <li key={i}>{l.qty}× {l.name}{l.modifiers?.length ? ` + ${l.modifiers.map(m => m.name).join(', ')}` : ''}: {money(l.price * l.qty)}</li>)}
          {payments.map(p => <li key={p.id}>Paid by {PAYMENT_LABEL[p.method]}: {money(p.amount)}{p.reference && ` (${p.reference})`}</li>)}
          {e.kind === 'cash' && <li>{String(e.data.reason ?? '')}</li>}
          <li className="muted">Key {e.key}</li>
        </ul>
      </details>
      {onRemove && <div><Button variant="danger" onClick={onRemove}>Remove this entry</Button></div>}
    </li>
  );
}

function Devices() {
  const brand = useBrand();
  const q = useDevices();
  return (
    <section className="card stack" aria-label="Devices">
      <h2>Devices and bill numbers</h2>
      <p className="small muted">Every device has its own letter. A missing number is a bill that still waits on that device, or that was removed.</p>
      <QueryState isLoading={q.isLoading} error={q.error} onRetry={() => void q.refetch()}>
        <div style={{ overflowX: 'auto' }}><table className="list">
          <thead><tr><th>Letter</th><th>Device</th><th>Last online</th><th>Bills</th><th>Last number</th><th>Missing</th></tr></thead>
          <tbody>
            {(q.data ?? []).map(d => (
              <tr key={d.series} data-testid="device-row">
                <td><strong>{d.series}</strong></td><td>{d.name}</td><td className="small">{dateTimeText(new Date(d.lastSeen), brand.timezone)}</td><td>{d.bills}</td>
                <td>{d.lastNo ? `${d.series}-${String(d.lastNo).padStart(4, '0')}` : '—'}</td><td className={d.missing.length ? 'error' : 'muted'}>{d.missing.join(', ') || 'none'}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </QueryState>
    </section>
  );
}

export default function SyncPage() {
  const { profile } = useAuth();
  const online = useOnline();
  const { entries, busy, signIn } = useOutbox();
  const [remove, setRemove] = useState<Entry | null>(null);
  const open = entries.filter(e => e.status === 'waiting' || e.status === 'sending');
  const failed = entries.filter(e => e.status === 'failed');
  const sent = entries.filter(e => e.status === 'sent' && e.offline).reverse().slice(0, 50);
  const manager = can(profile, 'cash_review');
  return (
    <div className="stack">
      <div className="row between wrap">
        <h1>Waiting entries</h1>
        <Button variant="primary" size="lg" busy={busy} disabled={!online || open.length + failed.length === 0} onClick={() => void sync()}>{failed.length ? 'Try again now' : 'Send now'}</Button>
      </div>
      <p className="muted">
        {online ? 'This device is online. New entries go to the server straight away.' : 'No internet. You can go on working: everything is kept on this device and sent by itself when the internet is back.'}
      </p>
      {signIn && <div className="error-box" role="alert">Your sign-in has ended. Sign out and in again, then everything is sent. Nothing is lost.</div>}
      {!open.length && !failed.length && <div className="card" data-testid="all-sent">Nothing waits. Everything from this device is on the server.</div>}
      {failed.length > 0 && (
        <section className="stack" aria-label="Not accepted">
          <h2>Not accepted by the server ({failed.length})</h2>
          <p className="small muted">Solve the reason and try again. The customer already has this bill, so nothing is thrown away by itself.{!manager && ' Only a manager can remove an entry.'}</p>
          <ul className="plain-list stack">{failed.map(e => <Row key={e.key} e={e} onRemove={manager && online ? () => setRemove(e) : undefined} />)}</ul>
        </section>
      )}
      {open.length > 0 && <section className="stack" aria-label="Waiting"><h2>Waiting to be sent ({open.length})</h2><ul className="plain-list stack">{open.map(e => <Row key={e.key} e={e} />)}</ul></section>}
      {sent.length > 0 && <section className="stack" aria-label="Sent"><h2>Made without internet and sent</h2><ul className="plain-list stack">{sent.map(e => <Row key={e.key} e={e} />)}</ul></section>}
      {manager && online && <Devices />}
      {remove && (
        <ReasonPrompt title={`Remove ${remove.label}`} confirmLabel="Remove for good"
          text="This entry, and the bill and payment made from it, will never be sent. It stays in the audit log, and the owner gets an alert. Do this only when the same sale was entered again."
          run={async r => { await removeEntry(remove, r); toast('Removed'); }} onClose={() => setRemove(null)} />
      )}
    </div>
  );
}
