/** Histograms, box plots, strips, scatters and bubbles. */
import * as Plot from '@observablehq/plot';
import type { BinsView, BoxesView, PointsView } from '../../../vizkit/src/types';
import { Axes, marksOf, PlotHost, titleTicks, type Figure } from './Axes';
import type { Ctx, Sized } from './context';
import { fitText, fmtExact, fmtPercent, fmtShort, looksLikeYears, plural, textWidth, tickFormatter } from './format';
import { bindMarks } from './marks';

const TINY = { marginTop: 4, marginRight: 4, marginBottom: 4, marginLeft: 4 };
const grid = { stroke: 'var(--viz-grid)', strokeOpacity: 1 };
const range = (vs: number[]) => { let lo = Infinity, hi = -Infinity; for (const v of vs) { if (v < lo) lo = v; if (v > hi) hi = v; } return [lo, hi] as const; };
const numberTicks = (vs: number[]) => { const [lo, hi] = range(vs); return looksLikeYears(vs) ? (v: number) => (Number.isInteger(v) ? String(v) : '') : tickFormatter(Math.max(Math.abs(lo), Math.abs(hi))); };
const widthOf = (f: (v: number) => string, vs: number[]) => Math.max(...vs.map((v) => textWidth(f(v)))) + 14;

export function Histogram({ ctx, width, height }: { ctx: Ctx<BinsView> } & Sized) {
  const { view, thumbnail, palette } = ctx;
  const grouped = view.groups.length > 1;
  const totals = new Map<number, number>();
  for (const b of view.bins) totals.set(b.x0, (totals.get(b.x0) ?? 0) + b.count);
  const hi = Math.max(1, ...totals.values());
  const all = [...totals.values()].reduce((a, b) => a + b, 0);
  const yTick = tickFormatter(hi), xTick = numberTicks(view.bins.flatMap((b) => [b.x0, b.x1]));
  return (
    <Axes ctx={ctx} width={width} height={height} left={{ text: view.labels.y }} bottom={{ text: view.labels.x }}>
      {(size) => {
        const m = thumbnail ? TINY : { marginTop: 22, marginRight: 14, marginBottom: 26, marginLeft: widthOf(yTick, [hi]) };
        const yt = Math.max(2, Math.min(8, size.height / 50));
        const median = view.stats?.median;
        const [xlo, xhi] = range(view.bins.flatMap((b) => [b.x0, b.x1]));
        const medianAt = ((median ?? 0) - xlo) / (xhi - xlo || 1);
        const build = () => Plot.plot({
          width: size.width, height: size.height, ...m,
          x: { axis: null, label: null }, y: { domain: [0, hi], nice: true, axis: null, label: null },
          marks: [
            ...(thumbnail ? [] : [
              Plot.gridY({ ...grid, ticks: yt }), Plot.axisY({ ticks: yt, tickFormat: yTick, tickSize: 0, label: null } as any),
              Plot.axisX({ ticks: Math.max(3, Math.min(10, size.width / 80)), tickFormat: xTick, tickSize: 0, tickPadding: 7, label: null } as any),
            ]),
            Plot.rectY(view.bins, Plot.stackY({ order: view.groups } as any, {
              x1: 'x0', x2: 'x1', y: 'count', z: 'group', fill: (b: BinsView['bins'][number]) => palette.color(b.group), className: 'viz-mark',
              insetLeft: 1, insetRight: 1, ...(grouped ? { insetTop: 0.75, insetBottom: 0.75 } : { ry1: 3 }),
            } as any) as any),
            Plot.ruleY([0], { stroke: 'var(--viz-axis)' }),
            ...(median !== undefined && !thumbnail ? [
              Plot.ruleX([median], { stroke: 'var(--viz-muted)', strokeWidth: 1.5, strokeDasharray: '6 4', pointerEvents: 'none' }),
              Plot.text([median], { x: (d: number) => d, frameAnchor: 'top', dy: -18, text: (d: number) => `Median ${fmtShort(d)}`, textAnchor: medianAt < 0.12 ? 'start' : medianAt > 0.88 ? 'end' : 'middle', className: 'viz-note', fontSize: 11 }),
            ] : []),
          ],
        } as any) as Figure;
        return <PlotHost build={build} bind={(fig) => {
          if (thumbnail) return;
          bindMarks(ctx, marksOf(fig), (i) => {
            const b = view.bins[i];
            return b ? {
              tip: { title: `${xTick(b.x0) || fmtExact(b.x0)} to ${xTick(b.x1) || fmtExact(b.x1)}`, rows: [{ color: grouped ? palette.color(b.group) : undefined, label: b.group || view.labels.y || 'Rows', value: fmtExact(b.count) }], note: `${fmtPercent(b.count / (all || 1))} of the rows shown` },
              target: grouped && ctx.state.encoding.color ? { column: ctx.state.encoding.color, value: b.group, label: b.group } : undefined,
            } : null;
          });
        }} />;
      }}
    </Axes>
  );
}

