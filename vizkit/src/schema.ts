import { AGGREGATES, SORTS } from './actions';
import { CHART_SPECS, findChartId } from './charts';
import { FILTER_OPS } from './filters';
import { VizError, type Aggregate, type Cell, type Filter, type FilterOp, type VizAction } from './types';

const ROLES = ['x', 'y', 'color', 'size', 'case', 'event', 'time'] as const;
const MAX_ACTIONS = 25;

/** What each action needs. Shown to the model in the schema and in error messages. */
const USAGE: Record<VizAction['type'], string> = {
  set_chart_type: 'chartType',
  set_encoding: 'role, column (null clears it)',
  group_by: 'column (null removes the grouping)',
  set_aggregate: 'aggregate',
  set_sort: 'by, order (optional)',
  add_filter: 'filter',
  remove_filter: 'column',
  clear_filters: 'nothing else',
  set_limit: 'limit (null shows all)',
  set_option: 'key, value',
  add_level: 'column, index (optional; 0 is outermost)',
  remove_level: 'column',
  move_level: 'column, index',
  set_levels: 'columns',
  toggle_node: 'path',
  expand_all: 'nothing else',
  reset: 'nothing else',
};
const TYPES = Object.keys(USAGE) as VizAction['type'][];

/** One flat object instead of a oneOf: weaker models fill it in more reliably, and parseActions checks each type's fields. */
export const ACTION_SCHEMA: object = {
  type: 'object',
  description: `One change to the chart. Set "type", then only the fields that type needs. ${TYPES.map((t) => `${t}: ${USAGE[t]}`).join('. ')}.`,
  properties: {
    type: {
      type: 'string', enum: TYPES,
      description: 'What to change. group_by ("group by", "split by" or "colour by" a column) adds that column as coloured groups and keeps x and y; on box, strip, pie and donut charts it sets x, and on treelike, treemap and sunburst it adds a last level. set_encoding replaces the column a role has.',
    },
    chartType: { type: 'string', enum: CHART_SPECS.map((s) => s.id), description: 'For set_chart_type.' },
    role: { type: 'string', enum: [...ROLES], description: 'For set_encoding. x: horizontal axis or categories. y: the measure. color: groups. size: bubble size. case, event, time: LifeFlow only, whose sequence a row is part of, what happened and when.' },
    column: { type: ['string', 'null'], description: 'A column name from the dataset. null clears it, in set_encoding and group_by.' },
    aggregate: { type: 'string', enum: AGGREGATES, description: 'For set_aggregate. Needs a measure (y), except count.' },
    by: { type: 'string', enum: [...SORTS], description: 'For set_sort. value: by size. label: alphabetical or by number. none: the order of the data.' },
    order: { type: 'string', enum: ['asc', 'desc'], description: 'For set_sort. Default: desc for value, asc for label.' },
    filter: {
      type: 'object',
      description: 'For add_filter. Keeps the rows that match. Replaces an earlier filter of the same kind on the same column.',
      properties: {
        column: { type: 'string' },
        op: { type: 'string', enum: FILTER_OPS },
        value: {
          type: ['string', 'number', 'boolean', 'array'], items: { type: ['string', 'number', 'boolean'] },
          description: 'in and not_in: a list of values. between: [low, high]. Others: one value.',
        },
      },
      required: ['column', 'op', 'value'],
    },
    limit: { type: ['integer', 'null'], description: 'For set_limit. Keeps the first N marks after sorting. In hierarchies, N children for each node.' },
    key: { type: 'string', description: 'For set_option. One of the chart type’s option keys.' },
    value: { type: ['string', 'number', 'boolean'], description: 'For set_option.' },
    columns: { type: 'array', items: { type: 'string' }, description: 'For set_levels. Column names, outermost first.' },
    index: { type: 'integer', description: 'For add_level and move_level. 0 is the outermost level.' },
    path: { type: 'string', description: 'For toggle_node. Values from the first level down, joined with " / ".' },
  },
  required: ['type'],
};

type Fields = Record<string, unknown>;
const isObject = (v: unknown): v is Fields => typeof v === 'object' && v !== null && !Array.isArray(v);

const AGGREGATE_ALIASES: Record<string, Aggregate> = { avg: 'mean', average: 'mean', total: 'sum', minimum: 'min', maximum: 'max', unique: 'distinct', count_distinct: 'distinct' };
const OP_ALIASES: Record<string, FilterOp> = { '=': 'eq', '==': 'eq', is: 'eq', equals: 'eq', '!=': 'neq', '<>': 'neq', ne: 'neq', '>': 'gt', '>=': 'gte', '<': 'lt', '<=': 'lte', 'not in': 'not_in' };
const ORDER_ALIASES: Record<string, 'asc' | 'desc'> = { ascending: 'asc', descending: 'desc' };

