import { describe, expect, it } from 'vitest';
import { load } from './fixtures';
import { applyActions, computeView, defaultState, type EmptyView, type VizAction, type VizState } from './index';
import { blankReason, isBlank, NO_REASON } from './empty';

const data = load([
  { Shop: 'North', Kind: 'Fruit', Year: 2001, Sales: 10, Profit: -1, Zero: 0, Blank: '' },
  { Shop: 'North', Kind: 'Veg', Year: 2002, Sales: 20, Profit: -2, Zero: 0, Blank: '' },
  { Shop: 'South', Kind: 'Fruit', Year: 2002, Sales: '', Profit: -3, Zero: 0, Blank: '' },
  { Shop: 'South', Kind: 'Veg', Year: 2003, Sales: 0, Profit: -4, Zero: 0, Blank: '' },
]);

const run = (chartType: string, actions: VizAction[] = [], more: Partial<VizState> = {}) => {
  const { state } = applyActions({ ...defaultState(chartType, data.profile), ...more }, actions, data.profile);
  return computeView(state, data.rows, data.profile);
};
const why = (chartType: string, actions: VizAction[] = [], more: Partial<VizState> = {}) => {
  const view = run(chartType, actions, more);
  expect(view.kind).toBe('empty');
  return (view as EmptyView).message;
};
const set = (role: 'x' | 'y' | 'color' | 'size', column: string): VizAction => ({ type: 'set_encoding', role, column });
const only = (column: string, value: string | number): VizAction => ({ type: 'add_filter', filter: { column, op: 'eq', value } });
const sum: VizAction = { type: 'set_aggregate', aggregate: 'sum' };

describe('why a chart is empty', () => {
  it('names a filter that matches nothing, with the range it could use', () => {
    expect(why('bar', [{ type: 'add_filter', filter: { column: 'Year', op: 'gt', value: 3000 } }]))
      .toBe('No rows match the filter "Year above 3000": not one of the 4 rows in the dataset does. Year runs from 2001 to 2003. Remove or change that filter.');
  });
  it('names the filter that removes the last rows', () => {
    expect(why('bar', [only('Shop', 'North'), only('Year', 2003)]))
      .toBe('No rows match the filters together. 2 rows match "Shop is North", and adding "Year is 2003" removes all of them. Remove or loosen one of these.');
  });
  it('says when a column has no values in the rows left, or anywhere', () => {
    expect(why('histogram', [set('x', 'Sales'), only('Shop', 'South'), only('Kind', 'Fruit')])).toMatch(/No rows have a number in Sales among the 1 row that pass the filters \(Shop is South; Kind is Fruit\)/);
    expect(why('box', [set('y', 'Sales'), only('Shop', 'South'), only('Year', 2002)])).toMatch(/No rows have a number in Sales/);
    expect(why('bar', [set('x', 'Shop'), set('y', 'Sales'), sum, only('Shop', 'South'), only('Year', 2002)])).toMatch(/No rows have a number in Sales/);
  });
  it('says when every value is zero', () => {
    for (const chart of ['bar', 'treemap', 'sunburst']) expect(why(chart, [set('y', 'Zero'), sum])).toMatch(/^The sum of Zero is 0 everywhere/);
    expect(why('bar', [set('x', 'Shop'), set('y', 'Sales'), sum, only('Year', 2003)])).toMatch(/is 0 everywhere in the rows that pass the filters \(Year is 2003\)/);
    // A line at zero and a lollipop's dots can be seen.
    expect(run('lollipop', [set('y', 'Zero'), sum]).kind).toBe('series');
  });
  it('says when negative values cannot be drawn', () => {
    expect(why('treemap', [set('y', 'Profit'), sum])).toBe("Every Profit here is below zero, and a treemap can't draw a negative area. Pick another column, or use a bar chart.");
    expect(why('pie', [set('x', 'Shop'), set('y', 'Profit'), sum])).toMatch(/zero or below for every Shop, and a pie chart can't draw that/);
  });
  it('says when stacked areas have one place along the axis', () => {
    expect(why('stacked_area', [set('x', 'Year'), set('color', 'Shop'), only('Year', 2002)])).toMatch(/Only one value of Year is left \(2002\)/);
  });
  it('says when a log scale hides every point', () => {
    const logX: VizAction = { type: 'set_option', key: 'logX', value: true };
    expect(why('scatter', [set('x', 'Profit'), set('y', 'Year'), logX])).toMatch(/horizontal axis uses a log scale/);
  });
  it('says it looks like a bug when nothing explains it', () => {
    const state = defaultState('bar', data.profile);
    const view = run('bar');
    expect(view.kind).toBe('series');
    expect(blankReason(state, { kind: 'empty', labels: view.labels, message: '' }, data.rows, data.profile)).toBe(NO_REASON);
    expect(isBlank(state, view)).toBe(false);
    // A chart that fails to compute, rather than a crash.
    expect((computeView({ ...state, filters: null as never }, data.rows, data.profile) as EmptyView).message).toBe(NO_REASON);
  });
});
