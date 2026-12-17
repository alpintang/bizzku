import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests run against the local Supabase stack and the dev server.
 *
 * The tests use the Chrome that is already on the machine (`channel: 'chrome'`),
 * so `npx playwright install` is not needed. Start the stack first:
 *   supabase start && pnpm dev
 */
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5173',
    // CI installs Chromium. On a developer machine, use the Chrome already there.
    channel: process.env.CI ? undefined : 'chrome',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'pnpm dev',
    url: 'http://localhost:5173',
    reuseExistingServer: true,
    timeout: 60_000,
  },
  projects: [{ name: 'chrome', use: { ...devices['Desktop Chrome'] } }],
});
