/** The treelike chart: dataset columns nested into a tree that grows to the right. See docs/design.md. */
import { easeCubicOut, select, zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from 'd3';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { HierarchyView } from 'vizkit';
import type { Ctx, Sized } from '../context';
import { fmtExact, plural } from '../format';
import { canFold, nodeTip } from '../hierarchy';
import { ColumnSidebar } from './ColumnSidebar';
import { layoutTree, linkPath, R, wedge, type Placed, type TreeLayout } from './layout';
import './treelike.css';

const HEADER = 34;
/** The toolbar row above the column headers. */
const TOOLS = 32;
/** In a box lower than this the sidebar becomes a button and the legend takes one line, to leave room for the tree. */
const SHORT = 300;
const SIDEBAR = 224;
const MS = 380;

export function Treelike({ ctx, width, height }: { ctx: Ctx<HierarchyView> } & Sized) {
  const narrow = width < 700 || height < SHORT;
  const [open, setOpen] = useState(false);
  if (ctx.thumbnail) return <Preview ctx={ctx} width={width} height={height} />;
  // The sidebar is for changing the tree: a read-only chart has none.
  const side = !narrow && ctx.interactive;
  return (
    <div className="tl">
      {(side || (open && ctx.interactive)) && (
        <div className={`tl-side${narrow ? ' over' : ''}`} style={side ? { width: SIDEBAR } : undefined}>
          <ColumnSidebar ctx={ctx} onClose={narrow ? () => setOpen(false) : undefined} />
        </div>
      )}
      <Tree ctx={ctx} width={width - (side ? SIDEBAR + 12 : 0)} height={height} onColumns={narrow && ctx.interactive ? () => setOpen(true) : undefined} />
    </div>
  );
}

function Tree({ ctx, width, height, onColumns }: { ctx: Ctx<HierarchyView>; onColumns?: () => void } & Sized) {
  const { view, state, palette } = ctx;
  const legend = useRef<HTMLDivElement>(null);
  const [legendH, setLegendH] = useState(28);
  useLayoutEffect(() => { const h = legend.current?.offsetHeight; if (h && h !== legendH) setLegendH(h); });
  const treeH = Math.max(40, height - TOOLS - HEADER - legendH);
  const lay = useMemo(() => layoutTree(view, treeH, width - 10), [view, treeH, width]);

  const svg = useRef<SVGSVGElement>(null);
  const scene = useRef<SVGGElement>(null);
  const heads = useRef<HTMLDivElement>(null);
  const behavior = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const transform = useRef<ZoomTransform>(zoomIdentity);
  /** Whether the user has moved the tree. Until then it is placed for them on every change. */
  const moved = useRef(false);
  const before = useRef<{ lay: TreeLayout; levels: string; view: HierarchyView } | null>(null);
  /** The node just clicked. It stays where it is on screen while the tree rearranges around it. */
  const anchor = useRef<string | null>(null);
  const current = useRef(lay);

  const placeHeads = () => {
    const t = transform.current;
    [...(heads.current?.children ?? [])].forEach((el, i) => {
      const c = current.current.columns[i];
      if (!c) return;
      const w = c.width * t.k;
      (el as HTMLElement).style.transform = `translateX(${t.applyX(c.x)}px)`;
      (el as HTMLElement).style.width = `${w}px`;
      el.classList.toggle('tight', w < 130);
      el.classList.toggle('tiny', w < 150);
    });
  };

  useLayoutEffect(() => {
    const s = select(svg.current!);
    const z = zoom<SVGSVGElement, unknown>().scaleExtent([0.02, 3]).on('zoom', (e) => {
      transform.current = e.transform;
      if (e.sourceEvent) { moved.current = true; ctx.overlay.hideTip(); }
      scene.current!.setAttribute('transform', String(e.transform));
      placeHeads();
    });
    behavior.current = z;
    s.call(z).on('dblclick.zoom', null);
    // An animated move still running when the tree goes away (a filter left nothing, say) would call into what is gone.
    return () => { s.interrupt(); s.on('.zoom', null); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const go = (t: ZoomTransform, animate: boolean) => {
    const s = select(svg.current!);
    if (animate) s.transition().duration(MS).ease(easeCubicOut).call(behavior.current!.transform, t);
    else s.interrupt().call(behavior.current!.transform, t);
  };
  /** Everything on screen. */
  const fit = (animate = true) => {
    const l = current.current;
    const k = Math.min(1.25, (width - 8) / l.width, treeH / l.height);
    go(zoomIdentity.translate(Math.max(4, (width - l.width * k) / 2), (treeH - l.height * k) / 2 - l.top * k).scale(k), animate);
  };
  useLayoutEffect(() => {
    current.current = lay;
    const old = before.current;
    const levels = view.levels.map((l) => l.column).join('\u0000');
    const first = old === null;
    // A resize only moves things into place. Changes to the data are animated.
    const calm = first || old.view === view || matchMedia('(prefers-reduced-motion: reduce)').matches;
    draw(scene.current!, lay, old?.lay ?? null, ctx, calm ? 0 : MS, (path) => { anchor.current = path; });
    const key = anchor.current;
    anchor.current = null;
    const was = key !== null && old?.lay.nodes.find((n) => n.key === key);
    const now = was && lay.nodes.find((n) => n.key === key);
    // The whole tree is put in view when first drawn and whenever the tree or its box changes, until the user moves it.
    if (first || old.levels !== levels) { moved.current = false; fit(!calm); }
    else if (was && now) { const t = transform.current; go(t.translate(was.x - now.x, was.y - now.y), !calm); }
    else if (!moved.current && old.lay !== lay) fit(!calm);
    placeHeads();
    before.current = { lay, levels, view };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lay, ctx, width]);

  const by = (k: number) => select(svg.current!).transition().duration(200).call(behavior.current!.scaleBy, k);
  const last = view.levels.length - 1;
  const folded = state.collapsed.length > 0;

  return (
    <div className="tl-main" style={{ width }}>
      <div className="tl-tools" role="toolbar" aria-label="Tree view" style={{ height: TOOLS }}>
        {onColumns && <button type="button" className="viz-btn" onClick={onColumns}>Columns</button>}
        {ctx.interactive && folded && <button type="button" className="viz-btn" onClick={() => ctx.act({ type: 'expand_all' })}>Unfold all</button>}
        <button type="button" className="viz-btn" aria-label="Zoom out" onClick={() => { moved.current = true; by(1 / 1.3); }}>−</button>
        <button type="button" className="viz-btn" aria-label="Zoom in" onClick={() => { moved.current = true; by(1.3); }}>+</button>
        <button type="button" className="viz-btn" onClick={() => { moved.current = false; fit(); }}>Fit</button>
      </div>
      <div ref={heads} className="tl-heads" style={{ height: HEADER }}>
        {lay.columns.map((_, depth) => {
          const level = view.levels[depth - 1];
          if (!level) return <div key="root" className="tl-head"><span className="tl-head-name">{depth === 0 ? 'All' : ''}</span></div>;
          const i = depth - 1;
          return (
            <div key={level.column} className="tl-head" title={`${level.column} · ${plural(level.distinct, 'value')}`}>
              <span className="tl-head-name">{level.column}</span>
              <span className="tl-head-count">· {plural(level.distinct, 'value')}</span>
              {ctx.interactive && (
                <span className="tl-head-tools">
                  <button type="button" disabled={i === 0} aria-label={`Move ${level.column} left`} title="Move left" onClick={() => ctx.act({ type: 'move_level', column: level.column, index: i - 1 })}>‹</button>
                  <button type="button" disabled={i === last} aria-label={`Move ${level.column} right`} title="Move right" onClick={() => ctx.act({ type: 'move_level', column: level.column, index: i + 1 })}>›</button>
                  <button type="button" disabled={last === 0} aria-label={`Remove ${level.column} from the tree`} title="Remove from the tree" onClick={() => ctx.act({ type: 'remove_level', column: level.column })}>×</button>
                </span>
              )}
            </div>
          );
        })}
      </div>
      <div className="tl-stage" style={{ height: treeH }}>
        <svg ref={svg} width={width} height={treeH} role="group" aria-label={view.labels.title}><g ref={scene}><g className="tl-links" /><g className="tl-nodes" /></g></svg>
      </div>
      <TreeLegend refEl={legend} view={view} color={palette.color(view.root.children[0]?.name ?? '')} additive={state.aggregate === 'count' || state.aggregate === 'sum'} parent={state.options.share_of === 'parent'} compact={height < SHORT} />
    </div>
  );
}

function TreeLegend({ refEl, view, color, additive, parent, compact }: { refEl: React.Ref<HTMLDivElement>; view: HierarchyView; color: string; additive: boolean; parent: boolean; compact: boolean }) {
  // A sum is a share of an amount. Counts, and measures that don't add up, are shares of the rows.
  const amount = additive && !/^(number of |count of )?(rows|count)\b/i.test(view.measure);
  const of = parent ? 'share of its parent' : amount ? `share of the total ${view.measure.replace(/^(sum|total) of /i, '')}` : 'share of all rows';
  return (
    <div ref={refEl} className={`tl-legend${compact ? ' compact' : ''}`} tabIndex={compact ? 0 : undefined} role="note" aria-label="How to read this chart">
      <span><svg width="16" height="16" viewBox="-8 -8 16 16"><circle r="7" fill={color} fillOpacity="0.18" stroke={color} /><path d={wedge(0.3, 7)} fill={color} /></svg>Arc = {of}</span>
      <span><svg width="26" height="14"><path d="M0,3H26" stroke={color} strokeOpacity="0.45" strokeWidth="1.5" /><path d="M0,10H26" stroke={color} strokeOpacity="0.45" strokeWidth="6" /></svg>Line width = {parent ? 'share of all' : 'share'}</span>
      <span><svg width="26" height="12"><rect width="26" height="4" rx="2" y="1" fill={color} /><rect width="13" height="4" rx="2" y="7" fill={color} /></svg>Bar = size among siblings</span>
      <span><b>123</b>Number = {view.measure}</span>
      {view.levels[0] && <span><svg width="22" height="10"><circle cx="5" cy="5" r="4.5" fill="var(--viz-1)" /><circle cx="16" cy="5" r="4.5" fill="var(--viz-2)" /></svg>Colour = {view.levels[0].column}</span>}
    </div>
  );
}

/** Draws or updates the tree. Nodes and links are matched by path, so folding slides them instead of redrawing. */
function draw(scene: SVGGElement, lay: TreeLayout, old: TreeLayout | null, ctx: Ctx<HierarchyView>, ms: number, onAnchor: (key: string) => void) {
  const { view, palette, state, overlay } = ctx;
  const g = select(scene);
  const color = (d: Placed) => (d.branch === null ? 'var(--viz-muted)' : palette.color(d.branch));
  const share = (d: Placed) => (state.options.share_of === 'parent' ? d.node.shareOfParent : d.node.share);
  const now = new Map(lay.nodes.map((n) => [n.key, n]));
  const then = new Map(old?.nodes.map((n) => [n.key, n]) ?? []);
  /** Where a node comes from when it appears: its parent's old place. */
  const origin = (d: Placed) => { const p = d.parent && (then.get(d.parent.key) ?? d.parent); return p ? { x: p.x, y: p.y } : { x: d.x, y: d.y }; };
  /** Where it goes when it leaves: its nearest ancestor still drawn. */
  const refuge = (d: Placed) => { let p = d.parent; while (p && !now.has(p.key)) p = p.parent; const q = p ? now.get(p.key)! : d; return { x: q.x, y: q.y }; };
  const t = <E extends Element>(s: d3Selection<E>) => s.transition().duration(ms).ease(easeCubicOut);
  const at = (p: { x: number; y: number }) => `translate(${p.x},${p.y})`;
  const flat = (d: Placed, p: { x: number; y: number }) => `M${p.x},${p.y}C${p.x},${p.y} ${p.x},${p.y} ${p.x},${p.y}`;

  // Links
  const links = g.select('.tl-links').selectAll<SVGPathElement, Placed>('path').data(lay.nodes.filter((n) => n.parent), (d) => d.key);
  const linkIn = links.enter().append('path').attr('fill', 'none').attr('d', (d) => flat(d, origin(d))).attr('stroke-opacity', 0);
  linkIn.merge(links).attr('stroke', color).each(function (d) {
    t(select<SVGPathElement, Placed>(this)).attr('d', linkPath(d)).attr('stroke-width', d.linkWidth).attr('stroke-opacity', d.more ? 0.22 : 0.42);
  });
  t(links.exit<Placed>()).attr('d', (d) => flat(d, refuge(d))).attr('stroke-opacity', 0).remove();

  // Nodes
  const nodes = g.select('.tl-nodes').selectAll<SVGGElement, Placed>('g.n').data(lay.nodes, (d) => d.key);
  const enter = nodes.enter().append('g').attr('class', 'n').attr('transform', (d) => at(origin(d))).attr('opacity', 0);
  enter.append('rect').attr('class', 'hit').attr('x', -R - 4).attr('y', -11).attr('height', 22).attr('rx', 6);
  enter.append('circle').attr('class', 'disc');
  enter.append('path').attr('class', 'wedge');
  enter.append('text').attr('class', 'name').attr('dy', '0.33em').attr('x', R + 7);
  enter.append('rect').attr('class', 'bar').attr('y', -4).attr('height', 8).attr('rx', 2).attr('width', 0);
  enter.append('text').attr('class', 'value').attr('dy', '0.33em');
  const all = enter.merge(nodes);

  const nameW = (d: Placed) => d.end - d.x; // Up to the end of the value.
  all.classed('more', (d) => d.more > 0).classed('shut', (d) => !d.more && d.node.collapsed);
  all.each(function (d) {
    const n = select(this);
    const barX = lay.bars[d.depth]! - d.x;
    const shut = !d.more && d.node.collapsed;
    n.select('.disc').attr('r', d.more ? 3 : R).attr('fill', color(d)).attr('fill-opacity', d.more ? 0.5 : 0.18).attr('stroke', d.more ? 'none' : color(d));
    n.select('.wedge').attr('d', d.more ? '' : wedge(share(d), R)).attr('fill', color(d));
    const name = n.select<SVGTextElement>('.name').text(d.name);
    const nw = name.node()!.getComputedTextLength?.() || 0;
    const valueX = d.leaf ? barX + d.bar + 6 : R + 7 + nw + 7;
    n.select('.value').attr('x', valueX).text(shut ? `${d.value}  ▸ ${d.node.hiddenChildren} folded` : d.value);
    n.select('.bar').attr('x', barX).attr('fill', color(d));
    t(n.select<SVGRectElement>('.bar') as any).attr('width', d.bar);
    n.select('.hit').attr('width', R + 4 + (d.leaf ? valueX + 40 : nameW(d) + (shut ? 66 : 0)));
    t(n as any).attr('transform', at(d)).attr('opacity', 1);
  });
  t(nodes.exit<Placed>() as any).attr('transform', (d: any) => at(refuge(d))).attr('opacity', 0).remove();

  // Hover and clicks
  const linkSel = g.select('.tl-links').selectAll<SVGPathElement, Placed>('path');
  const lit = (d: Placed | null) => {
    if (!d) { g.classed('dim', false); all.classed('lit', false); linkSel.classed('lit', false); return; }
    const path = new Set<string>();
    for (let p: Placed | null = d; p; p = p.parent) path.add(p.key);
    g.classed('dim', true);
    all.classed('lit', (n) => path.has(n.key));
    linkSel.classed('lit', (n) => path.has(n.key));
  };
  const nextLimit = (d: Placed) => {
    const shown = state.limit ?? d.node.children.length;
    return shown + Math.max(10, Math.min(shown, d.more));
  };
  /** What a click does, in words for the tooltip. Null when there is nothing to do. */
  const click = (d: Placed): { hint: string; run: (at: { clientX: number; clientY: number }) => void } | null => {
    if (!ctx.interactive) return null;
    if (d.more) return state.limit === null ? null : { hint: `Click to show up to ${nextLimit(d)} per branch`, run: () => { onAnchor(d.parent!.key); ctx.act({ type: 'set_limit', limit: nextLimit(d) }); } };
    if (d.depth === 0) return null;
    if (canFold(d.node)) return { hint: d.node.collapsed ? 'Click to unfold' : 'Click to fold', run: () => { onAnchor(d.key); ctx.act({ type: 'toggle_node', path: d.node.path }); } };
    const column = d.node.level;
    return column ? { hint: 'Click to filter', run: (at) => overlay.openMenu(at, { column, value: d.node.name, label: d.node.name }) } : null;
  };
  const tipOf = (d: Placed) => {
    const hint = click(d)?.hint;
    if (d.more) {
      const rows = d.node.rows - d.node.children.reduce((s, c) => s + c.rows, 0);
      return { title: `${plural(d.more, 'more value')} in ${d.node.name}`, note: [`${fmtExact(rows)} of ${plural(view.root.rows, 'row')}`, hint].filter(Boolean).join('. ') };
    }
    const tip = nodeTip(view, d.node, d.parent?.node ?? null);
    return { ...tip, note: [tip.note, hint].filter(Boolean).join('. ') };
  };
  const centre = (el: Element) => { const r = el.querySelector('.disc')!.getBoundingClientRect(); return { clientX: r.right, clientY: r.bottom }; };
  const list = lay.nodes;
  all
    .attr('role', 'treeitem').attr('aria-level', (d) => d.depth + 1)
    .attr('aria-expanded', (d) => (!d.more && canFold(d.node) ? String(!d.node.collapsed) : null))
    .attr('aria-label', (d) => { const tip = tipOf(d); return `${tip.title}. ${tip.note}`; })
    .attr('tabindex', (d) => (d.depth === 0 ? 0 : -1))
    .attr('data-act', (d) => (click(d) ? '' : null))
    .on('pointerenter', (_e, d) => lit(d))
    .on('pointermove', (e: PointerEvent, d) => { if (e.buttons === 0) overlay.showTip(e, tipOf(d)); })
    .on('pointerleave', () => { lit(null); overlay.hideTip(); })
    .on('focus', function (_e, d) { if (this.matches(':focus-visible')) { lit(d); overlay.showTip(centre(this), tipOf(d)); } })
    .on('blur', () => { lit(null); overlay.hideTip(); })
    .on('click', (e: MouseEvent, d) => { if (e.defaultPrevented) return; overlay.hideTip(); click(d)?.run(e); })
    .on('keydown', function (e: KeyboardEvent, d) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); overlay.hideTip(); click(d)?.run(centre(this)); return; }
      const same = list.filter((n) => n.depth === d.depth).sort((a, b) => a.y - b.y);
      const i = same.indexOf(d);
      const to = e.key === 'ArrowDown' ? same[i + 1] : e.key === 'ArrowUp' ? same[i - 1] : e.key === 'ArrowLeft' ? d.parent : e.key === 'ArrowRight' ? list.find((n) => n.parent === d) : null;
      if (!to) return;
      e.preventDefault();
      all.filter((n) => n === to).each(function () { select(this).attr('tabindex', 0); this.focus(); });
      select(this).attr('tabindex', -1);
    });
}
type d3Selection<E extends Element> = import('d3').Selection<E, Placed, any, any>;

/** The gallery preview: shape only, no text. */
function Preview({ ctx, width, height }: { ctx: Ctx<HierarchyView> } & Sized) {
  const lay = useMemo(() => layoutTree(ctx.view, height), [ctx.view, height]);
  const depth = Math.max(1, ...lay.nodes.map((n) => n.depth));
  const x = (n: Placed) => 12 + (n.depth / depth) * (width - 40);
  const y = (n: Placed) => 8 + ((n.y - lay.top - 18) / Math.max(1, lay.height - 36)) * (height - 16);
  const color = (n: Placed) => (n.branch === null ? 'var(--viz-muted)' : ctx.palette.color(n.branch));
  const r = Math.max(1.5, Math.min(5, height / lay.nodes.length));
  return (
    <svg width={width} height={height} aria-hidden="true">
      {lay.nodes.filter((n) => n.parent).map((n) => {
        const p = n.parent!, m = (x(p) + x(n)) / 2;
        return <path key={n.key} d={`M${x(p)},${y(p)}C${m},${y(p)} ${m},${y(n)} ${x(n)},${y(n)}`} fill="none" stroke={color(n)} strokeOpacity={0.45} strokeWidth={Math.max(0.75, n.linkWidth / 3.5)} />;
      })}
      {lay.nodes.map((n) => <circle key={n.key} cx={x(n)} cy={y(n)} r={n.depth ? r : r + 1} fill={color(n)} />)}
    </svg>
  );
}