export function Boxes({ ctx, width, height }: { ctx: Ctx<BoxesView> } & Sized) {
  const { view, state, thumbnail } = ctx;
  const names = view.boxes.map((b) => b.group || 'All');
  const n = Math.max(1, names.length);
  const widest = Math.max(...names.map((s) => textWidth(s)), 0);
  const horizontal = !thumbnail && widest > (width - 60) / n - 6;
  const dotsOn = state.options.showOutliers !== false;
  const values = view.boxes.flatMap((b) => [b.min, b.max, ...(dotsOn ? b.outliers : [])]);
  const tick = numberTicks(values);
  const [lo, hi] = range(values);
  const column = state.encoding.x;
  return (
    <Axes ctx={ctx} width={width} height={height} left={{ text: horizontal ? view.labels.x : view.labels.y, sort: horizontal ? 'label' : 'value' }} bottom={{ text: horizontal ? view.labels.y : view.labels.x, sort: horizontal ? 'value' : 'label' }}>
      {(size) => {
        const h = horizontal && !thumbnail ? Math.max(size.height, n * 26 + 30) : size.height;
        const labelW = horizontal ? Math.min(widest, 180, size.width * 0.34) : 0;
        const full = new Map(names.map((s) => [fitText(s, horizontal ? labelW + 1 : 96), s]));
        const rotate = !horizontal && widest > (size.width - 60) / n - 6;
        const m = thumbnail ? TINY : horizontal
          ? { marginTop: 6, marginRight: 16, marginBottom: 26, marginLeft: labelW + 12 }
          : { marginTop: 10, marginRight: 8, marginBottom: rotate ? Math.min(widest, 96) * 0.66 + 20 : 26, marginLeft: widthOf(tick, [lo, hi]) };
        const band = (horizontal ? h - m.marginTop - m.marginBottom : size.width - m.marginLeft - m.marginRight) / n * 0.8;
        const inset = Math.max(0, (band - 34) / 2), capInset = inset + Math.min(34, band) / 4;
        const cat = horizontal ? 'y' : 'x', val = horizontal ? 'x' : 'y';
        const sides = (v: number) => (horizontal ? { insetTop: v, insetBottom: v } : { insetLeft: v, insetRight: v });
        const data = view.boxes.map((b, i) => ({ ...b, name: names[i]! }));
        const rule = (horizontal ? Plot.ruleY : Plot.ruleX) as any, tickMark = (horizontal ? Plot.tickX : Plot.tickY) as any, bar = (horizontal ? Plot.barX : Plot.barY) as any;
        const span = (a: string, b: string) => ({ [cat]: 'name', [`${val}1`]: a, [`${val}2`]: b });
        const outliers = (dotsOn ? data : []).flatMap((b) => b.outliers.map((v) => ({ name: b.name, group: b.group, v })));
        const catAxis = { anchor: horizontal ? 'left' : 'bottom', tickFormat: (s: string) => fitText(s, horizontal ? labelW + 1 : 96), tickSize: 0, tickPadding: 6, label: null, ...(rotate ? { tickRotate: -40, textAnchor: 'end' } : {}) } as any;
        const count = Math.max(2, Math.min(8, horizontal ? size.width / 90 : h / 50));
        const build = () => Plot.plot({
          width: size.width, height: h, ...m,
          [cat]: { type: 'band', domain: names, padding: 0.2, axis: null, label: null }, [val]: { domain: [lo, hi === lo ? lo + 1 : hi], nice: true, axis: null, label: null },
          marks: [
            ...(thumbnail ? [] : horizontal
              ? [Plot.gridX({ ...grid, ticks: count }), Plot.axisX({ ticks: count, tickFormat: tick, tickSize: 0, label: null } as any), Plot.axisY(catAxis)]
              : [Plot.gridY({ ...grid, ticks: count }), Plot.axisY({ ticks: count, tickFormat: tick, tickSize: 0, label: null } as any), Plot.axisX(catAxis)]),
            rule(data, { ...span('min', 'q1'), stroke: 'var(--viz-muted)', strokeWidth: 1.5 }),
            rule(data, { ...span('q3', 'max'), stroke: 'var(--viz-muted)', strokeWidth: 1.5 }),
            ...(['min', 'max'] as const).map((k) => tickMark(data, { [cat]: 'name', [val]: k, stroke: 'var(--viz-muted)', strokeWidth: 1.5, ...sides(capInset) })),
            bar(data, { ...span('q1', 'q3'), fill: 'var(--viz-1)', fillOpacity: 0.45, rx: 3, className: 'viz-box', ...sides(inset) }),
            tickMark(data, { [cat]: 'name', [val]: 'median', stroke: 'var(--viz-text)', strokeWidth: 2.5, ...sides(inset) }),
            Plot.dot(outliers, { [cat]: 'name', [val]: 'v', r: 2.5, stroke: 'var(--viz-1)', strokeWidth: 1.2, fill: 'none' } as any),
            // The hover target is the whole range, not just the box.
            thumbnail ? null : bar(data, { ...span('min', 'max'), fill: 'transparent', className: 'viz-mark', ...sides(inset) }),
          ],
        } as any) as Figure;
        return <PlotHost build={build} bind={(fig) => {
          if (thumbnail) return;
          titleTicks(fig, full);
          bindMarks(ctx, marksOf(fig), (i) => {
            const b = data[i];
            return b ? {
              tip: {
                title: b.name,
                rows: [['Maximum', b.max], ['Upper quartile', b.q3], ['Median', b.median], ['Mean', b.mean], ['Lower quartile', b.q1], ['Minimum', b.min]].map(([label, v]) => ({ label: label as string, value: fmtExact(v as number) })),
                note: `${plural(b.rows, 'row')}${b.outliers.length ? ` · ${plural(b.outliers.length, 'outlier')}` : ''}`,
              },
              target: b.group && column ? { column, value: b.group, label: b.group } : undefined,
            } : null;
          });
        }} />;
      }}
    </Axes>
  );
}

