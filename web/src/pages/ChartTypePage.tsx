import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { CHART_SPECS, type ChartSpec } from 'vizkit';
import { FAMILY_LABEL, ORIGIN_LABEL, typesText } from '../lib/format';
import { useTitle } from '../lib/hooks';
import { ChartGlyph } from '../ui/ChartGlyph';
import { DatasetPicker } from '../ui/DatasetPicker';
import { GuideSections } from '../ui/GuideSections';
import { NotFound } from '../ui/NotFound';

function About({ spec }: { spec: ChartSpec }) {
  useTitle(spec.name);
  const [picking, setPicking] = useState(false);
  // Back to the list as it was grouped.
  const gallery = (useLocation().state as { gallery?: string } | null)?.gallery ?? '';
  const { origin, adds } = spec;
  return (
    <div className="page chart-type">
      <p><Link to={`/charts${gallery}`}>All chart types</Link></p>
      <div className="chart-type-head">
        <ChartGlyph id={spec.id} />
        <div>
          <h1>{spec.name}</h1>
          <p className="muted">{FAMILY_LABEL[spec.family] ?? spec.family}</p>
        </div>
      </div>
      <p>{spec.summary}</p>
      <p><button type="button" className="btn btn-primary" onClick={() => setPicking(true)}>Choose a dataset</button></p>
      <section aria-labelledby="origin">
        <h2 id="origin">Origin: {ORIGIN_LABEL[origin.kind].toLowerCase()}</h2>
        <p>{origin.text}</p>
        {origin.credits && (
          <ul>{origin.credits.map((c) => <li key={c.url}><a href={c.url} target="_blank" rel="noreferrer">{c.name}</a></li>)}</ul>
        )}
      </section>
      {adds && (
        <section aria-labelledby="adds">
          <h2 id="adds">What this version adds</h2>
          <ul className="bulleted">{adds.map((a) => <li key={a}>{a}</li>)}</ul>
        </section>
      )}
      <section aria-labelledby="columns">
        <h2 id="columns">Columns it needs</h2>
        <dl>
          {spec.roles.map((r) => (
            <div key={r.role}>
              <dt>{r.label}: {typesText(r.accepts)}{r.required ? '' : ' (optional)'}</dt>
              <dd className="muted">{r.description}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section aria-labelledby="using" className="guide">
        <h2 id="using">How to use it</h2>
        <GuideSections spec={spec} />
      </section>
      {picking && <DatasetPicker spec={spec} onClose={() => setPicking(false)} />}
    </div>
  );
}

export default function ChartTypePage() {
  const { id } = useParams();
  const spec = CHART_SPECS.find((s) => s.id === id);
  return spec ? <About key={spec.id} spec={spec} /> : <NotFound />;
}
