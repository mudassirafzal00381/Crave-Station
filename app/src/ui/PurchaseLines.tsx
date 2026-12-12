// The lines of a purchase order or a delivery: ingredient, quantity in kg /
// litres / pieces, price for one of them, and (delivery) the expiry date.
import type { Ingredient } from '../data/stock';
import { amountOf, draftTotal, emptyLine, priceText, qtyOf, skipped, type DraftLine } from '../lib/purchaseLines';
import { bigUnit, costPerBig, formatQty } from '../lib/units';
import { Button } from './Button';
import { Input, Select } from './Field';
import { useMoney } from './money';

export function DifferenceText({ qty, unit }: { qty: number; unit: Ingredient['unit'] }) {
  if (qty === 0) return <span className="badge badge-green">Complete</span>;
  return <span className={`badge ${qty < 0 ? 'badge-red' : 'badge-blue'}`}>{formatQty(Math.abs(qty), unit)} {qty < 0 ? 'short' : 'extra'}</span>;
}

export function PurchaseLines({ lines, ingredients, byId, delivery, onChange }: {
  lines: DraftLine[]; ingredients: Ingredient[]; byId: Map<number, Ingredient>; delivery?: boolean; onChange: (l: DraftLine[]) => void;
}) {
  const money = useMoney();
  const patch = (n: number, p: Partial<DraftLine>) => onChange(lines.map((l, i) => (i === n ? { ...l, ...p } : l)));
  return (
    <div className="stack">
      <div style={{ overflowX: 'auto' }}>
        <table className="list">
          <thead><tr>
            <th>Ingredient</th>{delivery && <th>Ordered</th>}<th>{delivery ? 'Received' : 'Quantity'}</th>{delivery && <th>Difference</th>}<th>Price per unit</th>
            <th className="right">Amount</th>{delivery && <th>Expiry (optional)</th>}<th />
          </tr></thead>
          <tbody>{lines.map((l, n) => {
            const i = byId.get(l.ingredientId);
            const qty = skipped(l) ? 0 : qtyOf(l, i);
            return (
              <tr key={n} data-testid="purchase-line">
                <td style={{ minWidth: 170 }}>{l.ordered !== undefined ? <strong>{i?.name}</strong> : (
                  <Select aria-label={`Ingredient ${n + 1}`} value={l.ingredientId || ''} onChange={e => {
                    const next = byId.get(Number(e.target.value));
                    patch(n, { ingredientId: next?.id ?? 0, price: l.price || (next && next.avgCost > 0 ? priceText(costPerBig(next.avgCost, next.unit)) : '') });
                  }}>
                    <option value="">— ingredient —</option>
                    {ingredients.filter(x => x.active || x.id === l.ingredientId).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
                  </Select>
                )}</td>
                {delivery && <td className="small">{i && l.ordered !== undefined ? formatQty(l.ordered, i.unit) : '—'}</td>}
                <td><div className="row" style={{ gap: 6 }}>
                  <Input aria-label={`Quantity ${n + 1}`} inputMode="decimal" style={{ width: 90 }} value={l.qty} onChange={e => patch(n, { qty: e.target.value })} />
                  <span className="small">{i ? bigUnit(i.unit) : ''}</span>
                </div></td>
                {delivery && <td>{i && l.ordered !== undefined && qty !== null && l.qty.trim() !== '' && <DifferenceText qty={Math.round((qty - l.ordered) * 1000) / 1000} unit={i.unit} />}</td>}
                <td><Input aria-label={`Price ${n + 1}`} inputMode="decimal" style={{ width: 100 }} value={l.price} onChange={e => patch(n, { price: e.target.value })} /></td>
                <td className="right">{money(skipped(l) ? 0 : amountOf(l, i))}</td>
                {delivery && <td><Input aria-label={`Expiry ${n + 1}`} type="date" value={l.expiry} onChange={e => patch(n, { expiry: e.target.value })} /></td>}
                <td>{l.ordered === undefined && <Button variant="danger" aria-label={`Remove line ${n + 1}`} onClick={() => onChange(lines.filter((_, i) => i !== n))}>✕</Button>}</td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>
      <div className="row between wrap">
        <Button onClick={() => onChange([...lines, emptyLine])}>+ Ingredient</Button>
        <strong>Total <span data-testid="purchase-total">{money(draftTotal(lines, byId))}</span></strong>
      </div>
    </div>
  );
}
