import { expect, test } from '@playwright/test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { copyFileSync, readFileSync, readdirSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { SAMPLES } from '../../apps/js-playground/src/samples'

const origin = 'http://visimer.test'
const scripts = new Map<string, Buffer>()
const evidence = process.env.VISIMER_PACKET_EVIDENCE
const baseline = process.env.VISIMER_PACKET_BASE
test.use({ video: evidence && !baseline ? { mode: 'on', size: { width: 1280, height: 1000 } } : 'off' })

test.beforeAll(async ({}, info) => {
  const manifest = info.project.metadata.manifest
  if (typeof manifest !== 'string') return
  const alias: Record<string, string> = { mermaid: createRequire(manifest).resolve('mermaid') }
  if (baseline) {
    alias['@visimer/core'] = resolve(baseline, 'packages/core/src/index.ts')
    alias['@visimer/core/base'] = resolve(baseline, 'packages/core/src/base.ts')
    alias['@visimer/dom'] = resolve(baseline, 'packages/dom/src/index.ts')
    for (const file of readdirSync(resolve(baseline, 'packages/core/src/diagrams'))) {
      if (file.endsWith('.ts')) alias[`@visimer/core/diagrams/${file.slice(0, -3)}`] = resolve(baseline, 'packages/core/src/diagrams', file)
    }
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
    bundle: true, splitting: true, format: 'esm', entryNames: 'canvas', outdir: 'dist', write: false,
    alias, nodePaths: [resolve('node_modules'), resolve('packages/core/node_modules')],
    loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' },
  })
  for (const file of outputFiles) scripts.set(origin + '/' + basename(file.path), Buffer.from(file.contents))
})

test.beforeEach(async ({ page }) => {
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><style>body{display:flex;margin:0;font:16px monospace}main{width:65vw;height:95vh}pre{white-space:pre-wrap;width:35vw;padding:20px;background:#f4f4f4}</style><main></main><pre></pre><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
})

test('selects a Packet field, chooses width, names and undoes it', async ({ page }, info) => {
  const manifest = info.project.metadata.manifest
  test.skip(typeof manifest !== 'string')
  const code = SAMPLES.find(sample => sample.typeId === 'packet')!.code
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.evaluate(async () => { window.canvas.view.setMermaidConfig({ packet: { bitsPerRow: 16 } }); await window.canvas.view.render() })
  if (!baseline) await page.evaluate(() => window.canvas.settlePresses(true))
  await page.evaluate(() => {
    const source = document.querySelector('pre')!
    source.textContent = window.canvas.editor.code
    window.canvas.editor.on('change', event => { source.textContent = event.code })
  })
  await page.getByText('Destination Port', { exact: true }).first().click()
  if (baseline) {
    await expect(page.getByTitle('Next field', { exact: true })).toHaveCount(0)
    if (evidence) await page.screenshot({ path: resolve(evidence, 'packet-base.png') })
    return
  }
  await expect(page.getByTitle('Next field', { exact: true })).toBeVisible()
  if (evidence) { await page.screenshot({ path: resolve(evidence, 'packet-head.png') }); await page.waitForTimeout(1800) }
  await page.getByTitle('Next field', { exact: true }).click()
  const panel = await page.locator('.mw-popover-panel').boundingBox()
  const labels = [page.getByText('Destination Port', { exact: true }).first(), ...await page.getByText('Acknowledgment Number', { exact: true }).all()]
  for (const label of labels) {
    const bounds = await label.boundingBox()
    expect(bounds && panel && (bounds.y + bounds.height <= panel.y || panel.y + panel.height <= bounds.y || bounds.x + bounds.width <= panel.x || panel.x + panel.width <= bounds.x)).toBeTruthy()
  }
  if (evidence) { await page.screenshot({ path: resolve(evidence, 'packet-width.png') }); await page.waitForTimeout(2000) }
  await page.getByTitle('8 bits', { exact: true }).click()
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  await page.keyboard.press('ControlOrMeta+a')
  if (evidence) await page.keyboard.type('Flags', { delay: 150 }); else await page.keyboard.insertText('Flags')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code + '96-103: "Flags"\n')
  if (evidence) await page.waitForTimeout(1800)
  await page.keyboard.press('ControlOrMeta+z')
  if (evidence) await page.waitForTimeout(1000)
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
  if (evidence) {
    await page.waitForTimeout(1800)
    const video = page.video()
    await page.close()
    if (video) copyFileSync(await video.path(), resolve(evidence, 'packet.webm'))
  }
})

