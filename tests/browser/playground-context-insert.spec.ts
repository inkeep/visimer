import { expect, test } from '@playwright/test'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { SAMPLES } from '../../apps/js-playground/src/samples'

for (const app of ['playground', 'js-playground'] as const) for (const [type, selector, title] of [
  ['quadrant', 'text=Campaign A', 'Add point nearby'],
  ['sankey', '.node-labels [data-mw-sankey-name="Liquid"]', 'Add flow from this node'],
  ['gitgraph', 'text=develop', 'Commit on this branch'],
] as const) test(`${app} exposes contextual ${type} insertion`, async ({ page }, info) => {
  test.skip(!!process.env.MERMAID_PATH || info.project.name !== '11.17.2')
  const root = resolve('apps', app)
  const require = createRequire(resolve(root, 'package.json'))
  const { createServer } = await import(pathToFileURL(require.resolve('vite')).href)
  const server = await createServer({ root, configFile: resolve(root, 'vite.config.ts'), server: { host: '127.0.0.1', port: 0, strictPort: true } })
  try {
    await server.listen()
    await page.goto(server.resolvedUrls!.local[0])
    const code = SAMPLES.find(sample => sample.typeId === type)!.code
    const source = page.locator('.cm-content')
    await source.click()
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.insertText(code)
    await expect(page.locator('main svg')).toBeVisible()
    const original = await source.innerText()
    await expect(page.getByRole('button', { name: '+ Item', exact: true })).toHaveCount(0)
    await page.locator('main').locator(selector).first().click()
    await expect(page.getByTitle(title)).toBeVisible()
    await page.getByTitle(title).click()
    if (type === 'quadrant') {
      await expect(page.getByLabel('X coordinate (0 to 1)')).toBeFocused()
      await page.getByRole('button', { name: 'Add point', exact: true }).click()
      await expect(page.locator('main [contenteditable=true]')).toBeFocused()
      await page.keyboard.press('ControlOrMeta+A')
      await page.keyboard.insertText('Host point')
      await page.keyboard.press('Enter')
      await expect(source).toContainText('Host point:')
    } else if (type === 'sankey') {
      await expect(page.getByLabel('Target node')).toBeFocused()
      await page.getByLabel('Target node').fill('Host destination')
      await page.getByRole('button', { name: 'Add flow', exact: true }).click()
      await expect(source).toContainText('Liquid,Host destination,1')
    } else {
      await expect(page.locator('main [contenteditable=true]')).toBeFocused()
      await page.keyboard.press('ControlOrMeta+A')
      await page.keyboard.insertText('Host commit')
      await page.keyboard.press('Enter')
      await expect(source).toContainText('commit id: "Host commit"')
    }
    await page.keyboard.press('ControlOrMeta+Z')
    if (type !== 'sankey') await page.keyboard.press('ControlOrMeta+Z')
    await expect.poll(() => source.innerText()).toBe(original)
  } finally {
    await server.close()
  }
})
