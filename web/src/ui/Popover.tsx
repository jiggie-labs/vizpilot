import { useEffect, useRef, useState, type ReactNode } from 'react';

/** A button with a panel under it. Esc, a click outside, or `close` shuts it. */
export function Popover({ button, label, children, className = '' }: { button: ReactNode; label: string; children: (close: () => void) => ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => { setOpen(false); trigger.current?.focus(); };
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    document.addEventListener('pointerdown', down);
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key, true); };
  }, [open]);
  return (
    <div className={`popover ${className}`} ref={box}>
      <button ref={trigger} type="button" className="btn" aria-haspopup="dialog" aria-expanded={open} aria-label={label} onClick={() => setOpen(!open)}>
        {button}<span aria-hidden="true" className="caret">▾</span>
      </button>
      {open && <div className="popover-panel" role="dialog" aria-label={label}>{children(close)}</div>}
    </div>
  );
}
