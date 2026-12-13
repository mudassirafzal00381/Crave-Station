import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { groupBills } from '../data/api';
import { billNumber } from '../data/local';
import { useKitchenBoard, useOrders, useTables, useUnpaidBills } from '../data/queries';
import { computeBill } from '../lib/bill';
import { readyOrders } from '../lib/kitchen';
import { useCart } from '../state/cart';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { QueryState } from '../ui/QueryState';
import { useMoney } from '../ui/money';

export function TablesPage() {
  const tables = useTables();
  const orders = useOrders();
  const unpaid = useUnpaidBills();
  const board = useKitchenBoard().data ?? [];
  const navigate = useNavigate();
  const setTable = useCart(s => s.setTable);
  const setOrderType = useCart(s => s.setOrderType);
  const money = useMoney();
  const [picked, setPicked] = useState<number | null>(null);

  const groups = groupBills(orders.data ?? []);
  const byTable = new Map(groups.filter(g => g.orderType === 'Dine-in').map(g => [g.tableId, g]));
  const printed = new Map((unpaid.data ?? []).filter(b => b.orderType === 'Dine-in').map(b => [b.tableId, b]));
  const others = groups.filter(g => g.orderType !== 'Dine-in');

  const ready = readyOrders(board);
  const readyTables = new Set(ready.map(t => t.tableId));
  const numberOf = (orderId: string) => board.find(t => t.orderId === orderId)?.dayNo;

  const startOrder = (id: number) => { setTable(id); navigate('/order'); };

  return (
    <div className="stack">
      <div className="row between wrap">
        <h1>Tables</h1>
        <div className="row wrap">
          <Button variant="accent" size="lg" onClick={() => { setOrderType('Takeaway'); navigate('/order'); }}>+ Takeaway</Button>
          <Button variant="accent" size="lg" onClick={() => { setOrderType('Delivery'); navigate('/order'); }}>+ Delivery</Button>
        </div>
      </div>
      <QueryState isLoading={tables.isLoading} error={tables.error} onRetry={() => void tables.refetch()}>
        <div className="table-grid">
          {(tables.data ?? []).map(t => {
            const g = byTable.get(t.id);
            const bill = printed.get(t.id);
            const busy = !!g || !!bill || t.status === 'occupied';
            return (
              <button key={t.id} type="button" className={`table-tile ${busy ? 'occupied' : t.status === 'reserved' ? 'reserved' : ''}`}
                onClick={() => (busy ? setPicked(t.id) : startOrder(t.id))} aria-label={`Table ${t.id}, ${busy ? 'occupied' : 'free'}`}>
                <span className="num">{t.id}</span>
                <span className={`badge ${busy ? 'badge-amber' : 'badge-green'}`}>{busy ? 'Occupied' : t.status === 'reserved' ? 'Reserved' : 'Free'}</span>
                {readyTables.has(t.id) && <span className="badge badge-green">Food ready</span>}
                {g && <span className="small">{money(computeBill({ lines: g.lines }).sub)}</span>}
                {bill && <span className="small">Bill not paid: {money(bill.total)}</span>}
              </button>
            );
          })}
        </div>
      </QueryState>
      {others.length > 0 && (
        <div className="card stack">
          <h2>Open takeaway & delivery</h2>
          {others.map(g => (
            <div key={g.billKey} className="row between wrap">
              <span><strong>{g.orderType}</strong> · {numberOf(g.billKey) ? `#${numberOf(g.billKey)}` : g.billKey} {g.orders[0]?.customerPhone ? `· ${g.orders[0].customerPhone}` : ''}</span>
              <span className="row">{money(computeBill({ lines: g.lines }).sub)}
                <Button variant="success" onClick={() => navigate(`/billing/${encodeURIComponent(g.billKey)}`)}>Bill</Button></span>
            </div>
          ))}
        </div>
      )}
      {picked != null && (
        <Modal title={`Table ${picked}`} onClose={() => setPicked(null)}>
          <div className="stack">
            <Button variant="primary" size="lg" block onClick={() => startOrder(picked)}>+ Add items (add-on order)</Button>
            {byTable.has(picked) && <Button variant="success" size="lg" block onClick={() => navigate(`/billing/${picked}`)}>Bill this table</Button>}
            {printed.has(picked) && <Button variant="success" size="lg" block onClick={() => navigate(`/bills/${printed.get(picked)!.id}`)}>Take payment (bill {billNumber(printed.get(picked)!)})</Button>}
          </div>
        </Modal>
      )}
    </div>
  );
}
