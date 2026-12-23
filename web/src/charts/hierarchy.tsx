/** Treemap and sunburst, drawn with D3 from a HierarchyView. Treelike has its own folder. */
import { arc, hierarchy, partition, treemap, treemapSquarify, type HierarchyNode, type HierarchyRectangularNode } from 'd3';
import { useLayoutEffect, useMemo, useRef } from 'react';
import type { HierarchyView, TreeNode } from '../../../vizkit/src/types';
import type { Ctx, Sized, TipContent } from './context';
import { fitText, fmtExact, fmtPercent, fmtShort, plural, textWidth } from './format';
import { bindMarks, type MarkInfo } from './marks';

export const canFold = (n: TreeNode) => n.collapsed || n.children.length > 0;

export function nodeTip(view: HierarchyView, n: TreeNode, parent: TreeNode | null): TipContent {
  const rows = plural(n.rows, 'row');
  const value = /^(count|rows|number of rows|count of rows)$/i.test(view.measure) ? [] : [{ label: view.measure, value: fmtExact(n.value) }];
  if (!parent) return { title: n.name, rows: value, note: rows };
  const inParent = parent.path ? `${fmtPercent(n.shareOfParent)} of ${parent.name} · ` : '';
  return { title: n.path, rows: value, note: `${value.length ? rows : `${fmtExact(n.rows)} of ${plural(view.root.rows, 'row')}`} · ${inParent}${fmtPercent(n.share)} of all` };
}

interface Item { node: TreeNode; parent: TreeNode | null; more: number; size: number }

/** Areas come from the drawn leaves. Values cut by a limit become one grey "+N more" tile, so the rest keep their true share. */
function layoutRoot(ctx: Ctx<HierarchyView>): HierarchyNode<Item> {
  const additive = ctx.state.aggregate === 'count' || ctx.state.aggregate === 'sum';
  const item = (node: TreeNode, parent: TreeNode | null): Item => ({ node, parent, more: 0, size: node.children.length ? 0 : Math.max(0, node.value) });
  const kids = ({ node, more }: Item): Item[] | undefined => {
    if (more || !node.children.length) return undefined;
    const list = node.children.map((c) => item(c, node));
    const rest = node.value - node.children.reduce((s, c) => s + c.value, 0);
    if (additive && node.hiddenChildren > 0 && rest > 0) list.push({ node, parent: node, more: node.hiddenChildren, size: rest });
    return list;
  };
  return hierarchy(item(ctx.view.root, null), kids).sum((d) => d.size);
}

/**
 * The depth whose values get the colours: the first level, unless it has a single value (after filtering to one, say),
 * which would paint everything alike. Then it is the next level that splits.
 */
export function colorDepth(root: TreeNode): number {
  let n = root, depth = 1;
  while (n.children.length === 1 && n.children[0]!.children.length && !n.hiddenChildren) { n = n.children[0]!; depth++; }
  return depth;
}

/** The values that carry the colours. */
export function colorNodes(root: TreeNode): TreeNode[] {
  let n = root;
  for (let d = colorDepth(root); d > 1; d--) n = n.children[0]!;
  return n.children;
}

/** The colour of a mark: its ancestor's at `depth`. A "+N more" is always grey, and so is a lone parent above the split. */
function markColor(ctx: Ctx<HierarchyView>, d: HierarchyNode<Item>, depth: number): string {
  if (d.data.more || d.depth < depth) return 'var(--viz-other)';
  let n = d;
  while (n.depth > depth && n.parent) n = n.parent;
  return ctx.palette.color(n.data.node.name);
}

function info(ctx: Ctx<HierarchyView>, d: Item): MarkInfo {
  const { node, parent, more, size } = d;
  if (more) return { tip: { title: `${more} more in ${node.name}`, rows: [{ label: ctx.view.measure, value: fmtExact(size) }], note: 'Cut by the limit' } };
  const tip = nodeTip(ctx.view, node, parent);
  if (!parent) return { tip };
  if (canFold(node)) return { tip, onClick: () => ctx.act({ type: 'toggle_node', path: node.path }) };
  return { tip, target: node.level ? { column: node.level, value: node.name, label: node.name } : undefined };
}

const tint = (color: string, pct: number) => `color-mix(in oklab, ${color} ${pct}%, var(--viz-surface))`;

