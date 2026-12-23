import { describe, expect, it } from 'vitest';
import { big, countries, load, sales } from './fixtures';
import {
  ACTION_SCHEMA, applyActions, CHART_SPECS, computeView, defaultState, describeChartType, describeProfile, describeState, describeView, getChartSpec, parseActions, recommendCharts, VizError, type VizAction,
} from './index';

function described(data: typeof countries, chartType: string, actions: VizAction[] = []): string {
  const { state } = applyActions(defaultState(chartType, data.profile), actions, data.profile);
  return describeView(state, computeView(state, data.rows, data.profile), data.profile);
}

describe('describe', () => {
  it('stays short for every chart type', () => {
    for (const data of [countries, sales, big]) for (const spec of CHART_SPECS) expect(described(data, spec.id).length, spec.id).toBeLessThan(2500);
  });
  it('gives concrete numbers', () => {
    const bar = described(countries, 'bar', [{ type: 'set_encoding', role: 'x', column: 'Continent' }, { type: 'set_encoding', role: 'y', column: 'GDP' }, { type: 'set_aggregate', aggregate: 'sum' }]);
    expect(bar).toContain('Total GDP by Continent');
    expect(bar).toMatch(/Asia 25,600 \(65\.5%\)/);
    expect(described(countries, 'scatter')).toMatch(/r = -?\d\.\d\d/);
    expect(described(countries, 'histogram')).toMatch(/first quartile/);
    expect(described(countries, 'box')).toMatch(/middle half/);
    expect(described(sales, 'multi_line')).toMatch(/North: starts at 100 \(2020-01-01\), ends at 330 \(2021-12-01\), change \+230 \(\+230%\)/);
    expect(described(countries, 'treelike', [{ type: 'set_levels', columns: ['Continent', 'Region'] }])).toMatch(/- Asia: 3 rows, 30% of all\n.*Eastern Asia 66\.7%/);
  });
  it('passes on why nothing is drawn, and warns about shares of a mean', () => {
    expect(described(countries, 'bar', [{ type: 'add_filter', filter: { column: 'GDP', op: 'gt', value: 1e9 } }])).toMatch(/Nothing is drawn\. No rows match/);
    expect(described(countries, 'pie', [{ type: 'set_encoding', role: 'y', column: 'GDP' }, { type: 'set_aggregate', aggregate: 'mean' }])).toMatch(/Caution/);
  });
  it('describes the settings and the dataset', () => {
    const { state } = applyActions(defaultState('treelike', countries.profile), [{ type: 'set_levels', columns: ['Continent', 'Region'] }, { type: 'add_filter', filter: { column: 'GDP', op: 'gte', value: 100 } }], countries.profile);
    const text = describeState(state, countries.profile);
    expect(text).toContain('levels (Tree levels): 0: Continent, 1: Region');
    expect(text).toContain('Filters: GDP at least 100');
    expect(describeProfile(countries.profile)).toMatch(/10 rows, 7 columns:[\s\S]*- Continent \[category\]: 4 distinct values; values: Europe \(4\)/);
  });
  it('has a full guide for all 20 types', () => {
    expect(CHART_SPECS).toHaveLength(20);
    expect(new Set(CHART_SPECS.map((s) => s.id)).size).toBe(20);
    for (const { id, guide } of CHART_SPECS) {
      expect(guide.recipes.length, id).toBeGreaterThanOrEqual(3);
      for (const part of [guide.howToRead, guide.goodFor, guide.notGoodFor, guide.interactions]) expect(part.length, id).toBeGreaterThan(0);
      expect(describeChartType(id)).toContain('Recipes:');
    }
    expect(() => getChartSpec('nope')).toThrow(VizError);
  });
});

