/**
 * LifeFlow: a SequencesView as SVG. Each node is a bar as tall as its cases, placed after its parent by the typical time
 * between the two events. Children stack from the parent's top, so the space left below them is the cases that end there.
 */
import { useLayoutEffect, useMemo, useRef } from 'react';
import { gapText, type SequenceNode, type SequencesView } from 'vizkit';
import type { Ctx, Sized, TipContent } from './context';
import { fitText, fmtExact, fmtPercent, plural, textWidth } from './format';
import { bindMarks, type MarkInfo } from './marks';

interface Box {
  node: SequenceNode;
  /** The events up to and including this one. */
  path: string[];
  /** A bar for the cases that go on but aren't drawn. */
  more: boolean;
  cases: number;
  x: number;
  y: number;
  h: number;
  /** Where the parent's bar ends, for the band between the two. Null for a first event. */
  from: number | null;
  /** Where the first bar after this one starts, which is as far as its name may run. */
  until: number;
}

/** Events shown in a tooltip's title. Longer paths lose their start. */
const TITLE_EVENTS = 6;

export function layoutSequences(view: SequencesView, width: number, height: number, labels: boolean): { boxes: Box[]; bar: number; scale: number } {
  const { root } = view;
  const unit = height / root.cases;
  let deepest = 1;
  const measure = (n: SequenceNode, depth: number) => {
    deepest = Math.max(deepest, depth + (n.more ? 1 : 0));
    n.children.forEach((c) => measure(c, depth + 1));
  };
  measure(root, 0);
  const bar = Math.max(4, Math.min(14, Math.floor(width / (deepest * 3.5))));
  const space = Math.max(3, Math.min(14, Math.floor(width / deepest / 4)));
  const room = labels ? Math.min(56, width * 0.14) : 0;

  // One scale for every gap, as large as lets each bar tall enough to see stay inside. Thinner ones stop at the edge.
  let scale = Infinity;
  const fit = (n: SequenceNode, depth: number, time: number) => n.children.forEach((c) => {
    const at = time + (c.gap ?? 0);
    if (at > 0 && c.cases * unit >= 3) scale = Math.min(scale, Math.max(0, width - room - bar - depth * (bar + space)) / at);
    fit(c, depth + 1, at);
  });
  fit(root, 0, 0);
  if (!Number.isFinite(scale)) scale = 0;

  const boxes: Box[] = [];
  const place = (n: SequenceNode, path: string[], x: number, y: number, from: number | null) => {
    let top = y;
    const after = x + bar;
    const at = (gap: number) => (path.length ? Math.min(width - bar, after + space + gap * scale) : 0);
    for (const c of n.children) {
      const box: Box = { node: c, path: [...path, c.event], more: false, cases: c.cases, x: at(c.gap ?? 0), y: top, h: c.cases * unit, from: path.length ? after : null, until: width };
      boxes.push(box);
      const first = boxes.length;
      place(c, box.path, box.x, top, from);
      for (const later of boxes.slice(first)) if (later.from === box.x + bar && later.y < top + Math.max(14, box.h / 2 + 7)) box.until = Math.min(box.until, later.x);
      top += box.h;
    }
    if (n.more) boxes.push({ node: n, path, more: true, cases: n.more, x: at(0), y: top, h: n.more * unit, from: path.length ? after : null, until: width });
  };
  place(root, [], 0, 0, null);
  return { boxes, bar, scale };
}

const title = (path: string[]) => (path.length > TITLE_EVENTS ? ['…', ...path.slice(-TITLE_EVENTS)] : path).join(' → ');

function tip(view: SequencesView, box: Box): TipContent {
  const { node, path, more, cases } = box;
  const share = `${fmtPercent(cases / view.root.cases)} of all`;
  if (more) {
    return { title: path.length ? `After ${title(path)}` : 'First events', rows: [{ label: 'cases not drawn', value: fmtExact(cases) }], note: `${share} · they go on to other or later events` };
  }
  const gap = node.gap === null ? [] : [{ label: `${view.typical} time after ${path[path.length - 2]}`, value: gapText(node.gap, view.clock) }];
  const note = [share, node.ends ? `${plural(node.ends, 'case')} ${node.ends === 1 ? 'ends' : 'end'} here` : ''].filter(Boolean).join(' · ');
  return { title: title(path), rows: [{ label: cases === 1 ? 'case' : 'cases', value: fmtExact(cases) }, ...gap], note };
}