export function Treemap({ ctx, width, height }: { ctx: Ctx<HierarchyView> } & Sized) {
  const { thumbnail } = ctx;
  const depth = colorDepth(ctx.view.root);
  const values = ctx.state.options.showValues !== false;
  const g = useRef<SVGGElement>(null);
  const nodes = useMemo(() => {
    const root = layoutRoot(ctx);
    const head = thumbnail ? 0 : 20;
    return treemap<Item>().tile(treemapSquarify.ratio(1.2)).size([width, height]).round(true).paddingInner(2)
      .paddingTop((d) => (d.depth > 0 && d.children ? head : 0))(root).descendants()
      .filter((d) => d.depth > 0 && d.x1 - d.x0 >= 1 && d.y1 - d.y0 >= 1);
  }, [ctx, width, height, thumbnail]);

  useLayoutEffect(() => {
    if (!thumbnail && g.current) bindMarks(ctx, [...g.current.children], (i) => (nodes[i] ? info(ctx, nodes[i].data) : null));
  });

  return (
    <svg width={width} height={height} role="group" aria-label={ctx.view.labels.title}>
      <g ref={g} className="viz-mark">
        {nodes.map((d) => {
          const w = d.x1 - d.x0, h = d.y1 - d.y0;
          const { node, more } = d.data;
          const color = markColor(ctx, d, depth);
          const parent = !!d.children;
          const name = more ? `+${more} more` : node.name;
          const value = fmtShort(more ? d.data.size : node.value);
          const room = w - 12;
          return (
            <g key={more ? `${node.path}+` : node.path} transform={`translate(${d.x0},${d.y0})`}>
              <rect width={w} height={h} rx={thumbnail ? 1 : 3} fill={parent ? tint(color, 16) : tint(color, thumbnail ? 80 : more ? 22 : 46)} />
              {parent && !thumbnail && w > 40 && (
                <>
                  <rect x={6} y={6} width={9} height={9} rx={2} fill={color} />
                  <text x={20} y={14.5} fontSize={11.5} fontWeight={650} fill="var(--viz-text)">{fitText(name, room - 16, 11.5, 650)}</text>
                  {values && textWidth(name, 11.5, 650) + textWidth(value) + 34 < room && <text x={w - 6} y={14.5} textAnchor="end" fontSize={11} fill="var(--viz-text)">{value}</text>}
                </>
              )}
              {!parent && !thumbnail && w > 34 && h > 18 && (
                <>
                  <text x={6} y={15} fontSize={11.5} fill="var(--viz-text)">{fitText(name, room, 11.5)}</text>
                  {values && h > 34 && <text x={6} y={30} fontSize={11} fontWeight={600} fill="var(--viz-text)">{fitText(value, room, 11, 600)}</text>}
                </>
              )}
            </g>
          );
        })}
      </g>
    </svg>
  );
}

export function Sunburst({ ctx, width, height }: { ctx: Ctx<HierarchyView> } & Sized) {
  const { view, thumbnail } = ctx;
  const depth = colorDepth(view.root);
  const g = useRef<SVGGElement>(null);
  const r = Math.min(width, height) / 2 - 2;
  const nodes = useMemo(() => {
    const root = layoutRoot(ctx);
    const rings = root.height + 0.8;
    // The centre is a little smaller than a ring: it only holds the total.
    return { rings, list: partition<Item>().size([2 * Math.PI, root.height + 1])(root).descendants().filter((d) => d.depth > 0 && d.x1 - d.x0 > 0.003) };
  }, [ctx]);
  const step = r / nodes.rings;
  const at = (y: number) => Math.max(0, (y - 0.2) * step);
  const shape = arc<HierarchyRectangularNode<Item>>().startAngle((d) => d.x0).endAngle((d) => d.x1)
    .padAngle((d) => Math.min((d.x1 - d.x0) / 3, 0.006)).padRadius(r / 2).innerRadius((d) => at(d.y0)).outerRadius((d) => at(d.y1) - (thumbnail ? 0.5 : 1.5));

  useLayoutEffect(() => {
    if (!thumbnail && g.current) bindMarks(ctx, [...g.current.children], (i) => (nodes.list[i] ? info(ctx, nodes.list[i].data) : null));
  });

  const label = (d: HierarchyRectangularNode<Item>) => {
    const mid = (d.x0 + d.x1) / 2, radius = (at(d.y0) + at(d.y1)) / 2;
    const length = (d.x1 - d.x0) * radius;
    if (length < 13) return null;
    const deg = (mid * 180) / Math.PI - 90;
    const full = d.data.more ? `+${d.data.more} more` : d.data.node.name;
    const w = textWidth(full, 11);
    // Along the arc where it is long enough to look straight, else outward. A stub such as "No…" says nothing, so skip it.
    const along = w + 14 <= length && (w * w) / (8 * radius) < step / 2 - 8;
    const name = along ? full : fitText(full, step - 10, 11);
    if (!along && name !== full && name.length < 7) return null;
    if (along) {
      const low = mid > Math.PI / 2 && mid < 1.5 * Math.PI;
      return (
        <text key={`t${d.data.node.path}${d.data.more}`} transform={`rotate(${deg + 90}) translate(0,${-radius})${low ? ' rotate(180)' : ''}`} dy="0.35em" textAnchor="middle" fontSize={11} fill="var(--viz-text)" pointerEvents="none">{name}</text>
      );
    }
    return (
      <text key={`t${d.data.node.path}${d.data.more}`} transform={`rotate(${deg}) translate(${radius},0)${mid > Math.PI ? ' rotate(180)' : ''}`} dy="0.35em" textAnchor="middle" fontSize={11} fill="var(--viz-text)" pointerEvents="none">
        {name}
      </text>
    );
  };
  return (
    <svg width={width} height={height} role="group" aria-label={view.labels.title}>
      <g transform={`translate(${width / 2},${height / 2})`}>
        <g ref={g} className="viz-mark">
          {nodes.list.map((d) => <path key={`${d.data.node.path}${d.data.more}`} d={shape(d) ?? ''} fill={tint(markColor(ctx, d, depth), d.data.more ? 45 : Math.max(30, 78 - Math.max(0, d.depth - depth + 1) * 16))} />)}
        </g>
        {!thumbnail && step > 30 && nodes.list.map(label)}
        {!thumbnail && at(1) > 26 && (
          <g textAnchor="middle" pointerEvents="none">
            <text y={1} fontSize={Math.min(20, at(1) / 2.6)} fontWeight={650} fill="var(--viz-text)">{fmtShort(view.root.value)}</text>
            <text y={16} fontSize={10.5} fill="var(--viz-muted)">{fitText(view.measure, at(1) * 1.6, 10.5)}</text>
          </g>
        )}
      </g>
    </svg>
  );
}