function parseOne(raw: unknown): VizAction {
  if (!isObject(raw)) throw new VizError('Each action must be an object with a "type", such as {"type": "group_by", "column": "Continent"}.');
  const type = raw.type as VizAction['type'];
  if (typeof type !== 'string' || !TYPES.includes(type)) throw new VizError(`There is no action "${String(raw.type)}". Choose one of: ${TYPES.join(', ')}.`);
  const fail = (what: string): never => {
    throw new VizError(`${type} ${what}. It takes: ${USAGE[type]}.`);
  };
  const text = (key: string): string => {
    const v = raw[key];
    return typeof v === 'string' && v.trim() ? v : fail(`needs "${key}" as text`);
  };
  const oneOf = <T extends string>(key: string, choices: readonly T[], aliases: Record<string, T> = {}, source: Fields = raw): T => {
    const v = String(source[key] ?? '').trim().toLowerCase();
    const found = aliases[v] ?? choices.find((c) => c === v);
    return found ?? fail(`needs "${key}" to be one of: ${choices.join(', ')}`);
  };
  /** A column, or null to clear. Leaving it out is a mistake, not a request to clear. */
  const columnOrNull = (): string | null => (raw.column === null ? null : text('column'));
  const integer = (key: string): number => {
    const v = typeof raw[key] === 'string' && (raw[key] as string).trim() ? Number(raw[key]) : raw[key];
    return typeof v === 'number' && Number.isInteger(v) ? v : fail(`needs "${key}" as a whole number`);
  };

  switch (type) {
    case 'set_chart_type': {
      const wanted = text('chartType');
      const id = findChartId(wanted);
      return { type, chartType: id ?? fail(`doesn't know the chart type "${wanted}". Choose one of: ${CHART_SPECS.map((s) => s.id).join(', ')}`) };
    }
    case 'set_encoding': {
      if (raw.role === 'levels') return fail('can\'t set levels. Use set_levels instead');
      const role = oneOf('role', ROLES);
      return { type, role, column: columnOrNull() };
    }
    case 'group_by': return { type, column: columnOrNull() };
    case 'set_aggregate': return { type, aggregate: oneOf('aggregate', AGGREGATES, AGGREGATE_ALIASES) };
    case 'set_sort': {
      const by = oneOf('by', SORTS);
      return raw.order == null ? { type, by } : { type, by, order: oneOf('order', ['asc', 'desc'] as const, ORDER_ALIASES) };
    }
    case 'add_filter': {
      // Some models put the filter's fields next to "type".
      const f = isObject(raw.filter) ? raw.filter : raw;
      if (typeof f.column !== 'string' || !f.column.trim()) return fail('needs a filter with a "column"');
      const op = oneOf('op', FILTER_OPS, OP_ALIASES, f);
      const { value } = f;
      const isCell = (v: unknown): v is Cell => v === null || ['string', 'number', 'boolean'].includes(typeof v);
      if (Array.isArray(value) ? !value.every(isCell) : !isCell(value)) return fail('needs a filter "value": one value, or a list of plain values');
      const filter: Filter = { column: f.column, op, value: value as Cell | Cell[] };
      return { type, filter };
    }
    case 'remove_filter': case 'remove_level': return { type, column: text('column') };
    case 'set_limit': {
      if (raw.limit === null) return { type, limit: null };
      const limit = integer('limit');
      return limit >= 1 ? { type, limit } : fail('needs "limit" to be 1 or more, or null for no limit');
    }
    case 'set_option': {
      const { value } = raw;
      if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') return fail('needs a "value"');
      return { type, key: text('key'), value };
    }
    case 'add_level': return raw.index == null ? { type, column: text('column') } : { type, column: text('column'), index: integer('index') };
    case 'move_level': return { type, column: text('column'), index: integer('index') };
    case 'set_levels': {
      const { columns } = raw;
      if (!Array.isArray(columns) || !columns.every((c) => typeof c === 'string')) return fail('needs "columns" as a list of column names');
      return { type, columns };
    }
    case 'toggle_node': return { type, path: text('path') };
    case 'clear_filters': case 'expand_all': case 'reset': return { type };
  }
}

/** Accepts a list of actions, one action, `{ actions: [...] }`, or any of these as a JSON string. */
export function parseActions(value: unknown): VizAction[] {
  let input = value;
  if (typeof input === 'string') {
    try {
      input = JSON.parse(input);
    } catch {
      throw new VizError('The actions are not valid JSON. Send a list such as [{"type": "set_limit", "limit": 10}].');
    }
  }
  if (isObject(input) && input.type === undefined && 'actions' in input) return parseActions(input.actions);
  const items = Array.isArray(input) ? input : [input];
  if (!items.length) throw new VizError('There are no actions. Send at least one.');
  if (items.length > MAX_ACTIONS) throw new VizError(`That is ${items.length} actions. Send at most ${MAX_ACTIONS} at once.`);
  return items.map((item, i) => {
    try {
      return parseOne(item);
    } catch (e) {
      if (e instanceof VizError && items.length > 1) throw new VizError(`Action ${i + 1}: ${e.message}`);
      throw e;
    }
  });
}
