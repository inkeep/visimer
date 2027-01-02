import { expect, test } from '@playwright/test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { copyFileSync, readdirSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { SAMPLES } from '../../apps/js-playground/src/samples'

const origin = 'http://visimer.test'
const scripts = new Map<string, Buffer>()
const evidence = process.env.VISIMER_RADAR_EVIDENCE
const secondaryEvidence = process.env.VISIMER_RADAR_SECONDARY_EVIDENCE
const baseline = process.env.VISIMER_RADAR_BASE
test.use({ video: (evidence || secondaryEvidence) && !baseline ? { mode: 'on', size: { width: 1280, height: 1000 } } : 'off' })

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
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><style>body{display:flex;margin:0;font:16px monospace}main{width:58vw;height:95vh}pre{box-sizing:border-box;white-space:pre-wrap;width:42vw;padding:20px;background:#f4f4f4}</style><main></main><pre></pre><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
})

test('adds, names and undoes a Radar series from a selected curve', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string')
  const code = SAMPLES.find(sample => sample.typeId === 'radar')!.code
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  if (!baseline) await page.evaluate(() => window.canvas.settlePresses())
  await page.evaluate(() => {
    const source = document.querySelector('pre')!
    source.textContent = window.canvas.editor.code
    window.canvas.editor.on('change', event => { source.textContent = event.code })
  })
  await page.getByText('Alice', { exact: true }).first().click()
  if (baseline) {
    await expect(page.getByTitle('Add series', { exact: true })).toHaveCount(0)
    if (evidence) await page.screenshot({ path: resolve(evidence, 'radar-base.png') })
    return
  }
  await expect(page.getByTitle('Add series', { exact: true })).toBeVisible()
  if (evidence) { await page.screenshot({ path: resolve(evidence, 'radar-head.png') }); await page.waitForTimeout(1800) }
  await page.getByTitle('Add series', { exact: true }).click()
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  await page.keyboard.press('ControlOrMeta+a')
  if (evidence) await page.keyboard.type('Support', { delay: 150 }); else await page.keyboard.insertText('Support')
  await page.keyboard.press('Enter')
  const inserted = code + '  curve new1["Support"]{0, 0, 0, 0, 0, 0}\n'
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(inserted)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, inserted)
  if (evidence) await page.waitForTimeout(1200)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.getByText('Support', { exact: true }).first().click()
  await page.getByTitle('Edit line', { exact: true }).click()
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  await page.keyboard.press('ControlOrMeta+a')
  if (evidence) await page.keyboard.type('curve new1["Support"]{10, 20, 30, 40, 50, 60}', { delay: 45 })
  else await page.keyboard.insertText('curve new1["Support"]{10, 20, 30, 40, 50, 60}')
  await page.keyboard.press('Enter')
  const changed = code + '  curve new1["Support"]{10, 20, 30, 40, 50, 60}\n'
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(changed)
  if (evidence) await page.waitForTimeout(1800)
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(inserted)
  if (evidence) await page.waitForTimeout(900)
  await page.keyboard.press('ControlOrMeta+z')
  if (evidence) await page.waitForTimeout(900)
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
  if (evidence) {
    await page.waitForTimeout(1800)
    const video = page.video()
    await page.close()
    if (video) copyFileSync(await video.path(), resolve(evidence, 'radar.webm'))
  }
})

test('adds a bounded series from an axis in a grouped multiline Radar chart', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'radar-beta\n  axis a["A"], b["B"]\n  axis c["C"], d["D"]\n  curve old["Old"]{\n    2, 3,\n    4, 5\n  }\n  min 2\n  max 8\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('A', { exact: true }).first().click()
  await page.getByTitle('Add series', { exact: true }).click()
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  await page.keyboard.insertText('New group')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code + '  curve new1["New group"]{2, 2, 2, 2}\n')
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

