import { NavLink } from 'react-router-dom';

/** The three stock screens of the owner and managers. */
export function StockNav() {
  return (
    <nav className="cat-tabs subnav" aria-label="Stock screens">
      <NavLink className="btn" to="/stock" end>Stock list</NavLink>
      <NavLink className="btn" to="/stock/purchases">Purchases</NavLink>
      <NavLink className="btn" to="/stock/stocktake">Stocktake</NavLink>
    </nav>
  );
}
