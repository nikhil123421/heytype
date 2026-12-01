import { defineConfig, devices } from '@playwright/test';

/**
 * Real-browser verification (Req 44.28). The backend and frontend are started once by
 * tests/e2e/global-setup.ts on free ports (no secrets pass through Node; the backend reads the
 * repo .env itself) and the `e2e_` test players are deleted by global teardown.
 *
 * Env: E2E_MODE=dev|preview (default dev). Setting BOTH E2E_APP_URL and E2E_API_URL reuses
 * servers you started yourself (explicit opt-in); nothing is launched or stopped then.
 */
export default defineConfig({
  testDir: './tests/e2e',
  testMatch: /.*\.spec\.ts/,
  outputDir: './tests/e2e/.results/artifacts',
  globalSetup: './tests/e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: [['list']],
  use: {
    // baseURL is supplied per test by the fixture in tests/e2e/fixtures.ts (ports are dynamic).
    viewport: { width: 1280, height: 800 },
    trace: 'off',
  },
  projects: [{ name: 'functional', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } }],
});
