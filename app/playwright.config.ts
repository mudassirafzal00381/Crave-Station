// End-to-end tests. The dev server is started with a fake Supabase URL that
// e2e/mockSupabase.ts intercepts, so these tests never reach a real project.
import { defineConfig, devices } from '@playwright/test';
import { MOCK_SUPABASE_URL } from './e2e/mockSupabase';

const PORT = 5174;
/** A production build with its service worker, for the tests without internet and of the speed. */
export const BUILD_PORT = 5175;
const BUILD_DIR = 'node_modules/.e2e-build';
// E2E_BASE_URL: test an already running build (e.g. dist served with the
// vercel.json headers) instead of starting the dev server.
const external = process.env.E2E_BASE_URL;

const browser = { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, channel: process.env.E2E_BROWSER_CHANNEL || undefined };
const env = { CRAVE_SUPABASE_URL: MOCK_SUPABASE_URL, CRAVE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_e2e' };

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: external || `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    viewport: { width: 1280, height: 800 },
  },
  // E2E_BROWSER_CHANNEL=msedge (or chrome) uses an installed browser, e.g. where
  // the downloaded test browser is blocked; CI uses Playwright's Chromium.
  projects: [
    { name: 'chromium', testIgnore: ['offline.spec.ts', 'rush.spec.ts'], use: browser },
    { name: 'offline', testMatch: 'offline.spec.ts', use: { ...browser, baseURL: external || `http://localhost:${BUILD_PORT}` } },
    // Times are measured here: `npm run test:e2e` runs it after the others, with nothing beside it.
    { name: 'speed', testMatch: 'rush.spec.ts', use: { ...browser, baseURL: external || `http://localhost:${BUILD_PORT}` } },
  ],
  webServer: external ? undefined : [
    { command: `npx vite --port ${PORT} --strictPort`, url: `http://localhost:${PORT}`, reuseExistingServer: false, timeout: 120_000, env },
    {
      command: `npx vite build --outDir ${BUILD_DIR} --logLevel warn && npx vite preview --outDir ${BUILD_DIR} --port ${BUILD_PORT} --strictPort`,
      url: `http://localhost:${BUILD_PORT}`, reuseExistingServer: false, timeout: 180_000, env,
    },
  ],
});
