import { useMemo, useState, type FormEvent } from 'react';
import type { Dataset, Row } from '../../../shared/api';
import type { Cell, ColumnProfile, Filter, FilterOp } from '../../../vizkit/src/index';
import { OP_LABEL, TYPE_LABEL, cell, opsFor } from '../lib/format';

const MAX_SHOWN = 60;

/** A column's values with counts, most common first. The profile only keeps the top 10, so use the rows when they are here. */
function valuesOf(c: ColumnProfile, rows: Row[] | null): { value: Cell; count: number }[] {
  if (!rows) return (c.top ?? []).map((t) => ({ value: c.type === 'boolean' ? t.value === 'true' : t.value, count: t.count }));
  const counts = new Map<Cell, number>();
  for (const r of rows) {
    const v = r[c.name] ?? null;
    if (v !== null) counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count);
}

export function AddFilter({ dataset, rows, onAdd, onCancel }: { dataset: Dataset; rows: Row[] | null; onAdd: (f: Filter) => void; onCancel: () => void }) {
  const columns = dataset.profile.columns;
  const [name, setName] = useState(columns.find((c) => c.type === 'category')?.name ?? columns[0]?.name ?? '');
  const column = columns.find((c) => c.name === name) ?? columns[0];
  const ops = opsFor(column?.type ?? 'text');
  const [op, setOp] = useState<FilterOp>(ops[0]!);
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [picked, setPicked] = useState<Cell[]>([]);
  const [search, setSearch] = useState('');
  const isList = op === 'in' || op === 'not_in';
  const values = useMemo(() => (column && isList ? valuesOf(column, rows) : []), [column, isList, rows]);
  const found = values.filter((v) => cell(v.value).toLowerCase().includes(search.trim().toLowerCase()));
  if (!column) return null;

  const parse = (s: string): Cell => (column.type === 'number' && op !== 'contains' ? Number(s) : s.trim());
  const filled = (s: string) => s.trim() !== '' && !(column.type === 'number' && Number.isNaN(Number(s)));
  const ready = isList ? picked.length > 0 : filled(a) && (op !== 'between' || filled(b));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    let value: Cell | Cell[] = isList ? picked : parse(a);
    if (op === 'between') value = [parse(a), parse(b)].sort((x, y) => (x! < y! ? -1 : x! > y! ? 1 : 0));
    onAdd({ column: column.name, op, value });
  };
  const pickColumn = (next: string) => {
    const c = columns.find((x) => x.name === next);
    setName(next); setOp(opsFor(c?.type ?? 'text')[0]!); setA(''); setB(''); setPicked([]); setSearch('');
  };
  const input = (label: string, value: string, set: (v: string) => void) => (
    <input aria-label={label} type={column.type === 'number' ? 'number' : column.type === 'date' ? 'date' : 'text'} step="any" value={value} onChange={(e) => set(e.target.value)} />
  );

  return (
    <form className="add-filter" onSubmit={submit}>
      <label className="field"><span>Column</span>
        <select autoFocus value={name} onChange={(e) => pickColumn(e.target.value)}>
          {columns.map((c) => <option key={c.name} value={c.name}>{c.name} ({TYPE_LABEL[c.type]})</option>)}
        </select>
      </label>
      <label className="field"><span>Condition</span>
        <select value={op} onChange={(e) => setOp(e.target.value as FilterOp)}>{ops.map((o) => <option key={o} value={o}>{OP_LABEL[o]}</option>)}</select>
      </label>
      {isList ? (
        <fieldset className="field">
          <legend>Values</legend>
          {values.length > 10 && <input type="search" aria-label="Find a value" placeholder="Find a value" value={search} onChange={(e) => setSearch(e.target.value)} />}
          <div className="value-list">
            {found.slice(0, MAX_SHOWN).map((v) => (
              <label key={cell(v.value)} className="check">
                <input type="checkbox" checked={picked.includes(v.value)} onChange={(e) => setPicked(e.target.checked ? [...picked, v.value] : picked.filter((x) => x !== v.value))} />
                <span>{cell(v.value)}</span><small>{v.count}</small>
              </label>
            ))}
            {!found.length && <small>No values match.</small>}
          </div>
          {found.length > MAX_SHOWN && <small>{found.length - MAX_SHOWN} more: use the search box.</small>}
        </fieldset>
      ) : (
        <div className="row">{input(op === 'between' ? 'From' : 'Value', a, setA)}{op === 'between' && <><span>and</span>{input('To', b, setB)}</>}</div>
      )}
      <div className="row">
        <button className="btn btn-primary" disabled={!ready}>Add filter</button>
        <button type="button" className="btn btn-quiet" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
