// Browser tests. See docs/testing.md. They run a local copy of the app with the built-in assistant, which costs nothing.
import { defineConfig, devices } from '@playwright/test';
import { target } from './e2e/target';

const APP = 'http://127.0.0.1:4173';
const LAB = 'http://127.0.0.1:5199';
const OAUTH = 'http://127.0.0.1:4174';
const EMAIL = 'http://127.0.0.1:4175';
// Its own server, with pretend providers. Everything else goes to a proxy that isn't there, so a test can't reach a real one.
const pretend = { baseURL: OAUTH, proxy: { server: 'http://127.0.0.1:9', bypass: '127.0.0.1' } };
const { remote } = target();

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  forbidOnly: !!process.env.CI,
  // One at a time: the app's rate limits and a guest's free messages are counted by address.
  workers: 1,
  timeout: remote ? 10 * 60_000 : 90_000,
  expect: { timeout: remote ? 90_000 : 10_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    ...devices['Desktop Chrome'], viewport: { width: 1360, height: 900 }, screenshot: 'only-on-failure',
    // A trace of a run elsewhere would hold that account's password, and the report is kept.
    trace: remote ? 'off' : 'retain-on-failure',
  },
  projects: [
    { name: 'app', testDir: 'e2e/app', use: { baseURL: APP } },
    { name: 'lab', testDir: 'e2e/lab', use: { baseURL: LAB } },
    { name: 'oauth', testDir: 'e2e/oauth', use: pretend },
    // The same return from a provider in other engines. See docs/testing.md.
    { name: 'oauth-firefox', testDir: 'e2e/oauth', use: { ...devices['Desktop Firefox'], ...pretend } },
    { name: 'oauth-webkit', testDir: 'e2e/oauth', use: { ...devices['Desktop Safari'], ...pretend } },
    // Its own server too, with email set up and a pretend mail service.
    { name: 'email', testDir: 'e2e/email', use: { baseURL: EMAIL } },
    { name: 'assistant', testDir: 'e2e/assistant', use: { baseURL: remote ?? APP } },
  ],
  webServer: remote ? undefined : [
    {
      // Needs `npm run build`. The addresses are blanked so that nothing in the caller's environment can reach a paid model.
      command: 'node --liftoff-only dist/server/index.js',
      url: `${APP}/api/health`,
      env: { HOST: '127.0.0.1', PORT: '4173', AGENTS_URL: '', DATABASE_URL: '', NODE_ENV: '', K_SERVICE: '' },
      reuseExistingServer: false,
    },
    // Needs `npm run build` too.
    { command: 'npx tsx e2e/oauth/server.ts', url: `${OAUTH}/api/health`, reuseExistingServer: false },
    { command: 'npx tsx e2e/email/server.ts', url: `${EMAIL}/api/health`, reuseExistingServer: false },
    // The chart lab is only served by Vite.
    { command: 'npx vite --port 5199 --strictPort --host 127.0.0.1', url: `${LAB}/chart-lab.html`, reuseExistingServer: false },
  ],
});
