import { expect, test } from '@playwright/test';
import { canvas, chatPanel, expectDrawn, newPerson, say, watch } from '../helpers';

test('a guest opens an example, changes it, keeps it, and has two messages', async ({ page }) => {
  const noErrors = watch(page);
  await page.goto('/');
  await page.getByRole('button', { name: /Where Americans work/ }).click();
  await expect(page).toHaveURL(/\/v\//);
  await expect(page.getByText('Saved in this browser')).toBeVisible();
  await expectDrawn(canvas(page), 10);

  await page.getByRole('complementary', { name: 'Chart controls' }).getByLabel('Show only the first').fill('3');
  await page.keyboard.press('Enter');
  await expect(canvas(page).locator('.viz-subtitle')).toContainText('Top 3');
  // The change shows before it is stored.
  await expect(page.getByText('Saved in this browser')).toBeVisible();
  await page.reload();
  await expect(canvas(page).locator('.viz-subtitle')).toContainText('Top 3');
  await expectDrawn(canvas(page), 3);

  await page.getByRole('button', { name: 'Ask the assistant' }).click();
  await expect(chatPanel(page).getByText('2 free messages left')).toBeVisible();
  expect(await say(page, 'show all')).toMatch(/limit|all/i);
  await expect(chatPanel(page).getByText('1 free message left')).toBeVisible();
  await say(page, 'how do I read this chart?');
  await expect(chatPanel(page).getByText("You've used your free messages")).toBeVisible();
  noErrors();
});

test('sign up, sign out and sign in', async ({ page }) => {
  const noErrors = watch(page);
  const person = newPerson();
  await page.goto('/signup');
  await page.getByLabel('Name').fill(person.name);
  await page.getByLabel('Email').fill(person.email);
  await page.getByLabel('Password').fill(person.password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  // Signing out while Home is still loading lets its requests come back as 401s.
  await expect(page.getByText('Nothing here yet.')).toBeVisible();
  await page.waitForLoadState('networkidle');

  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('link', { name: 'Sign up / Sign in' }).click();
  await page.getByRole('link', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.getByLabel('Email').fill(person.email);
  await page.getByLabel('Password').fill(person.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  noErrors();
});
