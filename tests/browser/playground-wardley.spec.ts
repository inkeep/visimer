import { test, expect } from '@playwright/test'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

for (const app of ['playground', 'js-playground'] as const) test(`${app} enables Wardley connect only when a dependency is available`, async ({ page }, info) => {
  test.skip(info.project.name !== '11.17.2' || !!process.env.MERMAID_PATH, 'The hosts use their own pinned Mermaid')
  test.setTimeout(90000)
  const root = resolve('apps', app)
  const require = createRequire(resolve(root, 'package.json'))
  const { createServer } = await import(pathToFileURL(require.resolve('vite')).href)
  const server = await createServer({ root, cacheDir: info.outputPath('vite-cache'), configFile: resolve(root, 'vite.config.ts'), server: { host: '127.0.0.1', port: 0, strictPort: true } })
  try {
    await server.listen()
    await page.goto(server.resolvedUrls!.local[0])
    const pane = page.locator('.cm-content')
    const connect = page.getByRole('button', { name: 'Connect', exact: true })
    const setSource = async (code: string) => {
      await pane.click()
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.insertText(code)
    }
    const one = 'wardley-beta\n component A [0.5, 0.5]\n'
    const two = one + ' component B [0.6, 0.6]\n'
    await setSource(one)
    await expect(page.locator('main .mw-svg-host > svg').getByText('A', { exact: true })).toBeVisible()
    await expect(connect).toBeDisabled()
    if (process.env.WARDLEY_TOOLBAR_EVIDENCE) await page.screenshot({ path: `${process.env.WARDLEY_TOOLBAR_EVIDENCE}/${app}-wardley-disabled.png` })
    await setSource(two)
    await expect(page.locator('main .mw-svg-host > svg').getByText('B', { exact: true })).toBeVisible()
    await expect(connect).toBeEnabled()
    if (process.env.WARDLEY_TOOLBAR_EVIDENCE) await page.screenshot({ path: `${process.env.WARDLEY_TOOLBAR_EVIDENCE}/${app}-wardley-available.png` })
    await connect.click()
    await setSource(two + ' A -> B\n B -> A\n')
    await expect(connect).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Select', exact: true })).toHaveClass(app === 'playground' ? /primary/ : /active/)
    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect(connect).toBeEnabled()
    await expect(page.getByRole('button', { name: 'Select', exact: true })).toHaveClass(app === 'playground' ? /primary/ : /active/)
  } finally {
    await server.close()
  }
})
