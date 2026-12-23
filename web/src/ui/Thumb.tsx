import { useMemo } from 'react';
import type { DatasetProfile, Row, VizState } from '../../../shared/api';
import { computeView } from '../../../vizkit/src/index';
import { Chart } from '../charts/Chart';
import { getRows, getVizForThumb } from '../lib/cache';
import { useAsync, useSeen } from '../lib/hooks';
import { ChartGlyph } from './ChartGlyph';
import { ErrorBoundary } from './ErrorBoundary';

const MAX_THUMB_ROWS = 5000;

/** Every k-th row: a thumbnail has no numbers to read, and a page draws a dozen of them. */
function sample(rows: Row[]): Row[] {
  if (rows.length <= MAX_THUMB_ROWS) return rows;
  const k = Math.ceil(rows.length / MAX_THUMB_ROWS);
  return rows.filter((_, i) => i % k === 0);
}

function Drawn({ rows, state, profile }: { rows: Row[]; state: VizState; profile: DatasetProfile }) {
  const view = useMemo(() => computeView(state, sample(rows), profile), [rows, state, profile]);
  return <Chart view={view} state={state} profile={profile} thumbnail />;
}

const Placeholder = ({ chartType, loading }: { chartType: string; loading: boolean }) => (
  <div className={`thumb-placeholder ${loading ? 'pulse' : ''}`}><ChartGlyph id={chartType} /></div>
);

interface Source { datasetId: string; state: VizState; profile: DatasetProfile }

function Thumb({ chartType, sourceKey, load }: { chartType: string; sourceKey: string; load: () => Promise<Source> }) {
  const [ref, seen] = useSeen<HTMLDivElement>();
  const { data, error } = useAsync(
    async () => { if (!seen) return null; const s = await load(); return { ...s, rows: await getRows(s.datasetId) }; },
    `${sourceKey}:${seen}`,
  );
  // Decorative: the card's text says what it is, and its chart must not take focus or clicks.
  return (
    <div className="card-thumb" ref={ref} aria-hidden="true" inert>
      {data
        ? <ErrorBoundary fallback={<Placeholder chartType={chartType} loading={false} />}><Drawn {...data} /></ErrorBoundary>
        : <Placeholder chartType={chartType} loading={!error} />}
    </div>
  );
}

export const StateThumb = (p: Source) => (
  <Thumb chartType={p.state.chartType} sourceKey={`${p.datasetId}:${p.state.chartType}`} load={async () => p} />
);

/** The list of visualizations has no states, so each card loads its own when it scrolls into view. */
export const VizThumb = ({ id, updatedAt, chartType }: { id: string; updatedAt: string; chartType: string }) => (
  <Thumb
    chartType={chartType}
    sourceKey={`${id}@${updatedAt}`}
    load={async () => { const v = await getVizForThumb(id, updatedAt); return { datasetId: v.datasetId, state: v.state, profile: v.dataset.profile }; }}
  />
);
