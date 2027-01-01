import { expect, test as base, type Page } from '@playwright/test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { basename, resolve } from 'node:path'
import { SAMPLES as jsSamples } from '../../apps/js-playground/src/samples'

const origin = 'http://visimer.test'
const scripts = new Map<string, Buffer>()

base.beforeAll(async ({}, info) => {
  const alias: Record<string, string> = {}
  if (!info.project.metadata.pele) alias.mermaid = createRequire(info.project.metadata.manifest).resolve('mermaid')
  const htmlLabels = process.env.MERMAID_HTML_LABELS_PATH
  if (htmlLabels) alias['@mermaid-js/plugin-html-labels'] = resolve(htmlLabels)
  const math = process.env.MERMAID_MATH_PATH
  const icons = process.env.MERMAID_ICONS_PATH
  if (math) alias['@mermaid-js/plugin-math'] = resolve(math)
  if (icons) alias['@mermaid-js/plugin-icons'] = resolve(icons)
  const extensions = [htmlLabels && 'htmlLabels', math && 'math', icons && 'icons'].filter(Boolean)
  const { outputFiles } = await build({
    stdin: {
      contents: extensions.length
        ? `import mermaid from 'mermaid'
           ${htmlLabels ? "import {htmlLabels} from '@mermaid-js/plugin-html-labels'" : ''}
           ${math ? "import {math} from '@mermaid-js/plugin-math'" : ''}
           ${icons ? "import {icons} from '@mermaid-js/plugin-icons'" : ''}
           await mermaid.registerPlugins([${extensions.join(',')}])
           ${icons ? `mermaid.registerIconPacks(['fa', 'fab', 'fas', 'fad', 'fak', 'fal', 'far'].map(name => ({
             name, loader: async () => ({prefix: name, icons: {
               car: {body: '<path d="M0 0h10v10z"/>'}, bell: {body: '<circle cx="8" cy="8" r="4"/>'}
             }})
           })))` : ''}
           await import('./canvas')`
        : "import './canvas'",
      resolveDir: resolve('tests/browser'),
    },
    entryNames: 'canvas',
    bundle: true,
    splitting: true,
    format: 'esm',
    outdir: 'dist',
    write: false,
    alias,
    loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' },
  })
  for (const file of outputFiles) scripts.set(origin + '/' + basename(file.path), Buffer.from(file.contents))
})

const test = base.extend({
  page: async ({ page }, use) => {
    const errors: string[] = []
    page.on('console', (msg) => {
      if (['warning', 'error'].includes(msg.type())) errors.push(msg.text())
    })
    page.on('pageerror', (err) => errors.push(err.message))
    await page.context().route('**/*', (route) => {
      const url = route.request().url()
      if (url === origin + '/')
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><style>main .mw-svg-host > svg{max-height:850px}</style><main style="width:1000px;height:900px"></main><script type="module" src="/canvas.js"></script>',
        })
      const body = scripts.get(url)
      if (body) return route.fulfill({ contentType: 'text/javascript', body })
      errors.push('Blocked ' + url)
      return route.abort()
    })
    await page.context().routeWebSocket('**/*', (socket) => {
      errors.push('Blocked ' + socket.url())
      return socket.close()
    })
    await page.goto(origin)
    await page.waitForFunction(() => typeof window.mount === 'function')
    if (process.env.SMOKE_PLANT_CONSOLE) await page.evaluate(() => console.error('PLANTED console error'))
    await use(page)
    const { annotations } = base.info()
    if (!annotations.some(({ type }) => type === 'canvas-render') &&
      await page.evaluate(() => !!(window.canvas?.renders.length || window.react || window.tiptap))) annotations.push({ type: 'canvas-render' })
    await page.close()
    await page.context().unrouteAll({ behavior: 'wait' })
    expect(errors).toEqual([])
  },
})
test.use({ video: process.env.CONTEXT_EVIDENCE ? 'on' : 'off' })

async function point(page: Page, label: string) {
  return page.evaluate(text => {
    const svg = document.querySelector('main .mw-svg-host > svg')!
    const el = [...svg.querySelectorAll('text, p, span, tspan, div.label, div.html-label')].find(
      (node) => node.textContent?.trim().startsWith(text) && node.getBoundingClientRect().width > 0,
    )
    if (!el) throw new Error('No rendered label: ' + text)
    const rect = el.getBoundingClientRect()
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  }, label)
}

async function settleChecks(page: Page) {
  await page.evaluate(async () => {
    let settled = false
    void window.canvas.view.whenWritesSettle().then(() => { settled = true })
    while (!settled) {
      if (window.canvas.renderHeld()) window.canvas.releaseRender(true)
      await new Promise(resolve => requestAnimationFrame(resolve))
    }
  })
}

