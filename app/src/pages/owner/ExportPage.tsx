// The owner takes the key data along as CSV or Excel files.
import { Link, Navigate } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import { fetchExport } from '../../data/owner';
import { downloadCsv } from '../../lib/csv';
import { exportCsv, EXPORTS, type ExportName } from '../../lib/exports';
import { downloadFile, fileName, rangeText, type Report } from '../../lib/report';
import { useBrand } from '../../state/brand';
import { Button } from '../../ui/Button';
import { RangePicker } from '../../ui/RangePicker';
import { toast, toastError } from '../../ui/toast';
import { useRange } from '../../ui/useRange';

type What = ExportName | 'all';
type Kind = 'csv' | 'xlsx';

export default function ExportPage() {
  const { profile } = useAuth();
  const brand = useBrand();
  const r = useRange('month');
  const save = useMutation({
    mutationFn: async ({ name, kind }: { name: What; kind: Kind }) => {
      const parts: Report[] = [];
      for (const e of EXPORTS.filter(x => name === 'all' || x.name === name)) parts.push(await fetchExport(e.name, r.from, r.to));
      const one: Report = name === 'all' ? { ...parts[0]!, title: 'All data', notes: [...new Set(parts.flatMap(p => p.notes))], sections: parts.flatMap(p => p.sections) } : parts[0]!;
      if (kind === 'csv') downloadCsv(fileName(one, brand.name, 'csv'), exportCsv(one, brand.timezone));
      else {
        const { reportExcel } = await import('../../lib/reportExcel');
        downloadFile(fileName(one, brand.name, 'xlsx'), await reportExcel(one, brand), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      }
      return one.sections.reduce((n, s) => n + s.rows.length, 0);
    },
    onSuccess: n => toast(`Saved: ${n.toLocaleString('en-US')} line${n === 1 ? '' : 's'}`),
    onError: toastError,
  });
  if (profile?.role !== 'owner') return <Navigate to="/owner" replace />;
  const button = (name: What, kind: Kind, title: string) => (
    <Button aria-label={`${title}: ${kind === 'csv' ? 'CSV' : 'Excel'}`} disabled={save.isPending} busy={save.isPending && save.variables.name === name && save.variables.kind === kind}
      onClick={() => save.mutate({ name, kind })}>{kind === 'csv' ? 'CSV' : 'Excel'}</Button>
  );
  return (
    <div className="stack">
      <div><Link className="owner-link" to="/owner/reports">‹ All reports</Link><h1>Download data</h1></div>
      <p className="small muted">The plain data of {rangeText(r.from, r.to)}, for your own records or your accountant. The files hold names, phone numbers and salaries: keep them private. Every download is written to the audit log.</p>
      <RangePicker r={r} />
      <section className="card row between wrap"><span><strong>Everything in one Excel file</strong><br /><span className="small muted">One sheet for each list below</span></span>{button('all', 'xlsx', 'Everything')}</section>
      <ul className="plain-list card">
        {EXPORTS.map(e => (
          <li key={e.name}>
            <div className="row between wrap"><span><strong>{e.title}</strong><br /><span className="small muted">{e.about}{e.now && ' (as of now)'}</span></span>
              <span className="row">{button(e.name, 'csv', e.title)}{button(e.name, 'xlsx', e.title)}</span></div>
          </li>
        ))}
      </ul>
    </div>
  );
}
