/** Connects drawn SVG marks to tooltips, clicks and the keyboard. */
import { canFilter, type Ctx, type MenuTarget, type TipContent } from './context';

export interface MarkInfo { tip: TipContent; target?: MenuTarget; onClick?: () => void }

const centre = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
};

/**
 * Hover and focus show the tooltip; click, Enter and Space act. One tab stop for the whole set, arrow keys move inside it.
 * `info` is called with each element's index in the data the chart was given.
 */
export function bindMarks(ctx: Pick<Ctx, 'overlay' | 'interactive' | 'profile'>, els: Element[], info: (index: number) => MarkInfo | null) {
  els.forEach((node, pos) => {
    const el = node as SVGElement & { __data__?: unknown };
    const m = info(typeof el.__data__ === 'number' ? el.__data__ : pos);
    if (!m) return;
    const clickable = ctx.interactive && !!((m.target && canFilter(ctx.profile, m.target.column, m.target.value)) || m.onClick);
    el.setAttribute('tabindex', pos === 0 ? '0' : '-1');
    el.setAttribute('role', clickable ? 'button' : 'img');
    el.setAttribute('aria-label', [m.tip.title, ...(m.tip.rows ?? []).map((r) => `${r.label} ${r.value}`), m.tip.note].filter(Boolean).join(', '));
    if (clickable) el.setAttribute('data-act', '');
    const on = (at: { clientX: number; clientY: number }) => { el.classList.add('on'); ctx.overlay.showTip(at, m.tip); };
    const off = () => { el.classList.remove('on'); ctx.overlay.hideTip(); };
    const act = (at: { clientX: number; clientY: number }) => {
      if (!clickable) return;
      if (m.onClick) { off(); m.onClick(); } else if (m.target) ctx.overlay.openMenu(at, m.target);
    };
    el.onpointermove = on;
    el.onpointerleave = off;
    el.onfocus = () => { if (el.matches(':focus-visible')) on(centre(el)); };
    el.onblur = off;
    el.onclick = act;
    el.onkeydown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(centre(el)); return; }
      const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
      const next = els[pos + step] as SVGElement | undefined;
      if (step && next) { e.preventDefault(); el.setAttribute('tabindex', '-1'); next.setAttribute('tabindex', '0'); next.focus(); }
    };
  });
}
