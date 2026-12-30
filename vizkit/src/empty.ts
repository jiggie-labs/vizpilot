/** Why a chart has nothing on it, worked out from the data and the settings. Private: computeView puts the answer in its EmptyView. */
import { measureText, validateState } from './actions';
import { getChartDef } from './charts';
import type { ChartDef } from './charts/shared';
import { filterRows, filterText } from './filters';
import { cellText, fmt, plural } from './stats';
import type { Cell, ChartView, DatasetProfile, Row, TreeNode, VizState } from './types';

export const NO_REASON = 'Nothing is drawn, and no reason for that was found in your data or your settings, so it looks like a bug. Undo the last change, and please report it.';

const anyArea = (node: TreeNode): boolean => (node.children.length ? node.children.some(anyArea) : node.value > 0) || (node.hiddenChildren > 0 && node.value > 0);

/** True when a renderer would leave the plot without a single mark that can be seen. */
export function isBlank(state: VizState, view: ChartView): boolean {
  if (view.kind === 'empty') return true;
  const def = getChartDef(state.chartType);
  switch (view.kind) {
    case 'series': {
      if (!view.points.length) return true;
      const zeros = view.points.every((p) => p.value === 0);
      if (def.bars) return zeros;
      // Stacked bands have no dots, so one place along the axis has no width.
      return !!def.bands && view.groups.length > 1 && (zeros || view.x.length < 2);
    }
    case 'points': return !view.points.some((p) => def.lanes || ((state.options.logX !== true || p.x > 0) && (state.options.logY !== true || p.y > 0)));
    case 'bins': return !view.bins.some((b) => b.count > 0);
    case 'boxes': return !view.boxes.length;
    case 'sequences': return !view.root.cases;
    case 'hierarchy': return !!def.areas && !anyArea(view.root);
  }
}

const quoted = (s: string) => `"${s}"`;

/** "Year runs from 1952 to 2007.", to help put a filter right. */
function range(column: string, profile: DatasetProfile): string {
  const c = profile.columns.find((p) => p.name === column);
  if (c?.numeric) return ` ${column} runs from ${c.numeric.min} to ${c.numeric.max}.`;
  if (c?.dateRange) return ` ${column} runs from ${c.dateRange.min.slice(0, 10)} to ${c.dateRange.max.slice(0, 10)}.`;
  return '';
}

/** Which filter leaves nothing. */
function filtersReason(state: VizState, rows: Row[], profile: DatasetProfile): string {
  // One filter at a time on what the ones before it left, so that the rows are gone through once, not once for each filter.
  let remaining = rows;
  let at = 0;
  for (; at < state.filters.length - 1; at++) {
    const next = filterRows(remaining, [state.filters[at]!], profile);
    if (!next.length) break;
    remaining = next;
  }
  const culprit = state.filters[at]!;
  const name = quoted(filterText(culprit));
  if (!filterRows(rows, [culprit], profile).length) {
    return `No rows match the filter ${name}: not one of the ${plural(rows.length, 'row')} in the dataset does.${range(culprit.column, profile)} Remove or change that filter.`;
  }
  const before = state.filters.slice(0, at);
  const left = remaining.length;
  return `No rows match the filters together. ${plural(left, 'row')} ${left === 1 ? 'matches' : 'match'} ${quoted(before.map(filterText).join('; '))}, and adding ${name} removes ${left === 1 ? 'it' : 'all of them'}. Remove or loosen one of these.`;
}

/** The columns the chart reads, and whether it needs numbers from them. */
function needed(state: VizState, { spec, lanes }: ChartDef): { column: string; number: boolean }[] {
  const { x, y, size } = state.encoding;
  const measured = y && state.aggregate !== 'count' ? [{ column: y, number: state.aggregate !== 'distinct' }] : [];
  const numbers = (...columns: (string | undefined)[]) => columns.flatMap((column) => (column ? [{ column, number: true }] : []));
  switch (spec.view) {
    case 'bins': return numbers(x);
    case 'boxes': return numbers(y);
    case 'points': return numbers(y, lanes ? undefined : x, lanes ? undefined : size);
    case 'hierarchy': return measured;
    case 'sequences': return [state.encoding.case, state.encoding.event, state.encoding.time].flatMap((column) => (column ? [{ column, number: false }] : []));
    default: return [...(x ? [{ column: x, number: false }] : []), ...measured];
  }
}

