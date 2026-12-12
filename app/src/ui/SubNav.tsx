import { NavLink } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { canUse, type Screen } from '../lib/roles';

/** Links between the screens of one area; only those the user may open. */
export function SubNav({ label, links }: { label: string; links: [to: string, text: string, screen: Screen][] }) {
  const { profile } = useAuth();
  const shown = links.filter(l => canUse(profile, l[2]));
  if (shown.length < 2) return null;
  return (
    <nav className="cat-tabs subnav" aria-label={label}>
      {shown.map(([to, text]) => <NavLink key={to} className="btn" to={to} end>{text}</NavLink>)}
    </nav>
  );
}
export const StaffNav = () => (
  <SubNav label="Staff screens" links={[['/staff', 'Sign-in accounts', 'staff'], ['/staff/employees', 'Employees and salary', 'payroll'], ['/staff/attendance', 'Attendance', 'payroll'],
    ['/staff/permissions', 'Permissions', 'permissions']]} />
);
export const KitchenNav = () => <SubNav label="Kitchen screens" links={[['/kitchen', 'Orders', 'kitchen'], ['/kitchen/tickets', 'Paper tickets', 'kitchen']]} />;
export const CashNav = () => <SubNav label="Cash screens" links={[['/shift', 'My till', 'shift'], ['/shift/summary', 'Cash summary', 'cash']]} />;