/** 1, 2, 5, 10, 20... over a short range, and powers of ten over a long one. */
function logTicks([lo, hi]: readonly [number, number]): number[] {
  const from = Math.floor(Math.log10(lo)), to = Math.ceil(Math.log10(hi));
  const steps = Math.log10(hi / lo) > 3 ? [1] : [1, 2, 5];
  const all: number[] = [];
  for (let e = from; e <= to; e++) for (const s of steps) all.push(Number((s * 10 ** e).toPrecision(3)));
  return all.filter((v) => v >= lo && v <= hi);
}

/** A fixed pseudo-random offset per point, so a strip looks the same on every redraw. */
const jitter = (i: number) => { const v = Math.sin((i + 1) * 12.9898) * 43758.5453; return v - Math.floor(v) - 0.5; };

export function Points({ ctx, width, height }: { ctx: Ctx<PointsView> } & Sized) {
  const { view, state, thumbnail, palette } = ctx;
  const strip = state.chartType === 'strip';
  const bubble = state.chartType === 'bubble';
  // A log axis has no place for zero or below.
  const logX = !strip && state.options.logX === true, logY = !strip && state.options.logY === true;
  const drawn = view.points.filter((p) => (!logX || p.x > 0) && (!logY || p.y > 0));
  const data = strip ? view.points.map((p, i) => ({ ...p, px: Math.round(p.x) + (state.options.jitter === false ? 0 : jitter(i) * 0.5) })) : drawn.map((p) => ({ ...p, px: p.x }));
  if (bubble) data.sort((a, b) => (b.size ?? 0) - (a.size ?? 0));
  const xs = view.points.map((p) => p.x), ys = view.points.map((p) => p.y);
  const xTick = numberTicks(xs), yTick = numberTicks(ys);
  const [ylo, yhi] = range(ys);
  const n = view.groups.length;
  const maxSize = Math.max(0, ...view.points.map((p) => p.size ?? 0));
  return (
    <Axes ctx={ctx} width={width} height={height} left={{ text: view.labels.y, sort: strip ? 'value' : undefined }} bottom={{ text: view.labels.x, sort: strip ? 'label' : undefined }}>
      {(size) => {
        const base = thumbnail ? 2 : data.length > 600 ? 2.5 : data.length > 200 ? 3.5 : 4.5;
        const maxR = thumbnail ? 9 : Math.min(34, size.width / 16);
        const radius = (p: (typeof data)[number]) => (bubble && maxSize > 0 ? Math.max(2, Math.sqrt(Math.max(0, p.size ?? 0) / maxSize) * maxR) : base);
        const left = thumbnail ? 4 : widthOf(yTick, [ylo, yhi]);
        const slot = (size.width - left - 12) / Math.max(1, n);
        const widest = Math.max(0, ...view.groups.map((g) => textWidth(g)));
        const rotate = strip && widest > slot - 6;
        const every = Math.max(1, Math.ceil(rotate ? 14 / slot : 1));
        const pad = bubble ? maxR * 0.8 : 4;
        const m = thumbnail ? { marginTop: 8, marginRight: 8, marginBottom: 8, marginLeft: 8 } : { marginTop: 10, marginRight: 14, marginBottom: rotate ? Math.min(widest, 96) * 0.66 + 20 : 28, marginLeft: left };
        const yt = Math.max(2, Math.min(8, size.height / 50));
        const full = new Map(view.groups.map((g) => [fitText(g, 96), g]));
        const xt = logX ? logTicks(range(data.map((p) => p.x))) : Math.max(3, Math.min(10, size.width / 80));
        const ytl = logY ? logTicks(range(data.map((p) => p.y))) : yt;
        const build = () => Plot.plot({
          width: size.width, height: size.height, ...m,
          x: { axis: null, label: null, ...(strip ? { domain: [-0.5, Math.max(0, n - 1) + 0.5] } : { type: logX ? 'log' : 'linear', nice: !logX, inset: pad }) },
          y: { type: logY ? 'log' : 'linear', axis: null, label: null, nice: !logY, inset: strip ? 2 : pad },
          marks: [
            ...(thumbnail ? [] : [
              Plot.gridY({ ...grid, ticks: ytl }), Plot.axisY({ ticks: ytl, tickFormat: yTick, tickSize: 0, label: null } as any),
              strip
                ? Plot.axisX({ ticks: view.groups.map((_, i) => i).filter((i) => i % every === 0), tickFormat: (i: number) => fitText(view.groups[i] ?? '', 96), tickSize: 0, tickPadding: 7, label: null, ...(rotate ? { tickRotate: -40, textAnchor: 'end' } : {}) } as any)
                : Plot.axisX({ ticks: xt, tickFormat: xTick, tickSize: 0, tickPadding: 7, label: null } as any),
              ...(strip ? [] : [Plot.gridX({ ...grid, ticks: xt })]),
            ]),
            ...(!strip && !thumbnail && state.options.trend === true && data.length > 2
              ? [Plot.linearRegressionY(data, { x: 'px', y: 'y', stroke: 'var(--viz-muted)', strokeWidth: 1.5, strokeDasharray: '6 4', fillOpacity: 0, clip: true } as any)] : []),
            Plot.dot(data, {
              x: 'px', y: 'y', r: { value: radius, scale: null }, fill: (p: any) => (strip ? 'var(--viz-1)' : palette.color(p.group)), fillOpacity: bubble ? 0.65 : data.length > 600 ? 0.5 : 0.8,
              stroke: 'var(--viz-surface)', strokeWidth: bubble ? 1.5 : 0.75, className: 'viz-mark',
            } as any),
          ],
        } as any) as Figure;
        return <PlotHost build={build} bind={(fig) => {
          if (thumbnail) return;
          titleTicks(fig, full);
          const svg = (fig instanceof SVGSVGElement ? fig : fig.querySelector('svg')!) as SVGSVGElement;
          const sx = fig.scale('x'), sy = fig.scale('y');
          const px = data.map((p) => [sx.apply(p.px), sy.apply(p.y), radius(p)] as const);
          const els = new Map(marksOf(fig).map((e) => [(e as any).__data__ as number, e]));
          // The nearest point within reach answers, so small dots are easy to hit.
          const ns = 'http://www.w3.org/2000/svg';
          const hit = document.createElementNS(ns, 'rect');
          const ring = document.createElementNS(ns, 'circle');
          ring.setAttribute('style', 'display:none;fill:none;stroke:var(--viz-text);stroke-width:2;pointer-events:none');
          for (const [k, v] of Object.entries({ width: size.width, height: size.height, fill: 'transparent' })) hit.setAttribute(k, String(v));
          svg.append(hit, ring);
          const group = strip ? state.encoding.x : state.encoding.color;
          const near = (ev: MouseEvent) => {
            const r = svg.getBoundingClientRect(), mx = ev.clientX - r.left, my = ev.clientY - r.top;
            let best = -1, dist = Infinity;
            px.forEach(([x, y, rad], i) => { const d = Math.hypot(x - mx, y - my) - rad; if (d <= dist) { dist = d; best = i; } });
            return dist < 18 && els.has(best) ? best : -1;
          };
          hit.onpointermove = (ev) => {
            const i = near(ev);
            if (i < 0) { ring.style.display = 'none'; hit.style.cursor = ''; ctx.overlay.hideTip(); return; }
            const p = data[i]!, [x, y, r] = px[i]!;
            for (const [k, v] of Object.entries({ cx: x, cy: y, r: r + 2 })) ring.setAttribute(k, String(v));
            ring.style.display = '';
            hit.style.cursor = ctx.interactive && group && p.group ? 'pointer' : '';
            const l = view.labels;
            ctx.overlay.showTip(ev, {
              title: p.label || undefined,
              rows: [
                ...(strip ? [] : [{ label: l.x ?? 'x', value: xTick(p.x) && looksLikeYears(xs) ? xTick(p.x) : fmtExact(p.x) }]),
                { label: l.y ?? 'y', value: fmtExact(p.y) },
                ...(p.size !== null && bubble ? [{ label: l.size ?? 'Size', value: fmtExact(p.size) }] : []),
                ...(p.group && n > 1 ? [{ color: strip ? undefined : palette.color(p.group), label: strip ? l.x ?? 'Group' : l.color ?? 'Group', value: p.group }] : []),
              ],
            });
          };
          hit.onpointerleave = () => { ring.style.display = 'none'; ctx.overlay.hideTip(); };
          hit.onclick = (ev) => {
            const p = data[near(ev)];
            if (p?.group && group && ctx.interactive) ctx.overlay.openMenu(ev, { column: group, value: p.group, label: p.group });
          };
        }} />;
      }}
    </Axes>
  );
}
