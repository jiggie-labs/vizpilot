import { expect, test, type Page } from '@playwright/test';
import { canvas, chatPanel, expectDrawn, expectEmpty, getViz, say, signUp, watch } from '../helpers';

/** Made-up orders: 80 rows with a number, a date, a category and a text column. */
const ORDERS = ['Order,Placed,Shop,Note,Total', ...Array.from({ length: 80 }, (_, i) => {
  const day = new Date(Date.UTC(2024, 0, 1 + i * 4)).toISOString().slice(0, 10);
  return `${i + 1},${day},${['North', 'South', 'East', 'West'][i % 4]},${i % 8 === 0 ? 'rush' : 'normal'} delivery number ${i + 1},${10 + i}`;
})].join('\n');

async function upload(page: Page) {
  await page.goto('/');
  await page.getByLabel('Dataset file').setInputFiles({ name: 'made-up-orders.csv', mimeType: 'text/csv', buffer: Buffer.from(ORDERS) });
  await expect(page).toHaveURL(/\/datasets\//);
}

const controls = (page: Page) => page.getByRole('complementary', { name: 'Chart controls' });
const subtitle = (page: Page) => canvas(page).locator('.viz-subtitle');

async function addFilter(page: Page, column: string, condition: string, ...values: string[]) {
  await controls(page).getByRole('button', { name: 'Add a filter' }).click();
  await controls(page).locator('form.add-filter select').first().selectOption(column);
  await controls(page).locator('form.add-filter select').nth(1).selectOption({ label: condition });
  if (values.length === 2) {
    await controls(page).getByLabel('From').fill(values[0]!);
    await controls(page).getByLabel('To', { exact: true }).fill(values[1]!);
  } else await controls(page).getByLabel('Value', { exact: true }).fill(values[0]!);
  await controls(page).getByRole('button', { name: 'Add filter', exact: true }).click();
}

test('upload, the dataset page, each kind of filter, history and the empty chart', async ({ page }) => {
  const noErrors = watch(page);
  await signUp(page);
  await upload(page);

  await expect(page.getByRole('heading', { name: 'Charts that fit this data' })).toBeVisible();
  const columns = page.getByRole('region', { name: 'Column summary' });
  for (const [name, type] of [['Total', 'number'], ['Placed', 'date'], ['Shop', 'category'], ['Note', 'text']]) {
    await expect(columns.getByRole('row', { name: new RegExp(`^${name} ${type}`) })).toBeVisible();
  }
  await expect(page.getByRole('region', { name: 'First rows' }).getByRole('row')).toHaveCount(51);

  await page.getByRole('button', { name: 'Use a Bar chart' }).click();
  await expect(page).toHaveURL(/\/v\//);
  const id = page.url().split('/v/')[1]!;
  await controls(page).getByLabel(/^(Categories|Category|Bars)/).first().selectOption('Shop');
  await expectDrawn(canvas(page), 4);

  await addFilter(page, 'Total', 'is at least', '50');
  await expect(subtitle(page)).toContainText('Total at least 50');
  await addFilter(page, 'Placed', 'is between', '2024-03-01', '2024-10-31');
  await expect(subtitle(page)).toContainText('Placed between');
  await addFilter(page, 'Note', 'contains', 'rush');
  await expect(subtitle(page)).toContainText('Note contains rush');
  await expectDrawn(canvas(page));
  await expect.poll(async () => (await getViz(page, id)).state.filters.map((f) => f.op)).toEqual(['gte', 'between', 'contains']);

  // Nothing is left: the chart says which filter did it, and offers the way back.
  await addFilter(page, 'Total', 'is at most', '20');
  await expectEmpty(canvas(page), /No rows match the filters together.*adding "Total at most 20" removes/);
  await canvas(page).getByRole('button', { name: 'Undo the last change' }).click();
  await expectDrawn(canvas(page));
  await page.getByRole('button', { name: 'Redo' }).click();
  await canvas(page).getByRole('button', { name: 'Remove the filter on Total' }).click();
  await expect(subtitle(page)).not.toContainText('at most');
  await expectDrawn(canvas(page));

  const steps = (await getViz(page, id)).steps.length;
  await page.getByRole('button', { name: 'History' }).click();
  const history = page.getByRole('complementary', { name: 'History' });
  await expect(history.getByRole('listitem')).toHaveCount(steps);
  await history.getByRole('listitem').first().getByRole('button').click();
  await expect(subtitle(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect.poll(async () => (await getViz(page, id)).head).toBe(1);
  await page.reload();
  await expect.poll(async () => (await getViz(page, id)).head).toBe(1);
  await expectDrawn(canvas(page));
  noErrors();
});

test('the assistant says why the chart came out empty', async ({ page }) => {
  const noErrors = watch(page);
  await signUp(page);
  await page.goto('/');
  await page.getByRole('button', { name: /Wealth and health/ }).click();
  await expectDrawn(canvas(page), 20);
  await page.getByRole('button', { name: 'Ask the assistant' }).click();
  const reply = await say(page, 'filter Year > 3000');
  expect(reply).toContain('The chart is empty.');
  expect(reply).toContain('Year runs from 1952 to 2007');
  const chart = chatPanel(page).locator('.chat-chart');
  await expectEmpty(chart, /No rows match/);
  await chart.getByRole('button', { name: 'Undo the last change' }).click();
  await expectDrawn(chart, 20);
  noErrors();
});
