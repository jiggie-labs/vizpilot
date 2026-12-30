import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { DatasetSummary } from '../../../shared/api';
import type { ChartSpec } from 'vizkit';
import { api, errorMessage } from '../lib/api';
import { getDataset } from '../lib/cache';
import { count } from '../lib/format';
import { useAsync } from '../lib/hooks';
import { Empty, FitBadge, LoadError, Spinner } from './bits';
import { Modal } from './Modal';
import { useToast } from './Toasts';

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

export function DatasetPicker({ spec, onClose }: { spec: ChartSpec; onClose: () => void }) {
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
