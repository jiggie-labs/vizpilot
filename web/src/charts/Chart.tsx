/** Draws any ChartView. See ChartProps. */
import { memo, useLayoutEffect, useMemo, useRef, useState, type JSX, type ReactNode } from 'react';
import type { ChartView, DatasetProfile, VizAction, VizState } from '../../../vizkit/src/types';
import { Boxes, Histogram, Points } from './distribution';
import { Bars, Heatmap, Lines } from './cartesian';
import { canFilter, filterAction, sortable, type Ctx, type OverlayApi, type Sized } from './context';
import { makePalette } from './color';
import { Legend, RampLegend, SizeNote } from './Legend';
import { Overlay } from './Overlay';
import { Pie, Radar } from './polar';
import { DataTable } from './DataTable';
import { colorDepth, colorNodes, Sunburst, Treemap } from './hierarchy';
import { Treelike } from './treelike/Treelike';
import './charts.css';

export interface ChartProps {
  view: ChartView;
  state: VizState;
  profile: DatasetProfile;
  /** Send a change exactly as a control would. Omit for a read-only chart. */
  onAction?: (action: VizAction) => void;
  /** Small, non-interactive preview for galleries: no legend, no axis titles, few ticks. */
  thumbnail?: boolean;
  className?: string;
}

/** Measures its box and draws once the size is known. */
function Body({ children }: { children: (size: Sized) => ReactNode }) {
  const el = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Sized>({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const node = el.current!;
    const measure = () => setSize((s) => {
      const next = { width: Math.floor(node.clientWidth), height: Math.floor(node.clientHeight) };
      return next.width === s.width && next.height === s.height ? s : next;
    });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    return () => ro.disconnect();
  }, []);
  return <div ref={el} className="viz-body">{size.width > 20 && size.height > 20 ? children(size) : null}</div>;
}

const Draw = memo(function Draw({ ctx, width, height }: { ctx: Ctx } & Sized) {
  const { view, state } = ctx;
  const p = { width, height };
  switch (view.kind) {
    case 'series': {
      const c = { ...ctx, view };
      switch (state.chartType) {
        case 'pie': case 'donut': return <Pie ctx={c} {...p} />;
        case 'radar': return <Radar ctx={c} {...p} />;
        case 'heatmap': return <Heatmap ctx={c} {...p} />;
        case 'line': case 'multi_line': case 'area': case 'stacked_area': return <Lines ctx={c} {...p} />;
        default: return <Bars ctx={c} {...p} />;
      }
    }
    case 'bins': return <Histogram ctx={{ ...ctx, view }} {...p} />;
    case 'boxes': return <Boxes ctx={{ ...ctx, view }} {...p} />;
    case 'points': return <Points ctx={{ ...ctx, view }} {...p} />;
    case 'hierarchy': {
      const c = { ...ctx, view };
      if (state.chartType === 'treemap') return <Treemap ctx={c} {...p} />;
      if (state.chartType === 'sunburst') return <Sunburst ctx={c} {...p} />;
      return <Treelike ctx={c} {...p} />;
    }
    default: return null;
  }
});

const PIES = new Set(['pie', 'donut']);

/** The names that carry a colour, and the column they come from. */
function colorGroups(view: ChartView, state: VizState): { names: string[]; column?: string; title?: string } {
  const e = state.encoding;
  switch (view.kind) {
    case 'series':
      if (PIES.has(state.chartType)) return { names: view.x, column: e.x, title: view.labels.x ?? view.labels.color };
      if (state.chartType === 'heatmap') return { names: [''] };
      return { names: view.groups, column: e.color, title: view.labels.color };
    case 'points':
      if (state.chartType === 'strip') return { names: [''] };
      return { names: view.groups, column: e.color, title: view.labels.color };
    case 'bins': return { names: view.groups, column: e.color, title: view.labels.color };
    case 'hierarchy': {
      // Treelike always colours by its first level.
      const split = state.chartType !== 'treelike';
      const column = view.levels[(split ? colorDepth(view.root) : 1) - 1]?.column;
      return { names: (split ? colorNodes(view.root) : view.root.children).map((n) => n.name), column, title: column };
    }
    default: return { names: [''] };
  }
}

export function Chart({ view, state, profile, onAction, thumbnail = false, className }: ChartProps): JSX.Element {
  const root = useRef<HTMLDivElement>(null);
  const overlay = useRef<OverlayApi>(null);
  const [table, setTable] = useState(false);
  const latest = useRef({ onAction, state, profile });
  useLayoutEffect(() => { latest.current = { onAction, state, profile }; });

  const groups = useMemo(() => colorGroups(view, state), [view, state]);
  const interactive = !!onAction && !thumbnail;
  const ctx = useMemo<Ctx>(() => ({
    view, state, profile, thumbnail, interactive,
    act: (a) => latest.current.onAction?.(a),
    overlay: {
      showTip: (at, c) => overlay.current?.showTip(at, c),
      hideTip: () => overlay.current?.hideTip(),
      openMenu: (at, t) => { if (canFilter(profile, t.column, t.value)) overlay.current?.openMenu(at, t); },
    },
    palette: makePalette(groups.names, groups.column, profile),
  }), [view, state, profile, thumbnail, interactive, groups]);

  const cls = `viz${thumbnail ? ' thumb' : ''}${className ? ` ${className}` : ''}`;
  const body = <Body>{(size) => <Draw ctx={ctx} {...size} />}</Body>;
  if (thumbnail) {
    return <div className={cls} role="img" aria-label={view.labels.title}>{view.kind === 'empty' ? <div className="viz-empty"><p>{view.message}</p></div> : body}</div>;
  }

  const { labels } = view;
  const isTree = view.kind === 'hierarchy' && state.chartType === 'treelike';
  const sort = interactive && sortable(view, state);

  return (
    <div ref={root} className={cls}>
      <div className="viz-head">
        <div className="viz-head-text">
          <h2 className="viz-title">{labels.title}</h2>
          {labels.subtitle && <p className="viz-subtitle">{labels.subtitle}</p>}
        </div>
        {view.kind !== 'empty' && (
          <button type="button" className="viz-btn" aria-pressed={table} onClick={() => setTable(!table)}>{table ? 'Chart' : 'Table'}</button>
        )}
      </div>
      {view.kind === 'empty' ? <div className="viz-empty"><p>{view.message}</p></div>
        : table ? <div className="viz-body"><div className="viz-scroll"><DataTable ctx={ctx} canSort={sort} /></div></div>
        : (
          <>
            {!isTree && (state.chartType === 'heatmap'
              ? <RampLegend ctx={ctx} />
              : groups.names.length > 1 && <Legend ctx={ctx} names={groups.names} column={groups.column} title={groups.title} />)}
            {view.kind === 'points' && <SizeNote view={view} state={state} />}
            {body}
          </>
        )}
      <Overlay ref={overlay} root={root} onPick={(t, op) => {
        const now = latest.current;
        now.onAction?.(filterAction(now.state, now.profile, t.column, t.value, op));
      }} />
    </div>
  );
}
