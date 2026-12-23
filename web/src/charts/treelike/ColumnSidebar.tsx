/** Every column of the dataset: the ones in the tree first, in order, then the rest to add. */
import type { ColumnProfile, HierarchyView } from '../../../../vizkit/src/types';
import type { Ctx } from '../context';
import { fmtExact, fmtShort, plural } from '../format';

/** Columns with more values than this make an unreadable level. They can still be added. */
const MANY = 60;

function Spark({ column, total }: { column: ColumnProfile; total: number }) {
  const { numeric: q, top } = column;
  if (q) {
    const x = (v: number) => (q.max > q.min ? ((v - q.min) / (q.max - q.min)) * 100 : 50);
    return (
      <div title={`Median ${fmtExact(q.median)}, middle half ${fmtExact(q.q1)} to ${fmtExact(q.q3)}`}>
        <div className="tl-range"><i style={{ left: `${x(q.q1)}%`, width: `${Math.max(1, x(q.q3) - x(q.q1))}%` }} /><b style={{ left: `${x(q.median)}%` }} /></div>
        <div className="tl-ends"><span>{fmtShort(q.min)}</span><span>median {fmtShort(q.median)}</span><span>{fmtShort(q.max)}</span></div>
      </div>
    );
  }
  if (!top?.length) return null;
  const max = top[0]!.count;
  return (
    <div>
      <div className="tl-spark" role="img" aria-label={top.map((t) => `${t.value} ${t.count}`).join(', ')}>
        {top.map((t) => <span key={t.value} title={`${t.value}: ${plural(t.count, 'row')} (${Math.round((t.count / Math.max(1, total)) * 100)}%)`}><i style={{ height: `${Math.max(6, (t.count / max) * 100)}%` }} /></span>)}
      </div>
      <div className="tl-ends"><span>{top[0]!.value}</span><span>{fmtShort(max)}</span></div>
    </div>
  );
}

export function ColumnSidebar({ ctx, onClose }: { ctx: Ctx<HierarchyView>; onClose?: () => void }) {
  const { profile, view, interactive, act } = ctx;
  const used = view.levels.map((l) => l.column);
  const inTree = used.flatMap((name) => profile.columns.find((c) => c.name === name) ?? []);
  const rest = profile.columns.filter((c) => !used.includes(c.name));
  const card = (c: ColumnProfile, i: number | null) => {
    const usable = c.type !== 'date';
    return (
      <li key={c.name} className="tl-col">
        <div className="tl-col-top">
          {i !== null && <span className="tl-col-n">{i + 1}</span>}
          <span className="tl-col-name" title={c.name}>{c.name}</span>
          {interactive && i !== null && (
            <span className="tl-col-tools">
              <button type="button" disabled={i === 0} aria-label={`Move ${c.name} up`} title="Move up" onClick={() => act({ type: 'move_level', column: c.name, index: i - 1 })}>↑</button>
              <button type="button" disabled={i === used.length - 1} aria-label={`Move ${c.name} down`} title="Move down" onClick={() => act({ type: 'move_level', column: c.name, index: i + 1 })}>↓</button>
              <button type="button" disabled={used.length === 1} aria-label={`Remove ${c.name} from the tree`} title="Remove from the tree" onClick={() => act({ type: 'remove_level', column: c.name })}>×</button>
            </span>
          )}
        </div>
        <div className="tl-col-meta">{c.type} · {plural(c.distinct, 'value')}{c.missing > 0 ? ` · ${fmtShort(c.missing)} blank` : ''}</div>
        <Spark column={c} total={profile.rowCount} />
        {interactive && i === null && usable && (
          <button type="button" className="viz-btn tl-add" title={c.distinct > MANY ? 'Has many values. Set a limit to keep the tree readable.' : undefined} onClick={() => act({ type: 'add_level', column: c.name })}>
            Add to tree{c.distinct > MANY ? ' (many values)' : ''}
          </button>
        )}
      </li>
    );
  };
  return (
    <aside className="tl-cols" aria-label="Columns">
      <div className="tl-cols-head"><h3>In the tree</h3>{onClose && <button type="button" className="viz-btn" onClick={onClose}>Close</button>}</div>
      <ol>{inTree.map((c, i) => card(c, i))}</ol>
      {rest.length > 0 && <><h3>Other columns</h3><ul>{rest.map((c) => card(c, null))}</ul></>}
    </aside>
  );
}
