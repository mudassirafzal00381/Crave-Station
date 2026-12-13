// Keeps the copy for working without internet fresh, also of screens nobody
// has opened yet: menu with extras, tables, orders, bills, stations, shift.
import { useQuery } from '@tanstack/react-query';
import { fetchActiveOrders, fetchBills, fetchMenu, fetchTables } from '../data/api';
import { fetchStations } from '../data/kitchen';
import { fetchMovements, fetchShift } from '../data/staffcash';

/** The open shift and the cash taken out in it. */
const shiftWithCash = async () => {
  const { shift } = await fetchShift();
  if (shift) await fetchMovements(shift.id);
};

export function KeepCopy() {
  useQuery({
    queryKey: ['offline-copy'],
    queryFn: async () => {
      const r = await Promise.allSettled([fetchMenu(), fetchTables(), fetchActiveOrders(), fetchBills(), fetchBills({ status: 'open' }), fetchStations(), shiftWithCash()]);
      return r.filter(x => x.status === 'fulfilled').length;
    },
    refetchInterval: 5 * 60_000, refetchIntervalInBackground: true, refetchOnWindowFocus: false,
  });
  return null;
}
