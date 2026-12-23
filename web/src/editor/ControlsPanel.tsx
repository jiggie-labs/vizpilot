import { useState } from 'react';
import type { Dataset, Row, VizAction } from '../../../shared/api';
import type { Aggregate, ChartSpec, OptionSpec, RoleSpec, VizState } from '../../../vizkit/src/index';
import { AGGREGATE_LABEL, TYPE_LABEL, filterText } from '../lib/format';
import { CommitInput } from '../ui/bits';
import { AddFilter } from './AddFilter';

type Dispatch = (...actions: VizAction[]) => void;
interface Props { spec: ChartSpec; state: VizState; dataset: Dataset; rows: Row[] | null; dispatch: Dispatch }

function RolePicker({ role, state, dataset, dispatch }: { role: RoleSpec; state: VizState; dataset: Dataset; dispatch: Dispatch }) {
  if (role.role === 'levels') return <Levels role={role} state={state} dataset={dataset} dispatch={dispatch} />;
  const key = role.role;
  const value = state.encoding[key] ?? '';
  const columns = dataset.profile.columns.filter((c) => role.accepts.includes(c.type) || c.name === value);
  return (
    <label className="field">
      <span>{role.label}</span>
      <select value={value} onChange={(e) => dispatch({ type: 'set_encoding', role: key, column: e.target.value || null })}>
        {(!role.required || !value) && <option value="" disabled={role.required}>{role.required ? 'Choose a column' : key === 'y' ? 'None (count the rows)' : 'None'}</option>}
        {columns.map((c) => <option key={c.name} value={c.name}>{c.name} ({TYPE_LABEL[c.type]})</option>)}
      </select>
      <small>{role.description}</small>
    </label>
  );
}

function Levels({ role, state, dataset, dispatch }: { role: RoleSpec; state: VizState; dataset: Dataset; dispatch: Dispatch }) {
  const levels = state.encoding.levels ?? [];
  const free = dataset.profile.columns.filter((c) => role.accepts.includes(c.type) && !levels.includes(c.name));
  return (
    <fieldset className="field">
      <legend>{role.label}</legend>
      <ol className="levels">
        {levels.map((name, i) => (
          <li key={name}>
            <span className="level-name" title={name}>{name}</span>
            <button type="button" className="btn-icon" aria-label={`Move ${name} up`} disabled={i === 0} onClick={() => dispatch({ type: 'move_level', column: name, index: i - 1 })}>↑</button>
            <button type="button" className="btn-icon" aria-label={`Move ${name} down`} disabled={i === levels.length - 1} onClick={() => dispatch({ type: 'move_level', column: name, index: i + 1 })}>↓</button>
            <button type="button" className="btn-icon" aria-label={`Remove ${name}`} disabled={levels.length === 1 && role.required} onClick={() => dispatch({ type: 'remove_level', column: name })}>×</button>
          </li>
        ))}
      </ol>
      {free.length > 0 && (
        <select aria-label="Add a level" value="" onChange={(e) => e.target.value && dispatch({ type: 'add_level', column: e.target.value })}>
          <option value="">Add a level…</option>
          {free.map((c) => <option key={c.name} value={c.name}>{c.name} ({c.distinct} values)</option>)}
        </select>
      )}
      <small>{role.description}</small>
    </fieldset>
  );
}

