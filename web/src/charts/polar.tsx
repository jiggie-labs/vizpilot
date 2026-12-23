/** Pies, donuts and radars, drawn with D3 from a SeriesView. */
import { arc, pie, scaleLinear } from 'd3';
import { useLayoutEffect, useRef } from 'react';
import type { SeriesView } from '../../../vizkit/src/types';
import type { Ctx, Sized } from './context';
import { fitText, fmtExact, fmtPercent, fmtShort, plural, textWidth, tickFormatter, xFormatter } from './format';
import { bindMarks } from './marks';

export function Pie({ ctx, width, height }: { ctx: Ctx<SeriesView> } & Sized) {
  const { view, state, thumbnail, palette } = ctx;
  const g = useRef<SVGGElement>(null);
  const donut = state.chartType === 'donut';
  const fmt = xFormatter(view.x, view.xType);
  const points = view.x.flatMap((x) => view.points.filter((p) => p.x === x && p.value > 0));
  const total = points.reduce((s, p) => s + p.value, 0);
  // Names sit outside the slices when there is room. The legend and tooltip always have them.
  const outside = !thumbnail && width >= 520 && height >= 220;
  const r = Math.max(10, Math.min(outside ? width / 2 - 130 : width / 2 - 6, height / 2 - (outside ? 26 : 6), 230));
  const slices = pie<(typeof points)[number]>().value((p) => p.value).sort(null)(points);
  const inner = donut ? r * 0.6 : 0;
  const shape = arc<(typeof slices)[number]>().innerRadius(inner).outerRadius(r).cornerRadius(slices.length > 1 ? 2 : 0);
  const mid = arc<(typeof slices)[number]>().innerRadius(donut ? (inner + r) / 2 : r * 0.68).outerRadius(donut ? (inner + r) / 2 : r * 0.68);

  useLayoutEffect(() => {
    if (thumbnail || !g.current) return;
    bindMarks(ctx, [...g.current.children], (i) => {
      const p = points[i];
      return p ? {
        tip: { title: fmt(p.x), rows: [{ color: palette.color(p.x), label: view.labels.y ?? 'Value', value: fmtExact(p.value) }], note: `${fmtPercent(p.value / total)} of the total${state.aggregate === 'count' ? '' : ` · ${plural(p.rows, 'row')}`}` },
        target: { column: state.encoding.x ?? '', value: p.x, label: fmt(p.x) },
      } : null;
    });
  });

  let lastY = { left: -Infinity, right: -Infinity };
  const labels = outside ? slices.map((s) => {
    const a = (s.startAngle + s.endAngle) / 2;
    const side = a < Math.PI ? 'right' : 'left';
    return { s, a, side, y: -Math.cos(a) * (r + 14), x: Math.sin(a) * (r + 14) } as const;
  }).filter((l) => l.s.endAngle - l.s.startAngle > 0.14).sort((a, b) => a.y - b.y).filter((l) => {
    if (l.y - lastY[l.side] < 15) return false;
    lastY = { ...lastY, [l.side]: l.y };
    return true;
  }) : [];

  return (
    <svg width={width} height={height} role="group" aria-label={view.labels.title}>
      <g transform={`translate(${width / 2},${height / 2})`}>
        <g ref={g} className="viz-mark">
          {slices.map((s) => <path key={s.data.x} d={shape(s) ?? ''} fill={palette.color(s.data.x)} stroke="var(--viz-surface)" strokeWidth={slices.length > 1 ? (thumbnail ? 1 : 2) : 0} />)}
        </g>
        {!thumbnail && slices.map((s) => {
          const share = s.data.value / total;
          if (share < 0.06 || r < 60 || state.options.showValues === false) return null;
          const [x, y] = mid.centroid(s);
          return <text key={s.data.x} x={x} y={y} dy="0.35em" textAnchor="middle" fontSize={11.5} fontWeight={600} fill={palette.ink(s.data.x)} pointerEvents="none">{Math.round(share * 100)}%</text>;
        })}
        {labels.map((l) => (
          <text key={l.s.data.x} x={l.x} y={l.y} dy="0.35em" textAnchor={l.side === 'right' ? 'start' : 'end'} fontSize={12} fill="var(--viz-text)" pointerEvents="none">
            {fitText(fmt(l.s.data.x), width / 2 - Math.abs(l.x) - 4, 12)}
          </text>
        ))}
        {donut && !thumbnail && r > 60 && (
          <g textAnchor="middle" pointerEvents="none">
            <text y={2} fontSize={Math.min(26, r / 4)} fontWeight={650} fill="var(--viz-text)">{fmtShort(total)}</text>
            <text y={20} fontSize={11.5} fill="var(--viz-muted)">{fitText(view.labels.y ?? 'Total', inner * 1.7)}</text>
          </g>
        )}
      </g>
    </svg>
  );
}

