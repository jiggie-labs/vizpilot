/**
 * Where the assistant suite runs. A local copy with the free built-in assistant, unless BOTH switches are set, because the
 * other choice spends money. Neither is set anywhere in this repo.
 */
export function target(env: NodeJS.ProcessEnv = process.env): { remote: string | null; email: string; password: string } {
  const real = env.ASSISTANT_REAL_MODEL === 'true';
  const url = env.E2E_BASE_URL || null;
  if (!real) {
    if (url) throw new Error('E2E_BASE_URL is only used with ASSISTANT_REAL_MODEL=true, which spends money. Leave both unset to test a local copy.');
    return { remote: null, email: '', password: '' };
  }
  const [email, password] = [env.E2E_EMAIL ?? '', env.E2E_PASSWORD ?? ''];
  // The tests never create an account anywhere but on this computer.
  if (!url || !email || !password) throw new Error('ASSISTANT_REAL_MODEL=true needs E2E_BASE_URL, E2E_EMAIL and E2E_PASSWORD (an account that already exists there).');
  return { remote: url, email, password };
}
