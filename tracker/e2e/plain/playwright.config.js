// The done state's checks (done-state.spec.js): a plain install (serve.js), started with nothing of ours, driven
// one check at a time on a desktop Chrome. `npm run test:done-state` runs them; CI's oss workflow reports them.
import { defineConfig, devices } from '@playwright/test';

import { PLAIN_PORT } from './state.js';

export default defineConfig({
  testDir: '.',
  // The done state, then any check of ours beside it (kept here: our-modules-absent.spec.js), in that order.
  testMatch: /\.spec\.js$/,
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['json', { outputFile: '../../test-results/done-state.json' }]],
  outputDir: '../../test-results/done-state',
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1440, height: 900 },
    baseURL: `http://127.0.0.1:${PLAIN_PORT}`,
    timezoneId: 'UTC',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'node e2e/plain/serve.js',
    cwd: '../..',
    url: `http://127.0.0.1:${PLAIN_PORT}/healthz`,
    reuseExistingServer: false,
    timeout: 60_000,
    stdout: 'pipe',
  },
});