async function settledCode(page: Page) {
  return page.evaluate(async () => {
    await window.canvas.view.whenWritesSettle()
    return window.canvas.editor.code
  })
}


async function mountDiagram(page: Page, project: string, code: string, panZoom = false) {
  await page.evaluate(args => window.mount(args), { code, plugin: false, usePele: project === 'pele', panZoom })
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  test.info().annotations.push({ type: 'canvas-render' })
  expect(await page.evaluate(() => window.canvas.renders[0])).toEqual({ code, ok: true })
}

for (const sample of [
  { type: 'journey', label: 'Make tea', action: 'Add task after', expected: '    Make tea: 5: Me\n    New task: 3' },
  { type: 'treemap', label: 'Electronics', action: 'Add child', expected: '        "Laptops": 30\n        "New item": 10' },
]) test(`contextual add on the shipped ${sample.type} sample`, async ({ page }, { project }) => {
  test.skip(project.name === 'pele')
  const shipped = jsSamples.find(row => row.typeId === sample.type)!.code
  const code = process.env.CONTEXT_EVIDENCE && sample.type === 'journey'
    ? 'journey\n  title Day\n  section Work\n    Make tea: 5: Me\n  section Home\n    Rest: 3: Me\n' : shipped
  await mountDiagram(page, project.name, code, !process.env.CONTEXT_EVIDENCE)
  if (process.env.CONTEXT_EVIDENCE) {
    await page.evaluate(() => {
      const main = document.querySelector('main')!
      main.style.width = '700px'
      const pre = document.createElement('pre')
      pre.style.cssText = 'position:absolute;left:720px;top:10px;width:530px;white-space:pre-wrap;background:#f4f5f6;padding:15px;font:16px monospace'
      document.body.append(pre)
      pre.textContent = window.canvas.editor.code
      window.canvas.editor.on('change', event => { pre.textContent = event.code })
    })
    await page.waitForTimeout(700)
  }
  const p = await point(page, sample.label)
  await page.mouse.click(p.x, p.y)
  if (process.env.CONTEXT_EVIDENCE) {
    await page.waitForTimeout(700)
    await page.screenshot({ path: resolve(process.env.CONTEXT_EVIDENCE, `${sample.type}-before.png`) })
  }
  if (process.env.CONTEXT_BASE) {
    await expect(page.getByTitle(sample.action, { exact: true })).toHaveCount(0)
    return
  }
  await page.getByTitle(sample.action, { exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain(sample.expected)
  const selected = await page.evaluate(() => ({
    selection: window.canvas.editor.selection,
    created: window.canvas.editor.result.lineItems!.items.find(row => row.label === (window.canvas.editor.result.typeInfo?.id === 'journey' ? 'New task' : 'New item'))?.entityId,
  }))
  expect(selected.selection).toEqual([selected.created])
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeFocused()
  if (process.env.CONTEXT_EVIDENCE) await page.waitForTimeout(600)
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Added', { delay: process.env.CONTEXT_EVIDENCE ? 180 : 0 })
  await page.keyboard.press('Enter')
  const expected = code.replace(sample.expected.split('\n')[0], sample.expected).replace(sample.type === 'journey' ? 'New task' : 'New item', 'Added')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(expected)
  if (process.env.CONTEXT_EVIDENCE) {
    await page.waitForTimeout(1200)
    await page.screenshot({ path: resolve(process.env.CONTEXT_EVIDENCE, `${sample.type}-after.png`) })
  }
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
  if (process.env.CONTEXT_EVIDENCE) await page.waitForTimeout(1100)
})

test('contextual insertion also works with the Mermaid 13 bare treemap header', async ({ page }, { project }) => {
  test.skip(project.metadata.pele || !project.name.startsWith('13.'))
  const code = jsSamples.find(row => row.typeId === 'treemap')!.code.replace('treemap-beta', 'treemap')
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'Phones')
  await page.mouse.click(p.x, p.y)
  await page.getByTitle('Add sibling', { exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('"Phones": 50\n        "New item": 10')
  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

for (const sample of [
  { type: 'journey', label: 'Go to work', action: 'Add task to section', before: '    Do work: 1: Me, Cat\n    New task: 3\n  section Go home' },
  { type: 'treemap', label: 'Phones', action: 'Add sibling', before: '        "Phones": 50\n        "New item": 10\n        "Laptops": 30' },
]) test(`contextual alternate add on the shipped ${sample.type} sample`, async ({ page }, { project }) => {
  test.skip(project.name === 'pele')
  const code = jsSamples.find(row => row.typeId === sample.type)!.code
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, sample.label)
  await page.mouse.click(p.x, p.y)
  await page.keyboard.press('Alt+F10')
  await expect(page.getByTitle('Edit text', { exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByTitle(sample.action, { exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain(sample.before)
  await expect(page.locator('main [contenteditable=true]')).toBeFocused()
  await page.keyboard.press('Escape')
})

for (const sample of [
  { type: 'journey', label: 'Make tea', action: 'Add task after', changed: (code: string) => code.replace('section Go to work', 'section Office') },
  { type: 'treemap', label: 'Electronics', action: 'Add child', changed: (code: string) => code.replace('"Electronics"', '"Appliances"') },
]) test(`contextual ${sample.type} add refuses a replaced anchor`, async ({ page }, { project }) => {
  test.skip(project.name === 'pele')
  const code = jsSamples.find(row => row.typeId === sample.type)!.code
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, sample.label)
  await page.mouse.click(p.x, p.y)
  const button = page.getByTitle(sample.action, { exact: true })
  const box = await button.boundingBox()
  if (!box) throw Error('Missing contextual add')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  const changed = sample.changed(code)
  await page.evaluate(value => { window.canvas.pauseRendering(); window.canvas.editor.setCode(value, 'api') }, changed)
  await expect.poll(() => page.evaluate(() => window.canvas.renderHeld())).toBe(true)
  await page.mouse.up()
  await settleChecks(page)
  expect(await settledCode(page)).toBe(changed)
})

for (const sample of [
  { type: 'journey', label: 'Make tea', action: 'Add task after' },
  { type: 'treemap', label: 'Electronics', action: 'Add child' },
]) test(`contextual ${sample.type} controls respect read-only`, async ({ page }, { project }) => {
  test.skip(project.name === 'pele')
  const code = jsSamples.find(row => row.typeId === sample.type)!.code
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => window.canvas.view.setReadOnly(true))
  const p = await point(page, sample.label)
  await page.mouse.click(p.x, p.y)
  await expect(page.getByTitle(sample.action, { exact: true })).toHaveCount(0)
  expect(await settledCode(page)).toBe(code)
})

for (const sample of [
  { type: 'journey', label: 'Make tea', action: 'Add task after', changed: (code: string) => code.replace('section Go to work', 'section Office') },
  { type: 'treemap', label: 'Electronics', action: 'Add child', changed: (code: string) => code.replace('"Electronics"', '"Appliances"') },
]) test(`queued contextual ${sample.type} add refuses an anchor replacement`, async ({ page }, { project }) => {
  test.skip(project.name === 'pele')
  const code = jsSamples.find(row => row.typeId === sample.type)!.code
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, sample.label)
  await page.mouse.click(p.x, p.y)
  const button = page.getByTitle(sample.action, { exact: true })
  await expect(button).toBeVisible()
  await page.evaluate(() => {
    window.canvas.pauseRendering()
    window.canvas.editor.setCode(window.canvas.editor.code + '\n%% other edit', 'external')
  })
  await expect.poll(() => page.evaluate(() => window.canvas.renderHeld())).toBe(true)
  await button.click()
  const changed = sample.changed(code) + '\n%% other edit'
  await page.evaluate(value => window.canvas.editor.setCode(value, 'api'), changed)
  await settleChecks(page)
  expect(await settledCode(page)).toBe(changed)
})

for (const origin of ['api', 'code', 'external'] as const) test(`a new Journey task draft is discarded when its section changes via ${origin}`, async ({ page }, { project }) => {
  test.skip(project.name === 'pele')
  const code = 'journey\n  section Work\n    Tea: 5: Me\n  section Home\n    Rest: 3: Me\n'
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'Tea')
  await page.mouse.click(p.x, p.y)
  await page.getByTitle('Add task after', { exact: true }).click()
  await expect(page.locator('main [contenteditable=true]')).toBeFocused()
  const inserted = code.replace('    Tea: 5: Me', '    Tea: 5: Me\n    New task: 3')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(inserted)
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('Draft')
  const changed = inserted.replace('section Work', 'section Office')
  await page.evaluate(({ value, origin }) => window.canvas.editor.setCode(value, origin), { value: changed, origin })
  await settleChecks(page)
  expect(await settledCode(page)).toBe(changed)
  await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
  await page.waitForFunction(value => window.canvas.renders.at(-1)?.code === value, changed)
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([])
  await page.keyboard.press('Backspace')
  expect(await settledCode(page)).toBe(changed)
})

for (const origin of ['api', 'code', 'external'] as const) test(`Journey rename survives a score change via ${origin}`, async ({ page }, { project }) => {
  test.skip(project.name === 'pele')
  const code = 'journey\n  section Work\n    Tea: 5: Me\n'
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'Tea')
  await page.mouse.dblclick(p.x, p.y)
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('Coffee')
  await page.evaluate(({ value, origin }) => window.canvas.editor.setCode(value, origin), { value: code.replace('Tea: 5', 'Tea: 4'), origin })
  await expect(input).toBeFocused()
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code.replace('Tea: 5', 'Coffee: 4'))
})

for (const origin of ['api', 'code', 'external'] as const) test(`Treemap rename survives a value change via ${origin}`, async ({ page }, { project }) => {
  test.skip(project.name === 'pele')
  const code = 'treemap-beta\n"Root"\n  "Leaf": 10\n'
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'Leaf')
  await page.mouse.dblclick(p.x, p.y)
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('Changed')
  await page.evaluate(({ value, origin }) => window.canvas.editor.setCode(value, origin), { value: code.replace(': 10', ': 20'), origin })
  await expect(input).toBeFocused()
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code.replace('"Leaf": 10', '"Changed": 20'))
})

for (const origin of ['api', 'code', 'external'] as const) test(`Treemap rename is discarded when its parent changes via ${origin}`, async ({ page }, { project }) => {
  test.skip(project.name === 'pele')
  const code = 'treemap-beta\n"Root"\n  "Leaf": 10\n'
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'Leaf')
  await page.mouse.dblclick(p.x, p.y)
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('Changed')
  const changed = code.replace('"Root"', '"Other"')
  await page.evaluate(({ value, origin }) => window.canvas.editor.setCode(value, origin), { value: changed, origin })
  await settleChecks(page)
  await expect(input).toHaveCount(0)
  expect(await settledCode(page)).toBe(changed)
})

