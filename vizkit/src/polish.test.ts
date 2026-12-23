import { describe, expect, it } from 'vitest';
import { countries, load, sales } from './fixtures';
import { applyActions, CHART_SPECS, defaultState, getChartSpec, recommendCharts, type VizAction } from './index';

const run = (actions: VizAction[]) => applyActions(defaultState('bar', countries.profile), [{ type: 'set_encoding', role: 'y', column: null }, ...actions], countries.profile);
const summary = (actions: VizAction[]) => applyActions(run([]).state, actions, countries.profile).summary;

describe('applyActions summaries', () => {
  const y: VizAction = { type: 'set_encoding', role: 'y', column: 'Population' };
  it('says a measure and its aggregate once, as where they ended', () => {
    expect(summary([y, { type: 'set_aggregate', aggregate: 'sum' }])).toBe('Set the measure to the sum of Population');
    expect(summary([y, { type: 'set_aggregate', aggregate: 'median' }])).toBe('Set the measure to the median of Population');
    expect(summary([{ type: 'set_aggregate', aggregate: 'sum' }, y])).toBe('Set the measure to the sum of Population');
  });
  it('drops a change that repeats the one before, and keeps different ones', () => {
    const limit: VizAction = { type: 'set_limit', limit: 3 };
    expect(summary([limit, limit])).toBe('Kept the top 3');
    expect(summary([y, limit])).toMatch(/^Set the measure to the \w+ of Population, then kept the top 3$/);
  });
});

describe('line and area defaults', () => {
  const trends = ['line', 'multi_line', 'area', 'stacked_area'];
  const rows = (extra: (i: number) => Record<string, unknown>) => load(Array.from({ length: 40 }, (_, i) => ({ Team: `t${i % 3}`, Score: (i * 13) % 97, ...extra(i) })));
  it('puts a date on the axis before a year, and a year before other numbers', () => {
    const both = rows((i) => ({ Year: 2000 + (i % 10), When: `2024-01-${String((i % 3) + 1).padStart(2, '0')}` }));
    const year = rows((i) => ({ Year: 2000 + (i % 10) }));
    for (const id of trends) {
      expect(defaultState(id, both.profile).encoding.x, id).toBe('When');
      expect(defaultState(id, year.profile).encoding.x, id).toBe('Year');
    }
  });
  it('scores them low, but above zero, when a number is all there is for the axis', () => {
    const none = rows(() => ({}));
    for (const id of trends) {
      const found = recommendCharts(none.profile).find((r) => r.chartType === id)!;
      expect(found.score, id).toBeGreaterThan(0);
      expect(found.score, id).toBeLessThanOrEqual(0.2);
      expect(found.reason).toContain('There is no date or year column');
    }
    expect(recommendCharts(sales.profile).find((r) => r.chartType === 'line')!.score).toBeGreaterThan(0.5);
  });
});

describe('chart specs', () => {
  it('leaves the direction of bars and lollipops automatic', () => {
    for (const id of ['bar', 'grouped_bar', 'stacked_bar', 'lollipop']) {
      const option = getChartSpec(id).options.find((o) => o.key === 'orientation')!;
      expect(option.default, id).toBe('auto');
      expect(option.choices!.map((c) => c.value)).toEqual(['auto', 'vertical', 'horizontal']);
    }
  });
  it('declares what the treelike pie arcs are a share of', () => {
    const option = getChartSpec('treelike').options.find((o) => o.key === 'share_of')!;
    expect(option).toMatchObject({ default: 'total', choices: [{ value: 'total' }, { value: 'parent' }] });
  });
  it('mentions filtering by click wherever a click filters', () => {
    // A single line or area has no legend and no marks to click.
    for (const spec of CHART_SPECS.filter((s) => !['line', 'area'].includes(s.id))) {
      expect(spec.guide.interactions.join(' '), spec.id).toMatch(/exclude/);
    }
  });
  it('says what happens to parts cut by a limit', () => {
    for (const id of ['treemap', 'sunburst']) expect(getChartSpec(id).guide.howToRead.join(' ')).toContain('grey "+N more"');
  });
});