describe('recommendCharts', () => {
  const top = (data: typeof countries) => recommendCharts(data.profile);
  const find = (data: typeof countries, id: string) => top(data).find((r) => r.chartType === id)!;
  it('scores every type once, best first', () => {
    const recs = top(countries);
    expect(recs).toHaveLength(20);
    expect(recs.map((r) => r.score)).toEqual(recs.map((r) => r.score).sort((a, b) => b - a));
    expect(recs.every((r) => r.score >= 0 && r.score <= 1 && r.reason)).toBe(true);
  });
  it('suggests lines for dates with groups', () => {
    expect(top(sales)[0]).toMatchObject({ chartType: 'multi_line', state: { encoding: { x: 'Date', y: 'Revenue', color: 'Shop' } } });
  });
  it('suggests a tree for several category columns', () => {
    const survey = load(Array.from({ length: 60 }, (_, i) => ({ Team: `t${i % 3}`, Role: `r${i % 4}`, City: `c${i % 5}` })));
    expect(top(survey)[0]!.chartType).toBe('treelike');
    expect(find(survey, 'scatter')).toMatchObject({ score: 0, reason: 'Needs two number columns.' });
    expect(find(survey, 'line')).toMatchObject({ score: 0, reason: 'Needs a date or number column for the horizontal axis.' });
  });
  it('suggests a scatter plot for numbers only', () => {
    const numbers = load(Array.from({ length: 80 }, (_, i) => ({ a: i * 1.5, b: (i * 7) % 90 })));
    expect(top(numbers)[0]!.chartType).toBe('scatter');
    expect(find(numbers, 'treelike').score).toBe(0);
  });
  it('never recommends a chart that comes out empty', () => {
    for (const data of [countries, sales, big]) {
      for (const r of top(data)) if (r.score > 0) expect(computeView(r.state, data.rows, data.profile).kind, r.chartType).not.toBe('empty');
    }
  });
});

describe('parseActions', () => {
  it('accepts a list, one action, a wrapper and JSON text', () => {
    const one: VizAction = { type: 'set_limit', limit: 10 };
    for (const input of [[one], one, { actions: [one] }, JSON.stringify([one]), JSON.stringify(one)]) expect(parseActions(input)).toEqual([one]);
  });
  it('forgives common slips by models', () => {
    expect(parseActions([
      { type: 'add_filter', column: 'GDP', op: '>=', value: 5 }, { type: 'set_aggregate', aggregate: 'average' }, { type: 'set_chart_type', chartType: 'Pie chart' }, { type: 'set_sort', by: 'value', order: 'descending', extra: 1 },
    ])).toEqual([
      { type: 'add_filter', filter: { column: 'GDP', op: 'gte', value: 5 } }, { type: 'set_aggregate', aggregate: 'mean' }, { type: 'set_chart_type', chartType: 'pie' }, { type: 'set_sort', by: 'value', order: 'desc' },
    ]);
  });
  it.each([
    ['{oops', /not valid JSON/], [[], /no actions/], [null, /must be an object/], [{ type: 'explode' }, /Choose one of: set_chart_type/],
    [{ type: 'group_by' }, /needs "column"/], [{ type: 'set_encoding', role: 'levels', column: 'a' }, /set_levels/], [{ type: 'set_encoding', role: 'z', column: 'a' }, /x, y, color, size/],
    [{ type: 'set_limit', limit: 1.5 }, /whole number/], [{ type: 'set_limit' }, /whole number/], [{ type: 'add_filter', filter: { column: 'a', op: 'near', value: 1 } }, /in, not_in/],
    [{ type: 'add_filter', filter: { column: 'a', op: 'eq', value: { a: 1 } } }, /filter "value"/], [{ type: 'set_levels', columns: 'a' }, /list of column names/],
    [[{ type: 'reset' }, { type: 'set_sort', by: 'size' }], /Action 2: .*value, label, none/],
  ])('rejects %j', (input, message) => {
    expect(() => parseActions(input)).toThrow(VizError);
    expect(() => parseActions(input)).toThrow(message);
  });
  it('has a schema that names every action type', () => {
    const { properties } = ACTION_SCHEMA as { properties: { type: { enum: string[] } } };
    expect(properties.type.enum).toHaveLength(17);
    expect(() => JSON.stringify(ACTION_SCHEMA)).not.toThrow();
  });
});
