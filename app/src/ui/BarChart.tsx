// Small column and bar charts in plain HTML, made for a phone. One series, one
// colour; tap, hover or focus a bar for its exact value, and every chart has the
// same numbers as a table.
import { useId, useState } from 'react';
import { axisTop, compact } from '../lib/chart';

export interface BarPoint { key: string; /** axis */ label: string; /** tooltip and table */ name: string; value: number; detail?: string }

function TableView({ points, format, unit }: { points: BarPoint[]; format: (v: number) => string; unit: string }) {
  return (
    <details className="chart-table">
      <summary>Show as a table</summary>
      <table><thead><tr><th>{unit}</th><th className="num">Sales</th></tr></thead>
        <tbody>{points.map(p => <tr key={p.key}><td>{p.name}</td><td className="num">{format(p.value)}</td></tr>)}</tbody></table>
    </details>
  );
}

/** toAxis: the value as shown on the axis (paisa → rupees). */
export function ColumnChart({ title, points, format, unit, toAxis = v => v, every = 1 }:
{ title: string; points: BarPoint[]; format: (v: number) => string; unit: string; toAxis?: (v: number) => number; /** label every n-th column */ every?: number }) {
  const [active, setActive] = useState<string | null>(null);
  const tip = useId();
  const max = Math.max(0, ...points.map(p => toAxis(p.value)));
  const { top, step } = axisTop(max);
  const ticks = max > 0 ? Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step) : [0];
  const at = points.findIndex(p => p.key === active);
  const shown = points[at];
  return (
    <figure className="chart" aria-label={title}>
      <div className="chart-plot" onPointerLeave={() => setActive(null)}>
        <div className="chart-axis" aria-hidden="true">{ticks.map(t => <span key={t} style={{ bottom: `${(t / top) * 100}%` }}>{compact(t)}</span>)}</div>
        <div className="chart-area">
          {ticks.map(t => <i key={t} className="chart-grid" style={{ bottom: `${(t / top) * 100}%` }} />)}
          <div className="chart-cols">
            {points.map(p => (
              <button key={p.key} type="button" className={'chart-col' + (p.key === active ? ' active' : '')} aria-label={`${p.name}: ${format(p.value)}${p.detail ? ', ' + p.detail : ''}`}
                onPointerEnter={() => setActive(p.key)} onFocus={() => setActive(p.key)} onBlur={() => setActive(null)} onClick={() => setActive(p.key)}>
                <span style={{ height: `${Math.max((toAxis(p.value) / top) * 100, p.value > 0 ? 1.5 : 0)}%` }} />
              </button>
            ))}
          </div>
          {shown && (
            <div className="chart-tip" id={tip} role="status" style={{ left: `${Math.min(Math.max(((at + 0.5) / points.length) * 100, 22), 78)}%` }}>
              <strong>{format(shown.value)}</strong><span>{shown.name}{shown.detail && `, ${shown.detail}`}</span>
            </div>
          )}
        </div>
      </div>
      <div className="chart-labels" aria-hidden="true">{points.map((p, i) => <span key={p.key}>{(points.length - 1 - i) % every === 0 ? p.label : ''}</span>)}</div>
      <TableView points={points} format={format} unit={unit} />
    </figure>
  );
}

/** Horizontal bars with the name above and the value at the end. */
export function BarList({ title, points, format }: { title: string; points: BarPoint[]; format: (v: number) => string }) {
  const max = Math.max(1, ...points.map(p => p.value));
  return (
    <ol className="bar-list" aria-label={title}>
      {points.map(p => (
        <li key={p.key}>
          <div className="row between"><span className="bar-name">{p.name}</span><span className="small muted">{p.detail}</span></div>
          <div className="bar-line"><i style={{ width: `${(p.value / max) * 72}%` }} /><strong>{format(p.value)}</strong></div>
        </li>
      ))}
    </ol>
  );
}
