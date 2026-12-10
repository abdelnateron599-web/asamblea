import { defineConfig, devices } from '@playwright/test';

const port = 4300;
const command = process.platform === 'win32'
  ? `npm.cmd run start -- --host 127.0.0.1 --port ${port} --no-open`
  : `npm run start -- --host 127.0.0.1 --port ${port} --no-open`;
const localBaseUrl = `http://127.0.0.1:${port}`;
const baseURL = process.env.E2E_BASE_URL || localBaseUrl;
const startsLocalServer = new URL(baseURL).hostname === '127.0.0.1'
  || new URL(baseURL).hostname === 'localhost';
const runRealLocalApi = startsLocalServer && process.env.E2E_REAL_APPROVAL === 'LOCAL_ISOLATED_STACK_ONLY';
const localServerCommand = runRealLocalApi
  ? (process.platform === 'win32' ? 'npm.cmd run load:serve' : 'npm run load:serve')
  : command;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      testIgnore: '**/real-voting.spec.ts',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'mobile-chromium',
      testIgnore: '**/real-voting.spec.ts',
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'mobile-webkit',
      testIgnore: '**/real-voting.spec.ts',
      use: { ...devices['iPhone 13'] },
    },
    {
      name: 'real-mobile',
      testMatch: '**/real-voting.spec.ts',
      use: { ...devices['Pixel 7'] },
    },
  ],
  ...(startsLocalServer ? {
    webServer: {
      command: localServerCommand,
      url: baseURL,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: {
        SUPABASE_URL: process.env.E2E_SUPABASE_URL || 'https://e2e-test.supabase.co',
        SUPABASE_ANON_KEY: process.env.E2E_SUPABASE_ANON_KEY || 'e2e-public-placeholder',
        SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
        VOTER_COOKIE_SECRET: process.env.VOTER_COOKIE_SECRET || '',
        ASAMBLEA_IGNORE_ENV_FILE: '1',
      },
    },
  } : {}),
});
