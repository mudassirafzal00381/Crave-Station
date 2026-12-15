// Owner and manager: the business on one phone screen, live.
import type { ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import type { AlertKind, Dashboard, Point } from '../../data/owner';
import { keys, useDashboard } from '../../data/queries';
import { seenAlert } from '../../data/staffcash';
import { activityText, isLoud } from '../../lib/activity';
import { busyHours } from '../../lib/chart';
import { dayText, monthText, rangeText, timeText } from '../../lib/report';
import { formatQty } from '../../lib/units';
import { useBrand } from '../../state/brand';
import { BarList, ColumnChart, type BarPoint } from '../../ui/BarChart';
import { BackupCard } from '../../ui/BackupCard';
import { Button } from '../../ui/Button';
import { PhoneMessages } from '../../ui/PhoneMessages';
import { QueryState } from '../../ui/QueryState';
import { RangePicker } from '../../ui/RangePicker';
import { useRange } from '../../ui/useRange';
import { useMoney } from '../../ui/money';
import { toastError } from '../../ui/toast';

const ALERT: Record<AlertKind, { label: string; badge: string }> = {
  cash_shortage: { label: 'Cash short', badge: 'badge-red' }, void: { label: 'Void', badge: 'badge-amber' },
  refund: { label: 'Refund', badge: 'badge-amber' }, large_discount: { label: 'Large discount', badge: 'badge-amber' },
  offline_price: { label: 'Made without internet', badge: 'badge-amber' }, offline_removed: { label: 'Entry removed', badge: 'badge-red' },
  failed_login: { label: 'Wrong sign-ins', badge: 'badge-red' }, recovery_code: { label: 'Recovery code used', badge: 'badge-red' }, backup_failed: { label: 'Backup failed', badge: 'badge-red' },
};
const hour = (h: number) => `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}`;

function Tile({ label, value, note, id }: { label: string; value: string; note?: ReactNode; id: string }) {
  return <div className="tile"><span>{label}</span><strong data-testid={id}>{value}</strong>{note && <small>{note}</small>}</div>;
}

function Alerts({ d }: { d: Dashboard }) {
  const { profile } = useAuth();
  const qc = useQueryClient();
  const brand = useBrand();
  const seen = useMutation({ mutationFn: seenAlert, onError: toastError, onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: keys.owner }), qc.invalidateQueries({ queryKey: keys.shift })]) });
  const fresh = d.alerts.filter(a => !a.seen).length;
  return (
    <section className="card stack" aria-label="Alerts">
      <h2>Alerts {fresh > 0 && <span className="badge badge-red">{fresh} new</span>}</h2>
      {d.alerts.length === 0 && <p className="muted small">No voids, refunds, large discounts, cash shortages or wrong sign-ins in these days.</p>}
      <ul className="plain-list scroll-list">
        {d.alerts.map(a => (
          <li key={a.id} className={a.seen ? 'seen' : ''} data-testid="alert">
            <div className="row between"><span className={`badge ${ALERT[a.kind].badge}`}>{ALERT[a.kind].label}</span><span className="small muted">{timeText(a.at, brand.timezone)}</span></div>
            <div className="small">{a.message}</div>
            {!a.seen && profile?.role === 'owner' && <button type="button" className="text-button" disabled={seen.isPending} onClick={() => seen.mutate(a.id)}>Mark as seen</button>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Activity({ d }: { d: Dashboard }) {
  const brand = useBrand();
  const money = useMoney();
  return (
    <section className="card stack" aria-label="Staff activity">
      <h2>Staff activity</h2>
      {d.activity.length === 0 && <p className="muted small">Nothing in these days.</p>}
      <ul className="plain-list scroll-list">
        {d.activity.map(a => (
          <li key={a.id}>
            <div className="row between" style={{ alignItems: 'baseline' }}>
              <span><strong>{a.who}</strong> <span className={isLoud(a.action) ? 'loud' : ''}>{activityText(a.action)}</span></span>
              <span className="small muted nowrap">{timeText(a.at, brand.timezone).split(', ')[1]}</span>
            </div>
            <div className="small muted wrap-any">{[a.record.replace(/^[a-z_]+ (?=\S+$)/, 'No. '), a.amount !== null && money(a.amount), a.details].filter(Boolean).join(' · ')}</div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function DashboardPage() {
  const brand = useBrand();
  const money = useMoney();
  const { profile } = useAuth();
  const r = useRange('today');
  const q = useDashboard(r.range === 'today' ? '' : r.from, r.range === 'today' ? '' : r.to);
  const d = q.data;
  const bills = (n: number) => `${n} bill${n === 1 ? '' : 's'}`;
  const toRupees = (p: number) => p / 100;
  const point = (p: Point, label: string, name: string): BarPoint => ({ key: p.key, label, name, value: p.sales, detail: bills(p.bills) });
  const hidden = 'Not allowed';

  return (
    <div className="stack">
      <RangePicker r={r} />
      <QueryState isLoading={q.isLoading} error={d ? null : q.error} onRetry={() => void q.refetch()}>
        {d && (
          <div className={'stack' + (q.isPlaceholderData ? ' stale' : '')} data-testid="dashboard" data-from={d.from} data-to={d.to}>
            {q.error && <div className="banner small" role="alert">No connection. These are the figures of {timeText(d.at, brand.timezone)}.</div>}
            <section className="hero" aria-label="Sales">
              <span>Total sales, {r.range === 'today' ? 'today' : rangeText(d.from, d.to)}</span>
              <strong data-testid="sales">{money(d.sales)}</strong>
              <small>{d.refunds > 0 && `${money(d.refunds)} refunded. `}{d.openBills > 0 && `${bills(d.openBills)} not paid yet. `}Updated {timeText(d.at, brand.timezone).split(', ')[1]}</small>
            </section>
            <div className="tiles">
              <Tile id="orders" label="Orders" value={d.orders.toLocaleString('en-US')} note={bills(d.bills)} />
              <Tile id="average" label="Average bill" value={money(d.average)} />
              <Tile id="profit" label="Estimated profit" value={d.profit === null ? hidden : money(d.profit)} />
              <Tile id="expenses" label="Expenses" value={money(d.expenses)} />
              <Tile id="drawer" label="Cash in drawer now" value={d.drawerCash === null ? hidden : money(d.drawerCash)} note={d.shifts.length ? `${d.shifts.length} open shift${d.shifts.length === 1 ? '' : 's'}` : 'No open shift'} />
              <Tile id="online" label="Online payments" value={money(d.online)} note={`JazzCash ${money(d.jazzcash)}, Bank transfer ${money(d.online - d.jazzcash - d.easypaisa)}, Easypaisa ${money(d.easypaisa)}`} />
            </div>

            {d.profit !== null && d.foodCost !== null && (
              <details className="card">
                <summary>How the profit is worked out</summary>
                <div className="bill-row"><span>Sales</span><strong>{money(d.sales)}</strong></div>
                <div className="bill-row"><span>Refunds</span><strong>{money(-d.refunds)}</strong></div>
                {d.tax !== 0 && <div className="bill-row"><span>Tax (not ours)</span><strong>{money(-d.tax)}</strong></div>}
                <div className="bill-row"><span>Food cost</span><strong data-testid="food-cost">{money(-d.foodCost)}</strong></div>
                <div className="bill-row"><span>Expenses</span><strong>{money(-d.expenses)}</strong></div>
                <div className="bill-row"><span>Estimated profit</span><strong>{money(d.profit)}</strong></div>
                <p className="small muted">Food wasted: {money(d.losses ?? 0)} (not taken off). Goods bought count when they are sold.</p>
              </details>
            )}
            {d.noRecipe > 0 && <div className="banner small">{d.noRecipe} sold line{d.noRecipe === 1 ? ' has' : 's have'} no recipe: the real food cost is higher and the profit lower.</div>}

            {profile?.role === 'owner' && <BackupCard />}
            <Alerts d={d} />

            <section className="card stack" aria-label="Open shifts">
              <h2>Open shifts</h2>
              {d.shifts.length === 0 && <p className="muted small">No shift is open now.</p>}
              {d.shifts.map(s => (
                <div key={s.id} className="row between"><span><strong>{s.by}</strong><br /><span className="small muted">{s.till}, since {timeText(s.openedAt, brand.timezone)}</span></span>
                  <span className="right">{s.expectedCash === null ? '' : money(s.expectedCash)}<br /><span className="small muted">should be there</span></span></div>
              ))}
            </section>

            <section className="card" aria-label="Sales by hour">
              <h2>Sales by hour</h2>
              <ColumnChart title="Sales by hour" unit="Hour" every={busyHours(d.hours).length > 9 ? 3 : 2} format={money} toAxis={toRupees}
                points={busyHours(d.hours).map(p => point(p, hour(Number(p.key)), `${hour(Number(p.key))} to ${hour((Number(p.key) + 1) % 24)}`))} />
            </section>

            <section className="card" aria-label="Top items">
              <h2>Top items</h2>
              {d.topItems.length === 0 ? <p className="muted small">Nothing sold in these days.</p>
                : <BarList title="Top items" format={money} points={d.topItems.map(t => ({ key: t.name, label: t.name, name: t.name, value: t.sales, detail: `${t.qty} sold` }))} />}
            </section>

            <section className="card" aria-label="Sales by day">
              <h2>Last 14 days</h2>
              <ColumnChart title="Sales by day" unit="Day" every={3} format={money} toAxis={toRupees} points={d.days.map(p => point(p, dayText(p.key, false), dayText(p.key)))} />
            </section>
            <section className="card" aria-label="Sales by month">
              <h2>Last 12 months</h2>
              <ColumnChart title="Sales by month" unit="Month" every={2} format={money} toAxis={toRupees} points={d.months.map(p => point(p, monthText(p.key).slice(0, 3), monthText(p.key)))} />
            </section>

            {d.lowStock && (
              <section className="card stack" aria-label="Low stock">
                <h2>Low stock {d.lowStock.length > 0 && <span className="badge badge-amber">{d.lowStock.length}</span>}</h2>
                {d.lowStock.length === 0 && <p className="muted small">Everything is above its warning level.</p>}
                {d.lowStock.map(s => (
                  <div key={s.id} className="row between"><span>{s.name}</span>
                    <span className="right">{formatQty(s.stock, s.unit)} <span className={`badge ${s.negative ? 'badge-red' : 'badge-amber'}`}>{s.negative ? 'Below zero' : 'Low'}</span></span></div>
                ))}
              </section>
            )}
            {d.dues && (
              <section className="card stack" aria-label="Supplier dues">
                <div className="row between"><h2>Owed to suppliers</h2><strong data-testid="dues">{money(d.duesTotal ?? 0)}</strong></div>
                {d.dues.map(s => <div key={s.id} className="row between"><span>{s.name}</span><span>{money(s.balance)}</span></div>)}
              </section>
            )}

            <Activity d={d} />
            <PhoneMessages />
          </div>
        )}
      </QueryState>
      {q.error && d && <Button onClick={() => void q.refetch()}>Try again</Button>}
    </div>
  );
}
