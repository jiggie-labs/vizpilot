/** The tooltip and the click menu. Kept apart from the chart so that hovering never redraws it. */
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref, type RefObject } from 'react';
import type { MenuTarget, OverlayApi, TipContent } from './context';

interface Placed<T> { x: number; y: number; content: T }

/** Beside the pointer, flipped and clamped so it stays inside the chart. */
function place(el: HTMLElement | null, root: HTMLElement | null, x: number, y: number, gap: number) {
  if (!el || !root) return;
  const { offsetWidth: w, offsetHeight: h } = el;
  const left = x + gap + w > root.clientWidth ? x - gap - w : x + gap;
  const top = y + gap + h > root.clientHeight ? y - gap - h : y + gap;
  el.style.left = `${Math.max(2, Math.min(left, root.clientWidth - w - 2))}px`;
  el.style.top = `${Math.max(2, Math.min(top, root.clientHeight - h - 2))}px`;
}

export function Overlay({ ref, root, onPick }: {
  ref: Ref<OverlayApi>;
  root: RefObject<HTMLDivElement | null>;
  onPick(target: MenuTarget, op: 'in' | 'not_in'): void;
}) {
  const [tip, setTip] = useState<Placed<TipContent> | null>(null);
  const [menu, setMenu] = useState<Placed<MenuTarget> | null>(null);
  const tipEl = useRef<HTMLDivElement>(null);
  const menuEl = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);

  useImperativeHandle(ref, () => {
    const local = (at: { clientX: number; clientY: number }) => {
      const r = root.current!.getBoundingClientRect();
      return { x: at.clientX - r.left, y: at.clientY - r.top };
    };
    return {
      showTip: (at, content) => setTip({ ...local(at), content }),
      hideTip: () => setTip(null),
      openMenu: (at, content) => { opener.current = document.activeElement; setTip(null); setMenu({ ...local(at), content }); },
    };
  }, [root]);

  useLayoutEffect(() => { if (tip) place(tipEl.current, root.current, tip.x, tip.y, 14); }, [tip, root]);
  useLayoutEffect(() => {
    if (!menu) return;
    place(menuEl.current, root.current, menu.x, menu.y, 4);
    menuEl.current?.querySelector('button')?.focus({ preventScroll: true });
  }, [menu, root]);
  useEffect(() => {
    if (!menu) return;
    const down = (e: Event) => { if (!menuEl.current?.contains(e.target as Node)) setMenu(null); };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setMenu(null);
      (opener.current as HTMLElement | null)?.focus?.();
    };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', down, true); document.removeEventListener('keydown', key); };
  }, [menu]);

  const pick = (op: 'in' | 'not_in') => { if (menu) onPick(menu.content, op); setMenu(null); };
  return (
    <>
      {tip && !menu && (
        <div ref={tipEl} className="viz-tip" role="tooltip">
          {tip.content.title && <div className="viz-tip-title">{tip.content.title}</div>}
          {tip.content.rows?.map((r, i) => (
            <div className="viz-tip-row" key={i}>
              {r.color && <i className="viz-key line" style={{ background: r.color }} />}
              <b>{r.value}</b><span>{r.label}</span>
            </div>
          ))}
          {tip.content.note && <div className="viz-tip-note">{tip.content.note}</div>}
        </div>
      )}
      {menu && (
        <div ref={menuEl} className="viz-menu" role="menu" aria-label={menu.content.label}>
          <div className="viz-menu-title">{menu.content.column}: {menu.content.label}</div>
          <button type="button" role="menuitem" onClick={() => pick('in')}>Keep only this</button>
          <button type="button" role="menuitem" onClick={() => pick('not_in')}>Exclude this</button>
        </div>
      )}
    </>
  );
}