test('refuses a stale width choice and read-only insertion', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = SAMPLES.find(sample => sample.typeId === 'packet')!.code
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('Destination Port', { exact: true }).first().click()
  await page.getByTitle('Next field', { exact: true }).click()
  const replacement = code.replace('Destination Port', 'Replacement')
  await page.evaluate(replacement => {
    const choice = document.querySelector<HTMLElement>('[title="8 bits"]')!
    window.canvas.editor.setCode(replacement, 'external')
    choice.click()
  }, replacement)
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(replacement)
  await page.evaluate(() => window.canvas.view.setReadOnly(true))
  await expect(page.getByTitle('Next field', { exact: true })).toHaveCount(0)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(replacement)
})

test('closes the Packet width menu after a changed field redraws', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'packet-beta\n0-7: "First"\n8-15: "Second"\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('Second', { exact: true }).first().click()
  await page.getByTitle('Next field', { exact: true }).click()
  await expect(page.getByTitle('8 bits', { exact: true })).toBeVisible()
  const replacement = code.replace('Second', 'Replacement')
  await page.evaluate(code => window.canvas.editor.setCode(code, 'api'), replacement)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, replacement)
  await expect(page.getByTitle('8 bits', { exact: true })).toHaveCount(0)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(replacement)
})

test('does not apply a pending insertion to a replaced field', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'packet-beta\n0-7: "First"\n8-15: "Second"\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('Second', { exact: true }).first().click()
  await page.getByTitle('Next field', { exact: true }).click()
  await page.evaluate(() => window.canvas.holdValidation())
  await page.getByTitle('8 bits', { exact: true }).click()
  const replacement = code.replace('Second', 'Replacement')
  await page.evaluate(replacement => {
    window.canvas.editor.setCode(replacement, 'external')
    window.canvas.resumeValidation()
  }, replacement)
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(replacement)
})

test('adds a field without changing Packet title or accessibility metadata', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'packet-beta\ntitle Header\naccTitle: Network header\n0-7: "First"\ntitle Final title\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('First', { exact: true }).first().click()
  await page.getByTitle('Next field', { exact: true }).click()
  await page.getByTitle('8 bits', { exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe('packet-beta\ntitle Header\naccTitle: Network header\n0-7: "First"\n8-15: "New Field"\ntitle Final title\n')
  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

for (const changed of [false, true]) test(`queued Packet choice ${changed ? 'refuses a replaced field' : 'keeps an unchanged field'}`, async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'packet-beta\n0-7: "First"\n8-15: "Second"\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('Second', { exact: true }).first().click()
  await page.getByTitle('Next field', { exact: true }).click()
  const choice = page.getByTitle('8 bits', { exact: true })
  await choice.focus()
  const withComment = code + '%% unrelated\n'
  await page.evaluate(code => { window.canvas.pauseRendering(); window.canvas.editor.setCode(code, 'external') }, withComment)
  await expect.poll(() => page.evaluate(() => window.canvas.renderHeld())).toBe(true)
  await expect(choice).toBeFocused()
  await page.keyboard.press('Enter')
  const replacement = changed ? withComment.replace('Second', 'Replacement') : withComment
  await page.evaluate(code => {
    if (window.canvas.editor.code !== code) window.canvas.editor.setCode(code, 'api')
    while (window.canvas.renderHeld()) window.canvas.releaseRender()
  }, replacement)
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(changed ? replacement : code + '16-23: "New Field"\n%% unrelated\n')
})

test('keeps text typed during Packet insertion validation', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'packet-beta\n0-7: "First"\n8-15: "Second"\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('Second', { exact: true }).first().click()
  await page.getByTitle('Next field', { exact: true }).click()
  await page.getByTitle('8 bits', { exact: true }).focus()
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => window.canvas.checkedSources.some(source => source.includes('New Field')))
  await page.keyboard.type('Flags')
  await page.evaluate(() => window.canvas.resumeValidation())
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code + '16-23: "Flags"\n')
})

