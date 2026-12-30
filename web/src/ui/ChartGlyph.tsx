import type { ReactNode } from 'react';

/** A small drawing of each chart type, for lists where there is no data to draw. */
const bars = (hs: number[]) => hs.map((h, i) => <rect key={i} x={6 + i * 10} y={28 - h} width="7" height={h} rx="1" />);
const line = (d: string, o = 1) => <path d={d} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" opacity={o} />;
const dots = (ps: [number, number, number][]) => ps.map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={r} opacity={0.55 + (i % 3) * 0.2} />);
const HI = [22, 16, 11, 7];
const wedge = (r0: number) => (
  <>
    <circle cx="24" cy="16" r={(13 + r0) / 2} fill="none" stroke="currentColor" strokeWidth={13 - r0} opacity=".3" />
    <circle cx="24" cy="16" r={(13 + r0) / 2} fill="none" stroke="currentColor" strokeWidth={13 - r0} pathLength="100" strokeDasharray="38 62" transform="rotate(-90 24 16)" />
    <circle cx="24" cy="16" r={(13 + r0) / 2} fill="none" stroke="currentColor" strokeWidth={13 - r0} pathLength="100" strokeDasharray="25 75" strokeDashoffset="-38" transform="rotate(-90 24 16)" opacity=".6" />
  </>
);

const GLYPHS: Record<string, ReactNode> = {
  bar: bars(HI),
  grouped_bar: [4, 19, 34].map((x, i) => <g key={x}><rect x={x} y={28 - HI[i]!} width="5" height={HI[i]} rx="1" /><rect x={x + 6} y={12 + i * 3} width="5" height={16 - i * 3} rx="1" opacity=".5" /></g>),
  stacked_bar: HI.map((h, i) => <g key={i}><rect x={6 + i * 10} y={28 - h} width="7" height={h * 0.45} opacity=".45" /><rect x={6 + i * 10} y={28 - h * 0.55} width="7" height={h * 0.55} /></g>),
  lollipop: HI.map((h, i) => <g key={i}><rect x={8.8 + i * 10} y={28 - h} width="1.8" height={h} opacity=".6" /><circle cx={9.7 + i * 10} cy={28 - h} r="3.2" /></g>),
  line: line('M4 25 14 17 24 20 34 9 44 5'),
  multi_line: <>{line('M4 25 14 17 24 20 34 9 44 5')}{line('M4 14 14 20 24 12 34 18 44 14', 0.5)}</>,
  area: <><path d="M4 28V22L14 15 24 18 34 8 44 5V28Z" opacity=".35" />{line('M4 22 14 15 24 18 34 8 44 5')}</>,
  stacked_area: <><path d="M4 28V22L14 19 24 21 34 16 44 14V28Z" /><path d="M4 22 14 19 24 21 34 16 44 14V4L34 7 24 11 14 9 4 15Z" opacity=".45" /></>,
  pie: wedge(0),
  donut: wedge(7),
  histogram: [5, 12, 21, 24, 16, 9, 4].map((h, i) => <rect key={i} x={3 + i * 6} y={28 - h} width="5.6" height={h} opacity={0.9} />),
  box: [8, 22, 36].map((x, i) => <g key={x}><rect x={x + 1} y={4 + i * 2} width="1.6" height={22 - i} opacity=".6" /><rect x={x - 2.5} y={10 + i * 2} width="9" height="10" rx="1" opacity=".5" /><rect x={x - 2.5} y={14 + i * 2} width="9" height="2" /></g>),
  strip: [10, 24, 38].flatMap((x, i) => [5, 10, 13, 17, 19, 25].map((y, j) => <circle key={`${x}-${y}`} cx={x + ((j * 5) % 7) - 3} cy={y + i} r="1.8" opacity=".7" />)),
  scatter: dots([[8, 24, 2.2], [13, 19, 2.2], [19, 21, 2.2], [22, 14, 2.2], [28, 15, 2.2], [32, 9, 2.2], [38, 11, 2.2], [42, 5, 2.2]]),
  bubble: dots([[11, 21, 5], [23, 12, 7], [36, 19, 4], [40, 7, 3]]),
  heatmap: [0, 1, 2].flatMap((r) => [0, 1, 2, 3, 4].map((c) => <rect key={`${r}${c}`} x={4 + c * 8} y={3 + r * 9} width="7" height="8" rx="1" opacity={0.2 + ((r * 3 + c * 5) % 7) * 0.12} />)),
  treemap: <><rect x="4" y="3" width="20" height="26" rx="1" /><rect x="25" y="3" width="19" height="14" rx="1" opacity=".6" /><rect x="25" y="18" width="10" height="11" rx="1" opacity=".45" /><rect x="36" y="18" width="8" height="11" rx="1" opacity=".3" /></>,
  sunburst: <><circle cx="24" cy="16" r="5" /><circle cx="24" cy="16" r="8.5" fill="none" stroke="currentColor" strokeWidth="4" strokeDasharray="20 1 12 1" opacity=".65" /><circle cx="24" cy="16" r="13" fill="none" stroke="currentColor" strokeWidth="3.4" strokeDasharray="12 1 18 1 9 1" opacity=".4" /></>,
  radar: <><path d="M24 2 38 12 33 28H15L10 12Z" fill="none" stroke="currentColor" opacity=".4" /><path d="M24 7 34 13 28 22 17 25 15 13Z" opacity=".6" /></>,
  lifeflow: <><rect x="4" y="3" width="4" height="26" /><rect x="17" y="3" width="4" height="15" opacity=".7" /><rect x="14" y="19" width="4" height="8" opacity=".45" /><rect x="35" y="3" width="4" height="9" opacity=".55" /><rect x="28" y="13" width="4" height="4" opacity=".35" /><rect x="8" y="3" width="9" height="15" opacity=".12" /><rect x="21" y="3" width="14" height="9" opacity=".12" /></>,
  treelike: <>{line('M8 16C18 16 14 7 24 7M8 16C18 16 14 25 24 25M24 7C33 7 31 4 40 4M24 7C33 7 31 13 40 13M24 25H40', 0.45)}{dots([[8, 16, 4], [24, 7, 3.2], [24, 25, 3.2], [40, 4, 2.4], [40, 13, 2.4], [40, 25, 2.4]])}</>,
};

export const ChartGlyph = ({ id, className = '' }: { id: string; className?: string }) => (
  <svg className={`glyph ${className}`} viewBox="0 0 48 32" fill="currentColor" aria-hidden="true">{GLYPHS[id] ?? GLYPHS.bar}</svg>
);