export function Radar({ ctx, width, height }: { ctx: Ctx<SeriesView> } & Sized) {
  const { view, state, thumbnail, palette } = ctx;
  const dots = useRef<SVGGElement>(null);
  const fmt = xFormatter(view.x, view.xType);
  const n = view.x.length;
  const share = state.options.normalize === true;
  const labelRoom = thumbnail ? 4 : Math.min(110, Math.max(0, ...view.x.map((x) => textWidth(fmt(x), 12))) + 14, width * 0.28);
  const r = Math.max(10, Math.min(width / 2 - labelRoom, height / 2 - (thumbnail ? 4 : 24)));
  const hi = Math.max(0, ...view.points.map((p) => p.value)), lo = Math.min(0, ...view.points.map((p) => p.value));
  const scale = scaleLinear([lo, hi || 1], [0, r]).nice(4);
  const ticks = scale.ticks(4).filter((t) => t > scale.domain()[0]!);
  const tick = tickFormatter(Math.max(hi, -lo), share);
  const angle = (i: number) => (i / n) * 2 * Math.PI;
  const at = (i: number, v: number): [number, number] => [Math.sin(angle(i)) * scale(v), -Math.cos(angle(i)) * scale(v)];
  const poly = (pts: [number, number][]) => `M${pts.map((p) => p.join(',')).join('L')}Z`;
  const index = new Map(view.x.map((x, i) => [x, i]));
  const found = new Map(view.points.map((p) => [`${p.x}\u0000${p.group}`, p.value]));

  useLayoutEffect(() => {
    if (thumbnail || !dots.current) return;
    bindMarks(ctx, [...dots.current.children], (i) => {
      const p = view.points[i];
      return p ? {
        tip: { title: fmt(p.x), rows: [{ color: p.group ? palette.color(p.group) : undefined, label: p.group || view.labels.y || 'Value', value: share ? fmtPercent(p.value) : fmtExact(p.value) }], note: state.aggregate === 'count' ? undefined : plural(p.rows, 'row') },
        target: p.group && state.encoding.color && view.groups.length > 1 ? { column: state.encoding.color, value: p.group, label: p.group } : { column: state.encoding.x ?? '', value: p.x, label: fmt(p.x) },
      } : null;
    });
  });

  return (
    <svg width={width} height={height} role="group" aria-label={view.labels.title}>
      <g transform={`translate(${width / 2},${height / 2})`}>
        {ticks.map((t) => <path key={t} d={poly(view.x.map((_, i) => at(i, t)))} fill="none" stroke="var(--viz-grid)" />)}
        {view.x.map((x, i) => { const [ex, ey] = at(i, scale.domain()[1]!); return <line key={x} x2={ex} y2={ey} stroke="var(--viz-grid)" />; })}
        {view.groups.map((name) => {
          const pts = view.x.map((x, i) => at(i, found.get(`${x}\u0000${name}`) ?? Math.max(0, scale.domain()[0]!)));
          return <path key={name} d={poly(pts)} fill={palette.color(name)} fillOpacity={view.groups.length > 4 ? 0.04 : 0.12} stroke={palette.color(name)} strokeWidth={thumbnail ? 1.5 : 2} strokeLinejoin="round" />;
        })}
        {!thumbnail && ticks.filter((t) => scale(t) < r - 8).map((t) => <text key={t} x={4} y={-scale(t)} dy="-0.25em" fontSize={10.5} fill="var(--viz-muted)" stroke="var(--viz-surface)" strokeWidth={3} paintOrder="stroke">{tick(t)}</text>)}
        {!thumbnail && (
          <g ref={dots} className="viz-mark">
            {view.points.map((p) => {
              const [cx, cy] = at(index.get(p.x) ?? 0, p.value);
              return (
                <g key={`${p.x}\u0000${p.group}`}>
                  <circle cx={cx} cy={cy} r={11} fill="transparent" />
                  <circle cx={cx} cy={cy} r={4} fill={palette.color(p.group)} stroke="var(--viz-surface)" strokeWidth={1.5} />
                </g>
              );
            })}
          </g>
        )}
        {!thumbnail && view.x.map((x, i) => {
          const sin = Math.sin(angle(i)), cos = Math.cos(angle(i));
          return (
            <text key={x} x={sin * (r + 10)} y={-cos * (r + 12)} dy="0.35em" textAnchor={Math.abs(sin) < 0.15 ? 'middle' : sin > 0 ? 'start' : 'end'} fontSize={12} fill="var(--viz-text)">
              {fitText(fmt(x), Math.abs(sin) < 0.15 ? width * 0.6 : labelRoom - 8, 12)}<title>{fmt(x)}</title>
            </text>
          );
        })}
      </g>
    </svg>
  );
}
