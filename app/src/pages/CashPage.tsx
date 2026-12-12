// Cash summary of a day (owner / manager): every shift with expected against
// counted cash, the sign-off, and the totals of all shifts.
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthContext';
import { keys, useCashReport } from '../data/queries';
import { NOTES, reviewShift, type Shift } from '../data/staffcash';
import { dateTimeText } from '../lib/businessDate';
import { useBrand } from '../state/brand';
import { Button } from '../ui/Button';
import { Field, Input } from '../ui/Field';
import { DifferenceBadge, FiguresList } from '../ui/FiguresList';
import { Modal } from '../ui/Modal';
import { useMoney } from '../ui/money';
import { QueryState } from '../ui/QueryState';
import { CashNav } from '../ui/SubNav';
import { toast } from '../ui/toast';
import { MovementList } from './ShiftPage';

function ShiftModal({ shift: s, onClose }: { shift: Shift; onClose: () => void }) {
  const { profile } = useAuth();
  const qc = useQueryClient();
  const brand = useBrand();
  const [note, setNote] = useState('');
  const sign = useMutation({
    mutationFn: () => reviewShift(s.id, note),
    onSuccess: async () => { toast('Signed off ✓'); onClose(); await qc.invalidateQueries({ queryKey: keys.shift }); },
  });
  const own = profile?.role !== 'owner' && (profile?.userId === s.openedBy || profile?.userId === s.closedBy);
  const at = (v: string) => dateTimeText(new Date(v), brand.timezone);
  return (
    <Modal title={`${s.openedByName}, ${s.till}, ${s.businessDate}`} onClose={onClose} wide>
      <div className="stack">
        <p className="muted">Opened {at(s.openedAt)}{s.openingNote && `: ${s.openingNote}`}{s.closedAt && <><br />Closed {at(s.closedAt)} by {s.closedByName}{s.closingNote && `: ${s.closingNote}`}</>}</p>
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 24 }}>
          <FiguresList f={s} />
          {s.counts && <div><h3>Counted notes</h3>{NOTES.filter(n => s.counts![n]).map(n => <div key={n} className="bill-row"><span>Rs. {n.toLocaleString('en-US')}</span><strong>× {s.counts![n]}</strong></div>)}</div>}
        </div>
        <h3>Cash taken out</h3>
        <MovementList shiftId={s.id} canReverse={false} />
        {s.reviewedBy ? <p><span className="badge badge-green">Signed off</span> by {s.reviewedBy}{s.reviewNote && `: ${s.reviewNote}`}</p>
          : s.open ? <p className="muted">This shift is still running.</p>
            : own ? <p className="muted">You ran or closed this shift, so somebody else signs it off.</p> : (
              <>
                <Field label={s.flagged ? 'What was found out about the shortage?' : 'Note (optional)'}><Input value={note} maxLength={300} onChange={e => setNote(e.target.value)} /></Field>
                {sign.error && <div className="error-box" role="alert">{sign.error.message}</div>}
                <Button variant="primary" size="lg" block busy={sign.isPending} disabled={s.flagged && !note.trim()} onClick={() => sign.mutate()}>Sign off</Button>
              </>
            )}
      </div>
    </Modal>
  );
}

export default function CashPage() {
  const money = useMoney();
  const [params, setParams] = useSearchParams();
  const day = params.get('day') ?? '';
  const q = useCashReport(day);
  const [openId, setOpenId] = useState<number | null>(null);
  const r = q.data;
  const shown = r?.shifts.find(s => s.id === openId);
  const show = (d: string) => setParams(d ? { day: d } : {}, { replace: true });
  // Expected cash of every shift, so that the lines add up; counted and difference exist for closed shifts only.
  const noneClosed = !!r && r.totals.openShifts === r.shifts.length;
  const totals = r && {
    ...r.totals, expectedCash: r.shifts.reduce((a, s) => a + s.expectedCash, 0),
    ...(noneClosed ? { countedCash: null, difference: null } : {}),
  };
  const waiting = (r?.waiting ?? []).filter(w => w.date !== r?.businessDate);
  return (
    <div className="stack">
      <h1>Cash summary</h1>
      <CashNav />
      <div className="row wrap" style={{ alignItems: 'end' }}>
        <Field label="Business day"><Input type="date" value={day || r?.businessDate || ''} onChange={e => show(e.target.value)} /></Field>
        {day && <Button onClick={() => show('')}>Current day</Button>}
      </div>
      {waiting.length > 0 && (
        <div className="banner row wrap">Not signed off yet: {waiting.map(w => <Button key={w.date} onClick={() => show(w.date)}>{w.date} ({w.count})</Button>)}</div>
      )}
      <QueryState isLoading={q.isLoading} error={q.error} onRetry={() => void q.refetch()}>
        {r && totals && (
          <>
            <section className="card stack" aria-label="All shifts" style={{ maxWidth: 560 }}>
              <h2>All shifts of {r.businessDate}</h2>
              {r.shifts.length === 0 ? <p className="muted">No shift on this day.</p> : (
                <>
                  <FiguresList f={totals} countedLabel="Closing (counted)" />
                  {r.totals.openShifts > 0 && <p className="small muted">{r.totals.openShifts} shift(s) still running.{!noneClosed && ' Counted cash and difference are those of the closed shifts only.'}</p>}
                </>
              )}
            </section>
            {r.shifts.length > 0 && (
              <section className="card" aria-label="Shifts" style={{ overflowX: 'auto' }}><table className="list">
                <thead><tr><th>Cashier</th><th>Till</th><th className="right">Opening</th><th className="right">Cash sales</th><th className="right">Out</th><th className="right">Expected</th><th className="right">Counted</th><th>Difference</th><th>Status</th><th></th></tr></thead>
                <tbody>
                  {r.shifts.map(s => (
                    <tr key={s.id} data-testid="shift-row">
                      <td>{s.openedByName}</td><td>{s.till}</td><td className="right">{money(s.openingCash)}</td><td className="right">{money(s.cashSales)}</td>
                      <td className="right">{money(s.cashRefunds + s.expenses + s.supplierPaid + s.withdrawals)}</td><td className="right">{money(s.expectedCash)}</td>
                      <td className="right">{s.countedCash === null ? '—' : money(s.countedCash)}</td><td><DifferenceBadge value={s.difference} /></td>
                      <td>{s.open ? <span className="badge badge-blue">Running</span> : s.reviewedBy ? <span className="badge badge-green">Signed off</span> : <span className="badge badge-amber">To sign off</span>}</td>
                      <td className="right"><Button onClick={() => setOpenId(s.id)}>{s.open || s.reviewedBy ? 'Show' : 'Review'}</Button></td>
                    </tr>
                  ))}
                </tbody>
              </table></section>
            )}
          </>
        )}
      </QueryState>
      {shown && <ShiftModal shift={shown} onClose={() => setOpenId(null)} />}
    </div>
  );
}
