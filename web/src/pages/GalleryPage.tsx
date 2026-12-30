import { startTransition, useOptimistic, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { CHART_SPECS, type ChartSpec } from 'vizkit';
import { FAMILY_LABEL, ORIGIN_GROUP, originText, typesText } from '../lib/format';
import { useTitle } from '../lib/hooks';
import { ChartGlyph } from '../ui/ChartGlyph';
import { DatasetPicker } from '../ui/DatasetPicker';

const GROUPINGS = [['family', 'Family'], ['origin', 'Origin'], ['none', 'None (by name)']] as const;
type Grouping = (typeof GROUPINGS)[number][0];
interface Group { key: string; title: string | null; specs: ChartSpec[] }

function grouped(by: Grouping): Group[] {
  if (by === 'none') return [{ key: 'all', title: null, specs: [...CHART_SPECS].sort((a, b) => a.name.localeCompare(b.name)) }];
  const [keys, titles, keyOf]: [string[], Record<string, string>, (s: ChartSpec) => string] = by === 'family'
    ? [[...new Set(CHART_SPECS.map((s) => s.family))], FAMILY_LABEL, (s) => s.family]
    : [Object.keys(ORIGIN_GROUP), ORIGIN_GROUP, (s) => s.origin.kind];
  return keys.map((key) => ({ key, title: titles[key] ?? key, specs: CHART_SPECS.filter((s) => keyOf(s) === key) })).filter((g) => g.specs.length);
}

export default function GalleryPage() {
  useTitle('Chart types');
  const [picked, setPicked] = useState<ChartSpec | null>(null);
  const [params, setParams] = useSearchParams();
  const { search } = useLocation();
  const by: Grouping = GROUPINGS.find(([id]) => id === params.get('group'))?.[0] ?? 'family';
  // The router changes the address in a transition, and until it lands the clicked radio would be unchecked again.
  const [checked, setChecked] = useOptimistic(by);
  const groupBy = (id: Grouping) => startTransition(() => { setChecked(id); setParams(id === 'family' ? {} : { group: id }, { replace: true }); });
  const card = (s: ChartSpec) => (
    <li key={s.id}>
      {/* The name's link covers the card, and the button sits above it. */}
      <div className="card viz-card type-card">
        <ChartGlyph id={s.id} />
        <strong><Link className="card-link" to={`/charts/${s.id}`} state={{ gallery: search }}>{s.name}</Link></strong>
        <span className="muted">{s.summary}</span>
        <span className="type-origin">{originText(s.origin)}</span>
        <span className="needs">
          {s.roles.map((r) => (
            <span key={r.role}><b>{r.label}</b> {typesText(r.accepts)}{r.required ? '' : ' (optional)'}</span>
          ))}
        </span>
        <span className="card-foot">
          <button type="button" className="btn" aria-label={`Choose a dataset for ${s.name}`} onClick={() => setPicked(s)}>Choose a dataset</button>
        </span>
      </div>
    </li>
  );
  return (
    <div className="page">
      <h1>Chart types</h1>
      <p className="muted">Open one to read about it, or choose a dataset for it.</p>
      <fieldset className="field group-by">
        <legend>Group by</legend>
        <div>
          {GROUPINGS.map(([id, label]) => (
            <label key={id}>
              <input type="radio" name="group" checked={checked === id} onChange={() => groupBy(id)} />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      {grouped(by).map(({ key, title, specs }) => (
        <section key={key} aria-labelledby={title ? `g-${key}` : undefined} aria-label={title ? undefined : 'All chart types'}>
          {title && <h2 id={`g-${key}`}>{title}</h2>}
          <ul className="card-grid">{specs.map(card)}</ul>
        </section>
      ))}
      {picked && <DatasetPicker spec={picked} onClose={() => setPicked(null)} />}
    </div>
  );
}
