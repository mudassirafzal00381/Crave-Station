// Employees (owner / manager): details, monthly salary, advances. Every payment
// is also an expense; a mistake is taken back with a new row, nothing is deleted.
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { newKey } from '../data/api';
import { keys, useEmployeePayments, useEmployees, useStaffPayments } from '../data/queries';
import {
  payStaff, reverseStaffPayment, saveEmployee, STAFF_METHODS, type Employee, type StaffMethod, type StaffPayKind, type StaffPayment,
} from '../data/staffcash';
import { getBusinessDate } from '../lib/businessDate';
import { amountOrNull } from '../lib/cashCount';
import { useBrand } from '../state/brand';
import { Button } from '../ui/Button';
import { Check, Field, Input, Select } from '../ui/Field';
import { Modal } from '../ui/Modal';
import { useMoney } from '../ui/money';
import { QueryState } from '../ui/QueryState';
import { ReasonPrompt } from '../ui/ReasonPrompt';
import { StaffNav } from '../ui/SubNav';
import { toast } from '../ui/toast';

const useSave = <T,>(fn: (v: T) => Promise<unknown>, done: () => void) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => { toast('Saved ✓'); done(); void qc.invalidateQueries({ queryKey: keys.payroll }); void qc.invalidateQueries({ queryKey: keys.shift }); },
  });
};
const Err = ({ e }: { e: Error | null }) => (e ? <div className="error-box" role="alert">{e.message}</div> : null);
const rupees = (paisa: number) => (paisa > 0 ? String(paisa / 100) : '');

function EmployeeModal({ employee, onClose }: { employee?: Employee; onClose: () => void }) {
  const [f, setF] = useState({
    name: employee?.name ?? '', designation: employee?.designation ?? '', phone: employee?.phone ?? '', cnic: employee?.cnic ?? '', address: employee?.address ?? '',
    salary: rupees(employee?.salary ?? 0), active: employee?.active ?? true,
  });
  const salary = f.salary.trim() ? amountOrNull(f.salary) : 0;
  const save = useSave(() => saveEmployee({ ...f, id: employee?.id, salary: salary! }), onClose);
  const text = (k: 'name' | 'designation' | 'phone' | 'cnic' | 'address', label: string, max: number) =>
    <Field label={label}><Input value={f[k]} maxLength={max} onChange={e => setF({ ...f, [k]: e.target.value })} /></Field>;
  return (
    <Modal title={employee ? employee.name : 'New employee'} onClose={onClose}>
      <div className="stack">
        {text('name', 'Name', 120)}
        {text('designation', 'Job (for example: chef, waiter)', 60)}
        <Field label="Monthly salary (Rs.)"><Input inputMode="decimal" value={f.salary} onChange={e => setF({ ...f, salary: e.target.value })} /></Field>
        {text('phone', 'Phone', 40)}
        {text('cnic', 'CNIC (optional)', 20)}
        {text('address', 'Address (optional)', 300)}
        {employee && <Check label="Works here" checked={f.active} onChange={e => setF({ ...f, active: e.target.checked })} />}
        <Err e={save.error} />
        <Button variant="primary" size="lg" block busy={save.isPending} disabled={!f.name.trim() || salary === null} onClick={() => save.mutate(undefined)}>Save employee</Button>
      </div>
    </Modal>
  );
}

