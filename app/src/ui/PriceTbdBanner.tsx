import { Link } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import type { MenuData } from '../data/types';
import { priceTbdCount } from '../lib/menuRules';
import { canUse } from '../lib/roles';

/** Orange warning while any price is still PRICE_TBD (Rs 0). */
export function PriceTbdBanner({ menu }: { menu: MenuData }) {
  const { profile } = useAuth();
  const c = priceTbdCount(menu);
  if (!c.total) return null;
  const canFix = canUse(profile?.role, 'menu');
  return (
    <div className="banner small" role="note" style={{ marginBottom: 12 }}>
      <strong>⚠ PRICE_TBD:</strong> {c.items} menu item(s), {c.deals} deal(s) and {c.options} modifier option(s) have no price yet.{' '}
      {canFix ? <Link to="/menu">Set the prices in Menu</Link> : 'Ask the manager to set the prices.'}
    </div>
  );
}