test('offers Radar insertion on a later grouped axis', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'radar-beta\naxis a["A"], b["B"], c["C"]\ncurve x["X"]{1, 2, 3}\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('B', { exact: true }).first().click()
  await expect(page.getByTitle('Add series', { exact: true })).toBeVisible()
  await expect(page.getByTitle('Edit text', { exact: true })).toHaveCount(0)
  await expect(page.getByTitle('Delete', { exact: true })).toHaveCount(0)
  await page.getByText('B', { exact: true }).first().dblclick()
  await expect(page.locator('main [contenteditable=true]')).toHaveText('axis a["A"], b["B"], c["C"]')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Enter')
  await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
  await page.keyboard.press('Delete')
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

for (const { label, code } of [
  { label: 'Y', code: 'radar-beta\naxis a["A"], b["B"], c["C"]\ncurve x["X"]{1, 2, 3}, y["Y"]{1, 2, 3}\n' },
  { label: 'x', code: 'radar-beta\naxis a, b, c\ncurve x{1, 2, 3}\n' },
]) test(`adds a Radar series from ${label} without editing another member`, async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || (!!baseline && label !== 'Y'))
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.evaluate(() => {
    const source = document.querySelector('pre')!
    source.textContent = window.canvas.editor.code
    window.canvas.editor.on('change', event => { source.textContent = event.code })
  })
  await page.getByText(label, { exact: true }).first().click()
  if (baseline) {
    await expect(page.getByTitle('Add series', { exact: true })).toHaveCount(0)
    if (secondaryEvidence) await page.screenshot({ path: resolve(secondaryEvidence, 'radar-secondary-base.png') })
    return
  }
  await expect(page.getByTitle('Add series', { exact: true })).toBeVisible()
  if (label === 'Y') {
    await expect(page.getByText('Y', { exact: true }).first()).toHaveClass(/mw-selected/)
    await expect(page.getByText('X', { exact: true }).first()).not.toHaveClass(/mw-selected/)
  }
  await expect(page.getByTitle('Edit text', { exact: true })).toHaveCount(0)
  await expect(page.getByTitle('Delete', { exact: true })).toHaveCount(0)
  if (secondaryEvidence && label === 'Y') { await page.screenshot({ path: resolve(secondaryEvidence, 'radar-secondary-head.png') }); await page.waitForTimeout(1800) }
  await page.getByText(label, { exact: true }).first().dblclick()
  await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
  await page.keyboard.press('Enter')
  await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
  await page.keyboard.press('Delete')
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
  await page.getByTitle('Add series', { exact: true }).click()
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  if (secondaryEvidence && label === 'Y') await page.keyboard.type('Support', { delay: 150 }); else await page.keyboard.insertText('Support')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code + 'curve new1["Support"]{0, 0, 0}\n')
  if (secondaryEvidence && label === 'Y') await page.waitForTimeout(1800)
  await page.keyboard.press('ControlOrMeta+z')
  if (secondaryEvidence && label === 'Y') await page.waitForTimeout(900)
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, code)
  if (label === 'Y') {
    await expect(page.getByText('Y', { exact: true }).first()).toHaveClass(/mw-selected/)
    await expect(page.getByText('X', { exact: true }).first()).not.toHaveClass(/mw-selected/)
    if (!secondaryEvidence) {
      await page.evaluate(() => window.canvas.settlePresses())
      await page.getByText('X', { exact: true }).first().click()
      await expect(page.getByText('X', { exact: true }).first()).toHaveClass(/mw-selected/)
      await expect(page.getByText('Y', { exact: true }).first()).not.toHaveClass(/mw-selected/)
      await expect(page.getByTitle('Edit text', { exact: true })).toBeVisible()
    }
  }
  if (secondaryEvidence && label === 'Y') {
    await page.waitForTimeout(1800)
    const video = page.video()
    await page.close()
    if (video) copyFileSync(await video.path(), resolve(secondaryEvidence, 'radar-secondary.webm'))
  }
})

test('avoids a frontmatter title and focuses the new Radar series', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = '---\ntitle: New series\nconfig:\n  theme: default\n---\nradar-beta\naxis a["A"], b["B"], c["C"]\ncurve x["X"]{1, 2, 3}\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('A', { exact: true }).first().click()
  await page.getByTitle('Add series', { exact: true }).click()
  await expect(page.locator('main [contenteditable=true]')).toBeFocused()
  await page.keyboard.insertText('Support')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code + 'curve new2["Support"]{0, 0, 0}\n')
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

