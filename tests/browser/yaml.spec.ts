import { expect, test, type Page } from '@playwright/test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { copyFileSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'

const origin = 'http://visimer.test'
const scripts = new Map<string, Buffer>()
const errors = new WeakMap<Page, string[]>()
const evidence = process.env.VISIMER_YAML_EVIDENCE
const baseline = process.env.VISIMER_YAML_BASE
test.use({ video: evidence ? { mode: 'on', size: { width: 1280, height: 1000 } } : 'off' })

function supportsYaml(info: { project: { metadata: Record<string, unknown> } }) {
  const manifest = info.project.metadata.manifest
  if (typeof manifest !== 'string') return false
  const version: string = JSON.parse(readFileSync(manifest, 'utf8')).version
  return Number(version.split('.')[0]) >= 13
}

test.beforeAll(async ({}, info) => {
  if (!supportsYaml(info)) return
  const alias: Record<string, string> = { mermaid: createRequire(info.project.metadata.manifest).resolve('mermaid') }
  if (baseline) {
    alias['@visimer/core'] = resolve(baseline, 'packages/core/src/index.ts')
    alias['@visimer/core/base'] = resolve(baseline, 'packages/core/src/base.ts')
    for (const file of readdirSync(resolve(baseline, 'packages/core/src/diagrams'))) {
      if (file.endsWith('.ts')) alias[`@visimer/core/diagrams/${file.slice(0, -3)}`] = resolve(baseline, 'packages/core/src/diagrams', file)
    }
    alias['@visimer/dom'] = resolve(baseline, 'packages/dom/src/index.ts')
  }
  const { outputFiles } = await build({
    stdin: { contents: baseline ? `
      import mermaid from 'mermaid'
      import { MermaidWysiwygEditor } from '@visimer/core'
      import { MermaidCanvasView } from '@visimer/dom'
      window.mount = async ({ code }) => {
        const editor = new MermaidWysiwygEditor({ code })
        const view = new MermaidCanvasView({ editor, container: document.querySelector('main'), mermaid })
        window.canvas = { editor, view, renders: [] }
        await view.render()
        window.canvas.renders.push({ code, ok: !!document.querySelector('main svg') })
      }
    ` : "import './canvas'", resolveDir: baseline ? resolve(baseline, 'tests/browser') : resolve('tests/browser') },
    bundle: true, splitting: true, format: 'esm', entryNames: 'canvas', outdir: 'dist', write: false, alias,
    nodePaths: [resolve('node_modules')],
    loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' },
  })
  for (const file of outputFiles) scripts.set(origin + '/' + basename(file.path), Buffer.from(file.contents))
})

test.beforeEach(async ({ page }) => {
  const found: string[] = []
  errors.set(page, found)
  page.on('console', message => { if (['warning', 'error'].includes(message.type())) found.push(message.text()) })
  page.on('pageerror', error => found.push(error.message))
  page.on('requestfailed', request => found.push(`Failed request: ${request.url()}`))
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><style>body{display:flex;margin:0;font:16px monospace}main{width:65vw;height:95vh}pre{white-space:pre-wrap;width:35vw;padding:20px;background:#f4f4f4}</style><main></main><pre></pre><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
})

test.afterEach(async ({ page }, info) => {
  if (info.status === 'passed') {
    const rendered = await page.evaluate(async () => {
      if (!window.canvas?.view) return false
      await window.canvas.view.whenWritesSettle()
      await window.canvas.view.render()
      return true
    })
    if (rendered) info.annotations.push({ type: 'canvas-render' })
  }
  if (evidence && info.status === 'passed' && info.title === 'YAML canvas editing with yaml') {
    const video = page.video()
    await page.close()
    if (video) copyFileSync(await video.path(), resolve(evidence, 'yaml.webm'))
  }
  expect(errors.get(page)).toEqual([])
})

for (const header of ['yaml', 'yaml-beta']) {
  test(`YAML canvas editing with ${header}`, async ({ page }, info) => {
    test.skip(!supportsYaml(info))
    await page.goto(origin)
    await page.waitForFunction(() => typeof window.mount === 'function')
    const code = `${header}\nrecord:\n  name: 'same' # keep\n  other: 'same'\nitems:\n  - first\n  - second\n`
    await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
    await page.waitForFunction(() => window.canvas.renders.length > 0)
    await page.evaluate(() => {
      const source = document.querySelector('pre')!
      source.textContent = window.canvas.editor.code
      window.canvas.editor.on('change', event => { source.textContent = event.code })
    })
    expect(await page.evaluate(() => window.canvas.renders[0].ok)).toBe(true)
    await page.locator('text.json-value[data-mw-entity="json:record.name"]').dblclick()
    if (evidence) {
      await page.screenshot({ path: resolve(evidence, 'yaml-attempt-head.png') })
      writeFileSync(resolve(evidence, 'head.dom-text.txt'), await page.locator('body').innerText())
      await page.waitForTimeout(800)
    }
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('changed', { delay: evidence ? 120 : 0 })
    await page.keyboard.press('Enter')
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code.replace("name: 'same'", "name: 'changed'"))
    if (evidence) await page.waitForTimeout(800)
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
    await page.locator('text.json-header[data-mw-entity="json:record"]').click()
    await page.getByTitle('Add property', { exact: true }).click()
    if (evidence) await page.waitForTimeout(800)
    await page.getByRole('textbox', { name: 'Property name' }).pressSequentially('status', { delay: evidence ? 120 : 0 })
    if (evidence) await page.waitForTimeout(800)
    await page.getByRole('dialog').getByRole('button', { name: 'Add property', exact: true }).click()
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code.replace("  other: 'same'\n", "  other: 'same'\n  status: \"New value\"\n"))
    await expect(page.locator('main [contenteditable=true]')).toBeVisible()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('ready', { delay: evidence ? 120 : 0 })
    await page.keyboard.press('Enter')
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('  status: "ready"')
    if (evidence) await page.waitForTimeout(800)
    await page.keyboard.press('ControlOrMeta+z')
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
    await page.waitForFunction(code => window.canvas.renders.some(render => render.code === code && render.ok), code)
    await page.evaluate(() => window.canvas.settlePresses(true))
    await page.locator('g.json-row[data-ast="items"] .json-value').click()
    await page.getByTitle('Add item', { exact: true }).click()
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code + '  - "New item"\n')
    await expect(page.locator('main [contenteditable=true]')).toBeVisible()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('third', { delay: evidence ? 120 : 0 })
    await page.keyboard.press('Enter')
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code + '  - "third"\n')
    if (evidence) await page.waitForTimeout(800)
    await page.keyboard.press('ControlOrMeta+z')
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
    if (evidence) await page.waitForTimeout(800)
    await page.evaluate(() => window.canvas.view.setReadOnly(true))
    await page.locator('text.json-value[data-mw-entity="json:record.name"]').dblclick()
    await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
    expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
  })
}