const DURATIONS = [1, 10, 60, 300, 900, 3600, 6 * 3600, 86400, 7 * 86400, 30.4375 * 86400, 91.3125 * 86400, 365.25 * 86400, 5 * 365.25 * 86400].map((s) => s * 1000);

/** The longest round gap that is no wider than `most` pixels. */
function ruler(view: SequencesView, scale: number, most: number): number | null {
  if (!scale) return null;
  const limit = most / scale;
  if (view.clock) return [...DURATIONS].reverse().find((d) => d <= limit) ?? null;
  const power = 10 ** Math.floor(Math.log10(limit));
  return ([5, 2, 1].find((m) => m * power <= limit) ?? 1) * power;
}

export function Sequences({ ctx, width, height }: { ctx: Ctx<SequencesView> } & Sized) {
  const { view, thumbnail, state, palette } = ctx;
  const g = useRef<SVGGElement>(null);
  const foot = thumbnail ? 0 : 22;
  const { boxes, bar, scale } = useMemo(() => layoutSequences(view, width, height - foot, !thumbnail), [view, width, height, foot, thumbnail]);
  const length = thumbnail ? null : ruler(view, scale, Math.min(90, width / 3));

  useLayoutEffect(() => {
    if (thumbnail || !g.current) return;
    bindMarks(ctx, [...g.current.children], (i): MarkInfo | null => {
      const box = boxes[i];
      if (!box) return null;
      const column = state.encoding.event;
      return { tip: tip(view, box), target: !box.more && column ? { column, value: box.node.event, label: box.node.event } : undefined };
    });
  });

  return (
    <svg width={width} height={height} role="group" aria-label={view.labels.title}>
      <g fill="var(--viz-text)" opacity={0.08}>
        {boxes.map((b, i) => (b.from !== null && b.x > b.from ? <rect key={i} x={b.from} y={b.y} width={b.x - b.from} height={Math.max(0.5, b.h - 1)} /> : null))}
      </g>
      <g ref={g} className="viz-mark">
        {boxes.map((b, i) => {
          const h = Math.max(1, b.h - 1);
          return (
            <g key={i}>
              {/* Wider than the bar, for fingers and pointers. */}
              <rect x={b.x - 4} y={b.y} width={bar + 8} height={h} fill="transparent" />
              <rect x={b.x} y={b.y} width={bar} height={h} rx={Math.min(2, h / 2)} fill={b.more ? 'var(--viz-other)' : palette.color(b.node.event)} fillOpacity={b.more ? 0.4 : 1} />
            </g>
          );
        })}
      </g>
      {!thumbnail && (
        <g pointerEvents="none" fontSize={11} fill="var(--viz-text)">
          {boxes.map((b, i) => {
            const room = b.until - b.x - bar - 6;
            const name = b.more ? `+${fmtExact(b.cases)} more` : b.node.event;
            if (b.h < 13 || room < 22) return null;
            const text = fitText(name, room, 11);
            // A stub such as "A…" says nothing.
            return text !== name && text.length < 5 ? null : <text key={i} x={b.x + bar + 4} y={b.y + Math.min(b.h / 2, 40)} dy="0.35em" fill={b.more ? 'var(--viz-muted)' : undefined}>{text}</text>;
          })}
        </g>
      )}
      {length !== null && (
        <g transform={`translate(1,${height - 8})`} fill="var(--viz-muted)" fontSize={11} pointerEvents="none">
          <path d={`M0,-4V4M0,0H${length * scale}M${length * scale},-4V4`} stroke="var(--viz-muted)" fill="none" />
          <text x={length * scale + 6} dy="0.35em">{gapText(length, view.clock)}{!view.clock && ` of ${state.encoding.time}`}{width > textWidth('distance is time between events', 11) + length * scale + 90 ? ' · distance is time between events' : ''}</text>
        </g>
      )}
    </svg>
  );
}
