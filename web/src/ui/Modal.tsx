import { useEffect, useId, useRef, type ReactNode } from 'react';

interface Props { title: string; onClose: () => void; children: ReactNode; className?: string; header?: ReactNode }

/** A native modal dialog: the browser gives the focus trap, Esc and the inert page behind. Mount it to open it. */
export function Modal({ title, onClose, children, className = '', header }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const before = document.activeElement as HTMLElement | null;
    if (!el.open) el.showModal();
    el.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => { el.close(); before?.focus?.(); };
  }, []);
  return (
    <dialog
      ref={ref}
      className={`modal ${className}`}
      aria-labelledby={id}
      onCancel={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); onClose(); } }}
      onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="modal-body">
        <header className="modal-head">
          <h2 id={id}>{title}</h2>
          {header}
          <button type="button" className="btn-icon" aria-label="Close" onClick={onClose}>×</button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
