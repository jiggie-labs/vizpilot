import { useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import type { Dataset, Recommendation } from '../../../shared/api';
import { getChartSpec, type ColumnProfile } from 'vizkit';
import { useAuth } from '../auth';
import { ApiError, api, errorMessage } from '../lib/api';
import { getDataset, getRows, movedTo } from '../lib/cache';
import { isLocal } from '../lib/guest/store';
import { TYPE_LABEL, cell, count, num } from '../lib/format';
import { useAsync, useTitle } from '../lib/hooks';
import { ConfirmDialog, Empty, FitBadge, LoadError, Spinner } from '../ui/bits';
import { ChartGlyph } from '../ui/ChartGlyph';
import { SignInPage } from '../ui/SignInPrompt';
import { StateThumb } from '../ui/Thumb';
import { useToast } from '../ui/Toasts';

const PREVIEW_ROWS = 50;

function Spread({ c }: { c: ColumnProfile }) {
  if (c.numeric) {
    const n = c.numeric;
    return (
      <dl className="spread">
        {([['min', n.min], ['median', n.median], ['mean', n.mean], ['max', n.max]] as const).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{num(v)}</dd></div>)}
      </dl>
    );
  }
  if (c.dateRange) return <span>{c.dateRange.min.slice(0, 10)} to {c.dateRange.max.slice(0, 10)}</span>;
  if (c.type !== 'text' && c.top?.length) {
    return (
      <ul className="tops">
        {c.top.slice(0, 4).map((t) => (
          <li key={t.value}>
            <span className="tops-name" title={t.value}>{t.value}</span>
            <span className="tops-track" aria-hidden="true"><span style={{ width: `${(100 * t.count) / Math.max(1, c.count)}%` }} /></span>
            <span className="tops-n">{num(t.count)}</span>
          </li>
        ))}
      </ul>
    );
  }
  return <span className="muted">{c.sample.slice(0, 3).join(', ')}</span>;
}

function Summary({ dataset }: { dataset: Dataset }) {
  return (
    <div className="table-wrap" tabIndex={0} role="region" aria-label="Column summary">
      <table>
        <thead><tr><th scope="col">Column</th><th scope="col">Type</th><th scope="col" className="r">Missing</th><th scope="col" className="r">Distinct</th><th scope="col">Values</th></tr></thead>
        <tbody>
          {dataset.profile.columns.map((c) => (
            <tr key={c.name}>
              <th scope="row">{c.name}</th>
              <td><span className="badge">{TYPE_LABEL[c.type]}</span></td>
              <td className="r">{num(c.missing)}</td>
              <td className="r">{num(c.distinct)}</td>
              <td><Spread c={c} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Preview({ dataset }: { dataset: Dataset }) {
  const rows = useAsync(() => getRows(dataset.id), dataset.id);
  if (rows.error) return <LoadError message={rows.error} retry={rows.reload} />;
  if (!rows.data) return <Spinner />;
  const cols = dataset.profile.columns;
  return (
    <div className="table-wrap preview" tabIndex={0} role="region" aria-label="First rows">
      <table>
        <thead><tr>{cols.map((c) => <th key={c.name} scope="col" className={c.type === 'number' ? 'r' : ''}>{c.name}</th>)}</tr></thead>
        <tbody>
          {rows.data.slice(0, PREVIEW_ROWS).map((row, i) => (
            <tr key={i}>{cols.map((c) => <td key={c.name} className={c.type === 'number' ? 'r' : ''}>{cell(row[c.name])}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function DatasetPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  // An address from before this person's work moved into their account.
  if (user && isLocal(id)) return <Navigate to={movedTo(id) ? `/datasets/${movedTo(id)}` : '/'} replace />;
  return <Detail key={id} id={id} guest={!user} />;
}

function Detail({ id, guest }: { id: string; guest: boolean }) {
  const nav = useNavigate();
  const toast = useToast();
  const [locked, setLocked] = useState(false);
  const { data, error, reload } = useAsync(() => getDataset(id).catch((e) => { if (guest && e instanceof ApiError && e.status === 401) setLocked(true); throw e; }), id);
  const [creating, setCreating] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  useTitle(data?.dataset.name ?? 'Dataset');

  if (locked) return <SignInPage next={`/datasets/${id}`} />;
  if (error) return <div className="page narrow"><LoadError message={error} retry={reload} /><p><Link to="/">Go to Home</Link></p></div>;
  if (!data) return <div className="page"><Spinner /></div>;
  const { dataset, recommendations } = data;
  const fits = recommendations.filter((r) => r.score > 0).sort((a, b) => b.score - a.score);
  const others = recommendations.filter((r) => r.score <= 0);

  const use = async (r: Recommendation) => {
    if (creating) return;
    setCreating(r.chartType);
    try { nav(`/v/${(await api.createViz({ datasetId: dataset.id, chartType: r.chartType })).id}`); } catch (e) { toast.error(errorMessage(e)); setCreating(null); }
  };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>{dataset.name}</h1>
          {dataset.description && <p>{dataset.description}</p>}
          <p className="muted">{count(dataset.rowCount, 'row')}, {count(dataset.columnCount, 'column')}{dataset.source && <> · Source: {/^https?:\/\//.test(dataset.source) ? <a href={dataset.source} target="_blank" rel="noreferrer">{dataset.source}</a> : dataset.source}</>}</p>
        </div>
        {!dataset.shared && <button type="button" className="btn" onClick={() => setDeleting(true)}>Delete dataset</button>}
      </header>

      <section aria-labelledby="h-fit">
        <h2 id="h-fit">Charts that fit this data</h2>
        {fits.length ? (
          <ul className="card-grid">
            {fits.map((r) => (
              <li key={r.chartType} className="card viz-card">
                <StateThumb datasetId={dataset.id} state={r.state} profile={dataset.profile} />
                <span className="row between"><strong>{getChartSpec(r.chartType).name}</strong><FitBadge score={r.score} /></span>
                <span className="muted">{r.reason}</span>
                <span className="card-foot"><button type="button" className="btn btn-primary" disabled={creating !== null} onClick={() => use(r)} aria-label={`Use a ${getChartSpec(r.chartType).name}`}>{creating === r.chartType ? 'Creating…' : 'Use this'}</button></span>
              </li>
            ))}
          </ul>
        ) : <Empty>None of the chart types fit these columns yet. The list below says what each one needs.</Empty>}
        {others.length > 0 && (
          <>
            <h3>Not suited to this data</h3>
            <ul className="unfit">
              {others.map((r) => <li key={r.chartType}><ChartGlyph id={r.chartType} /><span><strong>{getChartSpec(r.chartType).name}</strong> <span>{r.reason}</span></span></li>)}
            </ul>
          </>
        )}
      </section>

      <section aria-labelledby="h-cols">
        <h2 id="h-cols">Columns</h2>
        <Summary dataset={dataset} />
      </section>
      <section aria-labelledby="h-rows">
        <h2 id="h-rows">{dataset.rowCount > PREVIEW_ROWS ? `First ${PREVIEW_ROWS} rows` : 'Rows'}</h2>
        <Preview dataset={dataset} />
      </section>

      {deleting && (
        <ConfirmDialog title="Delete this dataset?" action="Delete" onClose={() => setDeleting(false)} onConfirm={async () => { await api.deleteDataset(dataset.id); nav('/'); }}>
          <p>"{dataset.name}" will be gone for good. A dataset that a visualization uses can't be deleted.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