/** Why a blank chart is blank. Every answer says what is wrong and what would put it right. */
export function blankReason(state: VizState, view: ChartView, rows: Row[], profile: DatasetProfile): string {
  const def = getChartDef(state.chartType);
  const { spec } = def;
  const problem = validateState(state, profile);
  if (problem) return problem;
  const missing = spec.roles.filter((r) => r.required && !(r.role === 'levels' ? state.encoding.levels?.length : state.encoding[r.role]));
  if (missing.length) return `Pick a column for ${missing.map((r) => r.label).join(' and ')} to draw this chart. ${missing[0]!.description}`;
  if (!rows.length) return 'This dataset has no rows.';
  const kept = filterRows(rows, state.filters, profile);
  if (!kept.length) return filtersReason(state, rows, profile);

  const filtered = state.filters.length ? ` that pass the filters (${state.filters.map(filterText).join('; ')})` : '';
  const has = (row: Row, { column, number }: { column: string; number: boolean }) => (number ? typeof row[column] === 'number' : (row[column] ?? null) !== null);
  const columns = needed(state, def);
  for (const c of columns) {
    if (kept.some((r) => has(r, c))) continue;
    const what = c.number ? 'number' : 'value';
    if (!rows.some((r) => has(r, c))) return `No rows have a ${what} in ${c.column}: it has none anywhere in this dataset. Pick another column.`;
    return `No rows have a ${what} in ${c.column} among the ${plural(kept.length, 'row')}${filtered}. Remove a filter or pick another column.`;
  }
  const { x, y } = state.encoding;
  if ((spec.view === 'points' || spec.view === 'sequences') && !kept.some((r) => columns.every((c) => has(r, c)))) {
    return `No rows have ${columns.map((c) => c.column).join(' and ')} filled in together, so there is no ${spec.view === 'points' ? 'point' : 'event'} to place. Pick other columns${state.filters.length ? ' or remove a filter' : ''}.`;
  }

  const measured = y && state.aggregate !== 'count' && state.aggregate !== 'distinct' ? kept.flatMap((r) => (typeof r[y] === 'number' ? [r[y] as number] : [])) : [];
  if (def.areas && measured.length && measured.every((v) => v < 0)) {
    return `Every ${y} here is below zero, and a ${spec.name.toLowerCase()} can't draw a negative area. Pick another column, or use a bar chart.`;
  }
  if (def.slices && view.kind === 'empty' && measured.length) {
    return `The ${measureText(state)} is zero or below for every ${x}, and a ${spec.name.toLowerCase()} can't draw that. Pick another column, or use a bar chart.`;
  }
  const allZero = (view.kind === 'series' && view.points.length > 0 && view.points.every((p) => p.value === 0))
    || (view.kind === 'hierarchy' && view.root.value === 0);
  if (allZero) {
    return `The ${measureText(state)} is 0 everywhere${filtered ? ` in the rows${filtered}` : ''}, so there is nothing with any size to draw. Pick another column${state.filters.length ? ' or remove a filter' : ''}.`;
  }
  if (def.bands && view.kind === 'series' && view.x.length === 1) {
    return `Only one value of ${x} is left (${cellText(view.x[0] as Cell)})${filtered ? ` in the rows${filtered}` : ''}, and stacked areas need at least two to have any width. ${state.filters.length ? 'Remove a filter, or use' : 'Use'} a stacked bar chart.`;
  }
  if (view.kind === 'points') {
    const off = (['X', 'Y'] as const).filter((axis) => state.options[`log${axis}`] === true && !view.points.some((p) => p[axis.toLowerCase() as 'x' | 'y'] > 0));
    if (off.length) {
      const column = off[0] === 'X' ? x : y;
      return `The ${off[0] === 'X' ? 'horizontal' : 'vertical'} axis uses a log scale, which has no place for zero or below, and every ${column} here is ${fmt(0)} or below. Turn the log scale off.`;
    }
    if (state.options.logX === true || state.options.logY === true) {
      return 'No point is above zero on both axes, and a log scale has no place for zero or below. Turn the log scale off.';
    }
  }
  return NO_REASON;
}
