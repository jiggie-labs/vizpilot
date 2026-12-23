import { useEffect, useRef } from 'react';
import type { Visualization } from '../../../shared/api';
import { ago } from '../lib/format';

export function HistoryPanel({ viz, onGo, onClose }: { viz: Visualization; onGo: (head: number) => void; onClose: () => void }) {
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => { list.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }); }, [viz.head, viz.steps.length]);
  return (
    <aside className="history" aria-label="History" onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
      <header className="modal-head">
        <h2>History</h2>
        <button type="button" className="btn-icon" aria-label="Close history" onClick={onClose}>×</button>
      </header>
      <ol ref={list}>
        {viz.steps.map((s) => (
          <li key={s.index} className={s.index > viz.head ? 'is-ahead' : ''}>
            {s.index === viz.head + 1 && <p className="ahead-note">These are kept until you make a new change.</p>}
            <button type="button" aria-current={s.index === viz.head ? 'step' : undefined} onClick={() => onGo(s.index)}>
              <span className="step-n">{s.index}</span>
              <span className="step-main">
                <span>{s.summary}</span>
                <small><span className={`badge by-${s.by}`}>{s.by === 'agent' ? 'Assistant' : 'You'}</span> <time dateTime={s.createdAt}>{ago(s.createdAt)}</time></small>
              </span>
            </button>
          </li>
        ))}
      </ol>
    </aside>
  );
}
