import { defineConfig, devices } from '@playwright/test';

const port = 4300;
const command = process.platform === 'win32'
  ? `npm.cmd run start -- --host 127.0.0.1 --port ${port} --no-open`
  : `npm run start -- --host 127.0.0.1 --port ${port} --no-open`;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: {
      SUPABASE_URL: 'https://e2e-test.supabase.co',
      SUPABASE_ANON_KEY: 'e2e-public-placeholder',
    },
  },
});
