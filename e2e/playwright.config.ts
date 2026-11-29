import { defineConfig, devices } from '@playwright/test';

// End-to-end suite: the real frontend (Vite dev server) against the real API on a local,
// disposable Postgres, with deterministic market data (`e2e/stub/server.py`).
// Needs `E2E_DATABASE_URL` pointing at a migrated and seeded local database; see README.md.
const API_PORT = Number(process.env.E2E_API_PORT ?? 8001);
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 5174);
export const API_URL = `http://127.0.0.1:${API_PORT}`;
const python =
  process.env.E2E_PYTHON ??
  (process.platform === 'win32' ? '../.venv/Scripts/python.exe' : '../.venv/bin/python');
// Servers already listening on the ports are reused only on request: the API on 8001 may be
// someone's own backend, and the suite registers users and portfolios in it.
const reuseExistingServer = process.env.E2E_REUSE_SERVER === '1';

export default defineConfig({
  testDir: './specs',
  testMatch: '**/*.e2e.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: process.env.CI ? 2 : 4,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'report' }]],
  outputDir: 'results',
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    trace: 'off',
    screenshot: 'only-on-failure',
    locale: 'pl-PL',
    timezoneId: 'Europe/Warsaw',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: `${python} -m stub.server --port ${API_PORT}`,
      cwd: '../backend',
      url: `${API_URL}/health`,
      reuseExistingServer,
      timeout: 60_000,
      env: {
        // The stub package lives in e2e/, next to the specs; `app` comes from the cwd (backend/).
        PYTHONPATH: '../e2e',
        ENVIRONMENT: 'test',
        DATABASE_URL: process.env.E2E_DATABASE_URL ?? '',
        SECRET_KEY: process.env.E2E_SECRET_KEY ?? 'e2e-only-secret-key-not-for-production',
        ADMIN_EMAILS: process.env.E2E_ADMIN_EMAILS ?? 'admin@foundtracker.com',
      },
    },
    {
      command: `npx vite --port ${WEB_PORT} --strictPort --host 127.0.0.1`,
      cwd: '../frontend',
      url: `http://127.0.0.1:${WEB_PORT}`,
      reuseExistingServer,
      timeout: 60_000,
      env: { VITE_API_URL: API_URL },
    },
  ],
});
