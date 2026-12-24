import { describe, expect, it } from 'vitest';
import { countries, sales } from './fixtures';
import { applyAction, applyActions, CHART_SPECS, defaultState, validateState, VizError, type VizAction, type VizState } from './index';

const { profile } = countries;
const act = (state: VizState, action: VizAction) => applyAction(state, action, profile);
const bar = act(act(defaultState('bar', profile), { type: 'set_encoding', role: 'x', column: 'Continent' }).state, { type: 'set_encoding', role: 'y', column: 'GDP' }).state;
const tree = applyAction(defaultState('treelike', profile), { type: 'set_levels', columns: ['Continent', 'Region'] }, profile).state;
const error = (state: VizState, action: VizAction): string => {
  try {
    act(state, action);
  } catch (e) {
    expect(e).toBeInstanceOf(VizError);
    return (e as Error).message;
  }
  throw new Error('expected a VizError');
};

describe('set_encoding', () => {
  it('matches column names loosely and stores the real one', () => {
    expect(act(bar, { type: 'set_encoding', role: 'x', column: ' region ' }).state.encoding.x).toBe('Region');
  });
  it('lists the columns when one is unknown', () => {
    expect(error(bar, { type: 'set_encoding', role: 'x', column: 'Contnent' })).toMatch(/no column "Contnent".*Country, Continent, Region/);
  });
  it('explains a wrong type and suggests columns that fit', () => {
    const scatter = defaultState('scatter', profile);
    expect(error(scatter, { type: 'set_encoding', role: 'x', column: 'Continent' })).toMatch(/category column.*takes number columns.*Columns that fit: Population, Life Expectancy, GDP/);
  });
  it('clears the measure to count rows, and picks an aggregate when one is set', () => {
    const counted = act(bar, { type: 'set_encoding', role: 'y', column: null });
    expect(counted.state).toMatchObject({ aggregate: 'count' });
    expect(counted.state.encoding).not.toHaveProperty('y');
    expect(act(counted.state, { type: 'set_encoding', role: 'y', column: 'GDP' })).toMatchObject({ state: { aggregate: 'mean' }, summary: 'Set the measure to the mean of GDP' });
  });
  it('counts different values of a column that is not a number', () => {
    expect(act(bar, { type: 'set_encoding', role: 'y', column: 'Country' }).state.aggregate).toBe('distinct');
  });
  it('refuses to clear a required role', () => {
    expect(error(bar, { type: 'set_encoding', role: 'x', column: null })).toMatch(/needs Categories/);
  });
  it('swaps x and color', () => {
    const grouped = act(bar, { type: 'group_by', column: 'Region' }).state;
    expect(act(grouped, { type: 'set_encoding', role: 'x', column: 'Region' })).toMatchObject({ state: { encoding: { x: 'Region', color: 'Continent' } }, summary: 'Swapped Continent and Region' });
  });
});

describe('group_by', () => {
  it.each([['bar', 'grouped_bar', 'bar'], ['lollipop', 'grouped_bar', 'bar']])('turns %s into %s and back to %s', (from, to, back) => {
    const start = act(bar, { type: 'set_chart_type', chartType: from }).state;
    const grouped = act(start, { type: 'group_by', column: 'island' });
    expect(grouped).toMatchObject({ state: { chartType: to, encoding: { x: 'Continent', color: 'Island', y: 'GDP' } }, summary: 'Grouped by Island' });
    const cleared = act(grouped.state, { type: 'group_by', column: null }).state;
    expect(cleared.chartType).toBe(back);
    expect(cleared.encoding).toEqual(start.encoding);
  });
  it.each([['line', 'multi_line'], ['area', 'stacked_area']])('turns %s into %s and back', (from, to) => {
    const start = defaultState(from, sales.profile);
    const grouped = applyAction(start, { type: 'group_by', column: 'Shop' }, sales.profile).state;
    expect(grouped.chartType).toBe(to);
    expect(applyAction(grouped, { type: 'group_by', column: null }, sales.profile).state).toEqual(start);
  });
  it('adds and removes levels on a hierarchy', () => {
    const added = act(tree, { type: 'group_by', column: 'Island' });
    expect(added).toMatchObject({ state: { encoding: { levels: ['Continent', 'Region', 'Island'] } }, summary: 'Nested Island under Region' });
    expect(act(added.state, { type: 'group_by', column: null }).state).toEqual(tree);
  });
  it('sets the categories of charts that have no colour split', () => {
    expect(act(defaultState('pie', profile), { type: 'group_by', column: 'Region' }).state.encoding.x).toBe('Region');
    expect(act(defaultState('box', profile), { type: 'group_by', column: null }).state.encoding).not.toHaveProperty('x');
  });
  it('explains when the column is already on the axis', () => {
    expect(error(bar, { type: 'group_by', column: 'Continent' })).toMatch(/already/);
  });
});

