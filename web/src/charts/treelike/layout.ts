/** Where each node of the tree goes. Pure: no DOM apart from measuring text. */
import { hierarchy, tree, type HierarchyPointNode } from 'd3';
import type { HierarchyView, TreeNode } from '../../../../vizkit/src/types';
import { fitText, fmtShort, textWidth } from '../format';

export const R = 8;
export const BAR = 64;
const NAME_MAX = 150;
const GAP = 84;
/** Link width of the root: every row. */
export const LINK_MAX = 26;
/** The tree opens no smaller than this, so that its text can be read. */
export const MIN_SCALE = 0.75;

export interface Placed {
  key: string;
  node: TreeNode;
  parent: Placed | null;
  /** Greater than 0 for a "+N more" row, which stands for that many children of `node`. */
  more: number;
  x: number;
  y: number;
  depth: number;
  name: string;
  value: string;
  /** Right edge of the text, where links to children start. */
  end: number;
  /** First-level value, for the colour. Null for the root. */
  branch: string | null;
  leaf: boolean;
  /** Width of the size bar. */
  bar: number;
  linkWidth: number;
  /** Vertical offset of this link's start on the parent, so that sibling links stack instead of overlapping. */
  linkFrom: number;
}
export interface TreeLayout {
  nodes: Placed[];
  columns: { x: number; width: number }[];
  /** Where the bars of each tree column start. */
  bars: number[];
  width: number;
  top: number;
  height: number;
  /** Parents sit level with their first child rather than in the middle. */
  long: boolean;
}

interface Item { node: TreeNode; more: number }

