import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { computeView, getChartSpec, recommendCharts, type VizAction } from 'vizkit';
import { Chart } from '../charts/Chart';
import { useAuth } from '../auth';
import { api, errorMessage } from '../lib/api';
import { getRows, movedTo } from '../lib/cache';
import { isLocal } from '../lib/guest/store';
import { useAsync, useStable, useTitle } from '../lib/hooks';
import { useVizStore } from '../lib/vizStore';
import { CommitInput, LoadError, Spinner } from '../ui/bits';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { SignInPage, SignInPrompt } from '../ui/SignInPrompt';
import { useToast } from '../ui/Toasts';
import { ChatPanel } from './ChatPanel';
import { ControlsPanel } from './ControlsPanel';
import { PublishDialog } from './PublishDialog';
import { HistoryPanel } from './HistoryPanel';
import { TypeSwitcher } from './TypeSwitcher';

/** Remounts for another id, so no state leaks from one visualization to the next. */
export default function EditorPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  // An address from before this person's work moved into their account.
  if (user && isLocal(id)) return <Navigate to={movedTo(id) ? `/v/${movedTo(id)}` : '/'} replace />;
  return <Editor key={id} id={id} guest={!user} />;
}

function CantOpen({ id, status, message, retry }: { id: string; status: number; message: string; retry: () => void }) {
  const nav = useNavigate();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const copy = async () => {
    setBusy(true);
    try { nav(`/v/${(await api.copyViz(id)).id}`, { replace: true }); } catch (e) { toast.error(errorMessage(e)); setBusy(false); }
  };
  if (status === 401) return <SignInPage next={`/v/${id}`} />;
  if (status === 403) {
    return (
      <div className="page narrow">
        <h1>This visualization is read-only</h1>
        <p>Make your own copy to change it. The copy keeps its history and conversation.</p>
        <p className="row"><button type="button" className="btn btn-primary" disabled={busy} onClick={copy}>Make a copy to edit</button><Link className="btn" to="/">Go to Home</Link></p>
      </div>
    );
  }
  return <div className="page narrow"><LoadError message={status === 404 ? "This visualization doesn't exist, or it isn't yours." : message} retry={status === 404 ? undefined : retry} /><p><Link to="/">Go to Home</Link></p></div>;
}

