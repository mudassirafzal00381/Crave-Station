// What a manager, cashier and the kitchen may do (owner only). The database
// enforces every box; the fixed ones can never be changed.
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { usePermissions } from '../data/queries';
import { setPermission } from '../data/staffcash';
import type { Permission, Role } from '../data/types';
import { roleLabel } from '../lib/roles';
import { QueryState } from '../ui/QueryState';
import { StaffNav } from '../ui/SubNav';
import { toast, toastError } from '../ui/toast';

const TEXT: [Permission, string][] = [
  ['orders', 'Take orders, bills and payments'], ['cash', 'Open a shift, pay expenses from the till'], ['losses', 'Enter thrown-away food and staff meals'],
  ['menu', 'Change the menu and prices'], ['recipes', 'Change recipes'], ['purchases', 'Suppliers, purchases and supplier payments'],
  ['stock', 'Change stock: ingredients, stocktake'], ['costs', 'See stock, recipes, purchases and costs'], ['reports', 'Sales reports and closing the day'],
  ['cash_review', 'Cash summary, sign off shifts, take back entries'], ['payroll', 'Employees: attendance, salary, advances'],
  ['staff', 'Sign-in accounts of cashier and kitchen'], ['settings', 'Business details'], ['owner_settings', 'Limits, tax, business day, permissions'],
];
const ROLES: Role[] = ['manager', 'cashier', 'kitchen'];

export default function PermissionsPage() {
  const qc = useQueryClient();
  const q = usePermissions();
  const save = useMutation({
    mutationFn: setPermission, onSuccess: () => toast('Saved ✓'), onError: toastError, onSettled: () => qc.invalidateQueries({ queryKey: ['permissions'] }),
  });
  return (
    <div className="stack">
      <h1>Permissions</h1>
      <StaffNav />
      <p className="muted">The owner may do everything. Boxes that cannot be ticked are fixed for safety. A change works at once; the person sees new menu buttons after the next sign-in.</p>
      <QueryState isLoading={q.isLoading} error={q.error} onRetry={() => void q.refetch()}>
        <div className="card" style={{ overflowX: 'auto' }}><table className="list">
          <thead><tr><th>May…</th>{ROLES.map(r => <th key={r} className="center">{roleLabel(r)}</th>)}</tr></thead>
          <tbody>
            {TEXT.map(([p, text]) => (
              <tr key={p}>
                <td>{text}</td>
                {ROLES.map(role => {
                  const row = q.data?.find(x => x.role === role && x.permission === p);
                  return (
                    <td key={role} className="center">
                      {row && <input type="checkbox" style={{ width: 26, height: 26 }} aria-label={`${roleLabel(role)}: ${text}`} checked={row.allowed} disabled={row.locked || save.isPending}
                        onChange={e => save.mutate({ ...row, allowed: e.target.checked })} />}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table></div>
      </QueryState>
    </div>
  );
}
