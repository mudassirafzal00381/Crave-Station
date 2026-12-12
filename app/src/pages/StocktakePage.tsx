// Stocktake (owner / manager): count what is really there, see the difference
// with its value, and close it with a reason and an approval. Each count is
// compared with the system stock of that moment, so the shop can stay open.
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { newKey } from '../data/api';
import { cancelStocktake, closeStocktake, saveCount, startStocktake, type CountLine, type Stocktake } from '../data/purchasing';
import { keys, useCountLines, useIngredients, useStocktakes } from '../data/queries';
import type { Ingredient } from '../data/stock';
import { dateTimeText } from '../lib/businessDate';
import { reasonText } from '../lib/reasons';
import { bigUnit, formatQty, inputUnits, parseQty } from '../lib/units';
import { useBrand } from '../state/brand';
import { ApprovalModal } from '../ui/ApprovalModal';
import { Button } from '../ui/Button';
import { Check, Field, Input, Select } from '../ui/Field';
import { Modal } from '../ui/Modal';
import { useMoney } from '../ui/money';
import { QueryState } from '../ui/QueryState';
import { ReasonPrompt } from '../ui/ReasonPrompt';
import { StockNav } from '../ui/StockNav';
import { toast, toastError } from '../ui/toast';

function StartModal({ ingredients, onClose }: { ingredients: Ingredient[]; onClose: () => void }) {
  const qc = useQueryClient();
  const [key] = useState(newKey);
  const [category, setCategory] = useState('*');
  const [note, setNote] = useState('');
  const active = ingredients.filter(i => i.active);
  const categories = [...new Set(active.map(i => i.category).filter(Boolean))].sort();
  const one = category.startsWith('i:');
  const ids = category === '*' ? null : one ? [Number(category.slice(2))] : active.filter(i => i.category === category.slice(2)).map(i => i.id);
  const start = useMutation({
    mutationFn: () => startStocktake(key, ids, note),
    onSuccess: () => { onClose(); void qc.invalidateQueries({ queryKey: keys.stock }); },
  });
  return (
    <Modal title="Start a stocktake" onClose={onClose}>
      <div className="stack">
        <Field label="What do you count">
          <Select value={category} onChange={e => setCategory(e.target.value)}>
            <option value="*">Everything ({active.length} ingredients)</option>
            {categories.length > 0 && <optgroup label="One category">{categories.map(c => <option key={c} value={`c:${c}`}>{c}</option>)}</optgroup>}
            <optgroup label="One ingredient">{active.map(i => <option key={i.id} value={`i:${i.id}`}>{i.name}</option>)}</optgroup>
          </Select>
        </Field>
        <Field label="Note (optional)"><Input value={note} maxLength={300} onChange={e => setNote(e.target.value)} /></Field>
        {start.error && <div className="error-box" role="alert">{start.error.message}</div>}
        <Button variant="primary" size="lg" block busy={start.isPending} onClick={() => start.mutate()}>Start counting</Button>
      </div>
    </Modal>
  );
}

function Difference({ line: l }: { line: CountLine }) {
  if (l.difference === null) return <span className="muted">not counted</span>;
  if (l.difference === 0) return <span className="badge badge-green">Right</span>;
  return <span className={`badge ${l.difference < 0 ? 'badge-red' : 'badge-blue'}`}>{formatQty(Math.abs(l.difference), l.unit)} {l.difference < 0 ? 'missing' : 'too much'}</span>;
}

