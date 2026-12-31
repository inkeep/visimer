import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: '.',
  testMatch: 'site-examples.pw.ts',
  retries: 0,
  workers: 1,
  outputDir: '../../node_modules/.site-browser-results',
  use: {
    baseURL: 'http://127.0.0.1:5174',
    browserName: 'chromium',
    viewport: { width: 1280, height: 900 },
    video: process.env.SITE_EVIDENCE ? 'on' : 'off',
  },
  webServer: {
    command: 'corepack pnpm dev --host 127.0.0.1',
    url: 'http://127.0.0.1:5174',
    reuseExistingServer: false,
    timeout: 120000,
  },
})
