import { test, expect } from '@playwright/test'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

for (const app of ['playground', 'js-playground'] as const) test(`${app} adds distinct items from the shipped examples`, async ({ page }, info) => {
  test.skip(info.project.name !== '11.17.2' || !!process.env.MERMAID_PATH, 'Hosts use their own renderer')
  test.setTimeout(90_000)
  const root = resolve('apps', app)
  const require = createRequire(resolve(root, 'package.json'))
  const { createServer } = await import(pathToFileURL(require.resolve('vite')).href)
  const server = await createServer({ root, configFile: resolve(root, 'vite.config.ts'), server: { host: '127.0.0.1', port: 0, strictPort: true } })
  try {
    await server.listen()
    await page.goto(server.resolvedUrls!.local[0])
    for (const [name, first, second] of [
      ['Architecture', 'newService', 'newService2'],
      ['Block diagram', 'newBlock', 'newBlock2'],
      ['C4 context', 'newPerson', 'newPerson2'],
      ['Requirement diagram', 'new_element', 'new_element2'],
    ]) {
      await page.getByRole('button', { name, exact: true }).click()
      await expect(page.locator('main svg')).toBeVisible()
      const add = page.getByRole('button', { name: '+ Item', exact: true })
      await expect(add).toBeEnabled()
      await add.click()
      await expect(page.locator('.cm-content')).toContainText(first)
      await add.click()
      await expect(page.locator('.cm-content')).toContainText(second)
      await page.getByLabel('Read-only').check()
      await expect(add).toBeDisabled()
      const before = await page.locator('.cm-content').innerText()
      await add.evaluate((button: HTMLButtonElement) => button.focus())
      await page.keyboard.press('Enter')
      expect(await page.locator('.cm-content').innerText()).toBe(before)
      await page.getByLabel('Read-only').uncheck()
    }
  } finally {
    await server.close()
  }
})