test('a Journey directive with trailing section is never an insertion anchor', async ({ page }, { project }) => {
  test.skip(project.name === 'pele')
  const code = 'journey\n  section Work\n    Tea: 5: Me\n  %%{init: {}}%% section Home\n    Rest: 3: Me\n'
  await page.evaluate(args => window.mount(args), { code, plugin: false, usePele: false })
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  test.info().annotations.push({ type: 'canvas-render' })
  const result = await page.evaluate(() => ({
    rendered: window.canvas.renders[0].ok,
    preview: window.canvas.editor.preview({ type: 'li.addItem', after: window.canvas.editor.result.lineItems!.items.find(row => row.label === 'Rest')!.entityId }),
    code: window.canvas.editor.code,
  }))
  expect(result.rendered).toBe(true)
  expect(result.preview).toBeNull()
  expect(result.code).toBe(code)
  const p = await point(page, 'Rest')
  await page.mouse.click(p.x, p.y)
  const selection = await page.evaluate(() => ({ selected: window.canvas.editor.selection, id: window.canvas.editor.result.lineItems!.items.find(row => row.label === 'Rest')!.entityId }))
  expect(selection.selected).toEqual([selection.id])
  await expect(page.getByTitle('Edit text', { exact: true })).toBeVisible()
  await expect(page.getByTitle('Add task after', { exact: true })).toHaveCount(0)
})