test('refuses a Radar series when axes are ambiguous or the canvas is read-only', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'radar-beta\n  axis a["A"], b["A"], c["C"]\n  curve x["X"]{1, 2, 3}\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('X', { exact: true }).first().click()
  await expect(page.getByTitle('Add series', { exact: true })).toHaveCount(0)
  await page.evaluate(() => window.canvas.view.setReadOnly(true))
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

test('hides Radar insertion in a read-only canvas', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'radar-beta\naxis a["A"], b["B"], c["C"]\ncurve x["X"]{1, 2, 3}\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('X', { exact: true }).first().click()
  await expect(page.getByTitle('Add series', { exact: true })).toBeVisible()
  await page.evaluate(() => window.canvas.view.setReadOnly(true))
  await expect(page.getByTitle('Add series', { exact: true })).toHaveCount(0)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

test('host deletion protects grouped rows but permits a single row when insertion is unsupported', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'radar-beta\naxis a["A"], b["B"], c["C"]\naxis d["D"]\ncurve x["X"]{1, 2, 3, 4}\nshowLegend false\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('B', { exact: true }).first().click()
  expect(await page.evaluate(() => window.canvas.view.canDeleteSelection())).toBe(false)
  await page.evaluate(() => window.canvas.view.deleteSelection())
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
  await page.getByText('D', { exact: true }).first().click()
  expect(await page.evaluate(() => window.canvas.view.canDeleteSelection())).toBe(true)
  await page.evaluate(() => window.canvas.view.deleteSelection())
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code.replace('axis d["D"]\n', ''))
})

test('an implicit Radar curve is protected when selected from source', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'radar-beta\naxis a, b, c\ncurve x{1, 2, 3}\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.evaluate(() => window.canvas.editor.setSelection(['item:2'], 'code'))
  expect(await page.evaluate(() => window.canvas.view.canDeleteSelection())).toBe(false)
  await page.evaluate(() => window.canvas.view.deleteSelection())
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

test('undoing repeated additions restores the original grouped curve selection', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'radar-beta\naxis a["A"], b["B"], c["C"]\ncurve x["X"]{1, 2, 3}, y["Y"]{1, 2, 3}\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('Y', { exact: true }).first().click()
  await page.getByTitle('Add series', { exact: true }).click()
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => window.canvas.editor.code.includes('curve new1'))
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.code?.includes('curve new1'))
  await page.evaluate(() => window.canvas.settlePresses())
  await page.getByText('New series', { exact: true }).first().click()
  await page.getByTitle('Add series', { exact: true }).click()
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => window.canvas.editor.code.includes('curve new2'))
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, code)
  await expect(page.getByText('Y', { exact: true }).first()).toHaveClass(/mw-selected/)
  await expect(page.getByText('X', { exact: true }).first()).not.toHaveClass(/mw-selected/)
})

test('refuses a host delete if the selected Radar row becomes grouped during validation', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'radar-beta\naxis a["A"], b["B"], c["C"]\ncurve x["X"]{1, 2, 3}\n'
  const grouped = code.replace('curve x["X"]{1, 2, 3}', 'curve x["X"]{1, 2, 3}, y["Y"]{3, 2, 1}')
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('X', { exact: true }).first().click()
  expect(await page.evaluate(() => window.canvas.view.canDeleteSelection())).toBe(true)
  await page.evaluate(() => { window.canvas.holdValidation(); window.canvas.view.deleteSelection() })
  await page.waitForFunction(() => window.canvas.checkedSources.some(source => !source.includes('curve x')))
  await page.evaluate(code => { window.canvas.editor.setCode(code, 'api'); window.canvas.resumeValidation() }, grouped)
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(grouped)
})

