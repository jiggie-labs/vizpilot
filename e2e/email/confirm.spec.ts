/** Signing up, confirming the address from the mailed link, and publishing, where email can be sent. */
import { expect, test, type Page } from '@playwright/test';
import { makeViz, newPerson, watch } from '../helpers';

async function mailedLink(page: Page, to: string): Promise<string> {
  const mails: { text: string }[] = await (await page.request.get(`/test/mail?to=${encodeURIComponent(to)}`)).json();
  return mails.at(-1)!.text.match(/http:\/\/\S+/)![0];
}

test('sign up, confirm in another browser, then publish', async ({ page, browser }) => {
  const errors = watch(page);
  const person = newPerson();
  await page.goto('/signup');
  await page.getByLabel('Name').fill(person.name);
  await page.getByLabel('Email').fill(person.email);
  await page.getByLabel('Password').fill(person.password);
  await page.getByRole('button', { name: 'Create account' }).click();

  // The account works at once, with a reminder.
  const reminder = page.getByRole('region', { name: 'Confirm your email address' });
  await expect(reminder).toContainText(person.email);
  await reminder.getByRole('button', { name: 'Send a confirmation link' }).click();
  await expect(reminder.getByRole('button', { name: 'Sent. Check your inbox' })).toBeDisabled();

  const viz = await makeViz(page, 'ds-penguins', 'bar');
  await page.goto(`/v/${viz.id}`);
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('first confirm your email address');
  await expect(dialog.getByRole('button', { name: 'Publish', exact: true })).toBeDisabled();

  // Another browser, signed out. Opening the link confirms nothing: the button does.
  const elsewhere = await browser.newContext();
  const other = await elsewhere.newPage();
  // Not `watch`: the browser logs the 403 that asks for the password.
  const broken: string[] = [];
  other.on('pageerror', (e) => broken.push(e.message));
  await other.goto(await mailedLink(page, person.email));
  await expect(other.getByRole('button', { name: 'Confirm my address' })).toBeVisible();
  expect((await (await page.request.get('/api/auth/me')).json()).user.unconfirmed).toBe(true);
  await expect(other.getByRole('link', { name: 'I didn\'t make this account' })).toHaveAttribute('href', '/forgot');
  await other.getByRole('button', { name: 'Confirm my address' }).click();
  // Signed out here, so the password is asked for too.
  await other.getByLabel('Password').fill(person.password);
  await other.getByRole('button', { name: 'Confirm my address' }).click();
  await expect(other.getByRole('status')).toContainText('confirmed');
  await expect(other.getByRole('link', { name: 'Go to sign in' })).toBeVisible();
  expect(broken, 'errors in the other browser').toEqual([]);
  await elsewhere.close();

  // Back in the first tab.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(reminder).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(dialog.getByLabel('Public link')).toBeVisible();
  errors();
});
