import type { ChartSpec } from 'vizkit';

const Bullets = ({ title, items }: { title: string; items: string[] }) => items.length ? <><h3>{title}</h3><ul>{items.map((t) => <li key={t}>{t}</li>)}</ul></> : null;

/** A chart type's guide, for the editor's help panel and the chart type's own page. Style it with `.guide`. */
export function GuideSections({ spec }: { spec: ChartSpec }) {
  const g = spec.guide;
  return (
    <>
      <Bullets title="Reading it" items={g.howToRead} />
      <Bullets title="Good for" items={g.goodFor} />
      <Bullets title="Not good for" items={g.notGoodFor} />
      {g.recipes.length > 0 && <><h3>How to</h3><dl>{g.recipes.map((r) => <div key={r.goal}><dt>{r.goal}</dt><dd>{r.how}</dd></div>)}</dl></>}
      <Bullets title="On the chart" items={g.interactions} />
    </>
  );
}