describe('what the assistant is told about group_by', () => {
  it('holds on every chart type that has it: it keeps x, y and the aggregate, except where x is the grouping', () => {
    for (const spec of CHART_SPECS.filter((c) => c.supports.groupBy && c.view !== 'hierarchy')) {
      const start = { ...defaultState(spec.id, countries.profile), encoding: { ...defaultState(spec.id, countries.profile).encoding } };
      const column = ['Island', 'Continent', 'Region'].find((c) => !Object.values(start.encoding).includes(c))!;
      const after = applyAction(start, { type: 'group_by', column }, countries.profile).state;
      if (['pie', 'donut', 'box', 'strip'].includes(spec.id)) expect(after.encoding, spec.id).toEqual({ ...start.encoding, x: column });
      else expect(after.encoding, spec.id).toEqual({ ...start.encoding, color: column });
      expect([after.aggregate, after.filters], spec.id).toEqual([start.aggregate, start.filters]);
    }
  });
});

describe('set_chart_type', () => {
  it('carries roles between charts with the same roles', () => {
    const sorted = act(bar, { type: 'set_sort', by: 'label', order: 'desc' }).state;
    expect(act(sorted, { type: 'set_chart_type', chartType: 'pie' })).toMatchObject({ state: { encoding: bar.encoding, aggregate: 'mean', sort: { by: 'label', order: 'desc' } }, summary: 'Changed to a pie chart' });
  });
  it('turns x and color into levels and back', () => {
    const grouped = act(bar, { type: 'group_by', column: 'Region' }).state;
    const nested = act(grouped, { type: 'set_chart_type', chartType: 'treelike' }).state;
    expect(nested.encoding).toEqual({ levels: ['Continent', 'Region'], y: 'GDP' });
    expect(act(nested, { type: 'set_chart_type', chartType: 'grouped_bar' }).state.encoding).toEqual(grouped.encoding);
  });
  it('moves the measure to where the new chart wants it', () => {
    const histogram = act(bar, { type: 'set_chart_type', chartType: 'histogram' }).state;
    expect(histogram.encoding.x).toBe('GDP');
    const box = act(bar, { type: 'set_chart_type', chartType: 'box' }).state;
    expect(box.encoding).toEqual({ x: 'Continent', y: 'GDP' });
    expect(act(histogram, { type: 'set_chart_type', chartType: 'bar' }).state).toMatchObject({ encoding: { y: 'GDP' }, aggregate: 'mean' });
  });
  it('keeps shared options and filters, and drops the rest', () => {
    const start = applyActions(bar, [{ type: 'set_option', key: 'orientation', value: 'horizontal' }, { type: 'add_filter', filter: { column: 'GDP', op: 'gt', value: 100 } }], profile).state;
    const next = act(start, { type: 'set_chart_type', chartType: 'stacked_bar' }).state;
    expect(next.options).toEqual({ orientation: 'horizontal', normalize: false, showValues: false });
    expect(next.filters).toHaveLength(1);
    expect(act(start, { type: 'set_chart_type', chartType: 'line' }).state.options).not.toHaveProperty('orientation');
  });
  it('gives a valid state between every pair of types', () => {
    for (const data of [countries.profile, sales.profile]) {
      for (const a of CHART_SPECS) {
        const start = defaultState(a.id, data);
        expect(validateState(start, data), a.id).toBeNull();
        for (const b of CHART_SPECS) {
          const next = applyAction(start, { type: 'set_chart_type', chartType: b.id }, data).state;
          expect(validateState(next, data), `${a.id} to ${b.id}`).toBeNull();
        }
      }
    }
  });
  it('accepts a loose name and lists the types for an unknown one', () => {
    expect(act(bar, { type: 'set_chart_type', chartType: 'Stacked bar chart' }).state.chartType).toBe('stacked_bar');
    expect(error(bar, { type: 'set_chart_type', chartType: 'gantt' })).toMatch(/Choose one of: bar, grouped_bar/);
  });
});

