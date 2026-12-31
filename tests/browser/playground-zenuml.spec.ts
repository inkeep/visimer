import { test, expect } from '@playwright/test'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

for (const app of ['playground', 'js-playground'] as const) test(`${app} presents editable ZenUML and honest nested capability`, async ({ page }, info) => {
  test.skip(info.project.name !== '11.17.2' || !!process.env.MERMAID_PATH, 'The hosts use their own pinned Mermaid')
  test.setTimeout(90_000)
  const root = resolve('apps', app)
  const require = createRequire(resolve(root, 'package.json'))
  const { createServer } = await import(pathToFileURL(require.resolve('vite')).href)
  const server = await createServer({ root, configFile: resolve(root, 'vite.config.ts'), server: { host: '127.0.0.1', port: 0, strictPort: true } })
  try {
    await server.listen()
    await page.goto(server.resolvedUrls!.local[0])
    await page.getByRole('button', { name: 'ZenUML', exact: true }).click()
    if (app === 'js-playground') {
      const selected = page.getByRole('button', { name: 'ZenUML', exact: true })
      await expect(selected).toHaveAttribute('title', 'Canvas editing available')
      expect(await selected.evaluate(el => getComputedStyle(el).color)).toBe('rgb(226, 232, 240)')
    }
    await expect(page.locator('main svg').getByText('Buyer', { exact: true })).toBeVisible()
    await expect(page.locator('main svg').getByText('Place order', { exact: true })).toBeVisible()
    const badge = page.locator(app === 'playground' ? '.badge' : '#typebadge')
    await expect(badge).toContainText('WYSIWYG')
    await expect(page.getByRole('button', { name: 'Connect', exact: true })).toBeDisabled()
    const buyer = page.locator('main svg [data-mw-entity]').filter({ hasText: 'Buyer' })
    await expect(buyer).toBeVisible()
    await buyer.click()
    await expect(page.getByTitle('Add participant after')).toBeVisible()
    if (process.env.VISIMER_TOOLBAR_EVIDENCE) await page.screenshot({ path: `${process.env.VISIMER_TOOLBAR_EVIDENCE}/${app}-zenuml.png` })
    const source = page.locator('.cm-content')
    await source.click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.insertText('zenuml\nAlice\nBob\nAlice.call() {\n  Bob->Alice: Nested\n}\n')
    await expect(badge).toContainText('render')
    await expect(page.locator('main svg').getByText('Nested', { exact: true })).toBeVisible()
    await expect(page.locator('main svg [data-mw-entity]')).toHaveCount(0)
    if (process.env.VISIMER_TOOLBAR_EVIDENCE) await page.screenshot({ path: `${process.env.VISIMER_TOOLBAR_EVIDENCE}/${app}-zenuml-nested.png` })
    await source.click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.insertText('flowchart LR\nA[Start] --> B[End]')
    const connect = page.getByRole('button', { name: 'Connect', exact: true })
    await expect(connect).toBeEnabled()
    await connect.click()
    await source.click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.insertText('zenuml\nAlice\nBob\nAlice->Bob: Hello\n')
    await expect(connect).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Select', exact: true })).toHaveClass(app === 'playground' ? /primary/ : /active/)
  } finally {
    await server.close()
  }
})

for (const app of ['mermaid-sample', 'compare-sample', 'pele-sample'] as const) test(`${app} does not offer plugin-dependent ZenUML`, async ({ page }, info) => {
  test.skip(info.project.name !== '11.17.2' || !!process.env.MERMAID_PATH, 'The hosts use their own renderer pins')
  test.setTimeout(90_000)
  const root = resolve('apps', app)
  const require = createRequire(resolve(root, 'package.json'))
  const { createServer } = await import(pathToFileURL(require.resolve('vite')).href)
  const server = await createServer({ root, configFile: app === 'pele-sample' ? false : resolve(root, 'vite.config.ts'), server: { host: '127.0.0.1', port: 0, strictPort: true } })
  try {
    await server.listen()
    await page.goto(server.resolvedUrls!.local[0])
    await expect(page.getByLabel('Diagram').locator('option', { hasText: 'ZenUML' })).toHaveCount(0)
    await expect(page.locator('main svg').first()).toBeVisible()
  } finally {
    await server.close()
  }
})
