/** Bars, lollipops, lines, areas and heatmaps, drawn with Observable Plot from a SeriesView. */
import * as Plot from '@observablehq/plot';
import type { SeriesView } from '../../../vizkit/src/types';
import { Axes, marksOf, PlotHost, titleTicks, type Figure } from './Axes';
import { seqStep } from './color';
import { heatLabels, type Ctx, type Sized, type TipContent } from './context';
import { fitText, fmtExact, fmtPercent, fmtShort, looksLikeYears, parseDate, plural, textWidth, tickFormatter, truncate, xFormatter } from './format';
import { bindMarks } from './marks';

const MAX_BAR = 32;
type P = SeriesView['points'][number];

/** Whether the view's values are shares of 1, because the user asked for percent. */
const isShare = (ctx: Ctx) => ctx.state.options.normalize === true;
const valueText = (ctx: Ctx, v: number) => (isShare(ctx) ? fmtPercent(v) : fmtExact(v));

function pointTip(ctx: Ctx<SeriesView>, p: P, fmt: (x: string) => string): TipContent {
  const { labels } = ctx.view;
  return {
    title: fmt(p.x),
    rows: [{ color: p.group ? ctx.palette.color(p.group) : undefined, label: p.group || labels.y || 'Value', value: valueText(ctx, p.value) }],
    note: ctx.state.aggregate === 'count' && !isShare(ctx) ? undefined : plural(p.rows, 'row'),
  };
}

/** Shortens tick labels and remembers the full text. */
function shorten(names: string[], width: number) {
  const full = new Map<string, string>();
  const seen = new Map<string, string>();
  for (const n of names) { const s = fitText(n, width); seen.set(n, s); full.set(s, n); }
  return { text: (n: string) => seen.get(n) ?? n, full };
}

