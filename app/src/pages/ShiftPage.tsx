// My till: open the shift with the opening cash, take cash out (expense,
// withdrawal), close it with a count. What should be in the drawer is shown
// only after the count.
import { useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthContext';
import { newKey } from '../data/api';
import { keys, useMovements, useShift, useTills } from '../data/queries';
import {
  addMovement, closeShift, EXPENSE_CATEGORIES, MOVE_LABEL, NOTES, openShift, reverseMovement, setDeviceTill,
  type Movement, type OpenShift, type Shift, type TillState,
} from '../data/staffcash';
import { LOCAL_SHIFT } from '../data/local';
import { useOutbox } from '../data/outbox';
import { dateTimeText } from '../lib/businessDate';
import { amountOrNull, readCounts } from '../lib/cashCount';
import { useOnline } from '../lib/net';
import { can } from '../lib/roles';
import { useBrand } from '../state/brand';
import { ApprovalModal } from '../ui/ApprovalModal';
import { Button } from '../ui/Button';
import { Field, Input, Select } from '../ui/Field';
import { FiguresList } from '../ui/FiguresList';
import { Modal } from '../ui/Modal';
import { useMoney } from '../ui/money';
import { QueryState } from '../ui/QueryState';
import { ReasonPrompt } from '../ui/ReasonPrompt';
import { CashNav } from '../ui/SubNav';
import { toast, toastError } from '../ui/toast';

const useRefresh = () => {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: keys.shift });
};
const Err = ({ e }: { e: Error | null }) => (e ? <div className="error-box" role="alert">{e.message}</div> : null);

function OpenCard({ state }: { state: TillState }) {
  const refresh = useRefresh();
  const [key] = useState(newKey);
  const [cash, setCash] = useState('');
  const [note, setNote] = useState('');
  const opening = amountOrNull(cash);
  const open = useMutation({ mutationFn: () => openShift({ key, opening: opening!, note }), onSuccess: async () => { toast('Shift opened ✓'); await refresh(); } });
  return (
    <section className="card stack" aria-label="Open shift" style={{ maxWidth: 520 }}>
      <h2>Open the shift on {state.till}</h2>
      {state.elsewhere ? <div className="banner">Your shift on {state.elsewhere} is still open. Close it there first.</div> : (
        <>
          <p className="muted">Count the cash that is in the drawer now (change money). Write 0 if it is empty.</p>
          <Field label="Opening cash (Rs.)"><Input inputMode="decimal" value={cash} onChange={e => setCash(e.target.value)} /></Field>
          <Field label="Note (optional)"><Input value={note} maxLength={300} onChange={e => setNote(e.target.value)} /></Field>
          <Err e={open.error} />
          <Button variant="primary" size="lg" block disabled={opening === null} busy={open.isPending} onClick={() => open.mutate()}>Open shift</Button>
        </>
      )}
    </section>
  );
}

function ExpenseModal({ onClose }: { onClose: () => void }) {
  const refresh = useRefresh();
  const [key] = useState(newKey);
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('');
  const [reason, setReason] = useState('');
  const paisa = amountOrNull(amount);
  const save = useMutation({
    mutationFn: () => addMovement({ key, kind: 'expense', amount: paisa!, category, reason }),
    onSuccess: async () => { toast('Expense saved ✓'); onClose(); await refresh(); },
  });
  return (
    <Modal title="Expense paid from the till" onClose={onClose}>
      <div className="stack">
        <Field label="Amount (Rs.)"><Input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></Field>
        <Field label="Category">
          <Select value={category} onChange={e => setCategory(e.target.value)}>
            <option value="">— choose —</option>
            {EXPENSE_CATEGORIES.map(c => <option key={c}>{c}</option>)}
          </Select>
        </Field>
        <Field label="Reason"><Input value={reason} maxLength={300} placeholder="What was bought, from whom" onChange={e => setReason(e.target.value)} /></Field>
        <Err e={save.error} />
        <Button variant="primary" size="lg" block busy={save.isPending} disabled={!paisa || !category || !reason.trim()} onClick={() => save.mutate()}>Save expense</Button>
      </div>
    </Modal>
  );
}

