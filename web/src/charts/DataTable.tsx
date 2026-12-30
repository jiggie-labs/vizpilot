/** The same numbers as the chart, as a table. Column headers sort like axis titles do. */
import { gapText, type SequenceNode, type TreeNode } from 'vizkit';
import { heatLabels, sortAction, sortMark, type Ctx } from './context';
import { fmtExact, fmtPercent, xFormatter } from './format';

const MAX = 500;
interface Col { name: string; num?: boolean; sort?: 'value' | 'label' }

function tableOf(ctx: Ctx): { cols: Col[]; rows: string[][] } {
  const { view, state } = ctx;
  const l = view.labels;
  switch (view.kind) {
    case 'series': {
      const f = xFormatter(view.x, view.xType);
      const grouped = view.groups.length > 1 || !!view.groups[0];
      const heat = state.chartType === 'heatmap';
      return {
        cols: [{ name: l.x ?? state.encoding.x ?? 'Value', sort: 'label' }, ...(grouped ? [{ name: (heat ? heatLabels(ctx).rows : l.color) ?? 'Group' }] : []), { name: (heat ? heatLabels(ctx).measure : l.y) ?? 'Value', num: true, sort: 'value' }, { name: 'Rows', num: true }],
        rows: view.points.map((p) => [f(p.x), ...(grouped ? [p.group] : []), fmtExact(p.value), fmtExact(p.rows)]),
      };
    }
    case 'bins': return {
      cols: [{ name: `${l.x ?? 'Value'} from` , num: true }, { name: 'to', num: true }, ...(view.groups.length > 1 ? [{ name: l.color ?? 'Group' }] : []), { name: l.y ?? 'Rows', num: true }],
      rows: view.bins.map((b) => [fmtExact(b.x0), fmtExact(b.x1), ...(view.groups.length > 1 ? [b.group] : []), fmtExact(b.count)]),
    };
    case 'boxes': return {
      cols: [{ name: l.x ?? 'Group' }, ...['Min', 'Q1', 'Median', 'Q3', 'Max', 'Mean', 'Rows'].map((name) => ({ name, num: true }))],
      rows: view.boxes.map((b) => [b.group || 'All', ...[b.min, b.q1, b.median, b.q3, b.max, b.mean, b.rows].map(fmtExact)]),
    };
    case 'points': {
      const strip = state.chartType === 'strip';
      const sized = view.points.some((p) => p.size !== null);
      return {
        cols: [{ name: 'Label' }, { name: strip ? l.x ?? 'Group' : l.color ?? 'Group' }, ...(strip ? [] : [{ name: l.x ?? 'x', num: true }]), { name: l.y ?? 'y', num: true }, ...(sized ? [{ name: l.size ?? 'Size', num: true }] : [])],
        rows: view.points.map((p) => [p.label, p.group, ...(strip ? [] : [fmtExact(p.x)]), fmtExact(p.y), ...(sized ? [p.size === null ? '' : fmtExact(p.size)] : [])]),
      };
    }
    case 'sequences': {
      const rows: string[][] = [];
      const walk = (n: SequenceNode, path: string[]) => {
        for (const c of n.children) {
          if (rows.length > MAX) return;
          const here = [...path, c.event];
          rows.push([here.join(' → '), fmtExact(c.cases), fmtPercent(c.cases / view.root.cases), c.gap === null ? '' : gapText(c.gap, view.clock), fmtExact(c.ends), fmtExact(c.more)]);
          walk(c, here);
        }
      };
      walk(view.root, []);
      if (view.root.more) rows.push(['Other first events', fmtExact(view.root.more), fmtPercent(view.root.more / view.root.cases), '', '', fmtExact(view.root.more)]);
      return { cols: [{ name: 'Path' }, ...['Cases', 'Share of all', `Time since previous (${view.typical})`, 'End here', 'Go on, not drawn'].map((name) => ({ name, num: true }))], rows };
    }
    case 'hierarchy': {
      const rows: string[][] = [];
      const walk = (n: TreeNode) => {
        if (rows.length > MAX) return;
        rows.push([n.path || 'All', n.level ?? '', fmtExact(n.value), fmtExact(n.rows), fmtPercent(n.share), fmtPercent(n.shareOfParent)]);
        n.children.forEach(walk);
      };
      walk(view.root);
      return { cols: [{ name: 'Path' }, { name: 'Column' }, { name: view.measure, num: true }, { name: 'Rows', num: true }, { name: 'Share of all', num: true }, { name: 'Share of parent', num: true }], rows };
    }
    default: return { cols: [], rows: [] };
  }
}

export function DataTable({ ctx, canSort }: { ctx: Ctx; canSort: boolean }) {
  const { cols, rows } = tableOf(ctx);
  return (
    <>
      <table className="viz-table">
        <thead><tr>{cols.map((c, i) => (
          <th key={i} className={c.num ? 'num' : ''}>
            {canSort && c.sort ? <button type="button" title={`Sort by ${c.name}`} onClick={() => ctx.act(sortAction(ctx.state, c.sort!))}>{c.name}{sortMark(ctx.state, c.sort)}</button> : c.name}
          </th>
        ))}</tr></thead>
        <tbody>{rows.slice(0, MAX).map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j} className={cols[j]?.num ? 'num' : ''}>{v}</td>)}</tr>)}</tbody>
      </table>
      {rows.length > MAX && <p className="viz-subtitle" style={{ padding: 10 }}>First {MAX} rows shown.</p>}
    </>
  );
}