function PayModal({ employee: e, kind, month, due, onClose }: { employee: Employee; kind: StaffPayKind; month: string; due: number; onClose: () => void }) {
  const money = useMoney();
  const [key] = useState(newKey);
  const startDeduct = kind === 'salary' ? Math.min(e.advance, Math.max(due, 0)) : 0;
  const [amount, setAmount] = useState(kind === 'salary' ? rupees(due - startDeduct) : kind === 'settlement' ? rupees(e.advance) : '');
  const [deduct, setDeduct] = useState(rupees(startDeduct));
  const [method, setMethod] = useState<StaffMethod>('cash');
  const [fromTill, setFromTill] = useState(false);
  const [note, setNote] = useState('');
  const paisa = amount.trim() ? amountOrNull(amount) : 0;
  const off = deduct.trim() ? amountOrNull(deduct) : 0;
  const save = useSave(() => payStaff({ key, employeeId: e.id, kind, month: kind === 'salary' ? month : undefined, amount: paisa!, deduct: off!, method: kind === 'settlement' ? undefined : method, fromTill, note }), onClose);
  const title = { salary: `Salary ${month}: ${e.name}`, advance: `Advance for ${e.name}`, settlement: `Settle the advance of ${e.name}` }[kind];
  const ready = paisa !== null && off !== null && paisa + off > 0 && (kind === 'salary' || !!note.trim());
  return (
    <Modal title={title} onClose={onClose}>
      <div className="stack">
        {kind === 'salary' && <p className="muted">Salary {money(e.salary)}, still due for this month {money(Math.max(due, 0))}.{e.advance > 0 && ` Open advance ${money(e.advance)}.`}</p>}
        {kind === 'settlement' && <p className="muted">Use this when the advance was given back or is let go. {money(e.advance)} is open. No cash is booked.</p>}
        <Field label={kind === 'salary' ? 'Paid out now (Rs.)' : 'Amount (Rs.)'}><Input inputMode="decimal" value={amount} onChange={x => setAmount(x.target.value)} /></Field>
        {kind === 'salary' && e.advance > 0 && <Field label="Deducted for the advance (Rs.)"><Input inputMode="decimal" value={deduct} onChange={x => setDeduct(x.target.value)} /></Field>}
        {kind !== 'settlement' && (
          <>
            <Field label="Paid by">
              <Select value={method} onChange={x => setMethod(x.target.value as StaffMethod)}>{Object.entries(STAFF_METHODS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
            </Field>
            {method === 'cash' && <Check label="Cash taken from the till" checked={fromTill} onChange={x => setFromTill(x.target.checked)} />}
          </>
        )}
        <Field label={kind === 'salary' ? 'Note (needed above the salary, for example: bonus)' : 'Reason'}><Input value={note} maxLength={300} onChange={x => setNote(x.target.value)} /></Field>
        <Err e={save.error} />
        <Button variant="primary" size="lg" block busy={save.isPending} disabled={!ready} onClick={() => save.mutate(undefined)}>Save</Button>
      </div>
    </Modal>
  );
}

const KIND: Record<StaffPayKind, string> = { salary: 'Salary', advance: 'Advance', settlement: 'Advance settled' };

function HistoryModal({ employee, onClose }: { employee: Employee; onClose: () => void }) {
  const money = useMoney();
  const q = useEmployeePayments(employee.id);
  const [back, setBack] = useState<StaffPayment | null>(null);
  const reverse = useSave((r: string) => reverseStaffPayment(back!.id, r), () => undefined);
  const reversed = new Set((q.data ?? []).map(p => p.reversalOf));
  if (back) {
    return <ReasonPrompt title="Cancel this payment" text={`${KIND[back.kind]} ${back.month} ${money(back.amount + back.deducted)}, ${back.date}. It stays in the list with a minus row.`} confirmLabel="Cancel the payment"
      run={async r => { await reverse.mutateAsync(r); }} onClose={() => setBack(null)} />;
  }
  return (
    <Modal title={`Payments of ${employee.name}`} onClose={onClose} wide>
      <QueryState isLoading={q.isLoading} error={q.error} onRetry={() => void q.refetch()}>
        {(q.data ?? []).length === 0 ? <p className="muted">No payments yet.</p> : (
          <div style={{ overflowX: 'auto' }}><table className="list">
            <thead><tr><th>Day</th><th>What</th><th className="right">Paid</th><th className="right">Advance deducted</th><th>How</th><th>Note</th><th>By</th><th></th></tr></thead>
            <tbody>
              {q.data!.map(p => (
                <tr key={p.id} data-testid="staff-payment">
                  <td>{p.date}</td><td>{KIND[p.kind]} {p.month}{p.reversalOf && <span className="badge" style={{ marginLeft: 6 }}>Cancelled</span>}</td>
                  <td className="right">{money(p.amount)}</td><td className="right">{p.deducted ? money(p.deducted) : '—'}</td>
                  <td>{STAFF_METHODS[p.method as StaffMethod] ?? '—'}{p.fromTill && ' (till)'}</td><td>{p.note}</td><td className="small">{p.by}</td>
                  <td className="right">{!p.reversalOf && !reversed.has(p.id) && <Button onClick={() => setBack(p)}>Cancel</Button>}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </QueryState>
    </Modal>
  );
}

type Open = { what: 'new' } | { what: 'edit' | 'history' | StaffPayKind; employee: Employee; due: number };

export default function EmployeesPage() {
  const brand = useBrand();
  const money = useMoney();
  const [month, setMonth] = useState(() => getBusinessDate(new Date(), brand.businessDayCutoffHour, brand.timezone).slice(0, 7));
  const [off, setOff] = useState(false);
  const employees = useEmployees();
  const paid = useStaffPayments(month);
  const [open, setOpen] = useState<Open | null>(null);
  const done = () => setOpen(null);
  const list = (employees.data ?? []).filter(e => off || e.active);
  const paidOf = (id: number) => (paid.data ?? []).filter(p => p.employeeId === id).reduce((a, p) => a + p.amount + p.deducted, 0);
  const sum = (f: (e: Employee) => number) => list.reduce((a, e) => a + f(e), 0);
  return (
    <div className="stack">
      <h1>Employees and salary</h1>
      <StaffNav />
      <div className="row between wrap" style={{ alignItems: 'end' }}>
        <div className="row wrap" style={{ alignItems: 'end' }}>
          <Field label="Salary month"><Input type="month" value={month} onChange={e => e.target.value && setMonth(e.target.value)} /></Field>
          <Check label="Show former employees" checked={off} onChange={e => setOff(e.target.checked)} />
        </div>
        <Button variant="primary" size="lg" onClick={() => setOpen({ what: 'new' })}>+ Employee</Button>
      </div>
      <QueryState isLoading={employees.isLoading || paid.isLoading} error={employees.error ?? paid.error} onRetry={() => { void employees.refetch(); void paid.refetch(); }}>
        {list.length === 0 ? <p className="muted">No employees yet. Add everybody who gets a salary, also those who do not use this app.</p> : (
          <div className="card" style={{ overflowX: 'auto' }}><table className="list">
            <thead><tr><th>Name</th><th className="right">Salary</th><th className="right">Paid {month}</th><th className="right">Still due</th><th className="right">Open advance</th><th></th></tr></thead>
            <tbody>
              {list.map(e => {
                const due = e.salary - paidOf(e.id);
                const go = (what: 'edit' | 'history' | StaffPayKind) => setOpen({ what, employee: e, due });
                return (
                  <tr key={e.id} data-testid="employee-row">
                    <td><strong>{e.name}</strong> {!e.active && <span className="badge">Left</span>}<br /><span className="small muted">{e.designation}</span></td>
                    <td className="right">{money(e.salary)}</td><td className="right">{money(paidOf(e.id))}</td>
                    <td className="right">{due > 0 ? money(due) : <span className="badge badge-green">Paid</span>}</td>
                    <td className="right">{e.advance ? money(e.advance) : '—'}</td>
                    <td><div className="row wrap" style={{ justifyContent: 'flex-end' }}>
                      <Button variant="success" onClick={() => go('salary')}>Pay salary</Button>
                      <Button onClick={() => go('advance')}>Advance</Button>
                      {e.advance > 0 && <Button onClick={() => go('settlement')}>Settle</Button>}
                      <Button variant="ghost" onClick={() => go('history')}>Payments</Button>
                      <Button variant="ghost" onClick={() => go('edit')}>Change</Button>
                    </div></td>
                  </tr>
                );
              })}
              <tr><td><strong>Total</strong></td><td className="right"><strong>{money(sum(e => e.salary))}</strong></td><td className="right"><strong>{money(sum(e => paidOf(e.id)))}</strong></td>
                <td className="right"><strong>{money(sum(e => Math.max(0, e.salary - paidOf(e.id))))}</strong></td><td className="right"><strong>{money(sum(e => e.advance))}</strong></td><td></td></tr>
            </tbody>
          </table></div>
        )}
      </QueryState>
      {open?.what === 'new' && <EmployeeModal onClose={done} />}
      {open?.what === 'edit' && <EmployeeModal employee={open.employee} onClose={done} />}
      {open?.what === 'history' && <HistoryModal employee={open.employee} onClose={done} />}
      {open && (open.what === 'salary' || open.what === 'advance' || open.what === 'settlement') && <PayModal employee={open.employee} kind={open.what} month={month} due={open.due} onClose={done} />}
    </div>
  );
}
