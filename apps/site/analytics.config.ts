import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: '.',
  testMatch: 'analytics.pw.ts',
  workers: 1,
  retries: 0,
  outputDir: '../../node_modules/.site-analytics-results',
  use: {
    baseURL: 'http://127.0.0.1:5174',
    browserName: 'chromium',
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
  },
  webServer: {
    command: 'corepack pnpm dev --host 127.0.0.1',
    url: 'http://127.0.0.1:5174',
    reuseExistingServer: false,
    timeout: 120000,
    env: { VITE_POSTHOG_KEY: 'synthetic-test-key', VITE_POSTHOG_HOST: '/ingest' },
  },
})
