/**
 * vizkit: what a visualization is, as data. No DOM, no React, no network: it runs the same in the server, the browser and tests.
 *
 * The one idea: a chart is `(rows, VizState) -> ChartView`. People and agents both change the VizState, and only through
 * `VizAction`s. So whatever an agent does looks exactly like a person's clicks, and can be undone the same way.
 */

// ---------- Data ----------

export type Cell = string | number | boolean | null;
export type Row = Record<string, Cell>;
export type ColumnType = 'number' | 'category' | 'date' | 'text' | 'boolean';

export interface ColumnProfile {
  name: string;
  type: ColumnType;
  /** Rows with a value. */
  count: number;
  missing: number;
  distinct: number;
  /** For numbers. Like R's summary(). */
  numeric?: { min: number; q1: number; median: number; mean: number; q3: number; max: number; sd: number };
  /** For dates: ISO strings. */
  dateRange?: { min: string; max: string };
  /** The most common values, at most 10, most common first. Not for numbers. */
  top?: { value: string; count: number }[];
  /** A few example values as text. */
  sample: string[];
}

export interface DatasetProfile {
  rowCount: number;
  columns: ColumnProfile[];
}

// ---------- State ----------

export type Aggregate = 'count' | 'sum' | 'mean' | 'median' | 'min' | 'max' | 'distinct';
export type FilterOp = 'in' | 'not_in' | 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'between' | 'contains';

export interface Filter {
  column: string;
  op: FilterOp;
  /** `in`/`not_in`: a list. `between`: [low, high]. Others: one value. */
  value: Cell | Cell[];
}

/**
 * The roles a column can play. Each chart type uses a few of them (see ChartSpec.roles).
 * - x: the category, date or number along the horizontal axis (or the slices of a pie)
 * - y: the measure. Empty means "count the rows"
 * - color: splits marks into groups or series ("group by")
 * - size: bubble size
 * - levels: an ordered list of columns for hierarchies (treelike, treemap, sunburst), outermost first
 * - case, event, time: for event sequences (lifeflow): whose sequence a row belongs to, what happened and when
 */
export type Role = 'x' | 'y' | 'color' | 'size' | 'levels' | 'case' | 'event' | 'time';

export interface VizState {
  chartType: string;
  /** Role -> column name. `levels` holds a list, the others one name. A missing role is unset. */
  encoding: { x?: string; y?: string; color?: string; size?: string; levels?: string[]; case?: string; event?: string; time?: string };
  /** How rows are combined into the measure. With no `y`, this is always `count`. */
  aggregate: Aggregate;
  sort: { by: 'value' | 'label' | 'none'; order: 'asc' | 'desc' };
  filters: Filter[];
  /** Keep only the top N marks after sorting. Null: all. */
  limit: number | null;
  /** Chart-specific settings, declared in ChartSpec.options (bins, orientation, normalize, ...). */
  options: Record<string, string | number | boolean>;
  /** Hierarchy nodes the user folded shut, each a path of values joined with " / " from the first level down. */
  collapsed: string[];
}

// ---------- Actions ----------

/** Every way the state can change. The UI's controls and the agent's tool both send these. */
export type VizAction =
  | { type: 'set_chart_type'; chartType: string }
  | { type: 'set_encoding'; role: Exclude<Role, 'levels'>; column: string | null }
  /** "Group by": the chart decides what that means (color for bars and lines, a new level for hierarchies). */
  | { type: 'group_by'; column: string | null }
  | { type: 'set_aggregate'; aggregate: Aggregate }
  | { type: 'set_sort'; by: 'value' | 'label' | 'none'; order?: 'asc' | 'desc' }
  | { type: 'add_filter'; filter: Filter }
  | { type: 'remove_filter'; column: string }
  | { type: 'clear_filters' }
  | { type: 'set_limit'; limit: number | null }
  | { type: 'set_option'; key: string; value: string | number | boolean }
  | { type: 'add_level'; column: string; index?: number }
  | { type: 'remove_level'; column: string }
  | { type: 'move_level'; column: string; index: number }
  | { type: 'set_levels'; columns: string[] }
  | { type: 'toggle_node'; path: string }
  | { type: 'expand_all' }
  | { type: 'reset' };

export interface ActionResult {
  state: VizState;
  /** One short sentence in the past tense for the history, such as "Grouped by Continent". */
  summary: string;
}

/** A change that can't be made. The message is written for the person or model that asked. */
export class VizError extends Error {}

// ---------- Chart types ----------

export interface RoleSpec {
  role: Role;
  /** What the role is called for this chart, such as "Slices" or "Tree levels". */
  label: string;
  accepts: ColumnType[];
  required: boolean;
  description: string;
}

export interface OptionSpec {
  key: string;
  label: string;
  kind: 'select' | 'number' | 'boolean';
  choices?: { value: string; label: string }[];
  min?: number;
  max?: number;
  default: string | number | boolean;
  description: string;
}

export type ChartFamily = 'comparison' | 'trend' | 'part-to-whole' | 'distribution' | 'relationship' | 'hierarchy';

