// The kitchen ticket of an order taken without internet, made on this device.
// Same split over the stations as private.kitchen_lines in the database.
import type { Station } from '../data/kitchen';
import type { MenuData, Order, OrderLine } from '../data/types';
import type { TicketLine } from './kitchen';
import type { KitchenPaper } from './receipt';

/** For both the paper (KitchenPaper) and the printer (kitchenTarget). */
export type OfflineTicket = KitchenPaper & { orderedAt: string };

export function offlineTickets(order: Order, menu: MenuData, stations: Station[]): OfflineTicket[] {
  const stationOf = (category: string | null | undefined): number | null => {
    const id = menu.categories.find(c => c.name === category)?.id;
    return stations.find(s => s.active && id != null && s.categories.includes(id))?.id ?? null;
  };
  const categoryOf = (itemId: number | null | undefined) => menu.items.find(i => i.id === itemId)?.category;

  const at = new Map<number | null, TicketLine[]>();
  const add = (station: number | null, l: OrderLine, details: string) => {
    at.set(station, [...(at.get(station) ?? []), { name: l.name, qty: l.qty, modifiers: (l.modifiers ?? []).map(m => m.name), details }]);
  };
  for (const l of order.lines) {
    const deal = l.dealId == null ? undefined : menu.deals.find(d => d.id === l.dealId);
    const parts = new Map<number | null, string[]>();
    for (const c of deal?.components.filter(x => x.active) ?? []) {
      const here = new Map<number | null, { qty: number; picked: string[] }>();
      const chosen = (l.choices ?? []).filter(x => x.componentId === c.id);
      for (let n = 0; n < c.qty; n++) {
        const itemId = c.menuItemId ?? chosen[n]?.itemId;
        const station = stationOf(categoryOf(itemId) ?? c.category);
        const p = here.get(station) ?? { qty: 0, picked: [] };
        const name = c.menuItemId == null ? menu.items.find(i => i.id === itemId)?.name : undefined;
        here.set(station, { qty: p.qty + 1, picked: name ? [...p.picked, name] : p.picked });
      }
      for (const [station, p] of here) {
        parts.set(station, [...(parts.get(station) ?? []), `${p.qty > 1 ? `${p.qty}× ` : ''}${c.label}${p.picked.length ? `: ${p.picked.join(', ')}` : ''}`]);
      }
    }
    if (parts.size > 1) for (const [station, texts] of parts) add(station, l, texts.join(', '));
    else add(parts.size ? [...parts.keys()][0]! : stationOf(categoryOf(l.itemId)), l, l.desc ?? '');
  }
  return [...at].map(([stationId, lines]) => ({
    kind: 'kot', duplicate: false, reason: '', createdBy: order.waiter, dayNo: order.paperNo ?? '', stationId, stationName: stations.find(s => s.id === stationId)?.name ?? '',
    orderType: order.orderType, tableId: order.tableId, customerPhone: order.customerPhone, customerAddress: order.customerAddress, note: order.note, waiter: order.waiter,
    isAddOn: order.isAddOn, orderedAt: order.createdAt, lines,
  }));
}