for (const mode of ['unchanged', 'before', 'after', 'keyboard'] as const) test(`protects a Radar ${mode} delete during redraw`, async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'radar-beta\naxis a["A"], b["B"], c["C"]\ncurve x["X"]{1, 2, 3}\n'
  const pending = code + '%% note\n'
  const replacement = pending.replace('x["X"]', 'r["Replacement"]')
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('X', { exact: true }).first().click()
  await page.evaluate(code => { window.canvas.pauseRendering(); window.canvas.editor.setCode(code, 'api') }, pending)
  await expect.poll(() => page.evaluate(() => window.canvas.renderHeld())).toBe(true)
  if (mode === 'before') await page.evaluate(code => window.canvas.editor.setCode(code, 'api'), replacement)
  if (mode === 'keyboard') await page.keyboard.press('Delete')
  else await page.evaluate(() => window.canvas.view.deleteSelection())
  if (mode === 'after' || mode === 'keyboard') await page.evaluate(code => window.canvas.editor.setCode(code, 'api'), replacement)
  await page.evaluate(() => { while (window.canvas.renderHeld()) window.canvas.releaseRender() })
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(mode === 'unchanged' ? pending.replace('curve x["X"]{1, 2, 3}\n', '') : replacement)
})

for (const replace of [false, true]) test(`${replace ? 'refuses' : 'accepts'} a queued Radar series when its axes ${replace ? 'change' : 'remain unchanged'} during redraw`, async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'radar-beta\n  axis a["A"], b["B"], c["C"]\n  curve x["X"]{1, 2, 3}\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('X', { exact: true }).first().click()
  const action = page.getByTitle('Add series', { exact: true })
  await action.focus()
  const withComment = code + '%% unrelated\n'
  await page.evaluate(code => { window.canvas.pauseRendering(); window.canvas.editor.setCode(code, 'external') }, withComment)
  await expect.poll(() => page.evaluate(() => window.canvas.renderHeld())).toBe(true)
  await page.keyboard.press('Enter')
  const replacement = replace ? withComment.replace('b["B"]', 'b["Replacement"]') : withComment
  await page.evaluate(code => {
    if (window.canvas.editor.code !== code) window.canvas.editor.setCode(code, 'api')
    while (window.canvas.renderHeld()) window.canvas.releaseRender()
  }, replacement)
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(replace ? replacement : code + '  curve new1["New series"]{0, 0, 0}\n%% unrelated\n')
})

test('keeps the selected Radar toolbar when another curve changes', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'radar-beta\naxis a["A"], b["B"], c["C"]\ncurve x["X"]{1, 2, 3}\ncurve z["Z"]{1, 2, 3}\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('X', { exact: true }).first().click()
  const edit = page.getByTitle('Edit text', { exact: true })
  await edit.focus()
  const changed = code.replace('z["Z"]{1, 2, 3}', 'z["Z"]{2, 2, 3}')
  await page.evaluate(code => window.canvas.editor.setCode(code, 'api'), changed)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, changed)
  await expect(edit).toBeFocused()
  await expect(page.getByTitle('Add series', { exact: true })).toBeVisible()
})

test('keeps a Radar series name typed while its insertion is validated', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'radar-beta\naxis a["A"], b["B"], c["C"]\ncurve x["X"]{1, 2, 3}\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('X', { exact: true }).first().click()
  await page.getByTitle('Add series', { exact: true }).focus()
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => window.canvas.checkedSources.some(source => source.includes('New series')))
  await page.keyboard.type('Support')
  await page.keyboard.press('Enter')
  await page.evaluate(() => window.canvas.resumeValidation())
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code + 'curve new1["Support"]{0, 0, 0}\n')
})

test('a second Radar addition follows its own pending name save', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'radar-beta\naxis a["A"], b["B"], c["C"]\ncurve x["X"]{1, 2, 3}\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('X', { exact: true }).first().click()
  await page.evaluate(() => window.canvas.view.addRadarSeries(window.canvas.editor.selection[0]))
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.insertText('Support')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => window.canvas.checkedSources.some(source => source.includes('Support')))
  await page.evaluate(() => window.canvas.view.addRadarSeries(window.canvas.editor.selection[0]))
  await page.evaluate(() => window.canvas.resumeValidation())
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code + 'curve new1["Support"]{0, 0, 0}\ncurve new2["New series 2"]{0, 0, 0}\n')
})

test('a queued Radar addition keeps a refused name draft', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'radar-beta\naxis a["A"], b["B"], c["C"]\ncurve x["X"]{1, 2, 3}\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('X', { exact: true }).first().dblclick()
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  await page.keyboard.insertText('Bad')
  await page.evaluate(() => { window.canvas.distortRenders('Bad', 'A'); window.canvas.holdValidation() })
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => window.canvas.checkedSources.some(source => source.includes('Bad')))
  await page.evaluate(() => window.canvas.view.addRadarSeries(window.canvas.editor.selection[0]))
  await page.evaluate(() => window.canvas.resumeValidation())
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  await expect(page.locator('main [contenteditable=true]')).toHaveText('Bad')
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

