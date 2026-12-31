import { expect, test } from '@playwright/test'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const evidence = process.env.VISIMER_EVENT_EVIDENCE
test.use({ video: evidence ? 'on' : 'off' })
for (const app of ['playground', 'js-playground', 'mermaid-sample'] as const) test(`${app} disables Connect for Event Modeling`, async ({ page }, info) => {
  test.skip(!!process.env.MERMAID_PATH || info.project.name !== '11.17.2', 'The host uses its own pinned renderer')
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
    await page.keyboard.insertText('eventmodeling\n tf 01 ui CartUI\n tf 02 cmd Work\n tf 03 evt Complete')
    await expect(connect).toBeDisabled()
    await expect(page.locator('main svg').getByText('Work', { exact: true })).toBeVisible()
    if (app === 'playground') {
      const contrast = await page.locator('main svg').evaluate(svg => {
        const rgb = (element: Element, prop: 'fill' | 'stroke') => {
          const values = getComputedStyle(element)[prop].match(/[\d.]+/g)!.slice(0, 3).map(Number)
          const channels = values.map(value => { const c = value / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 })
          return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722
        }
        const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
        const lane = svg.querySelector('g.em-swimlane')!
        const box = [...svg.querySelectorAll('g.em-box')].find(element => element.textContent?.includes('Work'))!
        const arrow = svg.querySelector('path.em-relation')!
        return {
          lane: ratio(rgb(lane.querySelector('text')!, 'fill'), rgb(lane.querySelector('rect')!, 'fill')),
          frame: ratio(rgb(box.querySelector('text')!, 'fill'), rgb(box.querySelector('rect')!, 'fill')),
          arrow: ratio(rgb(arrow, 'stroke'), rgb(lane.querySelector('rect')!, 'fill')),
        }
      })
      expect(contrast.lane).toBeGreaterThanOrEqual(4.5)
      expect(contrast.frame).toBeGreaterThanOrEqual(4.5)
      expect(contrast.arrow).toBeGreaterThanOrEqual(3)
    }
    if (evidence) { await page.waitForTimeout(800); await page.screenshot({ path: resolve(evidence, `${app}-eventmodeling-disabled.png`) }) }
    await page.locator('main svg').getByText('Work', { exact: true }).dblclick()
    const input = page.locator('main [contenteditable=true]:not(.cm-content)')
    await expect(input).toBeFocused()
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.insertText('Review')
    await page.keyboard.press('Enter')
    await expect(source).toContainText('tf 02 cmd Review')
    if (evidence) {
      await page.waitForTimeout(800)
      await page.screenshot({ path: resolve(evidence, `${app}-eventmodeling-edit.png`) })
      const video = page.video()!
      await page.close()
      await video.saveAs(resolve(evidence, `${app}-eventmodeling.webm`))
    }
  } finally {
    await server.close()
  }
})
