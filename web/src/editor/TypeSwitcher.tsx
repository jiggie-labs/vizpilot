import type { Recommendation } from '../../../shared/api';
import { CHART_SPECS, type ChartSpec } from '../../../vizkit/src/index';
import { FitBadge } from '../ui/bits';
import { ChartGlyph } from '../ui/ChartGlyph';
import { Popover } from '../ui/Popover';

export function TypeSwitcher({ current, recommendations, onPick }: { current: ChartSpec; recommendations: Recommendation[]; onPick: (id: string) => void }) {
  const byId = new Map(recommendations.map((r) => [r.chartType, r]));
  const specs = [...CHART_SPECS].sort((a, b) => (byId.get(b.id)?.score ?? 0) - (byId.get(a.id)?.score ?? 0));
  return (
    <Popover className="type-switcher" label={`Chart type: ${current.name}`} button={<><ChartGlyph id={current.id} />{current.name}</>}>
      {(close) => (
        <ul className="type-list">
          {specs.map((s) => {
            const rec = byId.get(s.id);
            const score = rec?.score ?? 0;
            return (
              <li key={s.id}>
                <button
                  type="button" aria-current={s.id === current.id || undefined} disabled={score <= 0 && s.id !== current.id}
                  onClick={() => { close(); if (s.id !== current.id) onPick(s.id); }}
                >
                  <ChartGlyph id={s.id} />
                  <span><strong>{s.name}</strong><small>{rec?.reason ?? s.summary}</small></span>
                  <FitBadge score={score} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Popover>
  );
}
