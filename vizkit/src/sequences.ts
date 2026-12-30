/**
 * Event sequences: the rows of each case, in time order, merged into a prefix tree. Cases that have had the same events so
 * far share a node. Only counts and typical gaps leave this file: never a case's id or a row. Private but for `gapText`.
 */
import { cellText, fmt, labelComparer, quantile } from './stats';
import type { Row, SequenceNode, SequencesView, VizState } from './types';

/** However many branches and events are asked for, no more than this are drawn. The rest are counted in `more`. */
export const MAX_SEQUENCE_NODES = 500;

interface Step { event: string; at: number }
interface Open { node: SequenceNode; cases: Step[][] }

const moment = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) : NaN);

/**
 * Each case's events in time order. Events at the same time go by name, so the result never depends on the order of the
 * rows. A row without a case, an event or a time is counted in `left`.
 */
function readCases(state: VizState, rows: Row[]): { cases: Step[][]; left: number } {
  const { case: id, event, time } = state.encoding;
  const byCase = new Map<string, Step[]>();
  let left = 0;
  for (const r of rows) {
    const at = moment(r[time!]);
    if (r[id!] == null || r[event!] == null || !Number.isFinite(at)) {
      left++;
      continue;
    }
    const key = cellText(r[id!]);
    const step = { event: cellText(r[event!]), at };
    const own = byCase.get(key);
    if (own) own.push(step);
    else byCase.set(key, [step]);
  }
  const cases = [...byCase.values()];
  const names = new Set<string>();
  for (const c of cases) for (const s of c) names.add(s.event);
  const compare = labelComparer([...names]);
  for (const c of cases) c.sort((a, b) => a.at - b.at || compare(a.event, b.event));
  return { cases, left };
}

/**
 * The tree, grown from its biggest node first, so that the cap on nodes costs the smallest branches. At every node,
 * `cases` is `ends` plus the children's `cases` plus `more`.
 */
export function sequenceTree(state: VizState, rows: Row[]) {
  const { cases, left } = readCases(state, rows);
  const depth = Number(state.options.events ?? 10);
  const branches = Number(state.options.branches ?? 6);
  const mean = state.options.gap === 'mean';
  const typical = (gaps: number[]) => (mean ? gaps.reduce((a, b) => a + b, 0) / gaps.length : quantile(gaps.sort((a, b) => a - b), 0.5));

  const root: SequenceNode = { event: '', cases: cases.length, ends: 0, gap: null, children: [], more: cases.length };
  const open: (Open & { depth: number })[] = [{ node: root, cases, depth: 0 }];
  let drawn = 0;
  while (open.length && drawn < MAX_SEQUENCE_NODES) {
    let at = 0;
    for (let i = 1; i < open.length; i++) if (open[i]!.node.cases > open[at]!.node.cases) at = i;
    const [next] = open.splice(at, 1);
    const d = next!.depth;
    if (d >= depth) continue;
    const groups = new Map<string, Step[][]>();
    for (const c of next!.cases) {
      const step = c[d];
      if (!step) continue;
      const own = groups.get(step.event);
      if (own) own.push(c);
      else groups.set(step.event, [c]);
    }
    const compare = labelComparer([...groups.keys()]);
    const kept = [...groups].sort((a, b) => b[1].length - a[1].length || compare(a[0], b[0])).slice(0, Math.min(branches, MAX_SEQUENCE_NODES - drawn));
    for (const [event, members] of kept) {
      const ends = members.reduce((n, c) => n + (c.length === d + 1 ? 1 : 0), 0);
      const node: SequenceNode = {
        event, cases: members.length, ends, gap: d ? typical(members.map((c) => c[d]!.at - c[d - 1]!.at)) : null, children: [], more: members.length - ends,
      };
      next!.node.children.push(node);
      next!.node.more -= node.cases;
      open.push({ node, cases: members, depth: d + 1 });
      drawn++;
    }
  }

  const counts = new Map<string, number>();
  const count = (n: SequenceNode) => n.children.forEach((c) => {
    counts.set(c.event, (counts.get(c.event) ?? 0) + c.cases);
    count(c);
  });
  count(root);
  const compare = labelComparer([...counts.keys()]);
  const events = [...counts].sort((a, b) => b[1] - a[1] || compare(a[0], b[0])).map(([name]) => name);
  return { root, events, left };
}

// ---------- Text ----------

const UNITS: [name: string, ms: number, below: number][] = [
  ['s', 1000, 90], ['min', 60_000, 90], ['h', 3_600_000, 48], ['days', 86_400_000, 60], ['months', 2_629_800_000, 24], ['years', 31_557_600_000, Infinity],
];

/** A gap between events in words: "3.5 h" or "12 days" when times are dates (`clock`, in milliseconds), else the number. */
export function gapText(gap: number, clock: boolean): string {
  if (!clock) return fmt(gap);
  if (gap <= 0) return 'no time';
  const [name, ms] = UNITS.find(([, size, below]) => gap / size < below)!;
  const n = gap / ms;
  return `${n < 10 ? Number(n.toFixed(1)) : Math.round(n)} ${name}`;
}

/** The lines of describeView for this kind of view. */
export function sequenceLines(view: SequencesView, clip: (s: string) => string, percent: (n: number) => string): string[] {
  const { root } = view;
  const share = (n: number) => percent(n / root.cases);
  const complete: { path: string; ends: number }[] = [];
  const gaps: { pair: string; gap: number; cases: number }[] = [];
  let beyond = 0;
  const walk = (node: SequenceNode, path: string[]) => {
    beyond += node.more;
    for (const c of node.children) {
      const here = [...path, clip(c.event)];
      if (c.ends) complete.push({ path: here.join(' > '), ends: c.ends });
      if (c.gap !== null && c.cases >= Math.max(2, root.cases * 0.05)) gaps.push({ pair: `${clip(node.event)} to ${clip(c.event)} after ${here.length - 1}`, gap: c.gap, cases: c.cases });
      walk(c, here);
    }
  };
  walk(root, []);
  complete.sort((a, b) => b.ends - a.ends);
  gaps.sort((a, b) => b.gap - a.gap);
  return [
    `${root.cases.toLocaleString('en-US')} cases. First events: ${root.children.slice(0, 5).map((c) => `${clip(c.event)} ${share(c.cases)}`).join(', ')}.`,
    ...(complete.length ? ['Most common whole sequences (cases that have exactly these events):', ...complete.slice(0, 5).map((c) => `- ${c.path}: ${c.ends.toLocaleString('en-US')} (${share(c.ends)})`)] : []),
    ...(gaps.length ? [`Longest ${view.typical} gaps (event number counts from 1): ${gaps.slice(0, 4).map((g) => `${g.pair} events, ${gapText(g.gap, view.clock)} (${g.cases.toLocaleString('en-US')} cases)`).join('; ')}.`] : []),
    ...(beyond ? [`Some branches and later events aren't drawn: they are counted as "+N more".`] : []),
  ];
}