test('adds the first series to an axis-only Radar chart', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'radar-beta\naxis a["A"], b["B"], c["C"]\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('A', { exact: true }).first().click()
  await page.getByTitle('Add series', { exact: true }).click()
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code + 'curve new1["New series"]{1, 1, 1}\n')
})

test('adds a Radar series when existing curves use grouped and named values', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'radar-beta\naxis a["A"], b["B"], c["C"]\ncurve x["X"]{a: 1, b: 2, c: 3}, y["Y"]{\n  1, 2,\n  3\n}\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('X', { exact: true }).first().click()
  await page.getByTitle('Add series', { exact: true }).click()
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code + 'curve new1["New series"]{0, 0, 0}\n')
})

test('adds a series with whitespace-separated named values', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'radar-beta\naxis a["A"], b["B"], c["C"]\ncurve x["X"]{a 1, b 2, c 3}\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await page.getByText('X', { exact: true }).first().click()
  await page.getByTitle('Add series', { exact: true }).click()
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code + 'curve new1["New series"]{0, 0, 0}\n')
})

test('uses the bounds in grouped Radar options', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'radar-beta\naxis a["A"], b["B"], c["C"]\nmin 2, max 10, ticks 5, showLegend true\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('A', { exact: true }).first().click()
  await page.getByTitle('Add series', { exact: true }).click()
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code + 'curve new1["New series"]{2, 2, 2}\n')
})

test('allows a curve and axis to share an ID', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'radar-beta\naxis a ["Art"], b ["Biology"], c ["Chemistry"]\ncurve a ["Alice"]{1, 2, 3}\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('Alice', { exact: true }).first().click()
  await page.getByTitle('Add series', { exact: true }).click()
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code + 'curve new1["New series"]{0, 0, 0}\n')
})

test('adds a series with the bare Radar header', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const manifest = info.project.metadata.manifest as string
  const major = Number(createRequire(manifest)(manifest).version.split('.')[0])
  test.skip(major < 13, 'Mermaid versions before 13 require radar-beta')
  const code = 'radar\naxis a["A"], b["B"], c["C"]\ncurve x["X"]{1, 2, 3}\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('X', { exact: true }).first().click()
  await page.getByTitle('Add series', { exact: true }).click()
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code + 'curve new1["New series"]{0, 0, 0}\n')
})

for (const mode of ['slim', 'all'] as const) test(`adds a Radar series with the ${mode} editor`, async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'radar-beta\naxis a["A"], b["B"], c["C"]\ncurve x["X"]{1, 2, 3}\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(({ code, mode }) => window.mount({ code, plugin: false, usePele: false, editorMode: mode, editorDiagram: 'radar' }), { code, mode })
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('X', { exact: true }).first().click()
  await page.getByTitle('Add series', { exact: true }).click()
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code + 'curve new1["New series"]{0, 0, 0}\n')
})

test('adjusts the data of a newly added Radar series', async ({ page }, info) => {
  test.skip(typeof info.project.metadata.manifest !== 'string' || !!baseline)
  const code = 'radar-beta\naxis a["A"], b["B"], c["C"], d["D"]\ncurve x["X"]{2, 3, 4, 5}\nmin 2\nmax 8\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.getByText('X', { exact: true }).first().click()
  await page.getByTitle('Add series', { exact: true }).click()
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  await page.keyboard.insertText('Support')
  await page.keyboard.press('Enter')
  const inserted = code + 'curve new1["Support"]{2, 2, 2, 2}\n'
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(inserted)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, inserted)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.getByText('Support', { exact: true }).first().click()
  await page.getByTitle('Edit line', { exact: true }).click()
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('curve new1["Support"]{2, 4, 6, 8}')
  await page.keyboard.press('Enter')
  const changed = code + 'curve new1["Support"]{2, 4, 6, 8}\n'
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(changed)
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(inserted)
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(changed)
})
