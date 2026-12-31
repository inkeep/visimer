import { expect, test, type Page } from '@playwright/test'
import type { MermaidCanvasView } from '@visimer/dom'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { editorThemeCss } from '../../apps/site/src/editor-theme'

const origin = 'http://visimer.test'
const canvas = '.site-demo-canvas .mw-svg-host > svg'

declare global {
  interface Window {
    draws: number
    paletteView: MermaidCanvasView
    lastDraw: Promise<void>
  }
}

let html: string
let script: string
test.beforeAll(async ({}, { project }) => {
  test.skip(!project.name.startsWith('13.'), 'The site uses Mermaid 13')
  const alias: Record<string, string> = {}
  if (process.env.MERMAID_PATH) alias.mermaid = createRequire(project.metadata.manifest).resolve('mermaid')
  const { outputFiles } = await build({
    stdin: {
      resolveDir: resolve('apps/site'),
      contents: `
        import { MermaidCanvasView } from '@visimer/react'
        const render = MermaidCanvasView.prototype.render
        window.draws = 0
        MermaidCanvasView.prototype.render = function () {
          window.draws++
          window.paletteView = this
          window.lastDraw = render.call(this)
          return window.lastDraw
        }
        await import('./src/main')
      `,
    },
    jsx: 'automatic',
    alias,
    define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' },
    bundle: true,
    format: 'esm',
    outfile: 'site.js',
    write: false,
  })
  const [js, css] = outputFiles
  script = js.text
  html = `<!doctype html><style>${editorThemeCss()}\n${css.text}</style><div id="root"></div><script type="module" src="/site.js"></script>`
})

async function openSite(page: Page, path: string) {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', msg => {
    if (['error', 'warning'].includes(msg.type())) errors.push(msg.text())
  })
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + path.split('#')[0]) return route.fulfill({ contentType: 'text/html', body: html })
    if (url === origin + '/site.js') return route.fulfill({ contentType: 'text/javascript', body: script })
    if (url === 'https://api.github.com/repos/inkeep/visimer') return route.fulfill({ json: {} })
    errors.push('Unexpected URL: ' + url)
    return route.abort()
  })
  await page.goto(origin + path)
  await page.locator('.cm-content').waitFor()
  await page.evaluate(() => window.lastDraw)
  await page.locator(canvas).waitFor()
  await expect(page.locator(canvas)).toHaveAttribute('data-mermaid-version', /^13\./)
  test.info().annotations.push({ type: 'canvas-render' })
  return errors
}

const draws = (page: Page) => page.evaluate(() => window.draws)

for (const { diagram, path, selector, line, source } of [
  { diagram: 'inline flowchart', path: '/', selector: '[data-ast="n:B"]', line: '[data-ast="e:A>B"] path:not(.marker, [data-mw-hit-overlay])', source: 'B[Edited]' },
  { diagram: 'playground sequence', path: '/playground', selector: '[data-ast="p:E"] .actor-top', line: '[data-ast="m:H>E"] .messageLine0', source: 'participant E as Edited' },
]) {
  test(`${diagram} changes palette without redrawing or losing the selection`, async ({ page }) => {
    const errors = await openSite(page, path)
    if (path === '/playground') {
      await page.getByRole('button', { name: /Samples/ }).click()
      await page.getByRole('button', { name: 'Sequence' }).click()
    }
    const svg = page.locator(canvas)
    const node = svg.locator(selector)
    await expect(node).toBeVisible()
    const zoom = () => svg.evaluate(el => getComputedStyle(el).transform)
    const fit = await zoom()
    await page.getByTitle('Zoom in', { exact: true }).click()
    await expect.poll(zoom).not.toBe(fit)
    await node.click()
    await expect(node).toContainClass('mw-selected')
    const original = await svg.evaluateHandle(el => el)
    const camera = await zoom()
    const count = await draws(page)
    expect(count).toBeGreaterThan(0)
    for (const [button, fill, text, stroke] of [
      ['Dark', 'rgb(252, 250, 245)', 'rgb(40, 49, 32)', 'rgb(81, 92, 69)'],
      ['Light', 'rgb(41, 50, 34)', 'rgb(214, 221, 205)', 'rgb(166, 179, 153)'],
    ]) {
      await page.getByRole('button', { name: new RegExp(button) }).click()
      await expect(node.locator('rect')).toHaveCSS('fill', fill)
      await expect(node.locator('text')).toHaveCSS('fill', text)
      await expect(svg.locator(line)).toHaveCSS('stroke', stroke)
      expect(await svg.evaluate((el, first) => el === first, original)).toBe(true)
      expect(await draws(page)).toBe(count)
      expect(await zoom()).toBe(camera)
      await expect(node).toContainClass('mw-selected')
    }
    await node.dblclick()
    await expect(page.locator('.site-demo-canvas .mw-inplace-editor')).toBeFocused()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.insertText('Edited')
    await page.keyboard.press('Enter')
    await expect(node).toHaveText('Edited')
    await expect(page.locator('.cm-content')).toContainText(source)
    expect(await draws(page)).toBeGreaterThan(count)
    expect(errors).toEqual([])
  })
}

