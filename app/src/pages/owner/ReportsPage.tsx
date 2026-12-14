// Owner and manager: every report on the screen, as PDF and as Excel file.
import { useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import { useReport } from '../../data/queries';
import { can } from '../../lib/roles';
import { cellText, downloadFile, fileName, isNumber, rangeText, REPORTS, shownColumns, type Report, type Section } from '../../lib/report';
import { printLogo } from '../../lib/printLogo';
import { useBrand } from '../../state/brand';
import { Button } from '../../ui/Button';
import { QueryState } from '../../ui/QueryState';
import { RangePicker } from '../../ui/RangePicker';
import { Table } from '../../ui/Table';
import { toastError } from '../../ui/toast';
import { useRange } from '../../ui/useRange';

const FIRST = 100;

function SectionTable({ s, timezone }: { s: Section; timezone: string }) {
  const [all, setAll] = useState(false);
  const cols = shownColumns(s);
  const rows = all ? s.rows : s.rows.slice(0, FIRST);
  return (
    <section className="card stack" aria-label={s.title}>
      <h2>{s.title}</h2>
      {s.rows.length === 0 ? <p className="muted small">Nothing in these days.</p> : (
        <div role="region" aria-label={`${s.title} table`}>
          <Table className={cols.length > 3 ? 'list cards' : 'list'}>
            <thead><tr>{cols.map(c => <th key={c.key} className={isNumber(c.type) ? 'num' : ''}>{c.label}</th>)}</tr></thead>
            <tbody>{rows.map((r, i) => <tr key={i}>{cols.map(c => <td key={c.key} className={isNumber(c.type) ? 'num' : c.type === 'text' ? '' : 'nowrap'}>{cellText(r[c.key], c.type, timezone)}</td>)}</tr>)}</tbody>
            {s.total && <tfoot><tr>{cols.map((c, i) => <td key={c.key} className={isNumber(c.type) ? 'num' : ''}>{i === 0 && s.total![c.key] == null ? 'Total' : cellText(s.total![c.key], c.type, timezone)}</td>)}</tr></tfoot>}
          </Table>
        </div>
      )}
      {s.rows.length > rows.length && <Button onClick={() => setAll(true)}>Show all {s.rows.length.toLocaleString('en-US')} rows</Button>}
    </section>
  );
}

function ReportView({ name }: { name: string }) {
  const brand = useBrand();
  const r = useRange('month');
  const q = useReport(name, r.from, r.to);
  const d = q.data;
  // The libraries are large, so they are loaded only when a file is wanted.
  const save = useMutation({
    mutationFn: async ({ kind, report }: { kind: 'pdf' | 'xlsx'; report: Report }) => {
      const about = { name: brand.name, address: brand.address, currencySymbol: brand.currencySymbol, timezone: brand.timezone, logo: printLogo(brand) };
      if (kind === 'pdf') downloadFile(fileName(report, brand.name, 'pdf'), await (await import('../../lib/reportPdf')).reportPdf(report, about), 'application/pdf');
      else downloadFile(fileName(report, brand.name, 'xlsx'), await (await import('../../lib/reportExcel')).reportExcel(report, about), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    },
    onError: toastError,
  });
  const ready = !!d && !q.isPlaceholderData;
  return (
    <div className="stack">
      <div><Link className="owner-link" to="/owner/reports">‹ All reports</Link><h1>{REPORTS.find(x => x.name === name)?.title}</h1></div>
      <RangePicker r={r} />
      <div className="two-cols">
        <Button disabled={!ready} busy={save.isPending && save.variables.kind === 'pdf'} onClick={() => d && save.mutate({ kind: 'pdf', report: d })}>Save PDF</Button>
        <Button disabled={!ready} busy={save.isPending && save.variables.kind === 'xlsx'} onClick={() => d && save.mutate({ kind: 'xlsx', report: d })}>Save Excel</Button>
      </div>
      <QueryState isLoading={q.isLoading} error={q.error} onRetry={() => void q.refetch()}>
        {d && (
          <div className={'stack' + (q.isPlaceholderData ? ' stale' : '')} data-testid="report" data-report={d.report}>
            <p className="small muted">{rangeText(d.from, d.to)}. Amounts in {brand.currencySymbol}</p>
            {d.sections.map(s => <SectionTable key={s.title} s={s} timezone={brand.timezone} />)}
            {d.notes.map(n => <p key={n} className="small muted">{n}</p>)}
          </div>
        )}
      </QueryState>
    </div>
  );
}

export default function ReportsPage() {
  const { profile } = useAuth();
  const { name } = useParams();
  const allowed = REPORTS.filter(x => !x.needs || can(profile, x.needs));
  if (name) return allowed.some(x => x.name === name) ? <ReportView key={name} name={name} /> : <Navigate to="/owner/reports" replace />;
  return (
    <div className="stack">
      <h1>Reports</h1>
      <nav className="report-list" aria-label="Reports">
        {allowed.map(x => <Link key={x.name} to={`/owner/reports/${x.name}`}><strong>{x.title}</strong><span className="small muted">{x.about}</span></Link>)}
        {profile?.role === 'owner' && <Link to="/owner/data"><strong>Download data</strong><span className="small muted">Bills, payments, stock and more as CSV or Excel</span></Link>}
      </nav>
    </div>
  );
}
