import { formatMoney } from '../lib/money';
import { useBrand } from '../state/brand';

/** Formats paisa with the brand's currency symbol. */
export function useMoney(): (paisa: number) => string {
  const { currencySymbol } = useBrand();
  return (p: number) => formatMoney(p, currencySymbol);
}