describe('aggregate, sort, limit, options', () => {
  it('sets each one with a plain summary', () => {
    expect(act(bar, { type: 'set_aggregate', aggregate: 'median' })).toMatchObject({ state: { aggregate: 'median' }, summary: 'Changed to the median of GDP' });
    expect(act(bar, { type: 'set_sort', by: 'value' })).toMatchObject({ state: { sort: { by: 'value', order: 'desc' } }, summary: 'Sorted by value, largest first' });
    expect(act(bar, { type: 'set_limit', limit: 10 })).toMatchObject({ state: { limit: 10 }, summary: 'Kept the top 10' });
    expect(act(act(bar, { type: 'set_sort', by: 'value', order: 'asc' }).state, { type: 'set_limit', limit: 3 }).summary).toBe('Kept the bottom 3');
    expect(act(bar, { type: 'set_option', key: 'showValues', value: true })).toMatchObject({ state: { options: { showValues: true } }, summary: 'Turned on "Show values"' });
  });
  it('explains what is not possible', () => {
    const counting = act(bar, { type: 'set_encoding', role: 'y', column: null }).state;
    expect(error(counting, { type: 'set_aggregate', aggregate: 'mean' })).toMatch(/Set y to a column first, such as Population/);
    expect(error(defaultState('histogram', profile), { type: 'set_sort', by: 'value' })).toMatch(/no sort/);
    expect(error(defaultState('histogram', profile), { type: 'set_option', key: 'bins', value: 1000 })).toMatch(/3 to 100/);
    expect(error(bar, { type: 'set_option', key: 'bins', value: 10 })).toMatch(/orientation, showValues/);
    expect(error(bar, { type: 'set_limit', limit: 0 })).toMatch(/1 or more/);
  });
});

describe('filters', () => {
  it('converts values to the column type and uses the data’s spelling', () => {
    expect(act(bar, { type: 'add_filter', filter: { column: 'continent', op: 'in', value: ['asia', 'Europe'] } })).toMatchObject({
      state: { filters: [{ column: 'Continent', op: 'in', value: ['Asia', 'Europe'] }] }, summary: 'Filtered to Continent is Asia, Europe',
    });
    expect(act(bar, { type: 'add_filter', filter: { column: 'GDP', op: 'between', value: ['500', '100'] } }).state.filters[0]!.value).toEqual([100, 500]);
  });
  it('replaces a filter of the same kind and keeps the other bound', () => {
    const f = (op: 'gt' | 'lt' | 'in', value: number | string[], column = 'GDP'): VizAction => ({ type: 'add_filter', filter: { column, op, value } });
    const { state } = applyActions(bar, [f('gt', 1), f('lt', 9), f('gt', 2), f('in', ['Asia'], 'Continent'), f('in', ['Europe'], 'Continent')], profile);
    expect(state.filters.map((x) => [x.op, x.value])).toEqual([['lt', 9], ['gt', 2], ['in', ['Europe']]]);
  });
  it('names the values when one does not exist', () => {
    expect(error(bar, { type: 'add_filter', filter: { column: 'Continent', op: 'eq', value: 'Atlantis' } })).toMatch(/Its values are: Europe, Asia, Africa, South America/);
    expect(error(bar, { type: 'add_filter', filter: { column: 'Continent', op: 'gt', value: 3 } })).toMatch(/needs a number or date column/);
    expect(error(bar, { type: 'add_filter', filter: { column: 'GDP', op: 'gt', value: 'lots' } })).toMatch(/needs a number/);
  });
  it('removes one filter or all', () => {
    const on = act(bar, { type: 'add_filter', filter: { column: 'GDP', op: 'gt', value: 5 } }).state;
    expect(act(on, { type: 'remove_filter', column: 'gdp' }).state.filters).toEqual([]);
    expect(act(on, { type: 'clear_filters' }).state.filters).toEqual([]);
    expect(error(on, { type: 'remove_filter', column: 'Continent' })).toMatch(/Filtered columns: GDP/);
  });
});

