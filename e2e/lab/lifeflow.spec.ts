import { expect, test } from '@playwright/test';
import { expectDrawn, watch } from '../helpers';

for (const width of [1360, 375]) {
  test(`LifeFlow at ${width} px: hover, the legend, and the keyboard`, async ({ page }, info) => {
    const noErrors = watch(page);
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/chart-lab.html?real&only=lifeflow');
    const card = page.locator('section#lifeflow');
    await expectDrawn(card);
    await expect(card.getByRole('link', { name: /LifeFlow by Wongsuphasawat/ })).toBeVisible();
    const marks = card.locator('.viz-mark > g');
    await expect(marks.first()).toHaveAttribute('aria-label', /^Opened, cases 90, 100% of all/);
    await marks.first().hover();
    await expect(page.getByRole('tooltip')).toContainText('Opened');
    await info.attach(`lifeflow-${width}.png`, { body: await card.screenshot({ path: info.outputPath(`lifeflow-${width}.png`) }), contentType: 'image/png' });
    // Nothing runs past the card.
    expect(await card.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);

    // Arrow keys move between bars; Enter offers to keep or exclude the event.
    await marks.first().focus();
    await page.keyboard.press('ArrowRight');
    await expect(marks.nth(1)).toBeFocused();
    await expect(marks.nth(1)).toHaveAttribute('aria-label', /→.*median time after Opened/);
    await page.keyboard.press('Enter');
    await page.getByRole('menuitem', { name: 'Exclude this' }).press('Enter');
    await expect(card.locator('header')).toContainText('Filtered to Event is not');

    await card.getByRole('button', { name: 'Table' }).click();
    await expect(card.getByRole('cell', { name: 'Opened', exact: true })).toBeVisible();
    noErrors();
  });
}