export interface ChartSpec {
  id: string;
  name: string;
  family: ChartFamily;
  /** One sentence: what it shows. */
  summary: string;
  /**
   * Where the design came from. 'standard': a common chart type. 'adapted': someone else's published design, redone here.
   * 'original': designed by the people behind VizPilot. Credits of the last two show under the chart's title.
   */
  origin: { kind: 'standard' | 'adapted' | 'original'; text: string; credits?: { name: string; url: string }[] };
  /** What this version adds beyond what you'd find anywhere for this chart. */
  adds?: string[];
  roles: RoleSpec[];
  options: OptionSpec[];
  /** Which generic controls make sense here. */
  supports: { aggregate: boolean; sort: boolean; limit: boolean; groupBy: boolean };
  /** The agent's and the help panel's knowledge of the chart. Plain sentences. */
  guide: {
    /** How to read the marks, axes, colours and sizes. */
    howToRead: string[];
    goodFor: string[];
    notGoodFor: string[];
    /** "To do X, do Y" recipes in terms of this chart's controls. */
    recipes: { goal: string; how: string }[];
    /** What a click or hover on the chart does. */
    interactions: string[];
  };
  /** Which ChartView it draws. */
  view: ChartView['kind'];
}

export interface Recommendation {
  chartType: string;
  /** 0 to 1. */
  score: number;
  reason: string;
  /** A sensible starting state for this dataset. */
  state: VizState;
}

// ---------- Views: what a chart draws ----------

/** Text for the chart's title, axes and legends. Renderers must show these. */
export interface Labels {
  title: string;
  subtitle: string;
  x?: string;
  y?: string;
  color?: string;
  size?: string;
}

/** Bars, lines, areas, pies, lollipops, heatmaps: one value per (x, group). */
export interface SeriesView {
  kind: 'series';
  labels: Labels;
  xType: ColumnType;
  /** Distinct x values in drawing order. */
  x: string[];
  /** Group names in drawing order. One empty-named group when there is no grouping. */
  groups: string[];
  /** One per (x, group) that has rows. */
  points: { x: string; group: string; value: number; rows: number }[];
  /** How many x values were cut off by `limit`. */
  hidden: number;
}

/** Scatter and bubble: one mark per row (sampled when there are many). */
export interface PointsView {
  kind: 'points';
  labels: Labels;
  points: { x: number; y: number; group: string; size: number | null; label: string }[];
  groups: string[];
  /** Rows before sampling. */
  total: number;
  /** Pearson r between x and y, when both are numbers and there are at least 3 rows. */
  correlation: number | null;
}

export interface BinsView {
  kind: 'bins';
  labels: Labels;
  groups: string[];
  bins: { x0: number; x1: number; group: string; count: number }[];
  stats: { min: number; q1: number; median: number; mean: number; q3: number; max: number } | null;
}

export interface BoxesView {
  kind: 'boxes';
  labels: Labels;
  boxes: { group: string; min: number; q1: number; median: number; q3: number; max: number; mean: number; rows: number; outliers: number[] }[];
}

export interface TreeNode {
  /** The value at this level. "All" for the root. */
  name: string;
  /** Values from the first level down, joined with " / ". Empty for the root. */
  path: string;
  /** The column this value belongs to. Null for the root. */
  level: string | null;
  depth: number;
  /** The measure for this node (count of rows by default). */
  value: number;
  rows: number;
  /** value / root value. */
  share: number;
  /** value / parent value. 1 for the root. */
  shareOfParent: number;
  collapsed: boolean;
  /** Empty for leaves and for collapsed nodes. */
  children: TreeNode[];
  /** Children that exist but are not drawn (collapsed, or cut by `limit`). */
  hiddenChildren: number;
}

export interface HierarchyView {
  kind: 'hierarchy';
  labels: Labels;
  /** The level columns, outermost first, each with how many distinct values it has. */
  levels: { column: string; distinct: number }[];
  root: TreeNode;
  /** What `value` measures, such as "Rows" or "Sum of Population". */
  measure: string;
}

/** The cases that had the same events up to here. `cases` is `ends` plus the children's `cases` plus `more`. */
export interface SequenceNode {
  /** The latest of those events. Empty for the root, which is every case before its first. */
  event: string;
  cases: number;
  /** Cases with no event after this one. */
  ends: number;
  /** The typical time since the event before: milliseconds for dates, else the time column's units. Null for first events. */
  gap: number | null;
  /** The next events, most cases first. */
  children: SequenceNode[];
  /** Cases that go on, but whose next event isn't drawn. */
  more: number;
}

/** Event sequences merged into a prefix tree. It holds counts and gaps only, never a case's id. */
export interface SequencesView {
  kind: 'sequences';
  labels: Labels;
  /** The events that are drawn, most frequent first. */
  events: string[];
  root: SequenceNode;
  /** True when gaps are milliseconds. */
  clock: boolean;
  /** How `gap` sums up the cases. */
  typical: 'median' | 'mean';
}

/** A state that can't be drawn yet, with what the user should do. */
export interface EmptyView {
  kind: 'empty';
  labels: Labels;
  message: string;
}

export type ChartView = SeriesView | PointsView | BinsView | BoxesView | HierarchyView | SequencesView | EmptyView;
