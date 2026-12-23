import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { DatasetSummary } from '../../../shared/api';
import { CHART_SPECS, type ChartSpec } from '../../../vizkit/src/index';
import { api, errorMessage } from '../lib/api';
import { getDataset } from '../lib/cache';
import { FAMILY_LABEL, count, typesText } from '../lib/format';
import { useAsync, useTitle } from '../lib/hooks';
import { Empty, FitBadge, LoadError, Spinner } from '../ui/bits';
import { ChartGlyph } from '../ui/ChartGlyph';
import { Modal } from '../ui/Modal';
import { useToast } from '../ui/Toasts';

interface Choice { dataset: DatasetSummary; score: number; reason: string }

/** The dataset list has no profiles, so the scores come from each dataset's own page data (cached). */
async function choicesFor(chartType: string): Promise<Choice[]> {
  const list = await api.datasets();
  const scored = await Promise.all(list.map(async (dataset) => {
    const rec = await getDataset(dataset.id).then((d) => d.recommendations.find((r) => r.chartType === chartType), () => undefined);
    return { dataset, score: rec?.score ?? 0, reason: rec?.reason ?? '' };
  }));
  return scored.sort((a, b) => b.score - a.score);
}

function DatasetPicker({ spec, onClose }: { spec: ChartSpec; onClose: () => void }) {
  const nav = useNavigate();
  const toast = useToast();
  const { data, error, reload } = useAsync(() => choicesFor(spec.id), spec.id);
  const [creating, setCreating] = useState<string | null>(null);
  const create = async (d: DatasetSummary) => {
    setCreating(d.id);
    try { nav(`/v/${(await api.createViz({ datasetId: d.id, chartType: spec.id })).id}`); } catch (e) { toast.error(errorMessage(e)); setCreating(null); }
  };
  return (
    <Modal title={`${spec.name}: choose a dataset`} onClose={onClose}>
      <div className="modal-content">
        {error ? <LoadError message={error} retry={reload} /> : !data ? <Spinner label="Checking your datasets" /> : data.length ? (
          <ul className="data-list">
            {data.map(({ dataset: d, score, reason }) => (
              <li key={d.id}>
                <button type="button" disabled={score <= 0 || creating !== null} onClick={() => create(d)}>
                  <span className="data-main"><strong>{d.name}</strong><span className="muted">{creating === d.id ? 'Creating…' : reason || d.description}</span></span>
                  <span className="muted data-size">{count(d.rowCount, 'row')}{d.shared ? '' : ' · yours'}</span>
                  <FitBadge score={score} />
                </button>
              </li>
            ))}
          </ul>
        ) : <Empty>There are no datasets yet. Upload one from Home.</Empty>}
      </div>
    </Modal>
  );
}

export default function GalleryPage() {
  useTitle('Chart types');
  const [picked, setPicked] = useState<ChartSpec | null>(null);
  const families = [...new Set(CHART_SPECS.map((s) => s.family))];
  return (
    <div className="page">
      <h1>Chart types</h1>
      <p className="muted">Pick one, then choose a dataset for it.</p>
      {families.map((family) => (
        <section key={family} aria-labelledby={`f-${family}`}>
          <h2 id={`f-${family}`}>{FAMILY_LABEL[family] ?? family}</h2>
          <ul className="card-grid">
            {CHART_SPECS.filter((s) => s.family === family).map((s) => (
              <li key={s.id}>
                <button type="button" className="card type-card" onClick={() => setPicked(s)}>
                  <ChartGlyph id={s.id} />
                  <strong>{s.name}</strong>
                  <span className="muted">{s.summary}</span>
                  <span className="needs">
                    {s.roles.map((r) => (
                      <span key={r.role}><b>{r.label}</b> {typesText(r.accepts)}{r.required ? '' : ' (optional)'}</span>
                    ))}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {picked && <DatasetPicker spec={picked} onClose={() => setPicked(null)} />}
    </div>
  );
}
