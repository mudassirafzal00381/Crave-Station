// The way to the expected cash, line by line.
import type { Figures } from '../data/staffcash';
import { useMoney } from './money';

export function DifferenceBadge({ value }: { value: number | null }) {
  const money = useMoney();
  if (value === null) return <span className="muted">—</span>;
  if (value === 0) return <span className="badge badge-green">Exact</span>;
  return <span className={`badge ${value < 0 ? 'badge-red' : 'badge-amber'}`}>{value < 0 ? `Short ${money(-value)}` : `Over ${money(value)}`}</span>;
}

export function FiguresList({ f, countedLabel = 'Counted' }: { f: Figures; countedLabel?: string }) {
  const money = useMoney();
  const row = (label: string, value: string, id?: string) => <div className="bill-row"><span>{label}</span><strong data-testid={id}>{value}</strong></div>;
  return (
    <div>
      {row('Opening cash', money(f.openingCash))}
      {row('+ Cash sales', money(f.cashSales))}
      {row('− Cash refunds', money(f.cashRefunds))}
      {row('− Expenses', money(f.expenses))}
      {row('− Paid to suppliers', money(f.supplierPaid))}
      {row('− Withdrawals', money(f.withdrawals))}
      {row('= Expected cash', money(f.expectedCash), 'expected')}
      {f.countedCash !== null && row(countedLabel, money(f.countedCash), 'counted')}
      {f.difference !== null && <div className="bill-row"><span>Difference</span><span data-testid="difference"><DifferenceBadge value={f.difference} /></span></div>}
      <div className="bill-row small muted"><span>Card {money(f.cardSales)}</span><span>Online {money(f.onlineSales)}</span></div>
    </div>
  );
}