test('the host insertion API keeps typing during validation', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'packet-beta\n0-7: "First"\n8-15: "Second"\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('Second', { exact: true }).first().click()
  await page.evaluate(() => {
    const { editor, view } = window.canvas
    window.canvas.holdValidation()
    view.addPacketField(editor.selection[0], 8)
  })
  await page.waitForFunction(() => window.canvas.checkedSources.some(source => source.includes('New Field')))
  await page.keyboard.type('Flags')
  await page.evaluate(() => window.canvas.resumeValidation())
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code + '16-23: "Flags"\n')
})

test('the host insertion API refuses a field replaced during redraw', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'packet-beta\n0-7: "First"\n8-15: "Second"\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('Second', { exact: true }).first().click()
  const withComment = code + '%% unrelated\n'
  await page.evaluate(code => { window.canvas.pauseRendering(); window.canvas.editor.setCode(code, 'external') }, withComment)
  await expect.poll(() => page.evaluate(() => window.canvas.renderHeld())).toBe(true)
  await page.evaluate(() => window.canvas.view.addPacketField(window.canvas.editor.selection[0], 8))
  const replacement = withComment.replace('Second', 'Replacement')
  await page.evaluate(code => {
    window.canvas.editor.setCode(code, 'api')
    while (window.canvas.renderHeld()) window.canvas.releaseRender()
  }, replacement)
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(replacement)
})

test('reports a queued host insertion refused when read-only starts', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'packet-beta\n0-7: "First"\n8-15: "Second"\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('Second', { exact: true }).first().click()
  await page.evaluate(code => { window.canvas.pauseRendering(); window.canvas.editor.setCode(code + '%% comment\n', 'external') }, code)
  await expect.poll(() => page.evaluate(() => window.canvas.renderHeld())).toBe(true)
  const settled = await page.evaluate(async () => {
    window.canvas.view.addPacketField(window.canvas.editor.selection[0], 8)
    const pending = window.canvas.view.whenWritesSettle()
    window.canvas.view.setReadOnly(true)
    while (window.canvas.renderHeld()) window.canvas.releaseRender()
    return pending
  })
  expect(settled).toBe(false)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code + '%% comment\n')
})

test('reports a queued Packet insertion refused when the diagram type changes', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'packet-beta\n0-7: "First"\n8-15: "Second"\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('Second', { exact: true }).first().click()
  await page.evaluate(code => { window.canvas.pauseRendering(); window.canvas.editor.setCode(code + '%% comment\n', 'external') }, code)
  await expect.poll(() => page.evaluate(() => window.canvas.renderHeld())).toBe(true)
  const result = await page.evaluate(async () => {
    window.canvas.view.addPacketField(window.canvas.editor.selection[0], 8)
    const pending = window.canvas.view.whenWritesSettle()
    window.canvas.editor.setCode('flowchart LR\nA-->B\n', 'external')
    while (window.canvas.renderHeld()) window.canvas.releaseRender()
    return pending
  })
  expect(result).toBe(false)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe('flowchart LR\nA-->B\n')
})

