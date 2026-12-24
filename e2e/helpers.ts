import { randomUUID } from 'node:crypto';
import { expect, type Locator, type Page } from '@playwright/test';
import { MARKS } from '../web/src/charts/drawn';
import type { Visualization, VizAction } from '../shared/api';

export const HEADERS = { 'X-Requested-With': 'vizpilot' };

/** A new account on the local copy. */
export function newPerson() {
  return { name: 'Test Person', email: `test-${randomUUID()}@example.com`, password: randomUUID() };
}

export async function signUp(page: Page) {
  const person = newPerson();
  const res = await page.request.post('/api/auth/signup', { headers: HEADERS, data: person });
  expect(res.ok(), await res.text()).toBeTruthy();
  return person;
}

/** Collects what goes wrong in the page. Call the result at the end of the test. */
export function watch(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`page: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()} ${m.location().url}`); });
  page.on('response', (r) => { if (r.status() >= 500) errors.push(`${r.status()} ${r.url()}`); });
  return () => expect(errors, 'errors in the page').toEqual([]);
}

/** How many marks can be seen: they have a size, are not transparent, and are within the chart's box. */
export function visibleMarks(chart: Locator): Promise<number> {
  return chart.locator('.viz').first().evaluate((viz, selector) => {
    const body = viz.querySelector('.viz-body');
    if (!body) return 0;
    const box = body.getBoundingClientRect();
    return [...body.querySelectorAll(selector)].filter((el) => {
      const r = el.getBoundingClientRect();
      if (!(r.width > 0.5 || r.height > 0.5)) return false;
      if (r.right < box.left || r.left > box.right || r.bottom < box.top || r.top > box.bottom) return false;
      for (let at: Element | null = el; at && at !== body; at = at.parentElement) {
        const style = getComputedStyle(at);
        if (style.opacity === '0' || style.visibility === 'hidden' || style.display === 'none') return false;
      }
      return true;
    }).length;
  }, MARKS);
}

export const canvas = (page: Page) => page.locator('section.canvas');

/** The plot has marks on it, and doesn't say it has nothing to show. */
export async function expectDrawn(chart: Locator, atLeast = 1) {
  await expect.poll(() => visibleMarks(chart), { message: 'visible marks on the plot' }).toBeGreaterThanOrEqual(atLeast);
  await expect(chart.locator('.viz-empty')).toHaveCount(0);
}

export async function expectEmpty(chart: Locator, reason: RegExp) {
  await expect(chart.locator('.viz-empty')).toContainText(reason);
}

export async function getViz(page: Page, id: string): Promise<Visualization> {
  const res = await page.request.get(`/api/visualizations/${id}`);
  expect(res.ok(), await res.text()).toBeTruthy();
  return (await res.json()).visualization;
}

/** A chart set up without the assistant, so that each test starts from the same place. Signed in only. */
export async function makeViz(page: Page, datasetId: string, chartType: string, actions: VizAction[] = []) {
  const made = await page.request.post('/api/visualizations', { headers: HEADERS, data: { datasetId, chartType } });
  expect(made.ok(), await made.text()).toBeTruthy();
  let viz: Visualization = (await made.json()).visualization;
  if (actions.length) {
    const res = await page.request.post(`/api/visualizations/${viz.id}/actions`, { headers: HEADERS, data: { rev: viz.rev, actions } });
    expect(res.ok(), await res.text()).toBeTruthy();
    viz = (await res.json()).visualization;
  }
  return viz;
}

export const chatPanel = (page: Page) => page.getByRole('dialog', { name: 'Assistant' });

/** Types a message, waits for the answer, and returns it. */
export async function say(page: Page, message: string): Promise<string> {
  const panel = chatPanel(page);
  const replies = panel.locator('.msg-assistant .bubble:not(.typing)');
  const before = await replies.count();
  const input = panel.getByLabel('Message to the assistant');
  await input.fill(message);
  await input.press('Enter');
  await expect(replies).toHaveCount(before + 1);
  await expect(panel.locator('.typing')).toHaveCount(0);
  return (await replies.last().innerText()).trim();
}
