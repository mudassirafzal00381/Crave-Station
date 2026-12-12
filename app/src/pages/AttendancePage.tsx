// Attendance: one tap per employee and day, with the count of the month.
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { keys, useAttendance, useEmployees } from '../data/queries';
import { markAttendance, type Attendance } from '../data/staffcash';
import { getBusinessDate } from '../lib/businessDate';
import { useBrand } from '../state/brand';
import { Button } from '../ui/Button';
import { Field, Input } from '../ui/Field';
import { QueryState } from '../ui/QueryState';
import { StaffNav } from '../ui/SubNav';
import { toastError } from '../ui/toast';

const STATUS: [Attendance, string][] = [['present', 'Present'], ['late', 'Late'], ['absent', 'Absent']];

export default function AttendancePage() {
  const brand = useBrand();
  const qc = useQueryClient();
  const today = getBusinessDate(new Date(), brand.businessDayCutoffHour, brand.timezone);
  const [date, setDate] = useState(today);
  const month = date.slice(0, 7);
  const employees = useEmployees();
  const rows = useAttendance(month);
  const mark = useMutation({
    mutationFn: (m: { id: number; status: Attendance }) => markAttendance(m.id, date, m.status),
    onError: toastError, onSettled: () => qc.invalidateQueries({ queryKey: [...keys.payroll, 'attendance'] }),
  });
  const of = (id: number) => (rows.data ?? []).filter(r => r.employeeId === id);
  return (
    <div className="stack">
      <h1>Attendance</h1>
      <StaffNav />
      <div className="row wrap" style={{ alignItems: 'end' }}>
        <Field label="Day"><Input type="date" value={date} max={today} onChange={e => e.target.value && setDate(e.target.value)} /></Field>
        {date !== today && <Button onClick={() => setDate(today)}>Today</Button>}
      </div>
      <QueryState isLoading={employees.isLoading || rows.isLoading} error={employees.error ?? rows.error} onRetry={() => { void employees.refetch(); void rows.refetch(); }}>
        {(employees.data ?? []).filter(e => e.active).length === 0 ? <p className="muted">Add the employees first (Employees and salary).</p> : (
          <div className="card" style={{ overflowX: 'auto' }}><table className="list">
            <thead><tr><th>Employee</th><th>{date}</th><th>Month {month}</th></tr></thead>
            <tbody>
              {employees.data!.filter(e => e.active).map(e => {
                const list = of(e.id);
                const now = list.find(r => r.date === date)?.status;
                const n = (s: Attendance) => list.filter(r => r.status === s).length;
                return (
                  <tr key={e.id} data-testid="attendance-row">
                    <td><strong>{e.name}</strong><br /><span className="small muted">{e.designation}</span></td>
                    <td><div className="row">{STATUS.map(([s, label]) => (
                      <Button key={s} selected={now === s} aria-label={`${e.name}: ${label}`} disabled={mark.isPending} onClick={() => mark.mutate({ id: e.id, status: s })}>{label}</Button>
                    ))}</div></td>
                    <td className="small">{n('present')} present · {n('late')} late · {n('absent')} absent</td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        )}
      </QueryState>
    </div>
  );
}
