// Everything that is open in the shop, put together for the order screen: what
// is cooked, what is ready, what waits for its bill and what for its money.
import { useMemo } from 'react';
import { groupBills, type BillGroup } from '../data/api';
import { useKitchenBoard, useOrders, useUnpaidBills } from '../data/queries';
import type { Bill } from '../data/types';
import { readyOrders, type Ticket } from '../lib/kitchen';

export interface OpenOrders {
  loaded: boolean;
  groups: BillGroup[];
  /** Printed bills without payment. */
  bills: Bill[];
  board: Ticket[];
  ready: Ticket[];
  group(billKey: string | null): BillGroup | undefined;
  billOfTable(tableId: number | null): Bill | undefined;
  /** "#12" as on the kitchen ticket, A7 for an order taken without internet, '' until the kitchen has it. */
  numberOf(orderIds: string[]): string;
  /** "Table 4", "Takeaway #12". */
  title(o: { orderType: string; tableId: number | null; orderIds: string[] }): string;
}

export function useOpenOrders(): OpenOrders {
  const orders = useOrders();
  const unpaid = useUnpaidBills().data;
  const board = useKitchenBoard().data;
  return useMemo(() => {
    const groups = groupBills(orders.data ?? []);
    const bills = unpaid ?? [], tickets = board ?? [];
    const numberOf = (ids: string[]) => {
      const numbers = ids.map(id => {
        const no = tickets.find(t => t.orderId === id)?.dayNo;
        return no ? `#${no}` : (orders.data ?? []).find(o => o.id === id)?.paperNo ?? '';
      });
      return [...new Set(numbers.filter(Boolean))].join(' ');
    };
    return {
      loaded: !!orders.data, groups, bills, board: tickets, ready: readyOrders(tickets),
      group: key => (key == null ? undefined : groups.find(g => g.billKey === key)),
      billOfTable: id => (id == null ? undefined : bills.find(b => b.orderType === 'Dine-in' && b.tableId === id)),
      numberOf,
      title: o => (o.orderType === 'Dine-in' ? `Table ${o.tableId}` : `${o.orderType} ${numberOf(o.orderIds)}`.trim()),
    };
  }, [orders.data, unpaid, board]);
}
