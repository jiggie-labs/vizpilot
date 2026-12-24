/**
 * The assistant on the more complex charts. Each message is checked three ways: the chart's saved state shows the change
 * that was asked for, nothing went wrong in the page, and the plot has marks that can be seen (or, for the one request that
 * leaves nothing, says why). The messages are plain enough for the built-in assistant and for a model.
 */
import { expect, test, type Page } from '@playwright/test';
import type { VizAction, VizState } from 'vizkit';
import type { Visualization } from '../../shared/api';
import { chatPanel, expectDrawn, expectEmpty, getViz, HEADERS, makeViz, say, signUp, watch } from '../helpers';
import { target } from '../target';

const env = target();

interface Step {
  say: string;
  /** What the request should have done. */
  then: (state: VizState, before: VizState) => void;
  /** The request leaves nothing to draw, and the answer and the chart should both give this reason. */
  empty?: RegExp;
}

interface Case { name: string; dataset: string; chart: string; setup: VizAction[]; marks: number; steps: Step[] }

const filterOn = (state: VizState, column: string) => state.filters.filter((f) => f.column === column);
const values = (state: VizState, column: string) => filterOn(state, column).flatMap((f) => [f.value].flat().map(String));
const keeps = (column: string, ...wanted: string[]) => (s: VizState) => {
  const f = filterOn(s, column);
  expect(f.map((x) => x.op).every((op) => op === 'in' || op === 'eq'), `a filter keeping ${column}`).toBe(true);
  expect(values(s, column).sort()).toEqual([...wanted].sort());
};
const drops = (column: string, ...gone: string[]) => (s: VizState) => {
  expect(filterOn(s, column).map((x) => x.op).every((op) => op === 'not_in' || op === 'neq'), `a filter removing ${column}`).toBe(true);
  expect(values(s, column).sort()).toEqual([...gone].sort());
};
const noFilters = (s: VizState) => expect(s.filters).toEqual([]);
const hasLevels = (...levels: string[]) => (s: VizState) => expect(s.encoding.levels).toEqual(levels);
const undone = (check: Step['then']): Step => ({ say: 'undo', then: check });

/** Complex charts first. */
const CASES: Case[] = [
  {
    name: 'Treelike', dataset: 'ds-world-countries', chart: 'treelike', marks: 10,
    setup: [{ type: 'set_levels', columns: ['Continent', 'Government Form'] }],
    steps: [
      { say: 'nest by Region', then: hasLevels('Continent', 'Government Form', 'Region') },
      { say: 'remove Region from the tree', then: hasLevels('Continent', 'Government Form') },
      { say: 'only Europe', then: keeps('Continent', 'Europe') },
      { say: 'top 3', then: (s) => expect(s.limit).toBe(3) },
      { say: 'sum of Population', then: (s) => { expect(s.encoding.y).toBe('Population'); expect(s.aggregate).toBe('sum'); } },
      { say: 'filter Population > 100000000000', then: (s) => expect(filterOn(s, 'Population')).toHaveLength(1), empty: /No rows match/ },
      undone((s) => expect(filterOn(s, 'Population')).toHaveLength(0)),
      { say: 'clear filters', then: noFilters },
    ],
  },
  {
    name: 'Treemap', dataset: 'ds-world-cities', chart: 'treemap', marks: 5,
    setup: [{ type: 'set_levels', columns: ['Continent', 'Country'] }, { type: 'set_encoding', role: 'y', column: 'City Population' }, { type: 'set_aggregate', aggregate: 'sum' }],
    steps: [
      { say: 'only Asia', then: keeps('Continent', 'Asia') },
      { say: 'exclude China', then: drops('Country', 'China') },
      { say: 'top 5', then: (s) => expect(s.limit).toBe(5) },
      { say: 'nest by City', then: hasLevels('Continent', 'Country', 'City') },
      { say: 'filter City Population > 999999999', then: (s) => expect(filterOn(s, 'City Population')).toHaveLength(1), empty: /No rows match.*City Population/ },
      undone((s) => expect(filterOn(s, 'City Population')).toHaveLength(0)),
      { say: 'make it a sunburst', then: (s) => expect(s.chartType).toBe('sunburst') },
    ],
  },
  {
    name: 'Sunburst', dataset: 'ds-us-causes-of-death', chart: 'sunburst', marks: 5,
    setup: [{ type: 'set_levels', columns: ['Census Region', 'State'] }, { type: 'set_encoding', role: 'y', column: 'Deaths' }, { type: 'set_aggregate', aggregate: 'sum' }],
    steps: [
      { say: 'filter Year = 2017', then: (s) => expect(values(s, 'Year')).toEqual(['2017']) },
      { say: 'exclude West', then: drops('Census Region', 'West') },
      { say: 'nest by Cause of Death', then: hasLevels('Census Region', 'State', 'Cause of Death') },
      { say: 'top 4', then: (s) => expect(s.limit).toBe(4) },
      { say: 'filter Deaths > 100000000', then: (s) => expect(filterOn(s, 'Deaths')).toHaveLength(1), empty: /No rows match.*Deaths/ },
      undone((s) => expect(filterOn(s, 'Deaths')).toHaveLength(0)),
      { say: 'clear filters', then: noFilters },
    ],
  },
  {
    name: 'Stacked bars', dataset: 'ds-us-occupations', chart: 'stacked_bar', marks: 5,
    setup: [{ type: 'set_encoding', role: 'x', column: 'Major Group' }, { type: 'set_encoding', role: 'color', column: 'Pay Band' }, { type: 'set_encoding', role: 'y', column: 'Employment' }, { type: 'set_aggregate', aggregate: 'sum' }],
    steps: [
      { say: 'sort by value ascending', then: (s) => expect(s.sort).toEqual({ by: 'value', order: 'asc' }) },
      { say: 'top 8', then: (s) => expect(s.limit).toBe(8) },
      { say: 'only Management and Legal', then: keeps('Major Group', 'Management', 'Legal') },
      { say: 'filter Employment > 1000000000', then: (s) => expect(filterOn(s, 'Employment')).toHaveLength(1), empty: /No rows match.*Employment/ },
      undone((s) => expect(filterOn(s, 'Employment')).toHaveLength(0)),
      { say: 'clear filters', then: noFilters },
      { say: 'make it a grouped bar chart', then: (s) => expect(s.chartType).toBe('grouped_bar') },
    ],
  },
  {
    name: 'Box plot', dataset: 'ds-penguins', chart: 'box', marks: 2,
    setup: [{ type: 'set_encoding', role: 'x', column: 'Species' }, { type: 'set_encoding', role: 'y', column: 'Body Mass (g)' }],
    steps: [
      { say: 'only Female', then: keeps('Sex', 'Female') },
      { say: 'use Flipper Length (mm) for the y axis', then: (s) => expect(s.encoding.y).toBe('Flipper Length (mm)') },
      { say: 'use Island for the x axis', then: (s) => expect(s.encoding.x).toBe('Island') },
      { say: 'sort by value', then: (s) => expect(s.sort.by).toBe('value') },
      { say: 'exclude Dream', then: drops('Island', 'Dream') },
      { say: 'filter Year > 3000', then: (s) => expect(filterOn(s, 'Year')).toHaveLength(1), empty: /No rows match.*Year runs from/ },
      undone((s) => expect(filterOn(s, 'Year')).toHaveLength(0)),
      { say: 'clear filters', then: noFilters },
    ],
  },
  {
    name: 'Bubble', dataset: 'ds-gapminder', chart: 'bubble', marks: 20,
    setup: [{ type: 'set_encoding', role: 'x', column: 'GDP Per Capita' }, { type: 'set_encoding', role: 'y', column: 'Life Expectancy' }, { type: 'set_encoding', role: 'size', column: 'Population' }, { type: 'set_encoding', role: 'color', column: 'Continent' }],
    steps: [
      { say: 'filter Year = 2007', then: (s) => expect(values(s, 'Year')).toEqual(['2007']) },
      { say: 'only Africa and Asia', then: keeps('Continent', 'Africa', 'Asia') },
      { say: 'filter Life Expectancy > 200', then: (s) => expect(filterOn(s, 'Life Expectancy')).toHaveLength(1), empty: /No rows match.*Life Expectancy/ },
      undone((s) => expect(filterOn(s, 'Life Expectancy')).toHaveLength(0)),
      { say: 'use Population for the x axis', then: (s) => expect(s.encoding.x).toBe('Population') },
      { say: 'clear filters', then: noFilters },
      { say: 'make it a scatter plot', then: (s) => expect(s.chartType).toBe('scatter') },
    ],
  },
];

