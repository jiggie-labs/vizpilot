import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { ChatMessage, Visualization } from '../../../shared/api';
import { isCategorical } from '../lib/format';
import type { VizSnapshot, VizStore } from '../lib/vizStore';
import { LoadError } from '../ui/bits';
import { Markdown } from '../ui/Markdown';
import { Modal } from '../ui/Modal';
import { AccountButtons } from '../ui/SignInPrompt';

const MAX_MESSAGE = 2000;

function suggestions(viz: Visualization): string[] {
  const used = Object.values(viz.state.encoding).flat();
  const groups = viz.dataset.profile.columns.filter((c) => isCategorical(c) && c.distinct >= 2);
  const group = groups.filter((c) => !used.includes(c.name)).sort((a, b) => Math.abs(a.distinct - 5) - Math.abs(b.distinct - 5))[0] ?? groups[0];
  return [...(group ? [`Group by ${group.name}`] : []), 'Sort by value', 'How do I read this chart?', 'Which charts fit this data?'];
}

function StepChips({ message, viz, onGo }: { message: ChatMessage; viz: Visualization; onGo: (head: number) => void }) {
  if (!message.steps.length) return null;
  return (
    <ul className="chips">
      {message.steps.map((n) => {
        const step = viz.steps[n];
        // Once discarded, that index may hold a different, newer step.
        if (message.stepsDiscarded || !step) return <li key={n}><span className="chip is-gone"><s>Step {n}</s> discarded</span></li>;
        return (
          <li key={n}>
            <button type="button" className="chip" aria-current={viz.head === n ? 'step' : undefined} title={`Go to step ${n}`} onClick={() => onGo(n)}>{step.summary}</button>
          </li>
        );
      })}
    </ul>
  );
}

interface Props {
  viz: Visualization; snap: VizSnapshot; store: VizStore; chart: ReactNode; onClose: () => void;
  /** Null when signed in. */
  guest: { next: string; remaining: number | null } | null;
}

/** A guest has a few free messages, and is then asked to sign in instead of writing. */
export function ChatPanel({ viz, snap, store, chart, onClose, guest }: Props) {
  const [draft, setDraft] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const prompts = useMemo(() => suggestions(viz), [viz]);
  const busy = snap.asking !== null;
  const usedUp = guest !== null && guest.remaining === 0 && !busy;
  const [showChart, setShowChart] = useState(true);
  // The server may already hold the message being answered, if a refetch came in the middle.
  const last = viz.chat.at(-1);
  const showPending = busy && !(last?.role === 'user' && last.content === snap.asking);

  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [viz.chat.length, busy, snap.chatError]);
  useEffect(() => { if (!busy) input.current?.focus(); }, [busy]);

  const send = async (text: string) => {
    const message = text.trim();
    if (!message || busy) return;
    setDraft('');
    if (!(await store.ask(message))) setDraft((d) => d || message);
  };
  const submit = (e: FormEvent) => { e.preventDefault(); void send(draft); };

  return (
    <Modal
      title="Assistant" className="chat" onClose={onClose}
      header={(
        <>
          <button type="button" className="btn btn-small btn-quiet" aria-expanded={showChart} onClick={() => setShowChart(!showChart)}>{showChart ? 'Hide chart' : 'Show chart'}</button>
          {viz.chat.length > 0 && <button type="button" className="btn btn-small btn-quiet" disabled={busy} onClick={() => store.clearChat()}>Clear conversation</button>}
        </>
      )}
    >
      {showChart && <div className="chat-chart">{chart}</div>}
      <div className="chat-log" role="log" aria-label="Conversation" tabIndex={0}>
        {!viz.chat.length && !busy && !usedUp && (
          <div className="chat-empty">
            <p>Ask how to read this chart, which chart to use, or tell the assistant what to change. Its changes appear above and in the history, so you can undo them.</p>
            <div className="chips">{prompts.map((p) => <button key={p} type="button" className="chip" onClick={() => send(p)}>{p}</button>)}</div>
          </div>
        )}
        {viz.chat.map((m) => (
          <div key={m.id} className={`msg msg-${m.role}`}>
            <span className="sr-only">{m.role === 'user' ? 'You said' : 'Assistant said'}</span>
            <div className="bubble">{m.role === 'assistant' ? <Markdown text={m.content} /> : m.content}</div>
            <StepChips message={m} viz={viz} onGo={store.goTo} />
          </div>
        ))}
        {showPending && <div className="msg msg-user"><div className="bubble">{snap.asking}</div></div>}
        {busy && <div className="msg msg-assistant"><div className="bubble typing" role="status" aria-label="The assistant is working"><i /><i /><i /></div></div>}
        {snap.chatError && <LoadError message={snap.chatError} />}
        <div ref={end} />
      </div>
      {usedUp ? (
        <div className="chat-signin">
          <p><strong>You've used your free messages. Sign up or sign in to keep talking to the assistant.</strong></p>
          <p className="muted">It reads your chart, explains it and changes it for you. Your work comes with you.</p>
          <AccountButtons next={guest.next} />
        </div>
      ) : (
        <>
          {guest && guest.remaining !== null && (
            <p className="chat-free muted" role="status">
              {guest.remaining} free {guest.remaining === 1 ? 'message' : 'messages'} left without an account. Your chart and its data are sent to the assistant.
            </p>
          )}
          <form className="chat-input" onSubmit={submit}>
          <textarea
            ref={input} rows={2} maxLength={MAX_MESSAGE} aria-label="Message to the assistant" placeholder={busy ? 'Waiting for the reply…' : 'Ask a question or say what to change'}
            value={draft} disabled={busy} onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(draft); } }}
          />
          <button className="btn btn-primary" disabled={busy || !draft.trim()}>Send</button>
        </form>
        </>
      )}
    </Modal>
  );
}
