/** What a chart's definition is, and what several definitions share: roles, options, guide lines and recommendation rules. Private. */
import { isSummable, isTime, isTimeline, trendTimes } from '../columns';
import type { ChartSpec, ColumnProfile, ColumnType, DatasetProfile, OptionSpec, RoleSpec, VizState } from '../types';

// ---------- A chart's definition ----------

/**
 * Everything about one chart type. `spec` is public. The rest is what the shared code needs to know to treat this chart
 * differently from others with the same view, so that no shared code tests a chart's id. All of it is optional but `recommend`.
 */
export interface ChartDef {
  spec: ChartSpec;
  /** How well the chart suits a dataset, and why. */
  recommend: (facts: Facts) => Verdict;
  /** Other ids that find this chart. */
  aliases?: string[];
  /** What messages call the chart, if not its name in lower case. */
  phrase?: string;

  /** x is a time or another ordered axis. */
  trend?: boolean;
  /** x and y are both numbers, one mark for each row. */
  pair?: boolean;
  /** y is the only number: dots line up in a lane for each x. */
  lanes?: boolean;
  /** Each x is a slice of one whole: values of zero or less are left out, and those past the limit become "Other". */
  slices?: boolean;
  /** A grid: groups run down the side and sort like x, colour is the measure, and with one category x prefers a time. */
  grid?: boolean;
  /** No horizontal or vertical axis to describe. */
  noAxes?: boolean;
  /** Marks start in label order, not largest first. Charts with `trend` or `grid` and histograms need not say. */
  labelOrder?: boolean;
  /** Values become areas, so they can't be negative. For hierarchies. */
  areas?: boolean;
  /** Says itself that shares are of rows when the measure doesn't add up, so describing it needs no warning. */
  rowShares?: boolean;
  /** As percent, each group adds up to 1, rather than each x. */
  sharesByGroup?: boolean;
  /** A mark of 0 can't be seen. */
  bars?: boolean;
  /** Stacked bands have no dots, so a single place along the axis has no width. */
  bands?: boolean;

  /** What grouping turns this one-series chart into. */
  split?: string;
  /** What clearing the group turns this chart back into. */
  unsplit?: string;
  /** With more than `most` values (of x, or in the widest level), start with a limit of `keep`. */
  limitAt?: [most: number, keep: number];
  /** How many levels a hierarchy starts with. Default 2. */
  startLevels?: number;
  /** Starts with no measure, counting rows. */
  startByCounting?: boolean;
  /**
   * Picks the starting columns itself, for roles the shared code doesn't know. `preferred`, the columns of the chart
   * before, are tried first. It may leave a role empty.
   */
  encode?: (profile: DatasetProfile, preferred?: string[]) => VizState['encoding'];
}

/** Charts that add values up to a whole. */
export const isAdditive = (spec: ChartSpec): boolean => spec.family === 'part-to-whole' || spec.family === 'hierarchy';

// ---------- Roles used by several charts ----------

export const ANY: ColumnType[] = ['number', 'category', 'date', 'text', 'boolean'];
export const GROUPS: ColumnType[] = ['category', 'text', 'boolean', 'number'];
export const NUMBER: ColumnType[] = ['number'];

export const measure = (what: string): RoleSpec => ({
  role: 'y', label: 'Measure', accepts: ANY, required: false,
  description: `The number that sets ${what}, combined by the aggregate. Leave empty to count rows. A column that isn't a number can only be counted as distinct values.`,
});
export const categories = (label: string, description: string, accepts: ColumnType[] = ANY): RoleSpec => ({ role: 'x', label, accepts, required: true, description });
export const groups = (label: string, description: string, required: boolean): RoleSpec => ({
  role: 'color', label, accepts: GROUPS, required, description: `${description} A number column works if it has few distinct values. Beyond 20 groups, the smallest become "Other".`,
});
export const axis = (label: string): RoleSpec => ({ role: 'x', label, accepts: ['date', 'number', 'category'], required: true, description: 'The horizontal axis, usually a date or a year. Long date ranges are combined by week, month or year.' });
export const numberRole = (role: 'x' | 'y', label: string, description: string): RoleSpec => ({ role, label, accepts: NUMBER, required: true, description });
export const levels = (label: string): RoleSpec => ({
  role: 'levels', label, accepts: GROUPS, required: true,
  description: 'The columns to nest, outermost first. The order matters: each level splits the one before it. A number column works if it has few distinct values.',
});

// ---------- Options used by several charts ----------