export function Bars({ ctx, width, height }: { ctx: Ctx<SeriesView> } & Sized) {
  const { view, state, thumbnail, palette } = ctx;
  const { chartType } = state;
  const fmt = xFormatter(view.x, view.xType);
  const names = view.x.map(fmt);
  const widest = Math.max(0, ...names.map((n) => textWidth(n)));
  const n = Math.max(1, view.x.length);
  const grouped = chartType === 'grouped_bar' && view.groups.length > 1;
  const stacked = !grouped && view.groups.length > 1;
  const lollipop = chartType === 'lollipop';
  const share = isShare(ctx);

  const ordered = view.xType === 'date' || view.xType === 'number';
  const slot = (width - 56) / n;
  const wanted = state.options.orientation;
  const tight = !ordered && (widest > slot - 6 || (grouped && slot / view.groups.length < 7));
  const horizontal = wanted === 'horizontal' || (wanted !== 'vertical' && tight && !thumbnail);

  const count = grouped ? view.groups.length : 1;
  const totals = new Map<string, { pos: number; neg: number }>();
  for (const p of view.points) {
    const key = stacked ? p.x : `${p.x}\u0000${p.group}`;
    const t = totals.get(key) ?? { pos: 0, neg: 0 };
    if (p.value >= 0) t.pos += p.value; else t.neg += p.value;
    totals.set(key, t);
  }
  const hi = Math.max(0, ...[...totals.values()].map((t) => t.pos));
  const lo = Math.min(0, ...[...totals.values()].map((t) => t.neg));
  const tick = tickFormatter(Math.max(hi, -lo), share);
  const fill = (p: P) => palette.color(p.group);
  const single = !grouped && !stacked;

  return (
    <Axes ctx={ctx} width={width} height={height}
      left={{ text: horizontal ? view.labels.x : view.labels.y, sort: horizontal ? 'label' : 'value' }}
      bottom={{ text: horizontal ? view.labels.y : view.labels.x, sort: horizontal ? 'value' : 'label' }}>
      {(size) => {
        const minRow = grouped ? Math.max(20, count * 8 + 6) : 19;
        const h = horizontal && !thumbnail ? Math.max(size.height, n * minRow + 34) : size.height;
        const scrolls = h > size.height;
        const labelW = thumbnail ? 0 : Math.min(widest, 190, size.width * 0.36);
        const { text, full } = shorten(names, horizontal ? labelW + 1 : 96);
        const byX = new Map(view.x.map((x, i) => [x, text(names[i]!)]));
        const rotate = !horizontal && !thumbnail && !ordered && widest > slot - 6;
        const cut = Math.min(widest, 96);
        const every = horizontal ? 1 : Math.ceil(ordered ? (widest + 10) / slot : rotate ? 14 / slot : 1);
        const ticks = every > 1 ? view.x.filter((_, i) => i % every === 0) : view.x;
        // Room for a value written at the tip of each bar, when there are few enough to read.
        const texts = view.points.map((p) => (share ? `${Math.round(p.value * 100)}%` : fmtShort(p.value)));
        const valueW = Math.max(0, ...texts.map((t) => textWidth(t, 11, 600)));
        const show = state.options.showValues === true && !thumbnail;
        const valueLabels = show && !stacked && (horizontal ? true : slot / count >= valueW + 4);
        const m = thumbnail
          ? { marginTop: 4, marginRight: 4, marginBottom: 4, marginLeft: 4 }
          : horizontal
            ? { marginTop: scrolls ? 26 : 6, marginRight: valueLabels ? 56 : 18, marginBottom: scrolls ? 8 : 26, marginLeft: labelW + 12 }
            : { marginTop: valueLabels ? 20 : 10, marginRight: 8, marginBottom: rotate ? cut * 0.66 + 20 : 26, marginLeft: Math.max(textWidth(tick(hi)), textWidth(tick(lo))) + 14 };
        const length = horizontal ? h - m.marginTop - m.marginBottom : size.width - m.marginLeft - m.marginRight;
        const length2 = horizontal ? size.width - m.marginLeft - m.marginRight : h - m.marginTop - m.marginBottom;
        const band = (length / n) * 0.8;
        const inner = grouped ? band / count : band;
        const inset = Math.max(grouped && !thumbnail ? 0.5 : 0, (inner - (lollipop ? 14 : MAX_BAR)) / 2);
        const cat = grouped ? (horizontal ? 'fy' : 'fx') : horizontal ? 'y' : 'x';
        const val = horizontal ? 'x' : 'y';
        const insets = horizontal ? { insetTop: inset, insetBottom: inset } : { insetLeft: inset, insetRight: inset };
        const gap = stacked ? (horizontal ? { insetLeft: 0.75, insetRight: 0.75 } : { insetTop: 0.75, insetBottom: 0.75 }) : {};
        const round = stacked ? 0 : Math.min(4, inner / 3);
        // Plot's y1 is the upper edge. With negative bars the data end is not always the same side, so none are rounded.
        const rounded = lo < 0 ? {} : horizontal ? { rx2: round } : { ry1: round };
        const data = view.points;
        const pos = (p: P) => p.x;
        const channels = grouped ? { [cat]: pos, [horizontal ? 'y' : 'x']: 'group' } : { [cat]: pos };
        const bar = horizontal ? Plot.barX : Plot.barY;

        const marks: Plot.Markish[] = [];
        if (!thumbnail) {
          const valueAxis = { anchor: horizontal ? (scrolls ? 'top' : 'bottom') : 'left', ticks: horizontal ? Math.max(2, Math.min(8, size.width / 90)) : Math.max(2, Math.min(8, h / 50)), tickFormat: tick, tickSize: 0, label: null } as any;
          marks.push(horizontal ? Plot.gridX({ stroke: 'var(--viz-grid)', strokeOpacity: 1, ticks: valueAxis.ticks }) : Plot.gridY({ stroke: 'var(--viz-grid)', strokeOpacity: 1, ticks: valueAxis.ticks }));
          marks.push(horizontal ? Plot.axisX(valueAxis) : Plot.axisY(valueAxis));
          const catAxis = { ticks, tickFormat: (x: string) => byX.get(x) ?? x, tickSize: 0, tickPadding: 6, label: null, ...(rotate ? { tickRotate: -40, textAnchor: 'end' } : {}) } as any;
          if (cat === 'y') marks.push(Plot.axisY({ anchor: 'left', ...catAxis }));
          if (cat === 'x') marks.push(Plot.axisX({ anchor: 'bottom', ...catAxis }));
          if (cat === 'fy') marks.push(Plot.axisFy({ anchor: 'left', ...catAxis }));
          if (cat === 'fx') marks.push(Plot.axisFx({ anchor: 'bottom', ...catAxis }));
        }
        if (lollipop) {
          const stem = { stroke: fill, strokeWidth: 2, className: 'viz-stem' } as any;
          marks.push(horizontal ? Plot.ruleY(data, { ...channels, x1: 0, x2: 'value', ...stem }) : Plot.ruleX(data, { ...channels, y1: 0, y2: 'value', ...stem }));
          marks.push(Plot.dot(data, { ...channels, [val]: 'value', r: thumbnail ? 3 : 6, fill, stroke: 'var(--viz-surface)', strokeWidth: 2, className: 'viz-mark' } as any));
        } else {
          const base = { ...channels, fill, className: 'viz-mark', ...insets, ...gap, ...rounded } as any;
          marks.push(stacked
            ? bar(data, (horizontal ? Plot.stackX : Plot.stackY)({ order: view.groups } as any, { ...base, [val]: 'value', z: 'group' }) as any)
            : bar(data, { ...base, [horizontal ? 'x1' : 'y1']: 0, [horizontal ? 'x2' : 'y2']: 'value' }));
        }
        marks.push(horizontal ? Plot.ruleX([0], { stroke: 'var(--viz-axis)' }) : Plot.ruleY([0], { stroke: 'var(--viz-axis)' }));
        if (valueLabels) {
          const off = lollipop ? 12 : 5;
          marks.push(Plot.text(data, {
            ...channels, [val]: 'value', text: texts, className: 'viz-value', fontSize: 11,
            ...(horizontal ? { textAnchor: 'start', dx: off } : { textAnchor: 'middle', dy: -off - 4 }),
          } as any));
        }
        if (show && stacked) {
          // Only in segments with room for the text.
          const px = length2 / ((share ? 1 : hi - lo) || 1);
          const fits = (p: P, i: number) => Math.abs(p.value) * px > (horizontal ? textWidth(texts[i]!, 11) + 8 : 16) && (horizontal ? band >= 14 : Math.min(band, MAX_BAR) >= textWidth(texts[i]!, 11) + 2);
          const stack = { order: view.groups } as any;
          const text = { ...channels, [val]: 'value', z: 'group', text: (p: P, i: number) => (fits(p, i) ? texts[i] : ''), fill: (p: P) => palette.ink(p.group), fontSize: 11, pointerEvents: 'none' } as any;
          marks.push(horizontal ? Plot.textX(data, Plot.stackX(stack, text) as any) : Plot.textY(data, Plot.stackY(stack, text) as any));
        }

        const build = () => Plot.plot({
          width: size.width, height: h, ...m,
          [cat]: { domain: view.x, padding: grouped ? 0 : 0.2, axis: null, label: null },
          ...(grouped ? { [horizontal ? 'y' : 'x']: { domain: view.groups, paddingInner: 0, paddingOuter: count * 0.125, axis: null, label: null } } : {}),
          [val]: { domain: share ? [Math.min(0, lo), Math.max(1, hi)] : [lo, hi || 1], nice: !share, axis: null, label: null },
          marks,
        } as any) as Figure;
        const bind = (fig: Figure) => {
          titleTicks(fig, full);
          if (thumbnail) return;
          bindMarks(ctx, marksOf(fig), (i) => {
            const p = data[i];
            if (!p) return null;
            const filterGroup = view.groups.length > 1 && p.group;
            const target = filterGroup && state.encoding.color
              ? { column: state.encoding.color, value: p.group, label: p.group }
              : { column: state.encoding.x ?? '', value: p.x, label: fmt(p.x) };
            return { tip: pointTip(ctx, p, fmt), target };
          });
        };
        return <PlotHost build={build} bind={bind} />;
      }}
    </Axes>
  );
}