test('a Treemap child stays under the selected root with uneven sibling indentation', async ({ page }, { project }) => {
  test.skip(project.name === 'pele')
  const code = 'treemap-beta\n"Root"\n      "A": 10\n  "B"\n    "C": 20\n'
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'Root')
  await page.mouse.click(p.x, p.y)
  await page.getByTitle('Add child', { exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code + '  "New item": 10\n')
  await page.keyboard.press('Escape')
  if (project.name.startsWith('13.')) await expect(page.locator('g.treemapLeafGroup[data-ast="node:Root/New item"]')).toHaveCount(1)
  if (process.env.CONTEXT_EVIDENCE) {
    await page.evaluate(() => {
      const pre = document.createElement('pre')
      pre.style.cssText = 'position:absolute;right:10px;top:10px;background:#f4f5f6;padding:15px;font:16px monospace'
      pre.textContent = window.canvas.editor.code
      document.body.append(pre)
    })
    await page.screenshot({ path: resolve(process.env.CONTEXT_EVIDENCE, 'treemap-uneven.png') })
  }
})

test('a sectionless Journey task offers insertion after itself', async ({ page }, { project }) => {
  test.skip(project.name === 'pele')
  const code = 'journey\n  Tea: 5: Me\n  Rest: 3: Me\n'
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'Tea')
  await page.mouse.click(p.x, p.y)
  await page.getByTitle('Add task after', { exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code.replace('  Rest', '  New task: 3\n  Rest'))
})

