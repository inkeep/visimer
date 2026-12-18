import { defineConfig } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { devDependencies } from '../../package.json'

const pins = ['mermaid-floor', 'mermaid', 'mermaid12'] as const
const external = process.env.MERMAID_PATH
const packages = external
  ? [{ path: external, pin: null }]
  : pins.map((alias) => ({
      path: resolve('node_modules', alias),
      pin: devDependencies[alias].replace(/^npm:mermaid@/, ''),
    }))

export default defineConfig({
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: 'list',
  outputDir: '../../node_modules/.smoke-results',
  use: {
    browserName: 'chromium',
    headless: true,
    viewport: { width: 1280, height: 1000 },
    locale: 'en-US',
    timezoneId: 'UTC',
    serviceWorkers: 'block',
  },
  projects: packages.map(({ path, pin }) => {
    const manifest = resolve(path, 'package.json')
    const { name, version } = JSON.parse(readFileSync(manifest, 'utf8'))
    if (name !== 'mermaid' || typeof version !== 'string' || (pin && pin !== version)) {
      throw new Error(`Expected Mermaid ${pin ?? ''} at ${manifest}, got ${name} ${version}`)
    }
    return { name: version, metadata: { manifest } }
  }),
})