export function layoutTree(view: HierarchyView, available: number, room = 0): TreeLayout {
  const kids = ({ node, more }: Item): Item[] | undefined => {
    if (more || node.children.length === 0) return undefined;
    const list: Item[] = node.children.map((c) => ({ node: c, more: 0 }));
    if (node.hiddenChildren > 0) list.push({ node, more: node.hiddenChildren });
    return list;
  };
  const root = hierarchy<Item>({ node: view.root, more: 0 }, kids);
  const leaves = root.leaves().length;
  const row = Math.max(20, Math.min(36, available / Math.max(1, leaves)));
  const laid = tree<Item>().nodeSize([row, 1]).separation((a, b) => (a.parent === b.parent ? 1 : 1.35))(root);

  const levels: HierarchyPointNode<Item>[][] = [];
  laid.each((d) => { (levels[d.depth] ??= []).push(d); });

  // The scale the tree will open at. Headers keep their text size, so they need more tree units when it is small.
  const down = laid.descendants().map((d) => d.x);
  const k = Math.max(MIN_SCALE, Math.min(1, available / (Math.max(...down) - Math.min(...down) + 36)));

  // Centring a parent on hundreds of children puts it far from most of them, and the opening view would be empty. A tree
  // much taller than its box lines each parent up with its first child instead, and is read from the top.
  const long = (Math.max(...down) - Math.min(...down)) * k > available * 1.6;
  if (long) laid.eachAfter((d) => { if (d.children) d.x = d.children[0]!.x; });

  const columns: TreeLayout['columns'] = [];
  const bars: number[] = [];
  const nameW: number[] = [];
  let x = R + 4;
  levels.forEach((items, depth) => {
    const real = items.filter((d) => !d.data.more);
    const w = Math.min(NAME_MAX, Math.max(30, ...items.map((d) => textWidth(d.data.more ? `+${d.data.more} more` : d.data.node.name || '(blank)', 12.5, 550))));
    const valueW = Math.max(0, ...real.map((d) => textWidth(fmtShort(d.data.node.value), 11.5) + (d.data.node.collapsed ? 66 : 0)));
    const anyLeaf = depth > 0 && real.some((d) => d.data.node.children.length === 0 && !d.data.node.collapsed);
    const block = R + 7 + w + 8 + (anyLeaf ? BAR + 6 : 0) + valueW;
    nameW[depth] = w;
    bars[depth] = x + R + 7 + w + 8;
    const last = depth === levels.length - 1;
    // The header needs room for its own text and buttons.
    const header = depth > 0 ? textWidth(view.levels[depth - 1]?.column ?? '', 12.5, 650) + 146 : 0;
    const width = Math.max(block + (last ? 12 : GAP), Math.min(300, header) / k);
    columns.push({ x: x - R - 4, width });
    x += width;
  });

  // Spare width goes between the columns, up to a point.
  const extra = levels.length > 1 ? Math.max(0, Math.min(110, (room / k - x) / (levels.length - 1))) : 0;
  columns.forEach((c, i) => { c.x += extra * i; bars[i]! += extra * i; if (i < columns.length - 1) c.width += extra; });
  x += extra * (levels.length - 1);

  const placed = new Map<HierarchyPointNode<Item>, Placed>();
  laid.each((d) => {
    const { node, more } = d.data;
    const parent = d.parent ? placed.get(d.parent)! : null;
    const leaf = !more && node.children.length === 0 && !node.collapsed && d.depth > 0;
    const biggest = d.parent ? Math.max(...d.parent.children!.filter((s) => !s.data.more).map((s) => Math.abs(s.data.node.value))) : 0;
    const name = fitText(more ? `+${more} more` : node.name || '(blank)', nameW[d.depth]!, 12.5, 550);
    const value = more ? '' : fmtShort(node.value);
    const px = columns[d.depth]!.x + R + 4;
    const textEnd = px + R + 7 + textWidth(name, 12.5, 550) + (value ? 7 + textWidth(value, 11.5) : 0);
    const drawnShare = node.children.reduce((s, c) => s + c.share, 0);
    const share = more ? Math.max(0, node.share - drawnShare) : node.share;
    placed.set(d, {
      key: more ? `${node.path}\u0000more` : node.path, node, parent, more, x: px, y: d.x, depth: d.depth, name, value,
      end: textEnd + 6,
      branch: d.depth === 0 ? null : d.depth === 1 ? (more ? 'Other' : node.name) : parent!.branch,
      leaf, bar: leaf && biggest > 0 ? Math.max(1.5, (Math.abs(node.value) / biggest) * BAR) : 0,
      linkWidth: Math.max(1, Math.min(1, share) * LINK_MAX), linkFrom: 0,
    });
  });
  laid.each((d) => {
    if (!d.children) return;
    const list = d.children.map((c) => placed.get(c)!);
    let at = -list.reduce((s, c) => s + c.linkWidth, 0) / 2;
    // Many hairline links can add up to more than the row is tall. Squeeze the starts, not the widths.
    const squeeze = Math.min(1, LINK_MAX / Math.max(1, -at * 2));
    for (const c of list) { c.linkFrom = (at + c.linkWidth / 2) * squeeze; at += c.linkWidth; }
  });

  const nodes = [...placed.values()];
  const ys = nodes.map((n) => n.y);
  const top = Math.min(...ys) - 18;
  return { nodes, columns, bars, width: x, top, height: Math.max(...ys) + 18 - top, long };
}

/** Runs level from the end of the parent's text, then curves to the child. */
export function linkPath(d: Placed): string {
  const p = d.parent!;
  const x0 = p.end, y0 = p.y + d.linkFrom, x1 = d.x - R - 1, y1 = d.y;
  const mid = Math.max(x0 + 10, x1 - 34);
  return `M${x0},${y0}C${mid},${y0} ${mid},${y1} ${x1},${y1}`;
}

/** A pie wedge from twelve o'clock, as a path around 0,0. */
export function wedge(share: number, r: number): string {
  const s = Math.max(0, Math.min(1, share));
  if (s <= 0) return '';
  if (s >= 0.9995) return `M0,${-r}A${r},${r} 0 1 1 0,${r}A${r},${r} 0 1 1 0,${-r}Z`;
  const a = s * 2 * Math.PI;
  return `M0,0L0,${-r}A${r},${r} 0 ${s > 0.5 ? 1 : 0} 1 ${Math.sin(a) * r},${-Math.cos(a) * r}Z`;
}
