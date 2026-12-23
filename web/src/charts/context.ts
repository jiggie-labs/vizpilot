/** What every renderer gets, and the actions a click can send. */
import type { Cell, ChartView, DatasetProfile, Filter, VizAction, VizState } from '../../../vizkit/src/types';
import type { Palette } from './color';

export interface TipContent {
  title?: string;
  rows?: { color?: string; label: string; value: string }[];
  note?: string;
}
export interface MenuTarget { column: string; value: string; label: string }
type At = { clientX: number; clientY: number };

export interface OverlayApi {
  showTip(at: At, content: TipContent): void;
  hideTip(): void;
  openMenu(at: At, target: MenuTarget): void;
}

export interface Ctx<V extends ChartView = ChartView> {
  view: V;
  state: VizState;
  profile: DatasetProfile;
  thumbnail: boolean;
  /** False for a read-only chart: no menus, no sort clicks. */
  interactive: boolean;
  act(action: VizAction): void;
  overlay: OverlayApi;
  palette: Palette;
}
export interface Sized { width: number; height: number }

/** Chart values are text. Filters need the column's own type. */
export function toCell(profile: DatasetProfile, column: string, value: string): Cell {
  const type = profile.columns.find((c) => c.name === column)?.type;
  if (type === 'number' && value !== '' && Number.isFinite(Number(value))) return Number(value);
  if (type === 'boolean') return /^(true|yes)$/i.test(value) ? true : /^(false|no)$/i.test(value) ? false : value;
  return value;
}

/** The "Other" that vizkit makes from the smallest values, not a value the data itself calls "Other". */
export const isFolded = (profile: DatasetProfile, column: string | undefined, value: string): boolean =>
  /^Other( \(\d+ more\))?$/.test(value) && !profile.columns.find((c) => c.name === column)?.top?.some((t) => t.value === value);

/** Whether "Keep only this" makes sense: not for a folded group, nor for one step of a long axis that stands for many values. */
export function canFilter(profile: DatasetProfile, column: string | undefined, value: string): column is string {
  const c = profile.columns.find((p) => p.name === column);
  if (!c || value === '' || isFolded(profile, column, value)) return false;
  return !((c.type === 'date' || c.type === 'number') && c.distinct > 200);
}

/** Builds on the filter already on the column, so excluding two values one after the other excludes both. */
export function filterAction(state: VizState, profile: DatasetProfile, column: string, value: string, op: 'in' | 'not_in'): VizAction {
  const cell = toCell(profile, column, value);
  const old = state.filters.find((f) => f.column === column);
  let filter: Filter = { column, op, value: [cell] };
  if (op === 'not_in' && old && Array.isArray(old.value)) {
    if (old.op === 'not_in') filter = { column, op, value: [...old.value, cell] };
    else if (old.op === 'in' && old.value.length > 1) filter = { column, op: 'in', value: old.value.filter((v) => String(v) !== String(cell)) };
  }
  return { type: 'add_filter', filter };
}

/** Clicking an axis title or column header: sort by it, or flip the order if it is already the sort. */
export function sortAction(state: VizState, by: 'value' | 'label'): VizAction {
  const order = state.sort.by === by ? (state.sort.order === 'asc' ? 'desc' : 'asc') : by === 'value' ? 'desc' : 'asc';
  return { type: 'set_sort', by, order };
}
export const sortMark = (state: VizState, by: 'value' | 'label') =>
  state.sort.by === by ? (state.sort.order === 'asc' ? ' ↑' : ' ↓') : '';

/** Whether this chart's marks have an order the user can change. A time or number axis has its own. */
export function sortable(view: ChartView, state: VizState): boolean {
  if (view.kind === 'boxes' || state.chartType === 'strip') return true;
  if (view.kind !== 'series' || state.chartType === 'radar') return false;
  const trend = ['line', 'multi_line', 'area', 'stacked_area'].includes(state.chartType);
  return !(trend && (view.xType === 'date' || view.xType === 'number'));
}

/** A heatmap's rows are a column and its colour is the measure, so these titles do not follow the usual y and colour. */
export function heatLabels({ view, state }: Pick<Ctx, 'view' | 'state'>): { rows: string; measure: string } {
  const { y, color } = view.labels, column = state.encoding.color;
  return { rows: column ?? 'Rows', measure: (y === column ? color : y) ?? 'Value' };
}