export function Lines({ ctx, width, height }: { ctx: Ctx<SeriesView> } & Sized) {
  const { view, state, thumbnail, palette } = ctx;
  const area = state.chartType === 'area' || state.chartType === 'stacked_area';
  const stacked = state.chartType === 'stacked_area' && view.groups.length > 1;
  const share = isShare(ctx);
  const fmt = xFormatter(view.x, view.xType);

  const dates = view.xType === 'date' ? view.x.map(parseDate) : [];
  const nums = view.xType === 'number' ? view.x.map(Number) : [];
  const kind = dates.length > 0 && dates.every(Boolean) ? 'utc' : nums.length > 0 && nums.every(Number.isFinite) ? 'linear' : 'point';
  const at = new Map<string, any>(view.x.map((x, i) => [x, kind === 'utc' ? dates[i] : kind === 'linear' ? nums[i] : x]));
  const years = kind === 'linear' && looksLikeYears(nums);
  const order = [...view.x].sort((a, b) => (kind === 'point' ? 0 : +at.get(a) - +at.get(b)));

  // Every group at every x, so that a gap in the data is a gap in the line, and a stack has no holes.
  const found = new Map(view.points.map((p) => [`${p.x}\u0000${p.group}`, p]));
  const grid = view.groups.flatMap((group) => order.map((x) => {
    const p = found.get(`${x}\u0000${group}`);
    return { x, group, value: p ? p.value : stacked ? 0 : NaN, rows: p?.rows ?? 0 };
  }));
  const sums = order.map((x) => view.groups.reduce((s, g) => s + Math.max(0, found.get(`${x}\u0000${g}`)?.value ?? 0), 0));
  const values = view.points.map((p) => p.value);
  const hi = stacked ? Math.max(0, ...sums) : Math.max(...values);
  const lo = Math.min(...values);
  const zero = area || (lo >= 0 && lo < hi * 0.4);
  const tick = tickFormatter(Math.max(Math.abs(hi), Math.abs(lo)), share);
  const curve = ({ smooth: 'monotone-x', step: 'step' } as const)[String(state.options.curve)] ?? 'linear';
  // A value with a gap on both sides has no line, so it always gets a dot.
  const alone = (i: number) => {
    const same = (k: number) => grid[k]?.group === grid[i]!.group && Number.isFinite(grid[k]!.value);
    return !same(i - 1) && !same(i + 1);
  };
  const dots = grid.filter((d, i) => Number.isFinite(d.value) && !stacked && (state.options.showPoints === true || alone(i)));

  return (
    <Axes ctx={ctx} width={width} height={height} left={{ text: view.labels.y, sort: 'value' }} bottom={{ text: view.labels.x, sort: 'label' }}>
      {(size) => {
        const names = order.map(fmt);
        const widest = Math.max(0, ...names.map((s) => textWidth(s)));
        const { text, full } = shorten(names, 96);
        const label = new Map(order.map((x, i) => [x, text(names[i]!)]));
        const last = view.groups.map((g) => [...grid].reverse().find((d) => d.group === g && Number.isFinite(d.value)));
        // Name the line ends only when they are far enough apart. Otherwise the legend does it alone.
        const perUnit = (size.height - 40) / ((hi - (zero ? Math.min(0, lo) : lo)) || 1) * 0.9;
        const ends = last.flatMap((d) => (d ? [d] : [])).sort((a, b) => a.value - b.value);
        const named = !thumbnail && !stacked && view.groups.length > 1 && view.groups.length <= 4 && size.width > 480
          && ends.every((d, i) => i === 0 || (d.value - ends[i - 1]!.value) * perUnit >= 14);
        const endW = named ? Math.min(110, Math.max(...view.groups.map((g) => textWidth(g, 11.5, 600)))) + 12 : 14;
        const left = Math.max(textWidth(tick(hi)), textWidth(tick(lo))) + 14;
        const slot = (size.width - left - endW) / Math.max(1, order.length);
        const rotate = kind === 'point' && widest > slot - 6;
        const m = thumbnail
          ? { marginTop: 6, marginRight: 4, marginBottom: 6, marginLeft: 4 }
          : { marginTop: 12, marginRight: endW, marginBottom: rotate ? Math.min(widest, 96) * 0.66 + 20 : 28, marginLeft: left };
        const x = (d: { x: string }) => at.get(d.x);
        const color = (d: { group: string }) => palette.color(d.group);
        const marks: Plot.Markish[] = [];
        if (!thumbnail) {
          const yt = Math.max(2, Math.min(8, size.height / 50));
          marks.push(Plot.gridY({ stroke: 'var(--viz-grid)', strokeOpacity: 1, ticks: yt }), Plot.axisY({ ticks: yt, tickFormat: tick, tickSize: 0, label: null } as any));
          const every = Math.ceil(rotate ? 14 / slot : 1);
          marks.push(Plot.axisX({
            anchor: 'bottom', tickSize: 0, tickPadding: 7, label: null,
            ...(kind === 'point'
              ? { ticks: order.filter((_, i) => i % every === 0), tickFormat: (v: string) => label.get(v) ?? v, ...(rotate ? { tickRotate: -40, textAnchor: 'end' } : {}) }
              : { ticks: Math.max(2, Math.min(kind === 'linear' ? order.length : 10, size.width / 90)), ...(kind === 'linear' ? { tickFormat: years ? (v: number) => (Number.isInteger(v) ? String(v) : '') : tickFormatter(Math.max(...nums)) } : {}) }),
          } as any));
        }
        if (stacked) {
          marks.push(Plot.areaY(grid, Plot.stackY({ order: view.groups } as any, { x, y: 'value', z: 'group', curve, fill: color, fillOpacity: 0.85, stroke: 'var(--viz-surface)', strokeWidth: 1.5 } as any) as any));
        } else {
          if (area) marks.push(Plot.areaY(grid, { x, y1: 0, y2: 'value', z: 'group', curve, fill: color, fillOpacity: 0.16 } as any));
          marks.push(Plot.lineY(grid, { x, y: 'value', z: 'group', curve, stroke: color, strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as any));
          if (dots.length) marks.push(Plot.dot(dots, { x, y: 'value', r: thumbnail ? 2 : 4, fill: color, stroke: 'var(--viz-surface)', strokeWidth: 1.5 } as any));
        }
        marks.push(Plot.ruleY([zero ? 0 : lo], { stroke: 'var(--viz-axis)', strokeOpacity: zero ? 1 : 0 }));

        const build = () => Plot.plot({
          width: size.width, height: size.height, ...m,
          x: { type: kind, axis: null, label: null, ...(kind === 'point' ? { domain: order, padding: 0.3 } : {}) },
          y: { domain: share && stacked ? [0, 1] : zero ? [Math.min(0, lo), hi || 1] : hi === lo ? [lo - 1, hi + 1] : [lo, hi], nice: !share, axis: null, label: null },
          marks,
        } as any) as Figure;

        const bind = (fig: Figure) => {
          titleTicks(fig, full);
          if (thumbnail) return;
          const svg = (fig instanceof SVGSVGElement ? fig : fig.querySelector('svg')!) as SVGSVGElement;
          const sx = fig.scale('x'), sy = fig.scale('y');
          const ns = 'http://www.w3.org/2000/svg';
          const make = (tag: string, attrs: Record<string, string | number>, parent: Element = svg) => {
            const e = document.createElementNS(ns, tag);
            for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
            parent.append(e);
            return e;
          };
          if (named) {
            for (const d of ends) make('text', { x: sx.apply(at.get(d.x)) + 8, y: sy.apply(d.value) + 4, class: 'viz-value', 'font-size': 11.5 }).textContent = fitText(d.group, 110, 11.5, 600);
          }
          const px = order.map((v) => sx.apply(at.get(v)) as number);
          const cross = make('g', { style: 'display:none;pointer-events:none' });
          const rule = make('line', { y1: m.marginTop, y2: size.height - m.marginBottom, stroke: 'var(--viz-axis)' }, cross);
          const knobs = view.groups.map((g) => make('circle', { r: 4.5, fill: palette.color(g), stroke: 'var(--viz-surface)', 'stroke-width': 2 }, cross));
          const hit = make('rect', { x: m.marginLeft - 8, y: 0, width: Math.max(1, size.width - m.marginLeft - m.marginRight + 16), height: size.height - m.marginBottom, fill: 'transparent', tabindex: 0, role: 'img', 'aria-label': `${view.labels.title}. Use the arrow keys to read each value.` }) as SVGRectElement;
          let current = -1;
          const show = (i: number, ev?: PointerEvent) => {
            current = i;
            const xv = order[i]!;
            const here = view.groups.map((g) => found.get(`${xv}\u0000${g}`));
            rule.setAttribute('x1', String(px[i])); rule.setAttribute('x2', String(px[i]));
            let base = 0;
            here.forEach((p, k) => {
              const v = p ? p.value : NaN;
              const y = stacked ? (base += p?.value ?? 0) : v;
              knobs[k]!.style.display = Number.isFinite(v) ? '' : 'none';
              if (Number.isFinite(v)) { knobs[k]!.setAttribute('cx', String(px[i])); knobs[k]!.setAttribute('cy', String(sy.apply(y))); }
            });
            cross.style.display = '';
            const rows = here.filter((p): p is P => !!p).sort((a, b) => b.value - a.value);
            const box = svg.getBoundingClientRect();
            ctx.overlay.showTip(ev ?? { clientX: box.left + px[i]!, clientY: box.top + m.marginTop + 10 }, {
              title: fmt(xv),
              rows: rows.slice(0, 12).map((p) => ({ color: p.group ? palette.color(p.group) : undefined, label: p.group || view.labels.y || 'Value', value: valueText(ctx, p.value) })),
              note: rows.length > 12 ? `and ${rows.length - 12} more` : undefined,
            });
          };
          const hide = () => { cross.style.display = 'none'; ctx.overlay.hideTip(); };
          hit.onpointermove = (ev) => {
            const mx = ev.clientX - svg.getBoundingClientRect().left;
            let best = 0;
            px.forEach((p, i) => { if (Math.abs(p - mx) < Math.abs(px[best]! - mx)) best = i; });
            show(best, ev);
          };
          hit.onpointerleave = hide;
          hit.onblur = hide;
          hit.onkeydown = (ev) => {
            const step = ev.key === 'ArrowRight' ? 1 : ev.key === 'ArrowLeft' ? -1 : 0;
            if (!step) return;
            ev.preventDefault();
            show(Math.max(0, Math.min(order.length - 1, current + step)));
          };
        };
        return <PlotHost build={build} bind={bind} />;
      }}
    </Axes>
  );
}

export function Heatmap({ ctx, width, height }: { ctx: Ctx<SeriesView> } & Sized) {
  const { view, state, thumbnail } = ctx;
  const fmt = xFormatter(view.x, view.xType);
  const vals = view.points.map((p) => p.value);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  return (
    <Axes ctx={ctx} width={width} height={height} left={{ text: heatLabels(ctx).rows }} bottom={{ text: view.labels.x, sort: 'label' }}>
      {(size) => {
        const names = view.x.map(fmt);
        const widest = Math.max(0, ...names.map((s) => textWidth(s)));
        const rowW = Math.min(Math.max(0, ...view.groups.map((g) => textWidth(g || '(blank)'))), size.width * 0.32, 170);
        const slot = (size.width - rowW - 20) / Math.max(1, view.x.length);
        const rotate = widest > slot - 4;
        const cols = shorten(names, 96), rowsText = shorten(view.groups.map((g) => g || '(blank)'), rowW + 1);
        const label = new Map(view.x.map((x, i) => [x, cols.text(names[i]!)]));
        const h = thumbnail ? size.height : Math.max(size.height, view.groups.length * 18 + 120);
        const scrolls = h > size.height;
        const xRoom = rotate ? Math.min(widest, 96) * 0.66 + 18 : 24;
        // The column names go on top when the grid is taller than its box, so they are seen first.
        const m = thumbnail ? { margin: 2 } : { marginTop: scrolls ? xRoom : 4, marginRight: scrolls && rotate ? Math.max(8, Math.min(widest, 96) * 0.77 - slot / 3) : 8, marginBottom: scrolls ? 6 : xRoom, marginLeft: rowW + 12 };
        const every = rotate ? Math.max(1, Math.ceil(14 / slot)) : 1;
        const cellH = (h - (thumbnail ? 4 : 30)) / Math.max(1, view.groups.length);
        const numbers = state.options.showValues === true && !thumbnail && cellH >= 18 && slot >= Math.max(...vals.map((v) => textWidth(fmtShort(v), 11))) + 8;
        const step = (p: P) => seqStep(p.value, lo, hi);
        const build = () => Plot.plot({
          width: size.width, height: h, ...m,
          x: { type: 'band', domain: view.x, axis: null, label: null, padding: 0 },
          y: { type: 'band', domain: view.groups, axis: null, label: null, padding: 0 },
          marks: [
            thumbnail ? null : Plot.axisX({ anchor: scrolls ? 'top' : 'bottom', ticks: view.x.filter((_, i) => i % every === 0), tickFormat: (x: string) => label.get(x) ?? x, tickSize: 0, label: null, ...(rotate ? { tickRotate: -40, textAnchor: scrolls ? 'start' : 'end' } : {}) } as any),
            thumbnail ? null : Plot.axisY({ anchor: 'left', tickFormat: (g: string) => rowsText.text(g || '(blank)'), tickSize: 0, label: null } as any),
            Plot.cell(view.points, { x: 'x', y: 'group', fill: (p: P) => `var(--viz-seq-${step(p)})`, inset: thumbnail ? 0.5 : 1, rx: thumbnail ? 1 : 3, className: 'viz-mark' }),
            numbers ? Plot.text(view.points, { x: 'x', y: 'group', text: (p: P) => fmtShort(p.value), fill: (p: P) => `var(--viz-seq-${step(p)}-ink)`, fontSize: 11, pointerEvents: 'none' }) : null,
          ],
        } as any) as Figure;
        return <PlotHost build={build} bind={(fig) => {
          if (thumbnail) return;
          titleTicks(fig, new Map([...cols.full, ...rowsText.full]));
          bindMarks(ctx, marksOf(fig), (i) => {
            const p = view.points[i];
            return p ? {
              tip: { title: `${fmt(p.x)} · ${truncate(p.group || '(blank)', 60)}`, rows: [{ label: heatLabels(ctx).measure, value: fmtExact(p.value) }], note: state.aggregate === 'count' ? undefined : plural(p.rows, 'row') },
              target: { column: state.encoding.x ?? '', value: p.x, label: fmt(p.x) },
            } : null;
          });
        }} />;
      }}
    </Axes>
  );
}
