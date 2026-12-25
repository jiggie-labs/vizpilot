/** Deleting an account without a password, through the page, with a pretend Google. */
import { randomInt, randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { watch } from '../helpers';

/** An account that only signs in with Google. */
async function signInWithGoogle(page: Page) {
  const who = `test-${randomUUID()}`;
  // The redirect is read rather than followed: it is to the real provider's address.
  const start = await page.request.get('/api/auth/oauth/google/start', { maxRedirects: 0 });
  const state = new URL(start.headers().location!).searchParams.get('state')!;
  await page.goto(`/api/auth/oauth/google/callback?state=${state}&code=${who}~0~`);
  // Loaded before the test moves on: WebKit reports a request cut off by leaving the page as an error.
  await expect(page.getByRole('link', { name: /Your account/ })).toBeVisible();
  return who;
}

test('confirm with Google, then delete', async ({ page, context }) => {
  const errors = watch(page);
  // Returns from a provider are limited by address, so each run has its own: repeats would use up one between them.
  await context.setExtraHTTPHeaders({ 'X-Forwarded-For': `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}` });
  let answer = { who: '', age: 0 };
  // The provider's page: it sends the person straight back with the answer chosen here.
  await context.route('https://accounts.google.com/**', async (route) => {
    const asked = new URL(route.request().url()).searchParams;
    const to = new URL(asked.get('redirect_uri')!);
    to.searchParams.set('state', asked.get('state')!);
    if (answer.who) to.searchParams.set('code', `${answer.who}~${answer.age}~${asked.get('nonce')}`);
    else to.searchParams.set('error', 'access_denied');
    await route.fulfill({ contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(to.href)})</script>` });
  });
  const who = await signInWithGoogle(page);
  await page.goto('/account');
  await page.getByRole('button', { name: 'Delete account…' }).click();
  const dialog = page.getByRole('dialog');
  const remove = dialog.getByRole('button', { name: 'Delete my account' });
  await expect(remove).toBeDisabled();
  // No email is set up here, so a password isn't offered.
  await expect(dialog.getByText('Forgot password')).toHaveCount(0);

  for (const [next, says] of [
    [{ who: '', age: 0 }, 'You cancelled'],
    [{ who: 'someone-else', age: 0 }, 'not the account'],
    [{ who, age: 3600 }, 'more than 5 minutes ago'],
    [{ who, age: 0 }, 'Confirmed.'],
  ] as const) {
    answer = next;
    await dialog.getByRole('button', { name: 'Confirm with Google' }).click();
    await expect(dialog).toContainText(says);
    await expect(page).toHaveURL(/\/account$/);
  }

  await dialog.getByRole('textbox').fill(`${who}@example.com`);
  await remove.click();
  await expect(page.getByText('Your account was deleted.')).toBeVisible();
  errors();
});
