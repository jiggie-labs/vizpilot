/** Axis titles around a plot, and the host that mounts an Observable Plot figure. */
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { sortable, sortAction, sortMark, type Ctx, type Sized } from './context';

const TITLE = 20;
export interface AxisTitleSpec { text?: string; sort?: 'value' | 'label' }

function Title({ ctx, spec, side }: { ctx: Ctx; spec: AxisTitleSpec; side: 'x' | 'y' }) {
  const { text, sort } = spec;
  const cls = `viz-axis-title ${side}`;
  if (sort && ctx.interactive && sortable(ctx.view, ctx.state)) {
    return (
      <button type="button" className={cls} title={`Sort by ${text}`} onClick={() => ctx.act(sortAction(ctx.state, sort))}>
        {text}{sortMark(ctx.state, sort)}
      </button>
    );
  }
  return <div className={cls} title={text}>{text}</div>;
}

/** The vertical axis title sits above the plot so that it reads left to right. The horizontal one sits below. */
export function Axes({ ctx, width, height, left, bottom, children }: Sized & {
  ctx: Ctx; left?: AxisTitleSpec; bottom?: AxisTitleSpec; children: (size: Sized) => ReactNode;
}) {
  if (ctx.thumbnail) return <>{children({ width, height })}</>;
  const h = height - (left?.text ? TITLE : 0) - (bottom?.text ? TITLE : 0);
  return (
    <div className="viz-fill" style={{ display: 'flex', flexDirection: 'column' }}>
      {left?.text && <div style={{ height: TITLE, display: 'flex' }}><Title ctx={ctx} spec={left} side="y" /></div>}
      <div style={{ position: 'relative', height: h, flex: 'none' }}>{children({ width, height: h })}</div>
      {bottom?.text && <div style={{ height: TITLE, display: 'flex', justifyContent: 'center' }}><Title ctx={ctx} spec={bottom} side="x" /></div>}
    </div>
  );
}

export type Figure = (SVGSVGElement | HTMLElement) & { scale(name: string): any };

/** Mounts a figure and hands it to `bind` for hover and clicks. Rebuilt whenever the chart renders. */
export function PlotHost({ build, bind }: { build: () => Figure; bind?: (fig: Figure) => void }) {
  const el = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const fig = build();
    el.current!.replaceChildren(fig);
    bind?.(fig);
    return () => fig.remove();
  });
  return <div ref={el} className="viz-fill viz-scroll viz-plot" />;
}

/** Category labels cut to a pixel width keep their full text as a native tooltip. */
export function titleTicks(fig: Element, full: Map<string, string>) {
  fig.querySelectorAll('text').forEach((t) => {
    const text = full.get(t.textContent ?? '');
    if (!text || text === t.textContent) return;
    const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    title.textContent = text;
    t.append(title);
  });
}
export const marksOf = (fig: Element, cls = 'viz-mark') => [...fig.querySelectorAll(`.${cls} > *`)];
