import { test, expect } from '@playwright/test'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { SAMPLES } from '../../apps/js-playground/src/samples'

for (const app of ['playground', 'js-playground'] as const) test(`${app} hides unsafe generic adds on Journey and Treemap`, async ({ page }, info) => {
  test.skip(info.project.name !== '11.17.2' || !!process.env.MERMAID_PATH)
  test.setTimeout(90000)
  const root = resolve('apps', app)
  const require = createRequire(resolve(root, 'package.json'))
  const { createServer } = await import(pathToFileURL(require.resolve('vite')).href)
  const server = await createServer({ root, cacheDir: info.outputPath('vite-cache'), configFile: resolve(root, 'vite.config.ts'), server: { host: '127.0.0.1', port: 0, strictPort: true } })
  try {
    await server.listen()
    await page.goto(server.resolvedUrls!.local[0])
    const pane = page.locator('.cm-content')
    await pane.click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.insertText('timeline\n 2020 : Start\n')
    await expect(page.getByRole('button', { name: '+ Item', exact: true })).toBeVisible()
    for (const [type, label] of [['journey', 'Make tea'], ['treemap', 'Phones']] as const) {
      await pane.click()
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.insertText(SAMPLES.find(row => row.typeId === type)!.code)
      await expect(page.locator('main .mw-svg-host > svg').getByText(label, { exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: '+ Item', exact: true })).toHaveCount(0)
    }
  } finally {
    await server.close()
  }
})
