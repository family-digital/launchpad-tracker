// The browser flows: the built pages (npm run build) served by the real server
// over a database of the run's own (serve.js), and the company's Tracker beside it. Each flow empties the Tracker
// first, so they run one at a time, in light and then in dark; then the phone's flows (11-phone, and 12-agents and
// 14-trackers, which run on the desktop too) at a phone's width, in light and in dark.
import { defineConfig, devices } from '@playwright/test';

import { COMPANY_PORT, E2E_PORT } from './lib/state.js';

const desktop = { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } };
/** A phone: Chrome on Android (a Pixel 7's touch and pixel ratio) at 360px, the narrowest width the pages are held to. */
const phone = { ...devices['Pixel 7'], viewport: { width: 360, height: 800 }, screen: { width: 360, height: 800 } };
/** The phone's own flow, which runs on a phone alone. */
const PHONE_FLOW = /11-phone\.spec\.js$/;
/** The flows that run on a phone: the phone's own, and those that run on the desktop too. */
const ON_PHONE = /(11-phone|12-agents|14-trackers)\.spec\.js$/;

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: '../playwright-report' }]],
  outputDir: '../test-results',
  use: {
    baseURL: `http://127.0.0.1:${E2E_PORT}`,
    // The browser's today is UTC's, as the flows' dates are (e2e/lib/tracker.js `day`): otherwise, in the hours
    // when this machine's day and UTC's differ, the page's week and the flow's disagree.
    timezoneId: 'UTC',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'light', use: desktop, testIgnore: PHONE_FLOW },
    // The Tracker follows the computer's dark setting: every flow again in dark.
    { name: 'dark', dependencies: ['light'], use: { ...desktop, colorScheme: 'dark' }, testIgnore: PHONE_FLOW },
    // Every screen and the main dialogs on a phone: nothing wider than the screen.
    { name: 'phone', use: phone, testMatch: ON_PHONE },
    { name: 'phone-dark', dependencies: ['phone'], use: { ...phone, colorScheme: 'dark' }, testMatch: ON_PHONE },
  ],
  // A project's Tracker, and the company's beside it (Engineering's Portfolio and Velocity), each with its own database.
  webServer: [
    {
      command: 'node e2e/serve.js',
      cwd: '..',
      url: `http://127.0.0.1:${E2E_PORT}/healthz`,
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'pipe',
    },
    {
      command: 'node e2e/serve.js',
      cwd: '..',
      url: `http://127.0.0.1:${COMPANY_PORT}/healthz`,
      env: { ...process.env, E2E_PORT: String(COMPANY_PORT), TRACKER_MODE: 'company' },
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'pipe',
    },
  ],
});
