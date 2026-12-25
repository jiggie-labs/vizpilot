import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { VisualizationSummary } from '../../../shared/api';
import { getChartSpec } from 'vizkit';
import { useAuth } from '../auth';
import { api, errorMessage } from '../lib/api';
import { lasting } from '../lib/guest/db';
import { dropMirror } from '../lib/cache';
import { ago, count } from '../lib/format';
import { useAsync, useTitle } from '../lib/hooks';
import { ConfirmDialog, Empty, LoadError, RenameDialog, Spinner } from '../ui/bits';
import { ChartGlyph } from '../ui/ChartGlyph';
import { VizThumb } from '../ui/Thumb';
import { useToast } from '../ui/Toasts';
import { UploadBox } from '../ui/UploadBox';

/** Where a guest's work is, and what a signed-in person still has to move. */
function StorageNotice({ moved }: { moved: () => void }) {
  const { user, leftover, retryMove, discardLeftover } = useAuth();
  const kept = useAsync(lasting, 'lasting');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  if (!user) {
    if (kept.data === null) return null;
    return (
      <div className={`notice ${kept.data ? '' : 'notice-error'}`} role="note">
        <span>
          {kept.data
            ? 'Your work is saved only in this browser. Sign up to keep it in an account and open it anywhere.'
            : "This browser won't let VizPilot save, so your work is lost when you reload or close this tab. Sign up to keep it."}
        </span>
        <Link className="btn btn-small" to="/signup">Sign up</Link>
      </div>
    );
  }
  if (!leftover) return null;
  const again = async () => { setBusy(true); await retryMove(); setBusy(false); moved(); };
  return (
    <div className="notice notice-error" role="alert">
      <span>{count(leftover.count, 'item')} saved in this browser couldn't be added to your account. {leftover.problem}</span>
      <button type="button" className="btn btn-small" disabled={busy} onClick={again}>Try again</button>
      <button type="button" className="btn btn-small btn-quiet" disabled={busy} onClick={() => setConfirming(true)}>Delete from this browser</button>
      {confirming && (
        <ConfirmDialog title="Delete what's left in this browser?" action="Delete" onClose={() => setConfirming(false)} onConfirm={discardLeftover}>
          <p>These charts and datasets are not in your account, so they will be gone for good.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

function chartName(id: string) {
  try { return getChartSpec(id).name; } catch { return id; }
}

export default function HomePage() {
  useTitle('');
  const nav = useNavigate();
  const toast = useToast();
  const vizs = useAsync(api.visualizations, 'vizs');
  const datasets = useAsync(api.datasets, 'datasets');
  const [opening, setOpening] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<VisualizationSummary | null>(null);
  const [deleting, setDeleting] = useState<VisualizationSummary | null>(null);
  const examples = vizs.data?.filter((v) => v.example) ?? [];
  const own = vizs.data?.filter((v) => !v.example) ?? [];

  const openExample = async (v: VisualizationSummary) => {
    if (opening) return;
    setOpening(v.id);
    try { nav(`/v/${(await api.copyViz(v.id)).id}`); } catch (e) { toast.error(errorMessage(e)); setOpening(null); }
  };

  const vizState = vizs.error ? <LoadError message={vizs.error} retry={vizs.reload} /> : !vizs.data ? <Spinner /> : null;

  return (
    <div className="page">
      <StorageNotice moved={() => { vizs.reload(); datasets.reload(); }} />
      <section aria-labelledby="h-new">
        <h1 id="h-new">Start something new</h1>
        <div className="start-grid">
          <UploadBox />
          <Link to="/charts" className="card start-pick">
            <span className="glyph-row"><ChartGlyph id="bar" /><ChartGlyph id="multi_line" /><ChartGlyph id="donut" /><ChartGlyph id="treelike" /></span>
            <strong>Pick a chart type</strong>
            <span className="muted">Browse every chart, see what each one needs, then choose a dataset for it.</span>
          </Link>
        </div>
      </section>

      <section aria-labelledby="h-examples">
        <h2 id="h-examples">Examples</h2>
        <p className="muted">Each comes with a chart, its history and a short conversation. Opening one makes your own copy.</p>
        {vizState ?? (examples.length ? (
          <ul className="card-grid">
            {examples.map((v) => (
              <li key={v.id}>
                <button type="button" className="card viz-card" disabled={opening !== null} onClick={() => openExample(v)}>
                  <VizThumb id={v.id} updatedAt={v.updatedAt} chartType={v.chartType} />
                  <strong>{v.name}</strong>
                  <span className="muted">{opening === v.id ? 'Opening your copy…' : v.description}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : <Empty>No examples are loaded on this server.</Empty>)}
      </section>

      <section aria-labelledby="h-own">
        <h2 id="h-own">Your visualizations</h2>
        {vizState ?? (own.length ? (
          <ul className="card-grid">
            {own.map((v) => (
              <li key={v.id} className="card viz-card">
                <VizThumb id={v.id} updatedAt={v.updatedAt} chartType={v.chartType} />
                <Link to={`/v/${v.id}`} className="card-link"><strong>{v.name}</strong></Link>
                <span className="muted">{chartName(v.chartType)} · {v.datasetName}</span>
                <span className="card-foot">
                  <span className="muted">{ago(v.updatedAt)}</span>
                  {v.published && <span className="badge">Public</span>}
                  <button type="button" className="btn btn-small btn-quiet" aria-label={`Rename ${v.name}`} onClick={() => setRenaming(v)}>Rename</button>
                  <button type="button" className="btn btn-small btn-quiet" aria-label={`Delete ${v.name}`} onClick={() => setDeleting(v)}>Delete</button>
                </span>
              </li>
            ))}
          </ul>
        ) : <Empty>Nothing here yet. Upload a dataset, pick a chart type, or open an example.</Empty>)}
      </section>

      <section aria-labelledby="h-data">
        <h2 id="h-data">Datasets</h2>
        {datasets.error ? <LoadError message={datasets.error} retry={datasets.reload} /> : !datasets.data ? <Spinner /> : datasets.data.length ? (
          <ul className="data-list">
            {[...datasets.data].sort((a, b) => Number(a.shared) - Number(b.shared)).map((d) => (
              <li key={d.id}>
                <Link to={`/datasets/${d.id}`}>
                  <span className="data-main"><strong>{d.name}</strong><span className="muted">{d.description}</span></span>
                  <span className="muted data-size">{count(d.rowCount, 'row')}, {count(d.columnCount, 'column')}</span>
                  <span className="badge">{d.shared ? 'Sample' : 'Yours'}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : <Empty>No datasets yet. Upload one above.</Empty>}
      </section>

      <p className="muted"><Link to="/privacy">Privacy: what VizPilot keeps, and where it goes</Link></p>

      {renaming && (
        <RenameDialog name={renaming.name} onClose={() => setRenaming(null)} onRename={async (name) => { await api.renameViz(renaming.id, name); vizs.reload(); }} />
      )}
      {deleting && (
        <ConfirmDialog
          title="Delete this visualization?" action="Delete" onClose={() => setDeleting(null)}
          onConfirm={async () => { await api.deleteViz(deleting.id); dropMirror(deleting.id); vizs.reload(); }}
        >
          <p>"{deleting.name}", its history and its conversation will be gone for good. The dataset stays.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