/** A model's answers need spacing: the app takes 20 messages a minute, and the agent service 15 runs. */
const PACE_MS = 4500;

async function signIn(page: Page) {
  if (!env.remote) return void (await signUp(page));
  const res = await page.request.post('/api/auth/login', { headers: HEADERS, data: { email: env.email, password: env.password } });
  expect(res.ok(), `sign in: ${res.status()}`).toBeTruthy();
}

for (const c of CASES) {
  test(`${c.name}: ${c.steps.length} requests`, async ({ page }, info) => {
    const noErrors = watch(page);
    await signIn(page);
    const made = await makeViz(page, c.dataset, c.chart, c.setup);
    const shot = async (label: string) => {
      const body = await chatPanel(page).screenshot();
      await info.attach(`${c.chart}-${label}.png`, { body, contentType: 'image/png' });
    };
    try {
      await page.goto(`/v/${made.id}`);
      await page.getByRole('button', { name: 'Ask the assistant' }).click();
      const chart = chatPanel(page).locator('.chat-chart');
      await expectDrawn(chart, c.marks);

      let viz: Visualization = made;
      for (const [i, step] of c.steps.entries()) {
        await test.step(step.say, async () => {
          if (env.remote) await page.waitForTimeout(PACE_MS);
          const reply = await say(page, step.say);
          await expect(chatPanel(page).locator('.notice-error')).toHaveCount(0);
          const before = viz.state;
          viz = await getViz(page, made.id);
          try {
            step.then(viz.state, before);
            if (step.empty) {
              expect(reply).toContain('The chart is empty.');
              expect(reply).toMatch(step.empty);
              await expectEmpty(chart, step.empty);
            } else {
              expect(reply).not.toContain('The chart is empty.');
              await expectDrawn(chart);
            }
          } catch (error) {
            await info.attach('reply.txt', { body: `${step.say}\n\n${reply}\n\n${JSON.stringify(viz.state, null, 2)}`, contentType: 'text/plain' });
            await shot(`failed-at-${i + 1}`);
            throw error;
          }
        });
      }
      await shot('end');
      noErrors();
    } finally {
      // An account that is kept would fill up, one chart a week for each case.
      if (env.remote) await page.request.delete(`/api/visualizations/${made.id}`, { headers: HEADERS });
    }
  });
}
