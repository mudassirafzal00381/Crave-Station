import { useState } from 'react';
import { getBusinessDate } from '../lib/businessDate';
import { rangeDays, type OwnerRange } from '../lib/ownerApp';
import { useBrand } from '../state/brand';

/** today changes by itself at the cutoff hour, because the page is drawn again with every refresh. */
export function useRange(initial: OwnerRange) {
  const brand = useBrand();
  const today = getBusinessDate(new Date(), brand.businessDayCutoffHour, brand.timezone);
  const [range, setRange] = useState<OwnerRange>(initial);
  const [first, setFirst] = useState(today);
  const [last, setLast] = useState(today);
  const [from, to] = rangeDays(range, today, first, last);
  return { range, setRange, first, setFirst, last, setLast, today, from, to };
}
