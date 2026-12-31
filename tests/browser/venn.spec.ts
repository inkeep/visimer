import { test, expect } from '@playwright/test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { basename, resolve } from 'node:path'

test.use({ video: process.env.VENN_EVIDENCE ? 'on' : 'off' })

for (const header of ['venn-beta', 'venn']) test(`Venn ${header} edits labels and adds an overlap`, async ({ page }, info) => {
  const major = Number(info.project.name.split('.')[0])
  test.skip(info.project.metadata.pele || !Number.isFinite(major) || major < 12 || (major === 12 && header === 'venn'))
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (['warning', 'error'].includes(message.type())) errors.push(message.text()) })
  const { outputFiles } = await build({
    stdin: { contents: "import './canvas'", resolveDir: resolve('tests/browser') },
    bundle: true, splitting: true, format: 'esm', entryNames: 'canvas', outdir: 'dist', write: false,
    alias: { mermaid: createRequire(info.project.metadata.manifest).resolve('mermaid') },
    loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' },
  })
  const scripts = new Map(outputFiles.map(file => ['http://visimer.test/' + basename(file.path), file.contents]))
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === 'http://visimer.test/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><style>body{display:flex;gap:20px;font:16px system-ui}main{width:720px;height:850px}main .mw-svg-host>svg{max-height:750px;max-width:100%}pre{width:490px;white-space:pre-wrap;background:#f4f5f6;padding:20px;line-height:1.6}</style><main></main><pre aria-label="Diagram source"></pre><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    if (body) return route.fulfill({ contentType: 'text/javascript', body: Buffer.from(body) })
    errors.push(`Blocked ${url}`)
    return route.abort()
  })
  await page.goto('http://visimer.test/')
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = `${header}\n  set A["Alpha"]\n  set B["Beta"]\n`
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false, panZoom: true }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  info.annotations.push({ type: 'canvas-render' })
  await page.evaluate(() => {
    const pane = document.querySelector('pre')!
    pane.textContent = window.canvas.editor.code
    window.canvas.editor.on('change', event => { pane.textContent = event.code })
  })
  if (process.env.VENN_EVIDENCE) {
    await page.waitForTimeout(1000)
    await page.screenshot({ path: resolve(process.env.VENN_EVIDENCE, 'venn-before.png') })
  }
  await page.getByText('Alpha', { exact: true }).click()
  await page.getByTitle('Edit text', { exact: true }).click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('First', { delay: process.env.VENN_EVIDENCE ? 180 : 0 })
  await page.keyboard.press('Enter')
  const renamed = code.replace('Alpha', 'First')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(renamed)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, renamed)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.getByText('First', { exact: true }).click()
  await page.getByTitle('Add overlap').click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(renamed + '  union A,B["New overlap"]\n')
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Shared', { delay: process.env.VENN_EVIDENCE ? 180 : 0 })
  await page.keyboard.press('Enter')
  const overlap = renamed + '  union A,B["Shared"]\n'
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(overlap)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, overlap)
  if (process.env.VENN_EVIDENCE) {
    await page.waitForTimeout(1000)
    await page.screenshot({ path: resolve(process.env.VENN_EVIDENCE, 'venn-after.png') })
  }
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('New overlap')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(renamed)
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, code)
  if (process.env.VENN_EVIDENCE) await page.waitForTimeout(1000)
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.canvas.settlePresses())
  await page.getByText('Beta', { exact: true }).click()
  await page.getByTitle('Add set').click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code + '  set Set1["New set"]\n')
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Gamma', { delay: process.env.VENN_EVIDENCE ? 180 : 0 })
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code + '  set Set1["Gamma"]\n')
  if (process.env.VENN_EVIDENCE) await page.waitForTimeout(1000)
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code + '  set Set1["New set"]\n')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
  if (process.env.VENN_EVIDENCE) await page.waitForTimeout(1000)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, code)
  await page.evaluate(() => window.canvas.view.setReadOnly(true))
  await page.getByText('Alpha', { exact: true }).click()
  await expect(page.getByTitle('Add set')).toHaveCount(0)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
  const duplicate = `${header}\n  set A["Same"]\n  set B["Same"]\n`
  await page.evaluate(code => {
    window.canvas.view.setReadOnly(false)
    window.canvas.editor.setCode(code, 'api')
  }, duplicate)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, duplicate)
  const ids = await page.evaluate(() => window.canvas.editor.result.lineItems!.items.map(row => row.entityId))
  expect(ids).toHaveLength(2)
  for (const id of ids) await expect(page.locator(`[data-mw-entity="${id}"]`)).toHaveCount(0)
  const withText = `${header}\n  set A["Frontend"]\n    text A1["React"]\n    text A2["Design Systems"]\n  set B["Backend"]\n`
  await page.evaluate(code => window.canvas.editor.setCode(code, 'api'), withText)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, withText)
  await page.evaluate(() => window.canvas.settlePresses())
  const textDiagramIds = await page.evaluate(() => window.canvas.editor.result.lineItems!.items.map(row => row.entityId))
  for (const id of textDiagramIds) await expect(page.locator(`[data-mw-entity="${id}"]`)).toHaveCount(0)
  if (process.env.VENN_EVIDENCE) {
    await page.waitForTimeout(1000)
    await page.screenshot({ path: resolve(process.env.VENN_EVIDENCE, 'venn-text-hit-test.png') })
  }
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.canvas.settlePresses())
  const react = await page.getByText('React', { exact: true }).evaluate(el => {
    const range = document.createRange()
    range.selectNodeContents(el)
    const rect = range.getBoundingClientRect()
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
  })
  if (!react) throw Error('Missing text node')
  await page.mouse.dblclick(react.x + react.width / 2, react.y + react.height / 2)
  await page.evaluate(() => window.canvas.settlePresses())
  expect(await page.locator('[contenteditable="true"]').count()).toBe(0)
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([])
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(withText)
  const titled = `${header}\n  title Alpha\n  set A["Alpha"]\n  set B["Beta"]\n  union A,B["Shared"]\n`
  await page.evaluate(code => window.canvas.editor.setCode(code, 'api'), titled)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, titled)
  const title = page.locator('.venn-title')
  await expect(title).toHaveCount(1)
  await expect(title).not.toHaveAttribute('data-mw-entity')
  const alpha = await page.evaluate(() => window.canvas.editor.result.lineItems!.items.find(row => row.label === 'Alpha')!.entityId)
  await expect(page.locator(`[data-mw-entity="${alpha}"]`).first()).toBeVisible()
  await page.evaluate(() => window.canvas.settlePresses())
  await page.getByText('Shared', { exact: true }).click()
  await expect(page.getByTitle('Edit text', { exact: true })).toBeVisible()
  await expect.poll(async () => {
    const text = await title.boundingBox()
    const toolbar = await page.locator('.mw-popover').boundingBox()
    const bounds = await page.locator('.mw-canvas').boundingBox()
    return !!text && !!toolbar && !!bounds && [text, toolbar].every(rect => rect.x >= bounds.x && rect.y >= bounds.y && rect.x + rect.width <= bounds.x + bounds.width && rect.y + rect.height <= bounds.y + bounds.height) && (toolbar.x + toolbar.width <= text.x || text.x + text.width <= toolbar.x || toolbar.y + toolbar.height <= text.y || text.y + text.height <= toolbar.y)
  }).toBe(true)
  await page.getByTitle('Zoom in').click()
  const edit = page.getByTitle('Edit text', { exact: true })
  await expect(edit).toBeVisible()
  await edit.focus()
  const camera = await page.locator('main .mw-svg-host > svg').evaluate(el => (el as SVGSVGElement).style.transform)
  const resized = await page.evaluate(async () => {
    const main = document.querySelector('main')!
    const toolbar = document.querySelector('.mw-popover')!.getBoundingClientRect()
    const selected = [...document.querySelectorAll('text')].find(el => el.textContent === 'Shared')!.getBoundingClientRect()
    const canvas = main.getBoundingClientRect()
    const height = toolbar.top - canvas.top + toolbar.height / 2
    if (selected.bottom >= canvas.top + height) throw Error('Selected overlap would be clipped')
    main.style.height = `${height}px`
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return height
  })
  expect(resized).toBeGreaterThan(0)
  expect(await page.locator('main .mw-svg-host > svg').evaluate(el => (el as SVGSVGElement).style.transform)).toBe(camera)
  await expect(edit).toBeFocused()
  if (process.env.VENN_EVIDENCE) await page.screenshot({ path: resolve(process.env.VENN_EVIDENCE, 'venn-resized.png') })
  await expect.poll(async () => {
    const toolbar = await page.locator('.mw-popover').boundingBox()
    const bounds = await page.locator('.mw-canvas').boundingBox()
    return !!toolbar && !!bounds && toolbar.x >= bounds.x && toolbar.y >= bounds.y && toolbar.x + toolbar.width <= bounds.x + bounds.width && toolbar.y + toolbar.height <= bounds.y + bounds.height
  }).toBe(true)
  await edit.click()
  await expect(page.locator('main [contenteditable=true]')).toBeFocused()
  expect(errors).toEqual([])
})
