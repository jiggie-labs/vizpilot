import type { ChartView, PointsView, VizState } from '../../../vizkit/src/types';
import { SEQ } from './color';
import { canFilter, heatLabels, type Ctx } from './context';
import { fmtShort, xFormatter } from './format';

const LINES = new Set(['line', 'multi_line']);

/** Names each colour. A click offers to keep or exclude that group. */
export function Legend({ ctx, names, column, title }: { ctx: Ctx; names: string[]; column?: string; title?: string }) {
  const { view, state, palette } = ctx;
  const shape = LINES.has(state.chartType) ? 'line' : view.kind === 'points' ? 'dot' : '';
  const fmt = view.kind === 'series' && ['pie', 'donut'].includes(state.chartType) ? xFormatter(view.x, view.xType) : (s: string) => s || '(blank)';
  const colored = names.filter((n) => palette.slot(n) >= 0);
  const grey = names.filter((n) => palette.slot(n) < 0);
  const item = (name: string, label: string) => {
    const inner = <><i className={`viz-key ${shape}`} style={{ background: palette.color(name) }} /><span>{label}</span></>;
    return ctx.interactive && canFilter(ctx.profile, column, name)
      ? <button key={name} type="button" className="viz-legend-item" title={label} onClick={(e) => ctx.overlay.openMenu(e.detail ? e : at(e.currentTarget), { column, value: name, label })}>{inner}</button>
      : <span key={name} className="viz-legend-item" title={label}>{inner}</span>;
  };
  return (
    <div className="viz-legend" role="group" aria-label={title ?? 'Legend'}>
      {title && <span className="viz-legend-title">{title}</span>}
      {colored.map((n) => item(n, fmt(n)))}
      {grey.length === 1 && item(grey[0]!, fmt(grey[0]!))}
      {grey.length > 1 && <span className="viz-legend-item" title={grey.map(fmt).join(', ')}><i className={`viz-key ${shape}`} style={{ background: 'var(--viz-other)' }} /><span>{grey.length} more in grey</span></span>}
    </div>
  );
}
const at = (el: Element) => { const r = el.getBoundingClientRect(); return { clientX: r.left, clientY: r.bottom }; };

/** The heatmap's scale. */
export function RampLegend({ ctx }: { ctx: Ctx }) {
  const { view } = ctx;
  if (view.kind !== 'series' || view.points.length === 0) return null;
  const vals = view.points.map((p) => p.value);
  return (
    <div className="viz-legend">
      <span className="viz-legend-title">{heatLabels(ctx).measure}</span>
      <span className="viz-ramp">
        {fmtShort(Math.min(...vals))}
        <span>{Array.from({ length: SEQ }, (_, i) => <i key={i} style={{ background: `var(--viz-seq-${i + 1})` }} />)}</span>
        {fmtShort(Math.max(...vals))}
      </span>
    </div>
  );
}

/** What bubble size means, and how strongly x and y move together. */
export function SizeNote({ view, state }: { view: PointsView & ChartView; state: VizState }) {
  const notes = [
    state.chartType === 'bubble' && view.labels.size ? `Bubble area = ${view.labels.size}` : '',
    state.chartType !== 'strip' && view.correlation !== null ? `Correlation r = ${view.correlation.toFixed(2)}` : '',
  ].filter(Boolean);
  return notes.length ? <p className="viz-subtitle" style={{ paddingBottom: 6 }}>{notes.join(' · ')}</p> : null;
}
