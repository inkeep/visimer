import { expect, test, type Page } from '@playwright/test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { basename, resolve } from 'node:path'
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'

const origin = 'http://visimer.test'
const scripts = new Map<string, Buffer>()
const errors = new WeakMap<Page, string[]>()
const evidence = process.env.VISIMER_JSON_EVIDENCE
const baseline = process.env.VISIMER_JSON_BASE
test.use({ video: evidence ? { mode: 'on', size: { width: 1280, height: 1000 } } : 'off' })

function supportsJson(info: { project: { metadata: Record<string, unknown> } }) {
  const manifest = info.project.metadata.manifest
  if (typeof manifest !== 'string') return false
  const version: string = JSON.parse(readFileSync(manifest, 'utf8')).version
  return Number(version.split('.')[0]) >= 13
}

test.beforeEach(async ({ page }) => {
  const found: string[] = []
  errors.set(page, found)
  page.on('console', message => { if (['warning', 'error'].includes(message.type())) found.push(message.text()) })
  page.on('pageerror', error => found.push(error.message))
  page.on('requestfailed', request => found.push(`Failed request: ${request.url()}`))
})

test.afterEach(async ({ page }, info) => {
  const rendered = info.status === 'passed' && !page.isClosed() && await page.evaluate(async () => {
    if (!window.canvas?.view) return false
    await window.canvas.view.whenWritesSettle()
    await window.canvas.view.render()
    return true
  })
  if (rendered) info.annotations.push({ type: 'canvas-render' })
  if (evidence && info.status === 'passed' && info.title === 'JSON canvas edits json') {
    const video = page.video()
    await page.close()
    if (video) copyFileSync(await video.path(), resolve(evidence, 'json.webm'))
  }
  expect(errors.get(page)).toEqual([])
})

