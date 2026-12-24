import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { cx } from '../ui/kit';

export interface Point { label: string; full: string; values: number[] }
interface Series { name: string; color: string }

const HEIGHT = 210;
const TOP = 12;
const FOOT = 28;

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const watcher = new ResizeObserver(([entry]) => setWidth(Math.floor(entry!.contentRect.width)));
    watcher.observe(ref.current!);
    return () => watcher.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Round numbers for the side of a chart: 0, 500, 1,000 and so on. */
export function ticksFor(max: number, whole = false) {
  if (max <= 0) return [0, 1];
  const rough = max / 3;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max([1, 2, 2.5, 5, 10].find((m) => m * power >= rough)! * power, whole ? 1 : 0);
  const size = whole ? Math.ceil(step) : step;
  return Array.from({ length: Math.ceil(max / size) + 1 }, (_, i) => i * size);
}

/** A chart over days. Point at it, or use the arrow keys, to read one day. */
export function DayChart({ kind, points, series, label, axis, value, whole }: {
  kind: 'columns' | 'lines';
  points: Point[];
  series: Series[];
  label: string;
  axis: (value: number) => string;
  value: (value: number) => string;
  whole?: boolean;
}) {
  const [ref, width] = useWidth();
  const [at, setAt] = useState<number | null>(null);
  const ticks = ticksFor(Math.max(0, ...points.flatMap((p) => p.values)), whole);
  const top = ticks.at(-1)!;
  const left = Math.max(...ticks.map((t) => axis(t).length)) * 7.4 + 12;
  const plot = Math.max(0, width - left);
  const band = plot / points.length;
  const middle = (index: number) => left + band * (index + 0.5);
  const y = (amount: number) => TOP + (HEIGHT - TOP) * (1 - amount / top);
  const every = Math.max(1, Math.ceil(points.length / Math.max(2, Math.floor(plot / 74))));
  const thick = Math.min(24, Math.max(2, band - 2));

  const onMove = (event: PointerEvent) => {
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left - left;
    setAt(Math.min(points.length - 1, Math.max(0, Math.floor(x / band))));
  };
  const onKey = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    setAt((now) => Math.min(points.length - 1, Math.max(0, now === null ? points.length - 1 : now + step)));
  };
  const point = at === null ? null : points[at];
  return (
    <div ref={ref} className="chart" tabIndex={0} role="group" aria-label={`${label}. Use the left and right arrow keys to read each day.`} onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setAt(null)} onKeyDown={onKey} onBlur={() => setAt(null)}>
      {width > 0 && (
        <svg width={width} height={HEIGHT + FOOT} aria-hidden>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={left} x2={width} y1={y(t)} y2={y(t)} className={t ? 'grid' : 'base'} />
              <text x={left - 10} y={y(t) + 4} textAnchor="end">{axis(t)}</text>
            </g>
          ))}
          {points.map((p, index) => (points.length - 1 - index) % every === 0 && <text key={p.full} x={middle(index)} y={HEIGHT + 19} textAnchor={index === points.length - 1 && band < 40 ? 'end' : 'middle'} dx={index === points.length - 1 && band < 40 ? band / 2 : 0}>{p.label}</text>)}
          {at !== null && kind === 'lines' && <line x1={middle(at)} x2={middle(at)} y1={TOP} y2={HEIGHT} className="cross" />}
          {kind === 'columns' && points.map((p, index) => {
            const height = HEIGHT - y(p.values[0]!);
            if (height <= 0) return null;
            const r = Math.min(4, thick / 2, height);
            const x = middle(index) - thick / 2;
            return <path key={p.full} d={`M${x} ${HEIGHT}v${-(height - r)}q0 ${-r} ${r} ${-r}h${thick - 2 * r}q${r} 0 ${r} ${r}v${height - r}z`} fill={series[0]!.color} className={cx(at !== null && at !== index && 'dim')} />;
          })}
          {kind === 'lines' && series.map((s, i) => <polyline key={s.name} points={points.map((p, index) => `${middle(index)},${y(p.values[i]!)}`).join(' ')} stroke={s.color} className="line" />)}
          {kind === 'lines' && point && series.map((s, i) => <circle key={s.name} cx={middle(at!)} cy={y(point.values[i]!)} r={5} fill={s.color} className="dot" />)}
        </svg>
      )}
      <div className="chart-tip" aria-live="polite" hidden={!point} style={point ? { left: Math.min(Math.max(middle(at!), 84), width - 84) } : undefined}>
        {point && (
          <>
            {series.map((s, i) => <p key={s.name}>{series.length > 1 && <i style={{ background: s.color }} />}<b>{value(point.values[i]!)}</b> {series.length > 1 && s.name.toLowerCase()}</p>)}
            <small>{point.full}</small>
          </>
        )}
      </div>
    </div>
  );
}

/** A titled chart that can also be read as a table. */
export function ChartPanel({ title, note, legend, columns, rows, children }: { title: string; note?: ReactNode; legend?: Series[]; columns: string[]; rows: (string | number)[][]; children: ReactNode }) {
  const [table, setTable] = useState(false);
  return (
    <section className="panel chart-panel">
      <div className="panel-head">
        <h2>{title}</h2>
        <button type="button" className="as-table" onClick={() => setTable(!table)}>{table ? 'Show as chart' : 'Show as table'}</button>
        {note && <p>{note}</p>}
      </div>
      <div className="panel-body">
        {table ? (
          <div className="table-scroll">
            <table className="data">
              <thead><tr>{columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
              <tbody>{rows.map((row) => <tr key={row[0]}>{row.map((cell, index) => <td key={index}>{cell}</td>)}</tr>)}</tbody>
            </table>
          </div>
        ) : (
          <>
            {legend && <ul className="legend">{legend.map((s) => <li key={s.name}><i style={{ background: s.color }} />{s.name}</li>)}</ul>}
            {children}
          </>
        )}
      </div>
    </section>
  );
}

/** Largest first, on one line each, so they are easy to compare. */
export function RankedBars({ rows, value }: { rows: { name: string; amount: number; note?: string }[]; value: (amount: number) => string }) {
  const most = Math.max(1, ...rows.map((r) => r.amount));
  return (
    <ol className="ranked">
      {rows.map((r, index) => (
        <li key={index}>
          <span>{r.name}{r.note && <small> {r.note}</small>}</span>
          <b>{value(r.amount)}</b>
          <i style={{ width: `${Math.max(0.6, (r.amount / most) * 100)}%` }} />
        </li>
      ))}
    </ol>
  );
}