function WithdrawModal({ shift, onClose }: { shift: OpenShift; onClose: () => void }) {
  const refresh = useRefresh();
  const money = useMoney();
  const [key] = useState(newKey);
  const [amount, setAmount] = useState('');
  const [kind, setKind] = useState<'withdrawal' | 'drop'>('withdrawal');
  const [reason, setReason] = useState('');
  const [approve, setApprove] = useState(false);
  const paisa = amountOrNull(amount) ?? 0;
  if (approve) {
    return (
      <ApprovalModal title="Manager approval" action="withdrawal" target={String(shift.id)} amount={paisa} withReason={false} confirmLabel="Approve and save" onClose={onClose}
        run={async approvalId => { await addMovement({ key, kind, amount: paisa, category: '', reason }, approvalId); toast('Withdrawal saved ✓'); onClose(); await refresh(); }}>
        <p><strong>{money(paisa)}</strong> {MOVE_LABEL[kind].toLowerCase()}: {reason}</p>
      </ApprovalModal>
    );
  }
  return (
    <Modal title="Take cash out of the till" onClose={onClose}>
      <div className="stack">
        <Field label="Amount (Rs.)"><Input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></Field>
        <div className="row">
          {(['withdrawal', 'drop'] as const).map(k => <Button key={k} selected={kind === k} onClick={() => setKind(k)}>{MOVE_LABEL[k]}</Button>)}
        </div>
        <Field label="Reason"><Input value={reason} maxLength={300} onChange={e => setReason(e.target.value)} /></Field>
        <Button variant="primary" size="lg" block disabled={!paisa || !reason.trim()} onClick={() => setApprove(true)}>Next: manager approval</Button>
      </div>
    </Modal>
  );
}

function CloseModal({ shift, onDone, onClose }: { shift: OpenShift; onDone: (s: Shift) => void; onClose: () => void }) {
  const refresh = useRefresh();
  const money = useMoney();
  const [byNotes, setByNotes] = useState(true);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [total, setTotal] = useState('');
  const [note, setNote] = useState('');
  const [sure, setSure] = useState(false);
  const notes = readCounts(typed);
  const anyNote = Object.values(typed).some(t => t.trim());
  const counted = byNotes ? (notes.bad || !anyNote ? null : notes.total) : amountOrNull(total);
  const close = useMutation({
    mutationFn: () => closeShift({ id: shift.id, counted: counted!, counts: byNotes ? notes.counts : {}, note }),
    onSuccess: async s => { onDone(s); await refresh(); },
    onError: () => setSure(false),
  });
  return (
    <Modal title={`Close the shift of ${shift.openedByName}`} onClose={onClose}>
      <div className="stack">
        <p className="muted">Count all the cash in the drawer, with the change money. After this the shift cannot be changed.</p>
        <div className="row">
          <Button selected={byNotes} onClick={() => setByNotes(true)}>Count the notes</Button>
          <Button selected={!byNotes} onClick={() => setByNotes(false)}>Type the total</Button>
        </div>
        {byNotes ? (
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))' }}>
            {NOTES.map(n => (
              <Field key={n} label={`Rs. ${n.toLocaleString('en-US')} ×`}>
                <Input inputMode="numeric" value={typed[n] ?? ''} onChange={e => { setSure(false); setTyped({ ...typed, [n]: e.target.value }); }} />
              </Field>
            ))}
          </div>
        ) : <Field label="Counted cash (Rs.)"><Input inputMode="decimal" value={total} onChange={e => { setSure(false); setTotal(e.target.value); }} /></Field>}
        <div className="total-row"><span>Counted</span><span data-testid="count-total">{counted === null ? '—' : money(counted)}</span></div>
        <Field label="Note (optional)"><Input value={note} maxLength={300} onChange={e => setNote(e.target.value)} /></Field>
        <Err e={close.error} />
        {sure
          ? <Button variant="danger" size="lg" block busy={close.isPending} onClick={() => close.mutate()}>Yes, {money(counted ?? 0)} is right: close now</Button>
          : <Button variant="primary" size="lg" block disabled={counted === null} onClick={() => setSure(true)}>Close shift</Button>}
      </div>
    </Modal>
  );
}