function Editor({ id, guest }: { id: string; guest: boolean }) {
  const toast = useToast();
  const nav = useNavigate();
  const [store, snap] = useVizStore(id, toast.error);
  const { viz } = snap;
  const [panel, setPanel] = useState<'history' | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [copying, setCopying] = useState(false);
  const [params, setParams] = useSearchParams();
  const todo = params.get('do');
  useTitle(viz?.name ?? 'Visualization');

  const datasetId = viz?.datasetId ?? '';
  const rows = useAsync(async () => (datasetId ? getRows(datasetId) : null), datasetId);
  const state = useStable(viz?.state ?? null);
  const profile = useStable(viz?.dataset.profile ?? null);
  const view = useMemo(() => (state && profile && rows.data ? computeView(state, rows.data, profile) : null), [state, profile, rows.data]);
  const recommendations = useMemo(() => (profile ? recommendCharts(profile) : []), [profile]);
  const onAction = useCallback((a: VizAction) => store.dispatch(a), [store]);
  const closeChat = useCallback(() => setChatOpen(false), []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== 'z') return;
      if ((e.target as Element).closest?.('input, textarea, select, [contenteditable]')) return;
      e.preventDefault();
      if (e.shiftKey) store.redo(); else store.undo();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [store]);

  // A guest's free messages. Asked again after each answer or failure.
  const [remaining, setRemaining] = useState<number | null>(null);
  const answered = `${viz?.rev}:${snap.chatError}`;
  useEffect(() => {
    if (!guest || !chatOpen) return;
    let live = true;
    api.guestAllowance().then((a) => live && setRemaining(a.remaining), () => {});
    return () => { live = false; };
  }, [guest, chatOpen, answered]);

  // Back from signing in, to what they were about to do.
  useEffect(() => {
    if (guest || !todo || !viz) return;
    if (todo === 'publish') setPublishing(true);
    if (todo === 'ask') setChatOpen(true);
    setParams({}, { replace: true });
  }, [guest, todo, viz, setParams]);

  if (!viz || !state || !profile) {
    return snap.loadError
      ? <CantOpen id={id} {...snap.loadError} retry={() => store.retry()} />
      : <div className="page"><Spinner label="Opening" /></div>;
  }
  if (viz.example) return <CantOpen id={id} status={403} message="" retry={() => {}} />;

  const spec = getChartSpec(state.chartType);
  const duplicate = async () => {
    setCopying(true);
    try {
      const copy = await api.copyViz(viz.id, `${viz.name} (copy)`);
      nav(`/v/${copy.id}`);
      toast.info('You are now editing the copy.');
    } catch (e) { toast.error(errorMessage(e)); setCopying(false); }
  };

  const chart = (key: string) => rows.error ? <LoadError message={rows.error} retry={rows.reload} />
    : !view ? <Spinner label="Loading the data" />
      : (
        <ErrorBoundary resetKey={view} fallback={<div className="notice notice-error">This chart could not be drawn, which looks like a bug. Undo the last change, or pick another chart type.</div>}>
          <Chart key={key} view={view} state={state} profile={profile} onAction={onAction} onUndo={viz.head > 0 ? store.undo : undefined} />
        </ErrorBoundary>
      );

  return (
    <div className={`editor ${panel ? 'with-history' : ''}`}>
      <div className="editor-bar">
        <Link to="/" className="btn btn-quiet" aria-label="Back to Home">←</Link>
        <CommitInput className="name-input" aria-label="Name" maxLength={120} value={viz.name} onCommit={(name) => name && store.rename(name)} />
        <TypeSwitcher current={spec} recommendations={recommendations} onPick={(chartType) => store.dispatch({ type: 'set_chart_type', chartType })} />
        <span className="btn-group">
          <button type="button" className="btn" disabled={viz.head <= 0} onClick={store.undo}>Undo</button>
          <button type="button" className="btn" disabled={viz.head >= viz.steps.length - 1} onClick={store.redo}>Redo</button>
        </span>
        <button type="button" className="btn" aria-expanded={panel === 'history'} onClick={() => setPanel(panel ? null : 'history')}>History</button>
        <button type="button" className="btn" disabled={copying} onClick={duplicate}>Duplicate</button>
        <button type="button" className="btn" aria-haspopup="dialog" onClick={() => setPublishing(true)}>{viz.publication ? 'Public' : 'Publish'}</button>
        <span className="save-state" role="status" title={guest ? 'Saved only in this browser' : undefined}>{snap.saving ? 'Saving…' : snap.loadError ? 'Offline' : guest ? 'Saved in this browser' : 'Saved'}</span>
        <button type="button" className="btn btn-primary ask" onClick={() => setChatOpen(true)}>{snap.asking ? 'Assistant is working…' : 'Ask the assistant'}</button>
      </div>

      <aside className={`controls ${controlsOpen ? 'is-open' : ''}`} aria-label="Chart controls">
        <button type="button" className="btn controls-toggle" aria-expanded={controlsOpen} onClick={() => setControlsOpen(!controlsOpen)}>
          {controlsOpen ? 'Hide controls' : 'Show controls'}
        </button>
        <ControlsPanel spec={spec} state={state} dataset={viz.dataset} rows={rows.data} dispatch={store.dispatch} />
      </aside>

      <section className="canvas" aria-label="Chart">{chart('main')}</section>

      {panel === 'history' && <HistoryPanel viz={viz} onGo={store.goTo} onClose={() => setPanel(null)} />}
      {publishing && (guest
        ? <SignInPrompt title="Sign up or sign in to publish" next={`/v/${viz.id}?do=publish`} onClose={() => setPublishing(false)}>A public link belongs to an account, so that you can update it or take it down later.</SignInPrompt>
        : <PublishDialog publication={viz.publication} view={view} profile={profile} saving={snap.saving} store={store} onClose={() => setPublishing(false)} />)}
      {chatOpen && <ChatPanel viz={viz} snap={snap} store={store} onClose={closeChat} chart={chart('chat')} guest={guest ? { next: `/v/${viz.id}?do=ask`, remaining } : null} />}
    </div>
  );
}