test('reports a queued Packet width choice refused when read-only starts', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'packet-beta\n0-7: "First"\n8-15: "Second"\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('Second', { exact: true }).first().click()
  await page.getByTitle('Next field', { exact: true }).click()
  await page.getByTitle('8 bits', { exact: true }).focus()
  await page.evaluate(code => { window.canvas.pauseRendering(); window.canvas.editor.setCode(code + '%% comment\n', 'external') }, code)
  await expect.poll(() => page.evaluate(() => window.canvas.renderHeld())).toBe(true)
  await page.keyboard.press('Enter')
  const result = await page.evaluate(async () => {
    const pending = window.canvas.view.whenWritesSettle()
    window.canvas.view.setReadOnly(true)
    while (window.canvas.renderHeld()) window.canvas.releaseRender()
    return pending
  })
  expect(result).toBe(false)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code + '%% comment\n')
})

test('a second Packet addition follows its own pending name save', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'packet-beta\n0-7: "First"\n8-15: "Second"\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('Second', { exact: true }).first().click()
  await page.evaluate(() => window.canvas.view.addPacketField(window.canvas.editor.selection[0], 8))
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.insertText('Flags')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => window.canvas.checkedSources.some(source => source.includes('Flags')))
  await page.evaluate(() => window.canvas.view.addPacketField(window.canvas.editor.selection[0], 8))
  await page.evaluate(() => window.canvas.resumeValidation())
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code + '16-23: "Flags"\n24-31: "New Field"\n')
})

test('a queued Packet addition keeps a refused name draft', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'packet-beta\n0-7: "First"\n8-15: "Second"\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('Second', { exact: true }).first().dblclick()
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  await page.keyboard.insertText('Bad')
  await page.evaluate(() => { window.canvas.distortRenders('Bad', 'First'); window.canvas.holdValidation() })
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => window.canvas.checkedSources.some(source => source.includes('Bad')))
  await page.evaluate(() => window.canvas.view.addPacketField(window.canvas.editor.selection[0], 8))
  await page.evaluate(() => window.canvas.resumeValidation())
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  await expect(page.locator('main [contenteditable=true]')).toHaveText('Bad')
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

test('an existing Packet name is not saved before Enter', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'packet-beta\n0-7: "First"\n8-15: "Second"\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('Second', { exact: true }).first().dblclick()
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  await page.clock.install()
  await page.keyboard.insertText('Changed')
  await page.clock.fastForward(1000)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code.replace('Second', 'Changed'))
})

test('a bare headless operation creates a renderable first Packet field', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'packet-beta\ntitle Header\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  const next = await page.evaluate(() => {
    const editor = window.canvas.editor
    editor.dispatch({ type: 'li.addItem' })
    return editor.code
  })
  expect(next).toBe('packet-beta\n0-31: "New Field"\ntitle Header\n')
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code && window.canvas.renders.at(-1)?.ok, next)
  await expect(page.getByText('New Field', { exact: true }).first()).toBeVisible()
})

test('does not apply queued Packet typing to a replaced document', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'packet-beta\n0-7: "First"\n8-15: "Second"\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('Second', { exact: true }).first().click()
  await page.getByTitle('Next field', { exact: true }).click()
  await page.getByTitle('8 bits', { exact: true }).focus()
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => window.canvas.checkedSources.some(source => source.includes('New Field')))
  await page.keyboard.type('Flags')
  const replacement = 'packet-beta\n0-7: "Replacement"\n'
  await page.evaluate(code => { window.canvas.editor.setCode(code, 'external'); window.canvas.resumeValidation() }, replacement)
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(replacement)
})

test('does not offer insertion when a directive hides a rendered Packet field', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'packet-beta\n0-7: "First"\n%%{init: {}}%% 8-15: "Second"\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await expect(page.getByText('First', { exact: true })).toBeVisible()
  await expect(page.getByText('Second', { exact: true })).toBeVisible()
  await page.getByText('First', { exact: true }).click()
  await expect(page.getByTitle('Next field', { exact: true })).toHaveCount(0)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
})
