// Shown on every selling screen while this till has no open shift: without it
// the database takes no order and no payment.
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { useShift } from '../data/queries';
import { canUse } from '../lib/roles';

const SELLING = ['/tables', '/order', '/billing', '/bills'];

export function ShiftBanner() {
  const { profile } = useAuth();
  const { pathname } = useLocation();
  const shift = useShift();
  if (!shift.data || shift.data.shift || !SELLING.some(p => pathname.startsWith(p))) return null;
  return (
    <div className="banner row between wrap" role="status" data-testid="no-shift" style={{ marginBottom: 12 }}>
      <span><strong>No shift is open on {shift.data.till}.</strong> Orders and payments are possible after the opening cash is entered.</span>
      {canUse(profile, 'shift') && <Link className="btn btn-accent" to="/shift">Open shift</Link>}
    </div>
  );
}