function CountRow({ line: l, stocktakeId }: { line: CountLine; stocktakeId: number }) {
  const qc = useQueryClient();
  const money = useMoney();
  const factor = inputUnits(l.unit)[0]![1];
  const saved = l.counted === null ? '' : String(l.counted / factor);
  const [text, setText] = useState<string | null>(null); // null = not being edited
  const save = useMutation({
    mutationFn: (qty: number | null) => saveCount(stocktakeId, l.ingredientId, qty),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.stock }),
    onError: toastError,
    onSettled: () => setText(null),
  });
  const commit = () => {
    if (text === null) return;
    if (text.trim() === saved) return setText(null);
    const qty = text.trim() === '' ? null : parseQty(text, factor);
    if (qty === null && text.trim() !== '') { toastError(new Error(`${l.name}: "${text}" is not a quantity`)); return setText(null); }
    save.mutate(qty);
  };
  return (
    <tr data-testid="count-row">
      <td><strong>{l.name}</strong><div className="small muted">{l.category}</div></td>
      <td><div className="row" style={{ gap: 6 }}>
        <Input aria-label={`Counted ${l.name}`} inputMode="decimal" style={{ width: 110 }} value={text ?? saved} disabled={save.isPending}
          onChange={e => setText(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
        <span className="small">{bigUnit(l.unit)}</span>
      </div></td>
      <td className="right">{l.system === null ? '—' : formatQty(l.system, l.unit)}</td>
      <td><Difference line={l} /></td>
      <td className="right">{l.value === null ? '—' : money(l.value)}</td>
    </tr>
  );
}

const sums = (lines: CountLine[]) => ({
  counted: lines.filter(l => l.counted !== null).length,
  missing: lines.reduce((a, l) => a + Math.max(0, -(l.value ?? 0)), 0),
  extra: lines.reduce((a, l) => a + Math.max(0, l.value ?? 0), 0),
});

function Totals({ missing, extra }: { missing: number; extra: number }) {
  const money = useMoney();
  return <p>Missing: <strong className={missing ? 'error' : ''} data-testid="missing-value">{money(missing)}</strong> · Too much: <strong>{money(extra)}</strong></p>;
}

function OpenStocktake({ stocktake: s }: { stocktake: Stocktake }) {
  const qc = useQueryClient();
  const brand = useBrand();
  const lines = useCountLines(s.id);
  const [step, setStep] = useState<'close' | 'cancel' | null>(null);
  const [todoOnly, setTodoOnly] = useState(false);
  const all = lines.data ?? [];
  const t = sums(all);
  const refresh = () => qc.invalidateQueries({ queryKey: keys.stock });
  return (
    <section className="card stack" aria-label="Open stocktake">
      <div className="row between wrap">
        <h2>Stocktake {s.id}</h2>
        <span className="small muted">Started {dateTimeText(new Date(s.createdAt), brand.timezone)} by {s.startedBy}{s.note && ` · ${s.note}`}</span>
      </div>
      <p className="muted">Count first, then look: the system stock appears after you enter the count. If you count something again, type the new number.</p>
      <QueryState isLoading={lines.isLoading} error={lines.error} onRetry={() => void lines.refetch()}>
        <div className="row between wrap">
          <strong>{t.counted} of {all.length} counted</strong>
          <Check label="Only what is not counted yet" checked={todoOnly} onChange={e => setTodoOnly(e.target.checked)} />
        </div>
        <div style={{ overflowX: 'auto' }}><table className="list">
          <thead><tr><th>Ingredient</th><th>Counted</th><th className="right">System</th><th>Difference</th><th className="right">Value</th></tr></thead>
          <tbody>{all.filter(l => !todoOnly || l.counted === null).map(l => <CountRow key={l.ingredientId} line={l} stocktakeId={s.id} />)}</tbody>
        </table></div>
        <Totals {...t} />
        <div className="row wrap">
          <Button variant="primary" size="lg" disabled={t.counted === 0} onClick={() => setStep('close')}>Close the stocktake</Button>
          <Button variant="danger" size="lg" onClick={() => setStep('cancel')}>Cancel it</Button>
        </div>
      </QueryState>
      {step === 'close' && (
        <ApprovalModal title={`Close stocktake ${s.id}`} action="stocktake" target={String(s.id)} amount={t.missing + t.extra} confirmLabel="Correct the stock and close" onClose={() => setStep(null)}
          run={async (approvalId, reason) => { await closeStocktake(s.id, reason, approvalId); toast('Stocktake closed ✓'); setStep(null); await refresh(); }}>
          <Totals {...t} />
          {t.counted < all.length && <div className="banner small">{all.length - t.counted} ingredient(s) were not counted. Their stock stays as it is.</div>}
          <p className="small muted">After this the stocktake can never be changed.</p>
        </ApprovalModal>
      )}
      {step === 'cancel' && (
        <ReasonPrompt title={`Cancel stocktake ${s.id}`} confirmLabel="Cancel the stocktake" text="The counts stay in the list, but the stock is not corrected."
          run={async r => { await cancelStocktake(s.id, r); toast('Stocktake cancelled'); await refresh(); }} onClose={() => setStep(null)} />
      )}
    </section>
  );
}

function OldStocktake({ stocktake: s, onClose }: { stocktake: Stocktake; onClose: () => void }) {
  const money = useMoney();
  const lines = useCountLines(s.id);
  return (
    <Modal title={`Stocktake ${s.id} (${s.status})`} onClose={onClose} wide>
      <div className="stack">
        <p className="small muted">{s.status === 'closed' ? `Closed ${s.date} by ${s.closedBy}, approved by ${s.approvedBy}. Reason: ${reasonText(s)}` : `Cancelled by ${s.closedBy}: ${s.reasonText}`}</p>
        <QueryState isLoading={lines.isLoading} error={lines.error} onRetry={() => void lines.refetch()}>
          <div style={{ overflowX: 'auto' }}><table className="list">
            <thead><tr><th>Ingredient</th><th className="right">Counted</th><th className="right">System</th><th>Difference</th><th className="right">Value</th></tr></thead>
            <tbody>{(lines.data ?? []).map(l => (
              <tr key={l.ingredientId}>
                <td>{l.name}</td><td className="right">{l.counted === null ? '—' : formatQty(l.counted, l.unit)}</td><td className="right">{l.system === null ? '—' : formatQty(l.system, l.unit)}</td>
                <td><Difference line={l} /></td><td className="right">{l.value === null ? '—' : money(l.value)}</td>
              </tr>
            ))}</tbody>
          </table></div>
          {s.status === 'closed' && <Totals missing={s.missing} extra={s.extra} />}
        </QueryState>
      </div>
    </Modal>
  );
}

export default function StocktakePage() {
  const money = useMoney();
  const brand = useBrand();
  const stocktakes = useStocktakes();
  const ingredients = useIngredients();
  const [modal, setModal] = useState<'start' | Stocktake | null>(null);
  const list = stocktakes.data ?? [];
  const open = list.find(s => s.status === 'open');
  const old = list.filter(s => s.status !== 'open');
  return (
    <div className="stack">
      <h1>Stocktake</h1>
      <StockNav />
      <QueryState isLoading={stocktakes.isLoading || ingredients.isLoading} error={stocktakes.error ?? ingredients.error}
        onRetry={() => { void stocktakes.refetch(); void ingredients.refetch(); }}>
        {open ? <OpenStocktake stocktake={open} /> : <div><Button variant="primary" size="lg" onClick={() => setModal('start')}>+ Start a stocktake</Button></div>}
        <section className="card stack" aria-label="Old stocktakes" style={{ overflowX: 'auto' }}>
          <h2>Finished</h2>
          {old.length === 0 ? <p className="muted">No stocktake has been finished yet.</p> : (
            <table className="list">
              <thead><tr><th>No.</th><th>Started</th><th>Status</th><th>Reason</th><th className="right">Missing</th><th className="right">Too much</th><th /></tr></thead>
              <tbody>{old.map(s => (
                <tr key={s.id} data-testid="stocktake-row">
                  <td>{s.id}</td><td className="small">{dateTimeText(new Date(s.createdAt), brand.timezone)}</td>
                  <td><span className={`badge ${s.status === 'closed' ? 'badge-green' : ''}`}>{s.status === 'closed' ? 'Closed' : 'Cancelled'}</span></td>
                  <td className="small">{s.reasonCode ? reasonText(s) : s.reasonText}</td>
                  <td className="right">{s.status === 'closed' ? money(s.missing) : '—'}</td><td className="right">{s.status === 'closed' ? money(s.extra) : '—'}</td>
                  <td className="right"><Button onClick={() => setModal(s)}>Open</Button></td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </section>
      </QueryState>
      {modal === 'start' && <StartModal ingredients={ingredients.data ?? []} onClose={() => setModal(null)} />}
      {modal && modal !== 'start' && <OldStocktake stocktake={modal} onClose={() => setModal(null)} />}
    </div>
  );
}