export const orientation: OptionSpec = {
  key: 'orientation', label: 'Direction', kind: 'select', default: 'auto',
  choices: [{ value: 'auto', label: 'Automatic' }, { value: 'vertical', label: 'Vertical' }, { value: 'horizontal', label: 'Horizontal' }],
  description: 'Automatic turns the chart on its side when category names are too long or too many to fit under it.',
};
export const normalize: OptionSpec = {
  key: 'normalize', label: 'Show as percent', kind: 'boolean', default: false,
  description: 'Stretches every stack to 100%, so shares can be compared and totals no longer show.',
};
export const curve: OptionSpec = {
  key: 'curve', label: 'Line shape', kind: 'select', default: 'straight',
  choices: [{ value: 'straight', label: 'Straight' }, { value: 'smooth', label: 'Smooth' }, { value: 'step', label: 'Steps' }],
  description: 'Smooth lines look calmer but suggest values between the points that were never measured.',
};
export const showPoints: OptionSpec = { key: 'showPoints', label: 'Show points', kind: 'boolean', default: false, description: 'Marks each value on the line.' };
export const showValues = (initial: boolean): OptionSpec => ({ key: 'showValues', label: 'Show values', kind: 'boolean', default: initial, description: 'Writes each value on its mark, where it fits.' });
export const logScale = (key: 'logX' | 'logY', name: string): OptionSpec => ({
  key, label: `Log ${name} axis`, kind: 'boolean', default: false,
  description: 'Each step multiplies instead of adding. Spreads out data with a few huge values. Only positive values can be shown.',
});

export const ALL = { aggregate: true, sort: true, limit: true, groupBy: true };
export const HOVER = 'Hover a mark to see its exact value and how many rows it stands for.';
export const PICK = 'Click a bar, slice or legend entry to keep only it or exclude it. This adds a filter.';
export const PICK_POINT = 'Click a mark to keep only its category or exclude it. This adds a filter.';
export const SORT_CLICK = 'Click an axis title to sort by it. Click again to flip the order.';

// ---------- Recommendation rules ----------

export interface Picks {
  /** Columns that name groups, best first. */
  groups: ColumnProfile[];
  /** Amounts, in file order, with years and ids last. */
  numbers: ColumnProfile[];
  amounts: ColumnProfile[];
  times: ColumnProfile[];
}

export type Verdict = [score: number, reason: string];

/** What a chart's rule is given: the dataset's columns, and the ones it is most likely to use. */
export function facts(def: ChartDef, profile: DatasetProfile, p: Picks) {
  const usable = p.groups.filter((c) => c.distinct <= 50);
  const g = usable[0];
  const g2 = usable[1];
  const amount = isAdditive(def.spec) ? p.amounts.find(isSummable) : p.amounts[0];
  const t = def.trend ? trendTimes(p.times)[0] : p.times[0];
  const values = (c: ColumnProfile) => `${c.name}, ${c.distinct} values`;
  return {
    profile, p, usable, g, g2, amount, t, values,
    rows: profile.rowCount,
    names: p.groups[0],
    n: p.amounts[0] ?? p.numbers[0],
    noGroup: 'Needs a category column, such as a type, a place or a yes/no answer.',
    // Without a date or a year, any number can still be the axis of a line, though it is seldom a good one.
    noTime: (score: number): Verdict => [score, `There is no date or year column. ${p.numbers[0]!.name} could be the horizontal axis, but a line only makes sense along values that follow on from each other${p.numbers.length >= 2 ? ', and a scatter plot is usually better for two numbers' : ''}.`],
    /** For charts that cross two categories. `roomy` ones stay clear with many values. */
    twoGroups: (score: number, use: string, { roomy = false } = {}): Verdict => {
      if (!g || !g2) return [0, `Needs two category columns${g ? `, and only ${g.name} fits` : ''}.`];
      const crowded = Math.max(g.distinct, g2.distinct) > 12 && !roomy;
      return [crowded ? score * 0.6 : score, `You have two category columns (${values(g)}; ${values(g2)})${amount ? ` and a number (${amount.name})` : ''}. ${use}${crowded ? ' With this many values it may look crowded.' : ''}`];
    },
  };
}
export type Facts = ReturnType<typeof facts>;
type Rule = ChartDef['recommend'];

/** One mark for each category. */
export const oneCategory = (base: number): Rule => ({ g, names, t, amount, noGroup, values }) => {
  const c = g ?? names ?? t;
  if (!c) return [0, noGroup];
  return [(g ? base : base * 0.6) + (amount ? 0.05 : 0), `You have ${isTime(c) ? 'a date or year column' : 'a category column'} (${values(c)})${amount ? ` and a number (${amount.name})` : ', and can count the rows for each'}.`];
};

/** One line or area over time. */
export const oneTrend = (base: number, noTimeScore: number): Rule => ({ p, t, amount, noTime }) => {
  if (!t) return p.numbers.length ? noTime(noTimeScore) : [0, 'Needs a date or number column for the horizontal axis.'];
  if (!isTimeline(t)) return [base * 0.45, `${t.name} can be the horizontal axis, but it ${t.distinct < 5 ? `only has ${t.distinct} values` : 'describes each row rather than tracking change over time'}.`];
  return [amount ? base : base * 0.75, `You have dates or years (${t.name}) ${amount ? `and a number (${amount.name}) to follow over time` : 'and can count rows over time'}.`];
};