describe('levels and nodes', () => {
  it('adds, moves, removes and sets levels', () => {
    expect(act(tree, { type: 'add_level', column: 'Island', index: 0 })).toMatchObject({ state: { encoding: { levels: ['Island', 'Continent', 'Region'] } }, summary: 'Added Island as the first level' });
    expect(act(tree, { type: 'move_level', column: 'Region', index: 0 })).toMatchObject({ state: { encoding: { levels: ['Region', 'Continent'] } }, summary: 'Moved Region to the first level' });
    expect(act(tree, { type: 'remove_level', column: 'Continent' }).state.encoding.levels).toEqual(['Region']);
    expect(error(tree, { type: 'add_level', column: 'Region' })).toMatch(/already a level/);
    expect(error(bar, { type: 'add_level', column: 'Region' })).toMatch(/no levels/);
  });
  it('folds and unfolds, and forgets folds when earlier levels change', () => {
    const folded = act(tree, { type: 'toggle_node', path: 'Asia' });
    expect(folded).toMatchObject({ state: { collapsed: ['Asia'] }, summary: 'Folded Asia' });
    expect(act(folded.state, { type: 'toggle_node', path: 'Asia' }).state.collapsed).toEqual([]);
    expect(act(folded.state, { type: 'add_level', column: 'Island' }).state.collapsed).toEqual(['Asia']);
    expect(act(folded.state, { type: 'move_level', column: 'Region', index: 0 }).state.collapsed).toEqual([]);
    expect(act(folded.state, { type: 'expand_all' }).state.collapsed).toEqual([]);
  });
});

describe('applyActions, reset and validateState', () => {
  it('joins summaries and never changes its input', () => {
    const before = structuredClone(bar);
    const { summary } = applyActions(bar, [{ type: 'group_by', column: 'Island' }, { type: 'set_sort', by: 'value' }, { type: 'set_limit', limit: 3 }], profile);
    expect(summary).toBe('Grouped by Island, then sorted by value, largest first, then kept the top 3');
    expect(bar).toEqual(before);
  });
  it('sets the measure before the aggregate that needs it', () => {
    const counting = act(bar, { type: 'set_encoding', role: 'y', column: null }).state;
    const { state } = applyActions(counting, [{ type: 'set_aggregate', aggregate: 'sum' }, { type: 'set_encoding', role: 'y', column: 'GDP' }], profile);
    expect(state).toMatchObject({ aggregate: 'sum', encoding: { y: 'GDP' } });
  });
  it('resets to the default state', () => {
    expect(act(act(bar, { type: 'set_limit', limit: 2 }).state, { type: 'reset' }).state).toEqual(defaultState('bar', profile));
  });
  it('finds what is wrong with a state', () => {
    expect(validateState(bar, profile)).toBeNull();
    expect(validateState({ ...bar, encoding: { x: 'Nope' } }, profile)).toMatch(/no column "Nope"/);
    expect(validateState({ ...bar, chartType: 'nope' }, profile)).toMatch(/no chart type/);
    expect(validateState({ ...bar, limit: -1 }, profile)).toMatch(/limit/);
    expect(validateState({ ...bar, options: { bins: 3 } }, profile)).toMatch(/no option "bins"/);
  });
});
