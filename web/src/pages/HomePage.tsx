import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { VisualizationSummary } from '../../../shared/api';
import { getChartSpec } from '../../../vizkit/src/index';
import { api, errorMessage } from '../lib/api';
import { dropMirror } from '../lib/cache';
import { ago, count } from '../lib/format';
import { useAsync, useTitle } from '../lib/hooks';
import { ConfirmDialog, Empty, LoadError, RenameDialog, Spinner } from '../ui/bits';
import { ChartGlyph } from '../ui/ChartGlyph';
import { VizThumb } from '../ui/Thumb';
import { useToast } from '../ui/Toasts';
import { UploadBox } from '../ui/UploadBox';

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
