import { expect, test } from '@playwright/test';
import { CHART_SPECS } from 'vizkit';
import { signUp, watch } from '../helpers';

const names = [...CHART_SPECS].map((s) => s.name).sort((a, b) => a.localeCompare(b));

test('a guest groups the chart types, reads about one and picks a dataset', async ({ page }) => {
  const check = watch(page);
  await page.goto('/charts');
  await expect(page.getByRole('heading', { level: 2, name: 'Compare values' })).toBeVisible();
  await expect(page.locator('.type-card')).toHaveCount(CHART_SPECS.length);
  await expect(page.locator('a a, a button, button a, button button')).toHaveCount(0);

  await page.getByRole('radio', { name: 'Origin' }).check();
  await expect(page).toHaveURL(/\?group=origin$/);
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(['Original designs', 'Adapted designs', 'Standard charts']);
  await expect(page.getByRole('region', { name: 'Original designs' })).toContainText('Original, by Sigfried Gold');
  await expect(page.getByRole('region', { name: 'Adapted designs' })).toContainText('Adapted, by Wongsuphasawat et al., University of Maryland HCIL');

  // By keyboard: the arrows move between the radios.
  await page.getByRole('radio', { name: 'Origin' }).press('ArrowRight');
  await expect(page).toHaveURL(/\?group=none$/);
  await page.reload();
  await expect(page.getByRole('radio', { name: 'None (by name)' })).toBeChecked();
  await expect(page.locator('.type-card strong')).toHaveText(names);

  await page.getByRole('link', { name: 'Treelike', exact: true }).click();
  await expect(page).toHaveURL(/\/charts\/treelike$/);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Treelike' })).toBeVisible();
  for (const name of ['Origin: original', 'What this version adds', 'Columns it needs', 'How to use it']) {
    await expect(page.getByRole('heading', { name })).toBeVisible();
  }
  await expect(page.getByRole('link', { name: 'Sigfried Gold' })).toHaveAttribute('href', 'https://sigfried.github.io/blog/treelike/');
  await page.getByRole('button', { name: 'Choose a dataset' }).click();
  await expect(page.getByRole('dialog', { name: 'Treelike: choose a dataset' }).locator('.data-list button').first()).toBeEnabled();
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'All chart types' }).click();
  await expect(page).toHaveURL(/\/charts\?group=none$/);
  check();
});

test('the card’s button opens the picker, and a phone fits both pages', async ({ page }) => {
  await signUp(page);
  await page.setViewportSize({ width: 375, height: 812 });
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  await page.goto('/charts');
  await expect(page.locator('.type-card')).toHaveCount(CHART_SPECS.length);
  expect(await fits()).toBe(true);
  await page.getByRole('button', { name: 'Choose a dataset for Bar chart' }).click();
  await expect(page.getByRole('dialog', { name: 'Bar chart: choose a dataset' })).toBeVisible();
  await expect(page).toHaveURL(/\/charts$/);
  for (const { id, name } of CHART_SPECS) {
    await page.goto(`/charts/${id}`);
    await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
    expect(await fits(), id).toBe(true);
  }
});

test('an unknown chart type is not found', async ({ page }) => {
  await page.goto('/charts/nope');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
});
