import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { cancelOrderItems, newKey } from '../data/api';
import { orderLabel } from '../data/mappers';
import { refreshBilling, useOrderItems } from '../data/queries';
import type { Order } from '../data/types';
import { ApprovalModal } from './ApprovalModal';
import { Button } from './Button';
import { QueryState } from './QueryState';
import { toast } from './toast';

/** Cancels some items or the whole order, before it is billed. Nothing is deleted: the record stays. */
export function CancelOrderModal({ order, onClose }: { order: Order; onClose: () => void }) {
  const items = useOrderItems(order.id);
  const qc = useQueryClient();
  const [key] = useState(newKey);
  const [qty, setQty] = useState<Record<number, number>>({});
  const list = items.data ?? [];
  const picked = list.filter(i => (qty[i.id] ?? 0) > 0).map(i => ({ id: i.id, qty: Math.min(qty[i.id]!, i.qty) }));
  const all = list.length > 0 && list.every(i => (qty[i.id] ?? 0) >= i.qty);
  const started = order.status !== 'pending' && order.status !== 'confirmed';

  return (
    <ApprovalModal title={`Cancel — ${orderLabel(order)}`} action="cancel" target={order.id} amount={0}
      confirmLabel={all ? 'Cancel the whole order' : 'Cancel these items'} blocked={picked.length ? null : 'Choose what to cancel.'}
      run={async (approvalId, reason) => {
        await cancelOrderItems({ key, orderId: order.id, items: all ? null : picked, reason, approvalId });
        toast(`${all ? 'Order' : 'Items'} cancelled. CANCEL ticket sent to the kitchen.`);
        onClose();
        await refreshBilling(qc);
      }} onClose={onClose}>
      {started && <div className="banner small">The kitchen has already started this order.</div>}
      <QueryState isLoading={items.isLoading} error={items.error} onRetry={() => void items.refetch()}>
        {list.map(i => {
          const n = qty[i.id] ?? 0;
          return (
            <div key={i.id} className="row between" data-testid="cancel-item">
              <span className="grow">{i.qty}× {i.name}{i.modifiers && <span className="mods"> + {i.modifiers}</span>}</span>
              <span className="qty">
                <Button aria-label={`Fewer ${i.name}`} disabled={n === 0} onClick={() => setQty({ ...qty, [i.id]: n - 1 })}>−</Button>
                <span style={{ minWidth: 28, textAlign: 'center', fontWeight: 800 }}>{n}</span>
                <Button aria-label={`Cancel ${i.name}`} disabled={n >= i.qty} onClick={() => setQty({ ...qty, [i.id]: n + 1 })}>+</Button>
              </span>
            </div>
          );
        })}
        <Button selected={all} onClick={() => setQty(all ? {} : Object.fromEntries(list.map(i => [i.id, i.qty])))}>Whole order</Button>
      </QueryState>
    </ApprovalModal>
  );
}
