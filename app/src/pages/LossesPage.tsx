// Wastage, expired, damaged, staff meals and complimentary: a screen and a
// record list for each. Cashier and kitchen can enter one, but see no cost and
// no list; above the owner's limit a manager types their PIN.
import { useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthContext';
import { newKey } from '../data/api';
import { LOSS_KINDS, recordLoss, type LossInput, type LossKind, type LossLine } from '../data/purchasing';
import { keys, useLosses, useLossItems, useMenu } from '../data/queries';
import { dateTimeText } from '../lib/businessDate';
import { reasonReady, reasonText } from '../lib/reasons';
import { canUse } from '../lib/roles';
import { inputUnits, parseQty } from '../lib/units';
import { useBrand } from '../state/brand';
import { ApprovalModal } from '../ui/ApprovalModal';
import { Button } from '../ui/Button';
import { Field, Input, Select } from '../ui/Field';
import { useMoney } from '../ui/money';
import { QueryState } from '../ui/QueryState';
import { ReasonFields } from '../ui/ReasonFields';
import { toast } from '../ui/toast';

const HELP: Record<LossKind, { text: string; person?: string }> = {
  wastage: { text: 'Food or ingredients that were thrown away: burnt, dropped, spoiled.' },
  expired: { text: 'Goods that are past their date.' },
  damaged: { text: 'Broken or damaged goods and packaging.' },
  staff_meal: { text: 'Food the staff ate.', person: 'Who ate it' },
  complimentary: { text: 'Food given to a guest for free. Nothing is billed and no kitchen ticket is printed.', person: 'For whom' },
};

/** pick: 'i:12' = ingredient 12, 'm:401:L' = menu item 401 in size L. */
interface Draft { pick: string; qty: string; factor: number }
const emptyDraft: Draft = { pick: '', qty: '', factor: 1 };

function LossForm({ kind }: { kind: LossKind }) {
  const qc = useQueryClient();
  const items = useLossItems();
  const menu = useMenu();
  const [lines, setLines] = useState<Draft[]>([emptyDraft]);
  const [reason, setReason] = useState({ code: '', text: '' });
  const [person, setPerson] = useState('');
  // The same entry sent twice is saved once; a changed entry is a new one.
  const [key, setKey] = useState(newKey);
  const [target, setTarget] = useState<string | null>(null);
  const edit = (fn: () => void) => { fn(); setKey(newKey()); };
  const unitOfPick = (pick: string) => (pick.startsWith('i:') ? items.data?.find(i => i.id === Number(pick.slice(2)))?.unit : undefined);
  const patch = (n: number, p: Partial<Draft>) => edit(() => setLines(lines.map((l, i) => (i === n ? { ...l, ...p } : l))));

  const read = lines.map((l): LossLine | null => {
    const qty = parseQty(l.qty, l.factor);
    if (!l.pick || !qty) return null;
    const [t, id, size] = l.pick.split(':');
    return t === 'i' ? { ingredientId: Number(id), qty } : { menuItemId: Number(id), size: size ?? '', qty };
  });
  const ready = read.every(Boolean) && reasonReady(reason);
  const input: LossInput = { kind, reason, person, lines: read.filter(l => l !== null) };
  const done = () => {
    toast('Saved ✓'); setLines([emptyDraft]); setReason({ code: '', text: '' }); setPerson(''); setKey(newKey()); setTarget(null);
    void qc.invalidateQueries({ queryKey: keys.stock });
  };
  const save = useMutation({ mutationFn: () => recordLoss(key, input), onSuccess: t => (t ? setTarget(t) : done()) });

  const menuFirst = kind === 'staff_meal' || kind === 'complimentary';
  const menuGroup = (
    <optgroup key="m" label="Menu items (stock by recipe)">
      {(menu.data?.items ?? []).flatMap(i => (i.variants.length ? i.variants.map(v => [`m:${i.id}:${v.code}`, `${i.name} (${v.label || v.code})`]) : [[`m:${i.id}:`, i.name]]))
        .map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </optgroup>
  );
  const ingredientGroup = <optgroup key="i" label="Ingredients and packaging">{(items.data ?? []).map(i => <option key={i.id} value={`i:${i.id}`}>{i.name}</option>)}</optgroup>;

  return (
    <section className="card stack" aria-label="New entry">
      <p className="muted">{HELP[kind].text}</p>
      <QueryState isLoading={items.isLoading || menu.isLoading} error={items.error ?? menu.error} onRetry={() => { void items.refetch(); void menu.refetch(); }}>
        {lines.map((l, n) => {
          const unit = unitOfPick(l.pick);
          return (
            <div key={n} className="row wrap" data-testid="loss-line" style={{ alignItems: 'end' }}>
              <div className="grow" style={{ minWidth: 200 }}>
                <Select aria-label={`Item ${n + 1}`} value={l.pick} onChange={e => { const u = unitOfPick(e.target.value); patch(n, { pick: e.target.value, factor: u ? inputUnits(u)[0]![1] : 1 }); }}>
                  <option value="">— choose —</option>
                  {menuFirst ? [menuGroup, ingredientGroup] : [ingredientGroup, menuGroup]}
                </Select>
              </div>
              <Input aria-label={`Quantity ${n + 1}`} inputMode="decimal" placeholder="Quantity" style={{ width: 110 }} value={l.qty} onChange={e => patch(n, { qty: e.target.value })} />
              {unit ? (
                <Select aria-label={`Unit ${n + 1}`} style={{ width: 100 }} value={l.factor} onChange={e => patch(n, { factor: Number(e.target.value) })}>
                  {inputUnits(unit).map(([u, f]) => <option key={u} value={f}>{u}</option>)}
                </Select>
              ) : <span className="small" style={{ width: 100 }}>portion(s)</span>}
              {lines.length > 1 && <Button variant="danger" aria-label={`Remove line ${n + 1}`} onClick={() => edit(() => setLines(lines.filter((_, i) => i !== n)))}>✕</Button>}
            </div>
          );
        })}
        <div><Button onClick={() => edit(() => setLines([...lines, emptyDraft]))}>+ Line</Button></div>
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
          <ReasonFields kind={kind} value={reason} onChange={r => edit(() => setReason(r))} />
          {HELP[kind].person && <Field label={HELP[kind].person}><Input value={person} maxLength={80} onChange={e => edit(() => setPerson(e.target.value))} /></Field>}
        </div>
        {save.error && <div className="error-box" role="alert">{save.error.message}</div>}
        <Button variant="primary" size="lg" block busy={save.isPending} disabled={!ready} onClick={() => save.mutate()}>Save {LOSS_KINDS[kind].toLowerCase()}</Button>
        <p className="small muted">The stock goes down at once. A saved entry cannot be changed.</p>
      </QueryState>
      {target && (
        <ApprovalModal title="Manager approval" action="stock_loss" target={target} amount={0} withReason={false} confirmLabel="Approve and save" onClose={() => setTarget(null)}
          run={async approvalId => { if (await recordLoss(key, input, approvalId)) throw new Error('Approval failed'); done(); }}>
          <p>This entry is above the limit, or its cost is not known yet. A manager has to approve it.</p>
        </ApprovalModal>
      )}
    </section>
  );
}

function LossList({ kind }: { kind: LossKind }) {
  const money = useMoney();
  const brand = useBrand();
  const losses = useLosses(kind);
  return (
    <section className="card stack" aria-label="Records" style={{ overflowX: 'auto' }}>
      <h2>Last entries</h2>
      <QueryState isLoading={losses.isLoading} error={losses.error} onRetry={() => void losses.refetch()}>
        {(losses.data ?? []).length === 0 ? <p className="muted">Nothing entered yet.</p> : (
          <table className="list">
            <thead><tr><th>When</th><th>What</th><th>Reason</th>{HELP[kind].person && <th>{HELP[kind].person}</th>}<th className="right">Cost</th><th>Entered by</th><th>Approved by</th></tr></thead>
            <tbody>{losses.data!.map(l => (
              <tr key={l.id} data-testid="loss-row">
                <td className="small">{dateTimeText(new Date(l.createdAt), brand.timezone)}</td><td>{l.items.join(', ')}</td><td className="small">{reasonText(l)}</td>
                {HELP[kind].person && <td className="small">{l.person || '—'}</td>}
                <td className="right">{money(l.cost)}</td><td className="small">{l.recordedBy}</td><td className="small">{l.approvedBy || 'below the limit'}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </QueryState>
    </section>
  );
}

export default function LossesPage() {
  const { profile } = useAuth();
  const { kind } = useParams();
  if (!kind || !(kind in LOSS_KINDS)) return <Navigate to="/losses/wastage" replace />;
  const k = kind as LossKind;
  return (
    <div className="stack">
      <h1>{LOSS_KINDS[k]}</h1>
      <nav className="cat-tabs subnav" aria-label="Kind of loss">
        {Object.entries(LOSS_KINDS).map(([x, l]) => <Link key={x} className={`btn${x === k ? ' active' : ''}`} aria-current={x === k ? 'page' : undefined} to={`/losses/${x}`}>{l}</Link>)}
      </nav>
      <LossForm key={k} kind={k} />
      {canUse(profile?.role, 'stock') && <LossList kind={k} />}
    </div>
  );
}
