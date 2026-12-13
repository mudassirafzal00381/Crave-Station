// Today, this week, this month or chosen days: one row above the figures.
import type { OwnerRange } from '../lib/ownerApp';
import { Field, Input } from './Field';
import type { useRange } from './useRange';

const LABEL: Record<OwnerRange, string> = { today: 'Today', week: 'Week', month: 'Month', custom: 'Custom' };

export function RangePicker({ r }: { r: ReturnType<typeof useRange> }) {
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="segments" role="group" aria-label="Days">
        {(Object.keys(LABEL) as OwnerRange[]).map(k => (
          <button key={k} type="button" aria-pressed={r.range === k} onClick={() => {
            if (k === 'custom') { r.setFirst(r.from); r.setLast(r.to); }
            r.setRange(k);
          }}>{LABEL[k]}</button>
        ))}
      </div>
      {r.range === 'custom' && (
        <div className="two-cols">
          <Field label="From"><Input type="date" value={r.first} max={r.today} onChange={e => r.setFirst(e.target.value)} /></Field>
          <Field label="To"><Input type="date" value={r.last} max={r.today} onChange={e => r.setLast(e.target.value)} /></Field>
        </div>
      )}
    </div>
  );
}