const shared = (code: string) => '/playground#code=' + Buffer.from(code).toString('base64url')

for (const [name, code] of [
  ['class', 'classDiagram\n Box --> Dog'],
  ['state', 'stateDiagram-v2\n Box --> Dog'],
  ['flowchart', 'flowchart LR\n Box["Draft; style later"] --> Dog'],
  ['flowchart header', 'flowchart LR; Box["Draft; style later"] --> Dog'],
]) {
  test(`${name} names and labels are not styles`, async ({ page }) => {
    const errors = await openSite(page, shared(code))
    const svg = page.locator(canvas)
    const before = await svg.evaluateHandle(el => el)
    await page.getByRole('button', { name: /Dark/ }).click()
    await expect(svg.locator('[data-ast="n:Box"] rect')).toHaveCSS('fill', 'rgb(252, 250, 245)')
    expect(await svg.evaluate((el, first) => el === first, before)).toBe(true)
    expect(errors).toEqual([])
  })
}

test('an inline init directive keeps the author’s colors', async ({ page }) => {
  const errors = await openSite(page, shared('flowchart LR\n A --> B %%{init: {"themeVariables":{"mainBkg":"#ff0000"}}}%%'))
  const shape = page.locator(canvas).locator('[data-ast="n:A"] rect')
  await expect(shape).toHaveCSS('fill', 'rgb(255, 0, 0)')
  await page.getByRole('button', { name: /Dark/ }).click()
  await page.evaluate(() => window.lastDraw)
  await expect(shape).toHaveCSS('fill', 'rgb(255, 0, 0)')
  expect(errors).toEqual([])
})

test('an embedded timeline gets a fresh palette', async ({ page }) => {
  const code = 'flowchart LR\n A --> D\n mermaid D {\n timeline\n  One : here\n  Two : more\n }'
  const errors = await openSite(page, shared(code))
  const svg = page.locator(canvas)
  await expect(svg).toContainText('here')
  const before = await svg.evaluateHandle(el => el)
  await page.getByRole('button', { name: /Dark/ }).click()
  await page.evaluate(() => window.lastDraw)
  expect(await svg.evaluate((el, first) => el === first, before)).toBe(false)
  await expect(svg).toContainText('here')
  expect(errors).toEqual([])
})

test('a palette press does not queue a deselection behind a pending edit', async ({ page }) => {
  const errors = await openSite(page, '/')
  const node = page.locator(canvas).locator('[data-ast="n:B"]')
  await node.click()
  await expect(node).toContainClass('mw-selected')
  const button = page.getByRole('button', { name: /Dark/ })
  await button.evaluate(el => {
    const { editor } = window.paletteView
    editor.setCode(editor.code + '\n C --> D', 'api')
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
  })
  await expect(page.locator(canvas).locator('[data-ast="n:D"]')).toBeVisible()
  await page.evaluate(() => window.paletteView.whenWritesSettle())
  await expect(node).toContainClass('mw-selected')
  expect(errors).toEqual([])
})

test('the theme button closes an open label and shows the edit in the new palette', async ({ page }) => {
  const errors = await openSite(page, '/')
  const node = page.locator(canvas).locator('[data-ast="n:B"]')
  await node.dblclick()
  const input = page.locator('.site-demo-canvas .mw-inplace-editor')
  await expect(input).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('Updated')
  await page.getByRole('button', { name: /Dark/ }).click()
  await expect(input).toHaveCount(0)
  await expect(node).toHaveText('Updated')
  await expect(node.locator('text')).toHaveCSS('fill', 'rgb(40, 49, 32)')
  await expect(page.locator('.cm-content')).toContainText('B[Updated]')
  expect(errors).toEqual([])
})

