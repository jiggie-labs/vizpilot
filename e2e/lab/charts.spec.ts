import { expect, test } from '@playwright/test';
import { CHART_SPECS } from 'vizkit';
import { expectDrawn, expectEmpty, watch } from '../helpers';

/** Every chart type as the app draws it (vizkit's own views), in both themes. The pictures are kept in the report. */
for (const theme of ['light', 'dark'] as const) {
  for (const { id } of CHART_SPECS) {
    test(`${id}, ${theme}`, async ({ page }, info) => {
      const noErrors = watch(page);
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(`/chart-lab.html?real&only=${id}`);
      const card = page.locator(`section#${id}`);
      await expectDrawn(card);
      const background = await card.evaluate((el) => getComputedStyle(el).backgroundColor);
      const brightness = background.match(/\d+/g)!.slice(0, 3).reduce((a, n) => a + Number(n), 0) / 3;
      if (theme === 'light') expect(brightness).toBeGreaterThan(180);
      else expect(brightness).toBeLessThan(80);
      await info.attach(`${id}-${theme}.png`, { body: await card.screenshot({ path: info.outputPath(`${id}-${theme}.png`) }), contentType: 'image/png' });
      noErrors();
    });
  }
}

// The app looks at what was drawn a moment after drawing, for faults the data can't explain.
test('no chart type is taken for a blank one', async ({ page }) => {
  await page.goto('/chart-lab.html?real');
  await expect(page.locator('section')).toHaveCount(CHART_SPECS.length);
  await page.waitForTimeout(2500);
  await expect(page.locator('.viz-empty')).toHaveCount(0);
});

test('Treelike, and no other chart, links to its author', async ({ page }) => {
  await page.goto('/chart-lab.html?real');
  await expect(page.locator('section')).toHaveCount(CHART_SPECS.length);
  const credit = page.getByRole('link', { name: 'Treelike by Sigfried Gold' });
  await expect(credit).toHaveCount(1);
  await expect(credit).toHaveAttribute('href', 'https://sigfried.github.io/blog/treelike/');
});

test('a chart that draws nothing, with no reason to, says it looks like a bug', async ({ page }) => {
  await page.goto('/chart-lab.html?real&only=bar');
  // Stands in for a fault in a renderer.
  await page.addStyleTag({ content: '.viz-mark { display: none }' });
  await expectEmpty(page.locator('section#bar'), /looks like a bug/);
});