test('captures the same YAML edit attempt on the base', async ({ page }, info) => {
  test.skip(!baseline || !evidence || !supportsYaml(info))
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = "yaml\nrecord:\n  name: 'same' # keep\n  other: 'same'\nitems:\n  - first\n  - second\n"
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  expect(await page.evaluate(() => window.canvas.renders[0].ok)).toBe(true)
  await page.locator('g.json-row[data-ast="record.name"] .json-value').dblclick()
  await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
  await page.locator('pre').evaluate((pre, code) => { pre.textContent = code }, code)
  await page.screenshot({ path: resolve(evidence!, 'yaml-attempt-base.png') })
  writeFileSync(resolve(evidence!, 'base.dom-text.txt'), await page.locator('body').innerText())
})

test('refuses aliases without retargeting', async ({ page }, info) => {
  test.skip(!supportsYaml(info))
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'yaml\nfirst: &shared same\nsecond: *shared\n'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  expect(await page.evaluate(() => window.canvas.renders[0].ok)).toBe(true)
  await expect(page.locator('[data-mw-entity]')).toHaveCount(0)
  await page.locator('g.json-row[data-ast="first"] .json-value').dblclick()
  await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
  if (evidence) {
    await page.locator('pre').evaluate((pre, code) => { pre.textContent = code }, code)
    await page.screenshot({ path: resolve(evidence, 'yaml-alias-refusal.png') })
  }
})

test('preserves block scalars and flow items while editing a neighbor', async ({ page }, info) => {
  test.skip(!supportsYaml(info))
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'yaml\ninline: [one, two]\nnotes: |+\n  keep\n\nname: old\n'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  expect(await page.evaluate(() => window.canvas.renders[0].ok)).toBe(true)
  await page.locator('g.json-row[data-ast="notes"] .json-value').dblclick()
  await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
  await page.locator('text.json-value[data-mw-entity="json:name"]').dblclick()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('new')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code.replace('name: old', 'name: new'))
})