for (const origin of ['api', 'code', 'external'] as const) test(`a submitted Journey rename settles across a score update via ${origin}`, async ({ page }, { project }) => {
  test.skip(project.name === 'pele')
  const code = 'journey\n section Work\n  Tea: 5: Me\n'
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'Tea')
  await page.mouse.dblclick(p.x, p.y)
  await expect(page.locator('main [contenteditable=true]')).toBeFocused()
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('Coffee')
  await page.evaluate(() => { (window as unknown as { submitted: Promise<boolean> }).submitted = window.canvas.view.commitEdit() })
  await page.evaluate(({ value, origin }) => window.canvas.editor.setCode(value, origin), { value: code.replace('Tea: 5', 'Tea: 4'), origin })
  await page.evaluate(() => window.canvas.resumeValidation())
  expect(await page.evaluate(() => (window as unknown as { submitted: Promise<boolean> }).submitted)).toBe(true)
  expect(await settledCode(page)).toBe(code.replace('Tea: 5', 'Coffee: 4'))
})

test('a corrected pending Journey rename wins after a score update', async ({ page }, { project }) => {
  test.skip(project.name === 'pele')
  const code = 'journey\n section Work\n  Tea: 5: Me\n'
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'Tea')
  await page.mouse.dblclick(p.x, p.y)
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('Coffee')
  await page.keyboard.press('Enter')
  await page.evaluate(value => window.canvas.editor.setCode(value, 'api'), code.replace('Tea: 5', 'Tea: 4'))
  const input = page.locator('main [contenteditable=true]')
  await input.focus()
  await expect(input).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('Cocoa')
  await page.keyboard.press('Enter')
  await page.evaluate(() => window.canvas.resumeValidation())
  expect(await settledCode(page)).toBe(code.replace('Tea: 5', 'Cocoa: 4'))
})

test('undo cancels a pending Journey rename after a score update', async ({ page }, { project }) => {
  test.skip(project.name === 'pele')
  const code = 'journey\n section Work\n  Tea: 5: Me\n'
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'Tea')
  await page.mouse.dblclick(p.x, p.y)
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('Coffee')
  await page.keyboard.press('Enter')
  const changed = code.replace('Tea: 5', 'Tea: 4')
  await page.evaluate(value => window.canvas.editor.setCode(value, 'api'), changed)
  expect(await page.evaluate(() => window.canvas.editor.undo())).toBe(true)
  await page.evaluate(() => window.canvas.resumeValidation())
  expect(await settledCode(page)).toBe(changed)
})

test('a queued Journey rename survives a score update before the drawing settles', async ({ page }, { project }) => {
  test.skip(project.name === 'pele')
  const code = 'journey\n section Work\n  Tea: 5: Me\n'
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'Tea')
  await page.mouse.click(p.x, p.y)
  const outside = code + '%% note\n'
  await page.evaluate(value => { window.canvas.pauseRendering(); window.canvas.editor.setCode(value, 'external') }, outside)
  await expect.poll(() => page.evaluate(() => window.canvas.renderHeld())).toBe(true)
  await page.keyboard.press('Enter')
  await page.keyboard.insertText('Coffee')
  await page.keyboard.press('Enter')
  await page.evaluate(value => window.canvas.editor.setCode(value, 'api'), outside.replace('Tea: 5', 'Tea: 4'))
  await settleChecks(page)
  expect(await settledCode(page)).toBe(outside.replace('Tea: 5', 'Coffee: 4'))
})

test('a Journey rename survives an unrelated update with a pre-header directive', async ({ page }, { project }) => {
  test.skip(project.name === 'pele')
  const code = '%%{init: {}}%%\njourney\n section Work\n  Tea: 5: Me\n'
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'Tea')
  await page.mouse.dblclick(p.x, p.y)
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('Coffee')
  await page.evaluate(value => window.canvas.editor.setCode(value, 'external'), code + '%% note\n')
  await expect(input).toBeFocused()
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code.replace('Tea', 'Coffee') + '%% note\n')
})

for (const metadata of ['accDescr { Notes }', '%%{init: {}}%%']) test(`a Journey rename survives unrelated updates with ${metadata}`, async ({ page }, { project }) => {
  test.skip(project.name === 'pele')
  const code = `journey\n ${metadata}\n section Work\n  Tea: 5: Me\n`
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'Tea')
  await page.mouse.dblclick(p.x, p.y)
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('Coffee')
  await page.evaluate(value => window.canvas.editor.setCode(value, 'external'), code + '%% note\n')
  await expect(input).toBeFocused()
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code.replace('Tea', 'Coffee') + '%% note\n')
})

