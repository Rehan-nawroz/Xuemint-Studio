import { devices, defineConfig } from '@playwright/test';

const base = 'http://127.0.0.1:4173';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  globalSetup: './e2e/fixtures.ts',
  use: { baseURL: base, trace: 'retain-on-failure' },
  webServer: {
    command: 'pnpm -w build && node e2e/server.mjs',
    url: `${base}/?token=e2e-token`,
    reuseExistingServer: false,
    timeout: 240_000,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