test.beforeAll(async ({}, info) => {
  if (!supportsJson(info)) return
  const alias: Record<string, string> = { mermaid: createRequire(info.project.metadata.manifest).resolve('mermaid') }
  if (baseline) {
    alias['@visimer/core'] = resolve(baseline, 'packages/core/src/index.ts')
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

for (const header of ['json', 'json-beta']) {
  test(`JSON canvas edits ${header}`, async ({ page }, info) => {
    test.skip(!supportsJson(info))
    await page.route('**/*', route => {
      const url = route.request().url()
      if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><style>body{display:flex;margin:0;font:16px monospace}main{width:65vw;height:95vh}pre{white-space:pre-wrap;width:35vw;padding:20px;background:#f4f4f4}</style><main></main><pre></pre><script type="module" src="/canvas.js"></script>' })
      const body = scripts.get(url)
      return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
    })
    await page.goto(origin)
    await page.waitForFunction(() => typeof window.mount === 'function')
    const code = `${header}\n{"record":{"name":"same", "other":"same"}}`
    await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
    await page.waitForFunction(() => window.canvas.renders.length > 0)
    await page.evaluate(() => {
      const source = document.querySelector('pre')!
      source.textContent = window.canvas.editor.code
      window.canvas.editor.on('change', event => { source.textContent = event.code })
    })
    expect(await page.evaluate(() => window.canvas.renders[0].ok)).toBe(true)
    if (evidence) { await page.waitForTimeout(800); await page.screenshot({ path: resolve(evidence, 'json-before.png') }) }
    const name = page.locator('text.json-value[data-mw-entity="json:record.name"]')
    await name.dblclick()
    if (evidence) {
      await page.screenshot({ path: resolve(evidence, 'json-attempt-head.png') })
      writeFileSync(resolve(evidence, 'head.dom-text.txt'), await page.locator('body').innerText())
    }
    if (evidence) await page.waitForTimeout(800)
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('changed', { delay: evidence ? 120 : 0 })
    await page.keyboard.press('Enter')
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(`${header}\n{"record":{"name":"changed", "other":"same"}}`)
    if (evidence) { await page.waitForTimeout(800); await page.screenshot({ path: resolve(evidence, 'json-after.png') }) }
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
    if (evidence) await page.waitForTimeout(800)
    await page.locator('text.json-header[data-mw-entity="json:record"]').click()
    if (evidence) await page.waitForTimeout(800)
    await page.getByTitle('Add property', { exact: true }).click()
    if (evidence) await page.waitForTimeout(800)
    await page.getByRole('textbox', { name: 'Property name' }).pressSequentially('status', { delay: evidence ? 120 : 0 })
    if (evidence) await page.waitForTimeout(800)
    await page.getByRole('dialog').getByRole('button', { name: 'Add property', exact: true }).click()
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(`${header}\n{"record":{"name":"same", "other":"same", "status": "New value"}}`)
    await expect(page.locator('main [contenteditable=true]')).toBeVisible()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('added', { delay: evidence ? 120 : 0 })
    await page.keyboard.press('Enter')
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(`${header}\n{"record":{"name":"same", "other":"same", "status": "added"}}`)
    if (evidence) await page.waitForTimeout(800)
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('"status": "New value"')
    if (evidence) await page.waitForTimeout(800)
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
    await expect(page.locator('g.json-row')).toHaveCount(3)
    if (evidence) await page.waitForTimeout(800)
    await page.evaluate(() => window.canvas.view.setReadOnly(true))
    const beforeReadOnly = await page.evaluate(() => window.canvas.editor.code)
    await page.locator('text.json-value[data-mw-entity="json:record.name"]').dblclick()
    await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
    expect(await page.evaluate(() => window.canvas.editor.code)).toBe(beforeReadOnly)
  })
}

test('captures the same edit attempt on the base', async ({ page }, info) => {
  test.skip(!baseline || !evidence || !supportsJson(info))
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><style>body{display:flex;margin:0;font:16px monospace}main{width:65vw;height:95vh}pre{white-space:pre-wrap;width:35vw;padding:20px;background:#f4f4f4}</style><main></main><pre></pre><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'json\n{"record":{"name":"same", "other":"same"}}'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  expect(await page.evaluate(() => window.canvas.renders[0].ok)).toBe(true)
  await page.locator('g.json-row[data-ast="record.name"] .json-value').dblclick()
  await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
  await page.locator('pre').evaluate((pre, code) => { pre.textContent = code }, code)
  await page.screenshot({ path: resolve(evidence!, 'json-attempt-base.png') })
  writeFileSync(resolve(evidence!, 'base.dom-text.txt'), await page.locator('body').innerText())
})

test('adds a property to the root object', async ({ page }, info) => {
  test.skip(!supportsJson(info))
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main style="width:1000px;height:900px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(() => window.mount({ code: 'json\n{"a":"value"}', plugin: false, usePele: false }))
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  const box = await page.locator('g.json-box[data-ast="$"] > .json-box-outline').boundingBox()
  if (!box) throw Error('Missing root object')
  await page.mouse.click(box.x + box.width * 0.1, box.y + box.height * 0.1)
  await page.getByTitle('Add property', { exact: true }).click()
  await page.getByRole('textbox', { name: 'Property name' }).fill('b')
  await page.getByRole('dialog').getByRole('button', { name: 'Add property', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe('json\n{"a":"value", "b": "New value"}')
})

test('discards an open edit when source changes under it', async ({ page }, info) => {
  test.skip(!supportsJson(info))
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main style="width:1000px;height:900px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(() => window.mount({ code: 'json\n{"a":"same","b":"same"}', plugin: false, usePele: false }))
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.locator('text.json-value[data-mw-entity="json:b"]').dblclick()
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  const replacement = 'json\n{"new":"same","a":"same","b":"same"}'
  await page.evaluate(code => window.canvas.editor.setCode(code), replacement)
  await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
  await page.keyboard.type('wrong')
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(replacement)
})

test('rejects duplicate keys and cancels stale or dismissed insertions', async ({ page }, info) => {
  test.skip(!supportsJson(info))
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main style="width:1000px;height:900px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'json\n{"record":{"name":"same"}}'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  const open = async () => {
    await page.locator('text.json-header[data-mw-entity="json:record"]').click()
    await page.getByTitle('Add property', { exact: true }).click()
  }
  await open()
  await page.getByRole('textbox', { name: 'Property name' }).fill('name')
  await page.getByRole('dialog').getByRole('button', { name: 'Add property', exact: true }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Property name' })).toHaveAttribute('aria-invalid', 'true')
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
  await page.getByRole('textbox', { name: 'Property name' }).fill('unique')
  await expect(page.getByRole('alert')).toBeEmpty()
  await expect(page.getByRole('textbox', { name: 'Property name' })).not.toHaveAttribute('aria-invalid')
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
  await open()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
  await open()
  await page.evaluate(() => window.canvas.editor.setSelection(['json:record.name'], 'code'))
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await open()
  await page.getByRole('textbox', { name: 'Property name' }).fill('later')
  const replacement = 'json\n{"record":{"other":"changed"}}'
  await page.evaluate(source => window.canvas.editor.setCode(source), replacement)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(replacement)
})

test('edits a number without changing its type', async ({ page }, info) => {
  test.skip(!supportsJson(info))
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main style="width:1000px;height:900px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(() => window.mount({ code: 'json\n{"count":9007199254740992}', plugin: false, usePele: false }))
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.locator('text.json-value[data-mw-entity="json:count"]').dblclick()
  await expect(page.locator('main [contenteditable=true]')).toHaveText('9007199254740992')
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('9007199254740993')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe('json\n{"count":9007199254740993}')
})

test('edits a boolean without changing its type', async ({ page }, info) => {
  test.skip(!supportsJson(info))
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main style="width:1000px;height:900px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(() => window.mount({ code: 'json\n{"enabled":true}', plugin: false, usePele: false }))
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.locator('text.json-value[data-mw-entity="json:enabled"]').dblclick()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('false')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe('json\n{"enabled":false}')
})

test('edits emoji with accessibility and quoted-path fold statements', async ({ page }, info) => {
  test.skip(!supportsJson(info))
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main style="width:1000px;height:900px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'json-beta\naccTitle: Example\naccDescr {\n  Two lines\n  of description\n}\n["a key"]@{ view: collapsed }\n{"a key":{"hidden":"x"},"name":"😀"}'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  expect(await page.evaluate(() => window.canvas.renders[0].ok)).toBe(true)
  await page.locator('text.json-value[data-mw-entity="json:name"]').dblclick()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('😁')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code.replace('😀', '😁'))
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

test('edits with header comments and a multiline directive', async ({ page }, info) => {
  test.skip(!supportsJson(info))
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main style="width:1000px;height:900px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'json %% note\n%%{init: {\n  "theme": "default"\n}}%%\nrecord@{ view: collapsed } %% note\n{"record":{"name":"old"},"other":"old"}'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  expect(await page.evaluate(() => window.canvas.renders[0].ok)).toBe(true)
  await page.locator('text.json-value[data-mw-entity="json:other"]').dblclick()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('new')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code.replace('"other":"old"', '"other":"new"'))
})

test('names a property with keyboard shortcuts in a nested empty object', async ({ page }, info) => {
  test.skip(!supportsJson(info))
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main style="width:1000px;height:900px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'json\n{"record":{},"other":"value"}'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.evaluate(() => window.canvas.editor.dispatch({ type: 'json.setScalar', path: 'other', value: 'changed' }))
  const current = 'json\n{"record":{},"other":"changed"}'
  await page.waitForFunction(code => window.canvas.renders.some(render => render.code === code && render.ok), current)
  await expect(page.locator('g.json-row[data-ast="record"][data-mw-entity="json:record"]')).toBeVisible()
  await page.evaluate(() => window.canvas.settlePresses(true))
  await page.locator('g.json-row[data-ast="record"] .json-value').click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.selection)).toEqual(['json:record'])
  await page.getByTitle('Add property', { exact: true }).click()
  const input = page.getByRole('textbox', { name: 'Property name' })
  await input.pressSequentially('statuz')
  await input.press('ControlOrMeta+z')
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(current)
  await input.fill('statuz')
  await input.press('Backspace')
  await input.pressSequentially('s')
  await expect(input).toHaveValue('status')
  await input.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe('json\n{"record":{"status": "New value"},"other":"changed"}')
})

test('selects the nested row rather than its root container', async ({ page }, info) => {
  test.skip(!supportsJson(info))
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main style="width:1000px;height:900px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(() => window.mount({ code: 'json\n{"record":{"name":"v"},"none":null,"empty":""}', plugin: false, usePele: false }))
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.locator('g.json-row[data-ast="record"] .json-key').click()
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['json:record'])
  await page.locator('g.json-row[data-ast="none"] .json-value').click()
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['json:none'])
  await expect(page.getByTitle('Add property', { exact: true })).toHaveCount(0)
  await page.locator('g.json-row[data-ast="empty"] .json-key').dblclick()
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['json:empty'])
  await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
})

test('does not add an invisible property to a collapsed object', async ({ page }, info) => {
  test.skip(!supportsJson(info))
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main style="width:1000px;height:900px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'json\nrecord@{ view: collapsed }\n{"record":{"name":"v"}}'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.locator('g.json-row[data-ast="record"] .json-value').click()
  await expect(page.getByTitle('Add property', { exact: true })).toHaveCount(0)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

test('preserves spaces around an edited JSON string', async ({ page }, info) => {
  test.skip(!supportsJson(info))
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main style="width:1000px;height:900px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'json\n{"name":" draft "}'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.locator('text.json-value[data-mw-entity="json:name"]').dblclick()
  await expect(page.locator('main [contenteditable=true]')).toHaveCSS('white-space', 'pre-wrap')
  await page.locator('main [contenteditable=true]').evaluate(el => {
    const range = document.createRange()
    range.setStart(el.firstChild!, 1)
    range.setEnd(el.firstChild!, 6)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
  })
  await page.keyboard.insertText('ready')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe('json\n{"name":" ready "}')
})

for (const [name, initial, edit, discarded] of [
  ['unchanged padded', ' draft ', false, false],
  ['new trailing space', 'draft', true, true],
] as const) {
test(`reports outside changes correctly for a ${name} string`, async ({ page }, info) => {
  test.skip(!supportsJson(info))
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main style="width:1000px;height:900px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = `json\n{"name":${JSON.stringify(initial)},"other":"old"}`
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.locator('text.json-value[data-mw-entity="json:name"]').dblclick()
  if (edit) { await page.keyboard.press('End'); await page.keyboard.insertText(' ') }
  await page.evaluate(code => window.canvas.editor.setCode(code.replace('"old"', '"new"'), 'external'), code)
  if (discarded) await expect(page.locator('main [role=status]')).toContainText('Discarded')
  else await expect(page.locator('main [role=status]')).not.toContainText('Discarded')
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code.replace('"old"', '"new"'))
})
}

test('queued typing preserves JSON string whitespace', async ({ page }, info) => {
  test.skip(!supportsJson(info))
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main style="width:1000px;height:900px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'json\n{"name":" draft ","other":"old"}'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.evaluate(() => window.canvas.holdValidation())
  await page.locator('text.json-value[data-mw-entity="json:other"]').dblclick()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('changed')
  await page.keyboard.press('Enter')
  await page.locator('text.json-value[data-mw-entity="json:name"]').dblclick()
  await page.keyboard.press('End')
  await page.keyboard.insertText('!')
  await page.keyboard.press('Enter')
  await page.evaluate(() => window.canvas.resumeValidation())
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe('json\n{"name":" draft !","other":"changed"}')
})

for (const [name, before, after] of [
  ['string', 'short', 'A long sentence with enough words to wrap across several lines in the rendered JSON diagram'],
  ['number', '1', '12345678901234567890123456789012345678901234567890123456789012345678901234567890'],
] as const) {
test(`edits a wrapped JSON ${name}`, async ({ page }, info) => {
  test.skip(!supportsJson(info))
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main style="width:1000px;height:900px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const token = (value: string) => name === 'string' ? JSON.stringify(value) : value
  const code = `json\n{"name":${token(before)}}`
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.locator('text.json-value[data-mw-entity="json:name"]').dblclick()
  await page.locator('main [contenteditable=true]').fill(after)
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(`json\n{"name":${token(after)}}`)
})
}

test('does not turn a cleared JSON string into a newline', async ({ page }, info) => {
  test.skip(!supportsJson(info))
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main style="width:1000px;height:900px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'json\n{"name":"value"}'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.locator('text.json-value[data-mw-entity="json:name"]').dblclick()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Enter')
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

for (const [name, raw] of [['newline', '\\n'], ['tab', '\\t'], ['nonbreaking space', '\u00a0']] as const) {
test(`edits a string with ${name} without removing it`, async ({ page }, info) => {
  test.skip(!supportsJson(info))
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main style="width:1000px;height:900px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = `json\n{"name":"a${raw}b"}`
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.locator('text.json-value[data-mw-entity="json:name"]').dblclick()
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
  await page.locator('text.json-value[data-mw-entity="json:name"]').dblclick()
  if (name === 'newline') {
    await page.locator('main [contenteditable=true]').fill('a\\qb')
    await page.keyboard.press('Enter')
    await expect(page.locator('main [contenteditable=true]')).toBeVisible()
    expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
    await page.keyboard.press('Escape')
    await page.locator('text.json-value[data-mw-entity="json:name"]').dblclick()
  }
  await page.locator('main [contenteditable=true]').evaluate((el, name) => {
    const range = document.createRange()
    const text = el.firstChild!
    const start = name === 'nonbreaking space' ? 2 : 3
    range.setStart(text, start)
    range.setEnd(text, start + 1)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
  }, name)
  await page.keyboard.insertText('c')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(`json\n{"name":"a${raw}c"}`)
})
}