/** A line or band for each group over time. */
export const splitTrend = (marks: 'lines' | 'bands', full: number, noTimeScore: number): Rule => ({ p, g, t, amount, rows, noTime, values }) => {
  if (!t && !p.numbers.length) return [0, 'Needs a date or number column for the horizontal axis.'];
  if (!g) return [0, `Needs a category column to split ${t ? t.name : 'the data'} into ${marks}.`];
  if (!t) return noTime(noTimeScore);
  const repeated = rows / t.distinct >= 2;
  const base = full * (isTimeline(t) ? 1 : 0.45) * (repeated ? 1 : 0.4) * (g.distinct <= 12 ? 1 : 0.85) * (amount ? 1 : 0.8);
  return [base, `You have ${t.name} along the axis${amount ? `, a number (${amount.name})` : ''} and a category column (${values(g)}) for the ${marks}.${repeated ? '' : ' Most dates have only one row, so the groups will be patchy.'}`];
};

/** The spread of a number between groups. `scoreFor` judges the rows in each group, and in all. */
export const spread = (scoreFor: (each: number, rows: number) => number): Rule => ({ g, n, amount, rows }) => {
  if (!n) return [0, 'Needs a number column.'];
  if (!g) return [0.3, `You have a number (${n.name}), but no category column to compare groups with.`];
  const each = Math.round(rows / g.distinct);
  const score = scoreFor(each, rows);
  return [amount ? score : score * 0.4, `You can compare the spread of ${n.name} between the ${g.distinct} values of ${g.name}, with about ${each} row${each === 1 ? '' : 's'} each.`];
};

/** Areas or arcs nested inside each other. */
export const nest = (less: number): Rule => ({ g, g2, names, amount, noGroup, values }) => {
  const c = g ?? names;
  if (!c) return [0, noGroup];
  return g && g2 ? [0.57 - less, `You have category columns to nest (${g.name} and ${g2.name})${amount ? ` and a number (${amount.name}) to size them by` : ''}.`] : [0.35 - less, `You have only one category column (${values(c)}) to split by, so there is nothing to nest.`];
};

// ---------- Pie and donut ----------

/** The two are one chart but for their words, and for the donut scoring a little lower. */
export const roundChart = (
  { id, name, summary, origin, whole, aliases }: { id: string; name: string; summary: string; origin: ChartSpec['origin']; whole: string; aliases?: string[] }, less: number,
): ChartDef => ({
  spec: {
    id, name, family: 'part-to-whole', view: 'series',
    summary,
    origin,
    roles: [categories('Slices', 'One slice for each value. Best with 2 to 6.', GROUPS), measure('the slice size')],
    options: [showValues(true)], supports: { aggregate: true, sort: true, limit: true, groupBy: false },
    guide: {
      howToRead: [
        whole,
        'With a limit set, everything past it is combined into one slice called "Other", so the shares stay true.',
      ],
      goodFor: ['One simple message about shares, such as "two thirds are X".', 'About 2 to 6 parts that together make a real whole.'],
      notGoodFor: ['Comparing slices of similar size, because angles are hard to judge. Use bars.', 'Means, medians, minimums or maximums, which don’t add up to a whole. Use sum or count.', 'Many categories, or negative values, which can’t be drawn as slices.'],
      recipes: [
        { goal: 'Show each value’s share of the rows', how: 'Clear the measure so slices count rows.' },
        { goal: 'Show the share of a total amount', how: 'Pick the number as the measure and set the aggregate to sum.' },
        { goal: 'Tidy up many small slices', how: 'Sort by value, largest first, and limit to 5. The rest become "Other".' },
        { goal: 'Compare close values', how: 'Change to a bar chart. Your columns carry over.' },
      ],
      interactions: ['Hover a slice to see its value and its share of the total.', PICK],
    },
  },
  aliases,
  slices: true,
  noAxes: true,
  limitAt: [8, 6],
  recommend: ({ usable, noGroup }) => {
    const c = [...usable].sort((a, b) => Math.abs(a.distinct - 4) - Math.abs(b.distinct - 4))[0];
    if (!c) return [0, noGroup];
    const score = (c.distinct <= 6 ? 0.55 : c.distinct <= 8 ? 0.4 : 0.15) - less;
    return [score, c.distinct <= 8 ? `${c.name} has only ${c.distinct} values, few enough to show as shares of a whole.` : `${c.name} has ${c.distinct} values, which is a lot of slices. The smallest would be combined.`];
  },
});