function OptionControl({ option, value, dispatch }: { option: OptionSpec; value: string | number | boolean; dispatch: Dispatch }) {
  const set = (v: string | number | boolean) => dispatch({ type: 'set_option', key: option.key, value: v });
  if (option.kind === 'boolean') {
    return (
      <label className="check" title={option.description}>
        <input type="checkbox" checked={value === true} onChange={(e) => set(e.target.checked)} /> <span>{option.label}</span>
      </label>
    );
  }
  return (
    <label className="field">
      <span>{option.label}</span>
      {option.kind === 'select' ? (
        <select value={String(value)} onChange={(e) => set(e.target.value)}>
          {option.choices?.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
      ) : (
        <CommitInput
          type="number" min={option.min} max={option.max} value={String(value)}
          onCommit={(v) => { const n = Number(v); if (v && Number.isFinite(n)) set(Math.min(option.max ?? n, Math.max(option.min ?? n, n))); }}
        />
      )}
      <small>{option.description}</small>
    </label>
  );
}

const SORTS: [string, string][] = [
  ['value:desc', 'Largest first'], ['value:asc', 'Smallest first'], ['label:asc', 'By name, A to Z'], ['label:desc', 'By name, Z to A'], ['none:asc', 'As in the data'],
];

export function ControlsPanel({ spec, state, dataset, rows, dispatch }: Props) {
  const [adding, setAdding] = useState(false);
  const { supports } = spec;
  const hasRole = (r: string) => spec.roles.some((x) => x.role === r);
  const counts = !state.encoding.y;
  const sort = state.sort.by === 'none' ? 'none:asc' : `${state.sort.by}:${state.sort.order}`;
  const group = state.encoding.color ?? '';
  return (
    <div className="controls-body">
      <section aria-labelledby="c-cols">
        <h2 id="c-cols">Columns</h2>
        {spec.roles.map((r) => <RolePicker key={r.role} role={r} state={state} dataset={dataset} dispatch={dispatch} />)}
        {supports.groupBy && !hasRole('color') && !hasRole('levels') && (
          <label className="field">
            <span>Group by</span>
            <select value={group} onChange={(e) => dispatch({ type: 'group_by', column: e.target.value || null })}>
              <option value="">None</option>
              {dataset.profile.columns.filter((c) => c.type === 'category' || c.type === 'boolean' || c.name === group).map((c) => <option key={c.name} value={c.name}>{c.name} ({c.distinct} values)</option>)}
            </select>
            <small>Splits each mark by another column. The chart type may change to show the groups.</small>
          </label>
        )}
        {supports.aggregate && (
          <label className="field">
            <span>Combine rows by</span>
            <select value={counts ? 'count' : state.aggregate} disabled={counts} onChange={(e) => dispatch({ type: 'set_aggregate', aggregate: e.target.value as Aggregate })}>
              {(Object.keys(AGGREGATE_LABEL) as Aggregate[]).map((a) => <option key={a} value={a}>{AGGREGATE_LABEL[a]}</option>)}
            </select>
            {counts && <small>Choose a number column above to use a sum or an average.</small>}
          </label>
        )}
      </section>

      {(supports.sort || supports.limit) && (
        <section aria-labelledby="c-order">
          <h2 id="c-order">Order</h2>
          {supports.sort && (
            <label className="field">
              <span>Sort</span>
              <select value={sort} onChange={(e) => { const [by, order] = e.target.value.split(':'); dispatch({ type: 'set_sort', by: by as 'value', order: order as 'asc' }); }}>
                {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
          )}
          {supports.limit && (
            <label className="field">
              <span>Show only the first</span>
              <CommitInput
                type="number" min={1} max={200} placeholder="All" value={state.limit === null ? '' : String(state.limit)}
                onCommit={(v) => { const n = Math.floor(Number(v)); if (!v) dispatch({ type: 'set_limit', limit: null }); else if (n >= 1) dispatch({ type: 'set_limit', limit: n }); }}
              />
              <small>After sorting. Leave empty to show all.</small>
            </label>
          )}
        </section>
      )}

      <section aria-labelledby="c-filter">
        <h2 id="c-filter">Filters</h2>
        {state.filters.length > 0 && (
          <ul className="filters">
            {state.filters.map((f, i) => (
              <li key={`${f.column}-${i}`}>
                <span>{filterText(f)}</span>
                <button type="button" className="btn-icon" aria-label={`Remove the filter on ${f.column}`} onClick={() => dispatch({ type: 'remove_filter', column: f.column })}>×</button>
              </li>
            ))}
          </ul>
        )}
        {adding
          ? <AddFilter dataset={dataset} rows={rows} onCancel={() => setAdding(false)} onAdd={(filter) => { setAdding(false); dispatch({ type: 'add_filter', filter }); }} />
          : (
            <div className="row">
              <button type="button" className="btn" onClick={() => setAdding(true)}>Add a filter</button>
              {state.filters.length > 1 && <button type="button" className="btn btn-quiet" onClick={() => dispatch({ type: 'clear_filters' })}>Clear all</button>}
            </div>
          )}
      </section>

      {spec.options.length > 0 && (
        <section aria-labelledby="c-opts">
          <h2 id="c-opts">Options</h2>
          {spec.options.map((o) => <OptionControl key={o.key} option={o} value={state.options[o.key] ?? o.default} dispatch={dispatch} />)}
        </section>
      )}

      <div className="row">
        {state.collapsed.length > 0 && <button type="button" className="btn" onClick={() => dispatch({ type: 'expand_all' })}>Unfold all</button>}
        <button type="button" className="btn" onClick={() => dispatch({ type: 'reset' })}>Reset the chart</button>
      </div>

      <Guide spec={spec} />
    </div>
  );
}

const Bullets = ({ title, items }: { title: string; items: string[] }) => items.length ? <><h3>{title}</h3><ul>{items.map((t) => <li key={t}>{t}</li>)}</ul></> : null;

function Guide({ spec }: { spec: ChartSpec }) {
  const g = spec.guide;
  return (
    <details className="guide">
      <summary>How to read this chart</summary>
      <p>{spec.summary}</p>
      <Bullets title="Reading it" items={g.howToRead} />
      <Bullets title="Good for" items={g.goodFor} />
      <Bullets title="Not good for" items={g.notGoodFor} />
      {g.recipes.length > 0 && <><h3>How to</h3><dl>{g.recipes.map((r) => <div key={r.goal}><dt>{r.goal}</dt><dd>{r.how}</dd></div>)}</dl></>}
      <Bullets title="On the chart" items={g.interactions} />
    </details>
  );
}
