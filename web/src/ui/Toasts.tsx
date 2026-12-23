import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

type Kind = 'error' | 'info';
interface Toast { id: number; message: string; kind: Kind }
interface Toaster { error: (message: string) => void; info: (message: string) => void }

const Ctx = createContext<Toaster>({ error: () => {}, info: () => {} });
export const useToast = () => useContext(Ctx);

let nextId = 1;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const drop = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const add = useCallback((message: string, kind: Kind) => {
    const id = nextId++;
    setToasts((t) => [...t.filter((x) => x.message !== message).slice(-2), { id, message, kind }]);
    setTimeout(() => drop(id), kind === 'error' ? 7000 : 4000);
  }, [drop]);
  const [toaster] = useState<Toaster>(() => ({ error: (m) => add(m, 'error'), info: (m) => add(m, 'info') }));

  // A manual popover sits in the browser's top layer, so toasts show above modal dialogs. Showing it again puts it on top.
  useEffect(() => {
    const el = box.current;
    if (!el?.showPopover) return;
    if (el.matches(':popover-open')) el.hidePopover();
    if (toasts.length) el.showPopover();
  }, [toasts]);

  return (
    <Ctx.Provider value={toaster}>
      {children}
      <div ref={box} popover="manual" className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`}>
            <span>{t.message}</span>
            <button type="button" className="btn-icon" aria-label="Dismiss" onClick={() => drop(t.id)}>×</button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