/** The cash that left the drawer, newest first. */
export function MovementList({ shiftId, canReverse }: { shiftId: number; canReverse: boolean }) {
  const refresh = useRefresh();
  const money = useMoney();
  const brand = useBrand();
  const moves = useMovements(shiftId);
  const [back, setBack] = useState<Movement | null>(null);
  const reversed = new Set((moves.data ?? []).map(m => m.reversalOf));
  return (
    <QueryState isLoading={moves.isLoading} error={moves.error} onRetry={() => void moves.refetch()}>
      {(moves.data ?? []).length === 0 ? <p className="muted">No cash has been taken out.</p> : (
        <div style={{ overflowX: 'auto' }}><table className="list">
          <thead><tr><th>Time</th><th>What</th><th>Reason</th><th>By</th><th className="right">Amount</th><th></th></tr></thead>
          <tbody>
            {moves.data!.map(m => (
              <tr key={m.id} data-testid="movement">
                <td className="small">{dateTimeText(new Date(m.at), brand.timezone)}</td>
                <td>{MOVE_LABEL[m.kind]}{m.category && <> · {m.category}</>}{m.reversalOf && <span className="badge" style={{ marginLeft: 6 }}>Taken back</span>}</td>
                <td>{m.reason}</td>
                <td className="small">{m.createdBy}{m.approvedBy && <><br />approved: {m.approvedBy}</>}</td>
                <td className="right">{money(m.amount)}</td>
                <td className="right">{canReverse && !m.reversalOf && !m.fromElsewhere && !reversed.has(m.id) && <Button onClick={() => setBack(m)}>Take back</Button>}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
      {back && (
        <ReasonPrompt title="Take back this entry" text={`${MOVE_LABEL[back.kind]}, ${money(back.amount)}: ${back.reason}. The cash counts as back in the drawer.`} confirmLabel="Take back"
          run={async r => { await reverseMovement(back.id, r); toast('Taken back ✓'); await refresh(); }} onClose={() => setBack(null)} />
      )}
    </QueryState>
  );
}

function TillPicker({ state }: { state: TillState }) {
  const refresh = useRefresh();
  const tills = (useTills().data ?? []).filter(t => t.active);
  const pick = useMutation({ mutationFn: setDeviceTill, onSuccess: refresh, onError: toastError });
  if (tills.length < 2) return null;
  return (
    <Field label="This device works with">
      <Select value={state.tillId} disabled={pick.isPending} onChange={e => pick.mutate(Number(e.target.value))}>{tills.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
    </Field>
  );
}

export function ShiftPage() {
  const { profile } = useAuth();
  const money = useMoney();
  const brand = useBrand();
  const q = useShift();
  const [modal, setModal] = useState<'expense' | 'withdraw' | 'close' | null>(null);
  const [closed, setClosed] = useState<Shift | null>(null);
  const s = q.data?.shift;
  const online = useOnline();
  const waiting = useOutbox(o => o.entries.filter(e => e.status !== 'sent').length);
  const done = () => setModal(null);
  let body: ReactNode = null;
  if (q.data && closed) {
    body = (
      <section className="card stack" aria-label="Shift closed" style={{ maxWidth: 520 }}>
        <h2>Shift closed</h2>
        <FiguresList f={closed} />
        {closed.flagged && <div className="error-box" role="alert">This shortage is above the limit. The owner has been told.</div>}
        <p className="small muted">A manager signs this shift off.</p>
        <Button size="lg" onClick={() => setClosed(null)}>Done</Button>
      </section>
    );
  } else if (q.data && !s) body = <OpenCard key={q.data.tillId} state={q.data} />;
  else if (s) {
    body = (
      <>
        <section className="card stack" aria-label="Open shift">
          <div className="row between wrap">
            <div>
              <h2>{q.data!.till} <span className="badge badge-green">Open</span></h2>
              <p className="muted">{s.openedByName}, since {dateTimeText(new Date(s.openedAt), brand.timezone)} · opening cash {money(s.openingCash)}</p>
            </div>
            <div className="row wrap">
              <Button size="lg" onClick={() => setModal('expense')}>Cash expense</Button>
              <Button size="lg" disabled={!online || s.id === LOCAL_SHIFT} onClick={() => setModal('withdraw')}>Take cash out</Button>
              <Button size="lg" variant="primary" disabled={!s.canClose || !online || waiting > 0} onClick={() => setModal('close')}>Close shift</Button>
            </div>
          </div>
          {(!online || waiting > 0) && <p className="small muted">{online ? 'Some entries of this device are still being sent.' : 'No internet:'} Cash can be taken out with a manager PIN, and the shift can be closed, when everything has been sent.</p>}
          {!s.canClose && s.id !== LOCAL_SHIFT && <p className="small muted">Only {s.openedByName} or a manager can close this shift.</p>}
        </section>
        <section className="card stack" aria-label="Cash taken out"><h2>Cash taken out in this shift</h2><MovementList shiftId={s.id} canReverse={can(profile, 'cash_review')} /></section>
      </>
    );
  }
  return (
    <div className="stack">
      <h1>Shift</h1>
      <CashNav />
      <QueryState isLoading={q.isLoading} error={q.error} onRetry={() => void q.refetch()}>
        {q.data && <TillPicker state={q.data} />}
        {body}
      </QueryState>
      {modal === 'expense' && <ExpenseModal onClose={done} />}
      {modal === 'withdraw' && s && <WithdrawModal shift={s} onClose={done} />}
      {modal === 'close' && s && <CloseModal shift={s} onClose={done} onDone={x => { setClosed(x); done(); }} />}
    </div>
  );
}
