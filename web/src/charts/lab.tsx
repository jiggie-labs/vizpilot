/**
 * Every chart type at normal size and as a thumbnail, without the rest of the app. Run `npx vite --port 5199` and open
 * /chart-lab.html. `?only=treelike` shows one, `?h=640` sets the height, `?real` draws vizkit's own views, where every
 * action works. Actions are listed at the bottom right.
 */
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { VizAction } from 'vizkit';
import { Chart } from './Chart';
import { applyAction, CHART_SPECS, computeView, defaultState, getChartSpec, profileDataset } from 'vizkit';
import { EVENT_ROWS, FIXTURES, PROFILE, ROWS, treeView, type Fixture } from './fixtures';

const params = new URLSearchParams(location.search);
const only = params.get('only');
const height = Number(params.get('h')) || 0;

const css = `
body { margin: 0; background: var(--viz-surface-2); color: var(--viz-text); font: 14px system-ui, sans-serif; }
main { padding: 12px; display: grid; gap: 14px; }
.card { background: var(--viz-surface); border: 1px solid var(--viz-border); border-radius: 12px; padding: 14px; min-width: 0; }
.card > header { font-size: 12px; color: var(--viz-muted); margin-bottom: 8px; }
.two { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 520px), 1fr)); gap: 14px; }
.two > .wide { grid-column: 1 / -1; }
.thumbs { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 10px; }
.thumbs figure { margin: 0; } .thumbs figure > div { height: 96px; } .thumbs figcaption { font-size: 12px; color: var(--viz-muted); padding-top: 4px; }
#log { position: fixed; right: 8px; bottom: 8px; max-width: 340px; font: 11px ui-monospace, monospace; background: var(--viz-raised); border: 1px solid var(--viz-border); border-radius: 8px; padding: 6px 8px; z-index: 50; }
#log:empty { display: none; }
`;

/** The fixtures are about countries, but for the event sequences. */
const profileOf = (kind: string) => (kind === 'sequences' ? events : PROFILE);

function Card({ fixture, log }: { fixture: Fixture; log: (a: VizAction) => void }) {
  const [state, setState] = useState(fixture.state);
  const [view, setView] = useState(fixture.view);
  /** Enough of a reducer to try folding, sorting marks and levels on the fixtures. */
  const act = (a: VizAction) => {
    log(a);
    const next = structuredClone(state);
    if (a.type === 'set_sort') next.sort = { by: a.by, order: a.order ?? 'asc' };
    if (next.encoding.levels) {
      const levels = next.encoding.levels;
      if (a.type === 'toggle_node') next.collapsed = next.collapsed.includes(a.path) ? next.collapsed.filter((p) => p !== a.path) : [...next.collapsed, a.path];
      if (a.type === 'expand_all') next.collapsed = [];
      if (a.type === 'set_limit') next.limit = a.limit;
      if (a.type === 'add_level') levels.push(a.column);
      if (a.type === 'remove_level' || a.type === 'move_level') levels.splice(levels.indexOf(a.column), 1);
      if (a.type === 'move_level') levels.splice(a.index, 0, a.column);
      setView(treeView(levels as never, next.collapsed, next.limit));
    }
    setState(next);
  };
  const tree = state.chartType === 'treelike';
  return (
    <section className={`card${tree ? ' wide' : ''}`} id={fixture.id}>
      <header>{fixture.id}{fixture.note ? ` · ${fixture.note}` : ''}</header>
      <div style={{ height: height || (tree ? 620 : 380) }}><Chart view={view} state={state} profile={profileOf(view.kind)} onAction={act} /></div>
    </section>
  );
}

const world = profileDataset(ROWS);
const events = profileDataset(EVENT_ROWS);
/** A chart as the app draws it: vizkit's default state, and every click applied by vizkit. */
function RealCard({ id }: { id: string }) {
  const [rows, profile] = getChartSpec(id).view === 'sequences' ? [EVENT_ROWS, events] : [ROWS, world];
  const [state, setState] = useState(() => {
    const extra = params.get('actions');
    const start = defaultState(id, profile);
    return extra ? (JSON.parse(extra) as VizAction[]).reduce((s, a) => applyAction(s, a, profile).state, start) : start;
  });
  const [said, setSaid] = useState('');
  const act = (a: VizAction) => {
    try { const r = applyAction(state, a, profile); setState(r.state); setSaid(r.summary); } catch (e) { setSaid(`Refused: ${(e as Error).message}`); }
  };
  return (
    <section className={`card${id === 'treelike' ? ' wide' : ''}`} id={id}>
      <header>{id} · {said || 'click something'}</header>
      <div style={{ height: height || (id === 'treelike' ? 620 : 380) }}><Chart view={computeView(state, rows, profile)} state={state} profile={profile} onAction={act} /></div>
    </section>
  );
}

function Lab() {
  const [actions, setActions] = useState<string[]>([]);
  const shown = FIXTURES.filter((f) => !only || only.split(',').includes(f.id));
  if (params.has('real')) {
    return <main><style>{css}</style><div className="two">{CHART_SPECS.filter((s) => !only || only.split(',').includes(s.id)).map((s) => <RealCard key={s.id} id={s.id} />)}</div></main>;
  }
  return (
    <main>
      <style>{css}</style>
      {!params.has('nothumbs') && (
        <div className="thumbs">
          {shown.map((f) => <figure key={f.id} className="card"><div><Chart view={f.view} state={f.state} profile={profileOf(f.view.kind)} thumbnail /></div><figcaption>{f.id}</figcaption></figure>)}
        </div>
      )}
      <div className="two">{shown.map((f) => <Card key={f.id} fixture={f} log={(a) => setActions((l) => [JSON.stringify(a), ...l].slice(0, 4))} />)}</div>
      <div id="log">{actions.map((a, i) => <div key={i}>{a}</div>)}</div>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<Lab />);