test('edits a scalar in a YAML flow sequence without rewriting it', async ({ page }, info) => {
  test.skip(!supportsYaml(info))
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'yaml\ninline: [one, "two", three] # keep\n'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.locator('text.json-value[data-mw-entity="json:inline[1]"]').dblclick()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('new')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe('yaml\ninline: [one, "new", three] # keep\n')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

test('does not edit a scalar whose Mermaid type differs from the YAML parser', async ({ page }, info) => {
  test.skip(!supportsYaml(info))
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'yaml\nnumber: 0b10\nother: old\n'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  expect(await page.evaluate(() => window.canvas.renders[0].ok)).toBe(true)
  await page.locator('g.json-row[data-ast="number"] .json-value').dblclick()
  await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

test('edits an exact large YAML number without changing its type', async ({ page }, info) => {
  test.skip(!supportsYaml(info))
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'yaml\ncount: 9007199254740992\n'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.locator('text.json-value[data-mw-entity="json:count"]').dblclick()
  await expect(page.locator('main [contenteditable=true]')).toHaveText('9007199254740992')
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('9007199254740993')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe('yaml\ncount: 9007199254740993\n')
})

test('preserves YAML comments and Mermaid fold directives when editing', async ({ page }, info) => {
  test.skip(!supportsYaml(info))
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'yaml %%{init: {\n  "theme":"default"\n}}%%\naccTitle: Example\naccDescr {\n  Description\n}\ndirection LR\n["a key"]@{ view: collapsed }\n# keep\n"a key":\n  name: old\nother: old # keep too\n'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  expect(await page.evaluate(() => window.canvas.renders[0])).toEqual({ code, ok: true })
  await page.locator('text.json-value[data-mw-entity="json:other"]').dblclick()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('new')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code.replace('other: old', 'other: new'))
})

test('refuses a duplicate property name and a stale prompt', async ({ page }, info) => {
  test.skip(!supportsYaml(info))
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'yaml\nrecord:\n  name: old\n'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.locator('text.json-header[data-mw-entity="json:record"]').click()
  await page.getByTitle('Add property', { exact: true }).click()
  await page.getByRole('textbox', { name: 'Property name' }).fill('name')
  await page.getByRole('dialog').getByRole('button', { name: 'Add property', exact: true }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
  const replacement = 'yaml\nrecord:\n  other: new\n'
  await page.evaluate(code => window.canvas.editor.setCode(code, 'external'), replacement)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(replacement)
})

test('adds and edits a property with a spaced name', async ({ page }, info) => {
  test.skip(!supportsYaml(info))
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'yaml\nrecord:\n  name: old\n'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.locator('text.json-header[data-mw-entity="json:record"]').click()
  await page.getByTitle('Add property', { exact: true }).click()
  await page.getByRole('textbox', { name: 'Property name' }).fill('user name')
  await page.getByRole('dialog').getByRole('button', { name: 'Add property', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe('yaml\nrecord:\n  name: old\n  "user name": "New value"\n')
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('Ada')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe('yaml\nrecord:\n  name: old\n  "user name": "Ada"\n')
})

test('adds a property to the selected object inside a sequence', async ({ page }, info) => {
  test.skip(!supportsYaml(info))
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'yaml\nusers:\n  - name: Ada # keep\n    role: admin\n  - name: Bob\n'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.locator('text.json-header[data-mw-entity="json:users[0]"]').click()
  await page.getByTitle('Add property', { exact: true }).click()
  await page.getByRole('textbox', { name: 'Property name' }).fill('status')
  await page.getByRole('dialog').getByRole('button', { name: 'Add property', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code.replace('    role: admin\n', '    role: admin\n    status: "New value"\n'))
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

test('refuses insertion into a collapsed list object', async ({ page }, info) => {
  test.skip(!supportsYaml(info))
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'yaml\nusers[0]@{ view: collapsed }\nusers:\n  - name: Ada\n  - name: Bob\n'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.locator('text.json-header[data-mw-entity="json:users[0]"]').click()
  await expect(page.getByTitle('Add property', { exact: true })).toHaveCount(0)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

test('cancels an open property prompt when Mermaid configuration changes', async ({ page }, info) => {
  test.skip(!supportsYaml(info))
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'yaml\nusers:\n  - name: Ada\n'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.locator('text.json-header[data-mw-entity="json:users[0]"]').click()
  await page.getByTitle('Add property', { exact: true }).click()
  await page.getByRole('textbox', { name: 'Property name' }).fill('status')
  await page.evaluate(() => window.canvas.view.setMermaidConfig({ json: { collapseDepth: 1 } }))
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

test('leaves root sequence insertion to source', async ({ page }, info) => {
  test.skip(!supportsYaml(info))
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'yaml\n- one\n- two\n'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await expect(page.locator('[data-mw-entity="json:$"]')).toHaveCount(0)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

test('refuses a headless plain edit that would consume a Mermaid comment', async ({ page }, info) => {
  test.skip(!supportsYaml(info))
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'yaml\nc: d # note\n'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  expect(await page.evaluate(() => window.canvas.editor.dispatch({ type: 'yaml.setScalar', path: 'c', value: "it's" }))).toBeNull()
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
  await expect(page.locator('text.json-value[data-mw-entity="json:c"]')).toHaveText('d')
})

test('edits a double-quoted escaped newline without changing its encoding', async ({ page }, info) => {
  test.skip(!supportsYaml(info))
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'yaml\nname: "a\\nb" # keep\n'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.locator('text.json-value[data-mw-entity="json:name"]').dblclick()
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
  await page.locator('text.json-value[data-mw-entity="json:name"]').dblclick()
  await page.locator('main [contenteditable=true]').evaluate(el => {
    const range = document.createRange()
    range.setStart(el.firstChild!, 3)
    range.setEnd(el.firstChild!, 4)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
  })
  await page.keyboard.insertText('c')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe('yaml\nname: "a\\nc" # keep\n')
})