test('the theme button dismisses Samples and keeps the selected node', async ({ page }) => {
  const errors = await openSite(page, '/playground')
  const node = page.locator(canvas).locator('[data-ast="n:A"]')
  await node.click()
  await expect(node).toContainClass('mw-selected')
  await page.getByTitle('Node shape', { exact: true }).click()
  const panel = page.locator('.mw-popover-panel')
  await expect(panel).toBeVisible()
  const samples = page.getByRole('button', { name: /Samples/ })
  await samples.focus()
  await expect(samples).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(samples).toHaveAttribute('aria-expanded', 'true')
  await page.getByRole('button', { name: /Dark/ }).click()
  await expect(samples).toHaveAttribute('aria-expanded', 'false')
  await expect(panel).toBeHidden()
  await expect(node).toContainClass('mw-selected')
  expect(errors).toEqual([])
})

test('playground keeps the last drawing light while a style is unfinished', async ({ page }) => {
  const errors = await openSite(page, '/playground')
  const shape = page.locator(canvas).locator('[data-ast="n:A"] rect')
  await page.getByRole('button', { name: /Dark/ }).click()
  await expect(shape).toHaveCSS('fill', 'rgb(252, 250, 245)')
  const source = page.locator('.cm-content')
  await source.click()
  await expect(source).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('flowchart LR\n A[Start] --> B\n style')
  await expect(page.locator('.mw-error-badge')).toBeVisible()
  await expect(shape).toHaveCSS('fill', 'rgb(252, 250, 245)')
  await page.keyboard.insertText(' A fill:#222')
  await expect(shape).toHaveCSS('fill', 'rgb(34, 34, 34)')
  await expect(page.locator('.mw-error-badge')).toBeHidden()
  await page.getByRole('button', { name: /Samples/ }).click()
  await page.getByRole('button', { name: 'Flowchart' }).click()
  await expect(shape).toHaveCSS('fill', 'rgb(252, 250, 245)')
  const fresh = await page.locator(canvas).evaluateHandle(el => el)
  await page.getByRole('button', { name: /Light/ }).click()
  await expect(shape).toHaveCSS('fill', 'rgb(41, 50, 34)')
  expect(await fresh.evaluate(el => el.isConnected)).toBe(true)
  expect(errors).toEqual([])
})

test('a retained live drawing keeps its selection even with invalid source', async ({ page }) => {
  const errors = await openSite(page, '/')
  const node = page.locator(canvas).locator('[data-ast="n:B"]')
  await page.evaluate(() => {
    const { editor } = window.paletteView
    editor.setCode(editor.code + '\n style A', 'code')
  })
  await expect(page.locator('.mw-error-badge')).toBeVisible()
  await page.evaluate(() => window.paletteView.editor.setSelection(['node:B'], 'code'))
  await expect(node).toContainClass('mw-selected')
  await page.getByRole('button', { name: /Dark/ }).click()
  await expect(node.locator('rect')).toHaveCSS('fill', 'rgb(252, 250, 245)')
  await expect(node).toContainClass('mw-selected')
  expect(errors).toEqual([])
})

test('playground redraws authored fills to keep their label contrast', async ({ page }) => {
  const code = 'flowchart LR\n A[Ink] --> B[Paper] --> C --> D; style A fill:#222'
  const errors = await openSite(page, shared(code))
  const svg = page.locator(canvas)
  const ink = svg.locator('[data-ast="n:A"]')
  await expect(ink.locator('rect')).toHaveCSS('fill', 'rgb(34, 34, 34)')
  await ink.click()
  await expect(ink).toContainClass('mw-selected')
  await page.evaluate(() => window.paletteView.zoomBy(3))
  await expect(ink).not.toBeInViewport()
  const camera = await svg.evaluate(el => getComputedStyle(el).transform)
  const before = await svg.evaluateHandle(el => el)
  await page.getByRole('button', { name: /Dark/ }).click()
  await expect(svg.locator('[data-ast="n:B"] rect')).toHaveCSS('fill', 'rgb(252, 250, 245)')
  await expect(ink.locator('rect')).toHaveCSS('fill', 'rgb(34, 34, 34)')
  await expect(ink.locator('text')).toHaveCSS('fill', 'rgb(255, 255, 255)')
  expect(await svg.evaluate((el, first) => el === first, before)).toBe(false)
  expect(await svg.evaluate(el => getComputedStyle(el).transform)).toBe(camera)
  expect(errors).toEqual([])
})
