import { useEffect, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { errorMessage } from '../lib/api';
import { fit } from '../lib/format';
import { Modal } from './Modal';

export const Brand = () => (
  <Link to="/" className="brand"><img src="/favicon.svg" alt="" width="26" height="26" /> VizPilot</Link>
);

export const Spinner = ({ label = 'Loading' }: { label?: string }) => (
  <div className="spinner-row" role="status"><span className="spinner" aria-hidden="true" /> {label}</div>
);

export const Empty = ({ children }: { children: ReactNode }) => <div className="empty">{children}</div>;

export const LoadError = ({ message, retry }: { message: string; retry?: () => void }) => (
  <div className="notice notice-error" role="alert">
    <span>{message}</span>
    {retry && <button type="button" className="btn btn-small" onClick={retry}>Try again</button>}
  </div>
);

export function FitBadge({ score }: { score: number }) {
  const f = fit(score);
  return <span className={`badge fit-${f.level}`}>{f.label}</span>;
}

/** A text or number input that reports its value on Enter or blur, not on every key: each report is a step in the history. */
export function CommitInput({ value, onCommit, ...rest }: { value: string; onCommit: (v: string) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  // Back to the real value either way: an accepted change arrives through `value`, a refused one must not stay in the box.
  const commit = () => { setDraft(value); if (draft.trim() !== value) onCommit(draft.trim()); };
  return (
    <input
      {...rest}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } else if (e.key === 'Escape') setDraft(value); }}
    />
  );
}

/** Runs an async handler with a busy flag and an inline error. */
export function useSubmit(fn: () => Promise<unknown>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try { await fn(); } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };
  return { busy, error, submit };
}

export function ConfirmDialog({ title, children, action, onConfirm, onClose }: { title: string; children: ReactNode; action: string; onConfirm: () => Promise<unknown>; onClose: () => void }) {
  const { busy, error, submit } = useSubmit(async () => { await onConfirm(); onClose(); });
  return (
    <Modal title={title} onClose={onClose} className="modal-small">
      <div className="modal-content">
        {children}
        {error && <LoadError message={error} />}
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => submit()}>{action}</button>
        </div>
      </div>
    </Modal>
  );
}

export function RenameDialog({ name, onRename, onClose }: { name: string; onRename: (name: string) => Promise<unknown>; onClose: () => void }) {
  const [value, setValue] = useState(name);
  const { busy, error, submit } = useSubmit(async () => { if (value.trim() !== name) await onRename(value.trim()); onClose(); });
  return (
    <Modal title="Rename visualization" onClose={onClose} className="modal-small">
      <form className="modal-content" onSubmit={submit}>
        <label className="field"><span>Name</span><input data-autofocus required maxLength={120} value={value} onChange={(e) => setValue(e.target.value)} /></label>
        {error && <LoadError message={error} />}
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy || !value.trim()}>Save</button>
        </div>
      </form>
    </Modal>
  );
}
