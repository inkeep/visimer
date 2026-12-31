import { expect, test } from '@playwright/test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { basename, resolve } from 'node:path'

const origin = 'http://visimer.test'
const originUrl = origin
const scripts = new Map<string, Uint8Array>()
const evidence = process.env.VISIMER_EVENT_EVIDENCE
test.use({ video: evidence ? 'on' : 'off' })
test.beforeAll(async ({}, { project }) => {
  const [major, minor] = project.name.split('.').map(Number)
  if (project.metadata.pele || major < 11 || (major === 11 && minor < 15)) return
  const result = await build({
    stdin: { contents: "import './canvas'", resolveDir: resolve('tests/browser') },
    bundle: true, splitting: true, format: 'esm', outdir: 'dist', entryNames: 'canvas', write: false,
    alias: { mermaid: createRequire(project.metadata.manifest).resolve('mermaid') },
    loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' },
  })
  for (const file of result.outputFiles) scripts.set(origin + '/' + basename(file.path), file.contents)
})

test('edits a command and appends an independent event without changing inferred links', async ({ page }, { project }) => {
  const [major, minor] = project.name.split('.').map(Number)
  test.skip(!!project.metadata.pele || major < 11 || (major === 11 && minor < 15))
  await page.route('**/*', route => {
    if (route.request().url() === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<style>body{display:flex;margin:0}main{width:850px;height:850px}pre{white-space:pre-wrap;font:16px monospace;background:#f5f5f5;padding:16px;width:360px}</style><main></main><pre></pre><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(route.request().url())
    return body ? route.fulfill({ contentType: 'text/javascript', body: Buffer.from(body) }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'eventmodeling\n  tf 01 ui CartUI\n  tf 02 cmd AddItem\n  tf 03 evt ItemAdded'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await page.evaluate(() => {
    const pane = document.querySelector('pre')!
    pane.textContent = window.canvas.editor.code
    window.canvas.editor.on('change', event => { pane.textContent = event.code })
  })
  await page.evaluate(() => window.canvas.settlePresses())
  await page.getByText('AddItem', { exact: true }).dblclick()
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeFocused()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.type('PlaceOrder', { delay: evidence ? 140 : 0 })
  await page.keyboard.press('Enter')
  const renamed = code.replace('AddItem', 'PlaceOrder')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(renamed)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, renamed)
  if (evidence) { await page.waitForTimeout(800); await page.screenshot({ path: resolve(evidence, `${project.name}-eventmodeling-head-action.png`) }) }
  await page.evaluate(() => window.canvas.settlePresses())
  await page.getByText('ItemAdded', { exact: true }).click()
  await page.getByTitle('Add independent frame').click()
  await page.getByTitle('Add independent event').click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(renamed + '\n  rf 04 evt NewEvent')
  await expect(input).toBeFocused()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.type('OrderPlaced', { delay: evidence ? 140 : 0 })
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(renamed + '\n  rf 04 evt OrderPlaced')
  await expect(input).toHaveCount(0)
  if (evidence) { await page.waitForTimeout(800); await page.screenshot({ path: resolve(evidence, `${project.name}-eventmodeling-added.png`) }) }
  await page.keyboard.press('ControlOrMeta+Z')
  await page.keyboard.press('ControlOrMeta+Z')
  await page.keyboard.press('ControlOrMeta+Z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
  if (evidence) {
    await page.waitForTimeout(800)
    const video = page.video()!
    await page.close()
    await video.saveAs(resolve(evidence, `${project.name}-eventmodeling.webm`))
  }
})

for (const [kind, token, initial, replacement] of [['command', 'cmd', 'NewCommand', 'ChargeCard'], ['view', 'rmo', 'NewView', 'CartSummary'], ['screen', 'ui', 'NewScreen', 'Checkout'], ['processor', 'pcr', 'NewProcessor', 'Worker']] as const) test(`adds an independent ${kind} by keyboard`, async ({ page }, { project }) => {
  const [major, minor] = project.name.split('.').map(Number)
  test.skip(!!project.metadata.pele || major < 11 || (major === 11 && minor < 15))
  await page.route('**/*', route => {
    if (route.request().url() === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<style>body{display:flex;margin:0}main{width:850px;height:850px}pre{white-space:pre-wrap;font:16px monospace;background:#f5f5f5;padding:16px;width:360px}</style><main></main><pre></pre><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(route.request().url())
    return body ? route.fulfill({ contentType: 'text/javascript', body: Buffer.from(body) }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'eventmodeling\n  tf 01 ui CartUI\n  tf 02 cmd AddItem\n  tf 03 evt ItemAdded'
  await page.evaluate(code => {
    window.mount({ code, plugin: false, usePele: false })
    const pane = document.querySelector('pre')!
    pane.textContent = code
    window.canvas.editor.on('change', event => { pane.textContent = event.code })
  }, code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await page.evaluate(() => window.canvas.settlePresses())
  const box = page.locator('g.em-box[data-mw-entity="item:3"] rect')
  await box.click({ position: { x: 8, y: 8 } })
  await page.getByTitle('Add independent frame').click()
  const button = page.getByTitle(`Add independent ${kind}`)
  await expect(button).toBeVisible()
  const menuBox = (await page.locator('.mw-popover-panel').boundingBox())!
  const selectedBox = (await page.locator('g.em-box[data-mw-entity="item:3"] rect').boundingBox())!
  expect(menuBox.y).toBeGreaterThanOrEqual(selectedBox.y + selectedBox.height)
  if (evidence && kind === 'command') { await page.waitForTimeout(800); await page.screenshot({ path: resolve(evidence, `${project.name}-eventmodeling-controls.png`) }) }
  await button.focus()
  await page.keyboard.press('Enter')
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeFocused()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code + `\n  rf 04 ${token} ${initial}`)
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.type(replacement, { delay: evidence ? 140 : 0 })
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code + `\n  rf 04 ${token} ${replacement}`)
  await expect(input).toHaveCount(0)
  if (evidence) { await page.waitForTimeout(800); await page.screenshot({ path: resolve(evidence, `${project.name}-eventmodeling-${kind}.png`) }) }
  await page.keyboard.press('ControlOrMeta+Z')
  await page.keyboard.press('ControlOrMeta+Z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
  if (evidence) {
    await page.waitForTimeout(800)
    const video = page.video()!
    await page.close()
    await video.saveAs(resolve(evidence, `${project.name}-eventmodeling-${kind}.webm`))
  }
})

test('refuses ambiguous repeated frame names and read-only edits', async ({ page }, { project }) => {
  const [major, minor] = project.name.split('.').map(Number)
  test.skip(!!project.metadata.pele || major < 11 || (major === 11 && minor < 15))
  await page.route('**/*', route => {
    if (route.request().url() === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<style>body{display:flex;margin:0}main{width:850px;height:850px}pre{white-space:pre-wrap;font:16px monospace;background:#f5f5f5;padding:16px;width:360px}</style><main></main><pre></pre><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(route.request().url())
    return body ? route.fulfill({ contentType: 'text/javascript', body: Buffer.from(body) }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'eventmodeling\n tf 01 evt Same\n tf 02 evt Same\n rf 03 cmd Unique'
  await page.evaluate(code => { window.mount({ code, plugin: false, usePele: false }); document.querySelector('pre')!.textContent = code }, code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await expect(page.getByText('Same', { exact: true })).toHaveCount(2)
  await expect(page.getByText('Same', { exact: true }).first().locator('xpath=ancestor-or-self::*[@data-mw-entity]')).toHaveCount(0)
  await page.getByText('Same', { exact: true }).first().dblclick()
  await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
  if (evidence) { await page.waitForTimeout(800); await page.screenshot({ path: resolve(evidence, `${project.name}-eventmodeling-refusal.png`) }) }
  await page.evaluate(() => window.canvas.view.setReadOnly(true))
  await page.getByText('Unique', { exact: true }).dblclick()
  await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
  if (evidence) {
    await page.waitForTimeout(800)
    const video = page.video()!
    await page.close()
    await video.saveAs(resolve(evidence, `${project.name}-eventmodeling-refusal.webm`))
  }
})

test('explains unavailable actions for unsupported data', async ({ page }, { project }) => {
  const [major, minor] = project.name.split('.').map(Number)
  test.skip(!!project.metadata.pele || major < 11 || (major === 11 && minor < 15))
  await page.route('**/*', route => {
    if (route.request().url() === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<main style="width:1000px;height:800px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(route.request().url())
    return body ? route.fulfill({ contentType: 'text/javascript', body: Buffer.from(body) }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'eventmodeling\n tf 01 cmd First\n tf 02 evt Second\n data Detail {\n  value: 1\n}'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.getByText('First', { exact: true }).click()
  await expect(page.getByTitle('Rename identifier')).toHaveAttribute('aria-disabled', 'true')
  await expect(page.getByTitle('Add independent frame')).toHaveAttribute('aria-disabled', 'true')
  await expect(page.getByTitle('Add independent frame')).toHaveAttribute('aria-description', /final unique frame/)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

test('keeps referenced data source unchanged even when a renderer cannot draw it', async ({ page, browserName }, { project }) => {
  const [major, minor] = project.name.split('.').map(Number)
  test.skip(!!project.metadata.pele || major < 11 || (major === 11 && minor < 15))
  await page.route('**/*', route => {
    if (route.request().url() === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<main style="width:1000px;height:800px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(route.request().url())
    return body ? route.fulfill({ contentType: 'text/javascript', body: Buffer.from(body) }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'eventmodeling\n tf 01 cmd First\n tf 02 evt Second [[Detail]]\n data Detail {\n  value: 1\n}'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  const result = await page.evaluate(() => window.canvas.renders.at(-1)!)
  if (browserName === 'webkit' && major < 13) {
    expect(result.ok).toBe(false)
    expect(result.error).toContain('svg element not in render tree')
  } else {
    expect(result.ok).toBe(true)
    await page.evaluate(() => window.canvas.settlePresses())
    await page.getByText('First', { exact: true }).click()
    await expect(page.getByTitle('Rename identifier')).toHaveAttribute('aria-disabled', 'true')
    await expect(page.getByTitle('Add independent frame')).toHaveAttribute('aria-disabled', 'true')
  }
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

for (const changeOrigin of ['external', 'api', 'code'] as const) for (const replacementFrame of ['tf 03 cmd Original', 'tf 02 evt Original', 'tf 02 cmd Sales.Original']) test(`cancels a pressed insertion after ${changeOrigin} changes ${replacementFrame}`, async ({ page }, { project }) => {
  const [major, minor] = project.name.split('.').map(Number)
  test.skip(!!project.metadata.pele || major < 11 || (major === 11 && minor < 15))
  await page.route('**/*', route => {
    if (route.request().url() === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<style>body{display:flex;margin:0}main{width:850px;height:850px}pre{white-space:pre-wrap;font:16px monospace;background:#f5f5f5;padding:16px;width:360px}</style><main></main><pre></pre><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(route.request().url())
    return body ? route.fulfill({ contentType: 'text/javascript', body: Buffer.from(body) }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'eventmodeling\n tf 01 evt Stable\n tf 02 cmd Original'
  const replacement = code.replace('tf 02 cmd Original', replacementFrame)
  await page.evaluate(code => {
    window.mount({ code, plugin: false, usePele: false })
    const pane = document.querySelector('pre')!
    pane.textContent = code
    window.canvas.editor.on('change', event => { pane.textContent = event.code })
  }, code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.getByText('Original', { exact: true }).click()
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['item:2'])
  await page.getByTitle('Add independent frame').click()
  const panel = (await page.locator('.mw-popover-panel').boundingBox())!
  const target = (await page.locator('g.em-box[data-mw-entity="item:2"] rect').boundingBox())!
  expect(panel.x + panel.width <= target.x || panel.x >= target.x + target.width || panel.y + panel.height <= target.y || panel.y >= target.y + target.height).toBe(true)
  const bounds = (await page.getByTitle('Add independent event').boundingBox())!
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
  await page.mouse.down()
  await page.evaluate(({ code, changeOrigin }) => window.canvas.editor.setCode(code, changeOrigin), { code: replacement, changeOrigin })
  await page.mouse.up()
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(replacement)
  if (evidence && changeOrigin === 'api' && replacementFrame === 'tf 03 cmd Original') {
    await page.waitForTimeout(800)
    await page.screenshot({ path: resolve(evidence, `${project.name}-eventmodeling-held.png`) })
    const video = page.video()!
    await page.close()
    await video.saveAs(resolve(evidence, `${project.name}-eventmodeling-held.webm`))
  }
})

for (const origin of ['external', 'api', 'code'] as const) for (const replacement of ['tf 03 cmd Original', 'tf 02 evt Original', 'tf 02 cmd Sales.Original']) for (const stage of ['open', 'open-typed', 'queued', 'queued-typed'] as const) {
  test(`refuses ${stage} edit after ${origin} changes ${replacement}`, async ({ page }, { project }) => {
    const [major, minor] = project.name.split('.').map(Number)
    test.skip(!!project.metadata.pele || major < 11 || (major === 11 && minor < 15))
    await page.route('**/*', route => {
      if (route.request().url() === originUrl + '/') return route.fulfill({ contentType: 'text/html', body: '<style>body{display:flex;margin:0}main{width:850px;height:850px}pre{white-space:pre-wrap;font:16px monospace;background:#f5f5f5;padding:16px;width:360px}</style><main></main><pre></pre><script type="module" src="/canvas.js"></script>' })
      const body = scripts.get(route.request().url())
      return body ? route.fulfill({ contentType: 'text/javascript', body: Buffer.from(body) }) : route.abort()
    })
    await page.goto(originUrl)
    await page.waitForFunction(() => typeof window.mount === 'function')
    const code = 'eventmodeling\n tf 01 evt Stable\n tf 02 cmd Original'
    await page.evaluate(code => {
      window.mount({ code, plugin: false, usePele: false })
      const pane = document.querySelector('pre')!
      pane.textContent = code
      window.canvas.editor.on('change', event => { pane.textContent = event.code })
    }, code)
    await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
    await page.evaluate(() => window.canvas.settlePresses())
    if (stage === 'open' || stage === 'open-typed') {
      await page.getByText('Original', { exact: true }).dblclick()
      await expect(page.locator('main [contenteditable=true]')).toBeFocused()
      if (stage === 'open-typed') {
        await page.evaluate(() => window.canvas.holdValidation())
        await page.keyboard.press('ControlOrMeta+A')
        await page.keyboard.insertText('Wrong')
      }
    } else {
      await page.getByText('Original', { exact: true }).click()
      await page.evaluate(() => { window.canvas.pauseRendering(); window.canvas.editor.setCode(window.canvas.editor.code + '\n%% pending', 'code') })
      await expect.poll(() => page.evaluate(() => window.canvas.renderHeld())).toBe(true)
      await page.keyboard.press('Enter')
      await expect(page.locator('main textarea[aria-label="Edit label"]')).toBeFocused()
      if (stage === 'queued-typed') await page.keyboard.insertText('Wrong')
    }
    const expected = code.replace('tf 02 cmd Original', replacement) + (stage.startsWith('open') ? '' : '\n%% pending')
    await page.evaluate(({ expected, origin }) => window.canvas.editor.setCode(expected, origin), { expected, origin })
    if (stage === 'queued') {
      await expect(page.locator('main textarea[aria-label="Edit label"]')).toHaveCount(0)
      await page.keyboard.insertText('Wrong')
    }
    if (stage === 'open-typed') await page.evaluate(() => window.canvas.resumeValidation())
    if (stage.startsWith('queued')) await page.evaluate(() => window.canvas.releaseRender())
    await page.evaluate(() => window.canvas.view.whenWritesSettle())
    await page.keyboard.press('Enter')
    expect(await page.evaluate(() => window.canvas.editor.code)).toBe(expected)
    if (stage === 'queued') await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
    if (evidence && origin === 'api' && replacement === 'tf 03 cmd Original' && stage === 'queued') {
      await page.waitForTimeout(800)
      await page.screenshot({ path: resolve(evidence, `${project.name}-eventmodeling-queued-late.png`) })
      const video = page.video()!
      await page.close()
      await video.saveAs(resolve(evidence, `${project.name}-eventmodeling-queued-late.webm`))
    }
  })
}

test('keeps an open edit when a different frame changes', async ({ page }, { project }) => {
  const [major, minor] = project.name.split('.').map(Number)
  test.skip(!!project.metadata.pele || major < 11 || (major === 11 && minor < 15))
  await page.route('**/*', route => {
    if (route.request().url() === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<main style="width:1000px;height:800px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(route.request().url())
    return body ? route.fulfill({ contentType: 'text/javascript', body: Buffer.from(body) }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'eventmodeling\n tf 01 evt Stable\n tf 02 cmd Original'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.getByText('Original', { exact: true }).dblclick()
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeFocused()
  const other = code.replace('tf 01 evt Stable', 'rf 03 evt Stable')
  await page.evaluate(code => window.canvas.editor.setCode(code, 'api'), other)
  await expect(input).toBeFocused()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.insertText('Changed')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(other.replace('Original', 'Changed'))
})
