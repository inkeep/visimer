import { expect, test } from '@playwright/test'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const code = 'agentflow-beta\n  flow team["Team"]\n    task["Work"]@{ shape: task }\n  end'
test.use({ video: process.env.VISIMER_AGENTFLOW_HOST_EVIDENCE ? 'on' : 'off' })

for (const app of ['playground', 'js-playground', 'mermaid-sample'] as const) {
  test(`${app} disables unsupported Agentflow connection controls`, async ({ page }, info) => {
    test.skip(!!process.env.MERMAID_PATH || info.project.name !== '11.17.2', 'The host uses its own pinned renderer')
    test.setTimeout(90_000)
    const root = resolve('apps', app)
    const require = createRequire(resolve(root, 'package.json'))
    const { createServer } = await import(pathToFileURL(require.resolve('vite')).href)
    const server = await createServer({ root, configFile: resolve(root, 'vite.config.ts'), server: { host: '127.0.0.1', port: 0, strictPort: true } })
    try {
      await server.listen()
      await page.goto(server.resolvedUrls!.local[0])
      const connect = page.getByRole('button', { name: 'Connect', exact: true })
      await expect(connect).toBeEnabled()
      await connect.click()
      const source = page.locator('.cm-content')
      await source.click()
      await page.keyboard.press('ControlOrMeta+A')
      await page.keyboard.insertText(code)
      await expect(connect).toBeDisabled()
      await expect(page.locator('main svg').getByText('Work', { exact: true })).toBeVisible()
      await expect(page.locator('main svg [data-mw-entity="node:task"]')).toBeVisible()
      if (process.env.VISIMER_AGENTFLOW_HOST_EVIDENCE) {
        await page.waitForTimeout(800)
        await page.screenshot({ path: `${process.env.VISIMER_AGENTFLOW_HOST_EVIDENCE}/${app}-disabled.png` })
      }
      await page.locator('main svg').getByText('Work', { exact: true }).dblclick()
      const input = page.locator('main [contenteditable=true]:not(.cm-content)')
      await expect(input).toBeFocused()
      await page.keyboard.press('ControlOrMeta+A')
      await page.keyboard.insertText('Review')
      await page.keyboard.press('Enter')
      await expect(source).toContainText('task["Review"]')
      if (app === 'js-playground') {
        await page.locator('main svg').getByText('Review', { exact: true }).click()
        await expect(page.locator('#inspector').getByRole('button', { name: 'Edit label' })).toBeEnabled()
        await expect(page.locator('#inspector select')).toHaveCount(0)
        await page.getByLabel('Read-only').check()
        await expect(page.locator('#inspector').getByRole('button', { name: 'Edit label' })).toHaveCount(0)
        await page.locator('main svg').getByText('Review', { exact: true }).dblclick()
        await expect(input).toHaveCount(0)
        await expect(source).toContainText('task["Review"]')
      }
      if (process.env.VISIMER_AGENTFLOW_HOST_EVIDENCE) {
        await page.waitForTimeout(800)
        await page.screenshot({ path: `${process.env.VISIMER_AGENTFLOW_HOST_EVIDENCE}/${app}-controls.png` })
        const video = page.video()!
        await page.close()
        await video.saveAs(`${process.env.VISIMER_AGENTFLOW_HOST_EVIDENCE}/${app}.webm`)
      }
    } finally {
      await server.close()
    }
  })
}
