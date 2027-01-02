import { test, expect } from '@playwright/test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { basename } from 'node:path'

const origin = 'http://context-pending.test'
const scripts = new Map<string, Buffer>()
test.beforeAll(async ({}, info) => {
  if (info.project.metadata.pele) return
  const alias = { mermaid: createRequire(info.project.metadata.manifest).resolve('mermaid') }
  const bundle = await build({ entryPoints: ['tests/browser/canvas.ts'], bundle: true, splitting: true, format: 'esm', outdir: 'dist', write: false, alias, loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' } })
  for (const file of bundle.outputFiles) scripts.set(origin + '/' + basename(file.path), Buffer.from(file.contents))
})

const scenarios = [
  { type: 'block', code: 'block-beta\ncolumns 1\n  block:ID\n    A\n    B["Middle"]\n    C\n  end\n  D\n', label: 'Middle', action: 'Add block beside', from: 'block:ID', to: 'block:OTHER' },
  { type: 'architecture', code: 'architecture-beta\n  group api(cloud)[API]\n  service db(database)[Database] in api\n', label: 'Database', action: 'Add service beside', from: 'group api(cloud)[API]', to: 'group api(cloud)[Other group]' },
  { type: 'c4', code: 'C4Context\n  Enterprise_Boundary(root,"Company") {\n    Person(owner,"Employee")\n  }\n', label: 'Employee', action: 'Add system', from: 'root,"Company"', to: 'alt,"Other"' },
  { type: 'requirement', code: 'requirementDiagram\n  requirement req {\n    id: 1\n    text: hello\n    risk: low\n    verifymethod: test\n  }\n', label: 'req', action: 'Add element', from: 'text: hello', to: 'text: changed' },
] as const

for (const scenario of scenarios) test(`${scenario.type} rejects an insertion activated before its owner changes during a held redraw`, async ({ page }, info) => {
  test.skip(!!info.project.metadata.pele)
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), scenario.code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok)
  await page.getByText(scenario.label, { exact: true }).first().click()
  await page.evaluate(() => { window.canvas.pauseRendering(); window.canvas.editor.setCode(window.canvas.editor.code + '%% first change\n', 'api') })
  await expect.poll(() => page.evaluate(() => window.canvas.renderHeld())).toBe(true)
  await page.getByTitle(scenario.action, { exact: true }).click()
  const changed = scenario.code.replace(scenario.from, scenario.to) + '%% first change\n'
  await page.evaluate(code => window.canvas.editor.setCode(code, 'external'), changed)
  await page.evaluate(() => { while (window.canvas.renderHeld()) window.canvas.releaseRender() })
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(changed)
})

test('allows a queued Delete after an unrelated edit during redraw', async ({ page }, info) => {
  test.skip(!!info.project.metadata.pele)
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'block-beta\nA["Alpha"]\nB["Beta"]\n'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok)
  await page.getByText('Alpha', { exact: true }).first().click()
  await page.evaluate(() => { window.canvas.pauseRendering(); window.canvas.editor.setCode(window.canvas.editor.code + '%% first\n', 'api') })
  await expect.poll(() => page.evaluate(() => window.canvas.renderHeld())).toBe(true)
  await page.getByTitle('Delete', { exact: true }).click()
  await page.evaluate(() => window.canvas.editor.setCode(window.canvas.editor.code + '%% second\n', 'external'))
  await page.evaluate(() => { while (window.canvas.renderHeld()) window.canvas.releaseRender() })
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).not.toContain('A["Alpha"]')
  expect(await page.evaluate(() => window.canvas.editor.code)).toContain('%% second')
})

test('retains the pressed insertion identity when the current preview temporarily disappears', async ({ page }, info) => {
  test.skip(!!info.project.metadata.pele)
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'block-beta\nblock:ID\n A["Middle"]\n B["Other"]\nend\n'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok)
  await page.getByText('Middle', { exact: true }).first().click()
  const action = page.getByTitle('Add block beside', { exact: true })
  await action.focus()
  await page.evaluate(() => { window.canvas.pauseRendering(); window.canvas.editor.setCode(window.canvas.editor.code.replace('B["Other"]', 'B["Middle"]'), 'api') })
  await expect.poll(() => page.evaluate(() => window.canvas.renderHeld())).toBe(true)
  await page.keyboard.press('Enter')
  const changed = code.replace('block:ID', 'block:OTHER')
  await page.evaluate(code => window.canvas.editor.setCode(code, 'external'), changed)
  await page.evaluate(() => { while (window.canvas.renderHeld()) window.canvas.releaseRender() })
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(changed)
})

test('a second canvas undo cancels both stages of a queued insertion', async ({ page }, info) => {
  test.skip(!!info.project.metadata.pele)
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><style>main,aside{width:600px;height:500px}</style><main></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'block-beta\ncolumns 1\n  block:ID\n    B["Middle"]\n  end\n'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok)
  await page.evaluate(async () => { await window.canvas.share(undefined, true); await window.canvas.settlePresses() })
  await page.locator('main').getByText('Middle', { exact: true }).first().click()
  await page.locator('main').getByTitle('Add block beside', { exact: true }).focus()
  await page.evaluate(() => { window.canvas.pauseRendering(); window.canvas.editor.setCode(window.canvas.editor.code + '%% note\n', 'api') })
  await expect.poll(() => page.evaluate(() => window.canvas.renderHeld())).toBe(true)
  await page.keyboard.press('Enter')
  expect(await page.evaluate(() => {
    const writes = (window.canvas.view as unknown as { writes: { gestures?: unknown } }).writes
    ;(globalThis as unknown as { firstGesture?: unknown }).firstGesture = writes.gestures
    return !!writes.gestures
  })).toBe(true)
  await page.locator('aside').focus()
  await page.keyboard.press('ControlOrMeta+z')
  expect(await page.evaluate(() => {
    const writes = (window.canvas.view as unknown as { writes: { gestures?: unknown } }).writes
    return !!writes.gestures && writes.gestures !== (globalThis as unknown as { firstGesture?: unknown }).firstGesture
  })).toBe(true)
  await page.evaluate(() => { while (window.canvas.renderHeld()) window.canvas.releaseRender() })
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
  expect(await page.evaluate(() => window.canvas.changes)).toEqual([code + '%% note\n', code])
})
for (const scenario of scenarios) for (const [changeOrigin, mode] of [['api', 'keyboard'], ['code', 'keyboard'], ['external', 'keyboard'], ['api', 'pointer'], ['code', 'pointer'], ['external', 'pointer']] as const) test(`${scenario.type} rejects a stale ${mode} action after ${changeOrigin} owner change`, async ({ page }, info) => {
  test.skip(!!info.project.metadata.pele)
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), scenario.code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok)
  await page.getByText(scenario.label, { exact: true }).first().click()
  const action = page.getByTitle(scenario.action, { exact: true })
  await expect(action).toBeVisible()
  if (mode === 'keyboard') await action.focus()
  else {
    const box = await action.boundingBox()
    expect(box).not.toBeNull()
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)
    await page.mouse.down()
  }
  const changed = scenario.code.replace(scenario.from, scenario.to)
  await page.evaluate(({ code, origin }) => { window.canvas.pauseRendering(); window.canvas.editor.setCode(code, origin) }, { code: changed, origin: changeOrigin })
  await expect.poll(() => page.evaluate(() => window.canvas.renderHeld())).toBe(true)
  if (mode === 'keyboard') await page.keyboard.press('Enter')
  else await page.mouse.up()
  await page.evaluate(() => { while (window.canvas.renderHeld()) window.canvas.releaseRender() })
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(changed)
})

for (const scenario of scenarios) test(`${scenario.type} refuses an insertion if its owner changes during validation`, async ({ page }, info) => {
  test.skip(!!info.project.metadata.pele)
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), scenario.code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok)
  await page.getByText(scenario.label, { exact: true }).first().click()
  await page.evaluate(() => window.canvas.holdValidation())
  const before = await page.evaluate(() => window.canvas.checkedSources.length)
  await page.getByTitle(scenario.action, { exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.canvas.checkedSources.length)).toBeGreaterThan(before)
  const changed = scenario.code.replace(scenario.from, scenario.to)
  await page.evaluate(code => window.canvas.editor.setCode(code, 'external'), changed)
  await page.evaluate(() => window.canvas.resumeValidation())
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(changed)
})

test('keeps a focused action when the owner is unchanged', async ({ page }, info) => {
  test.skip(!!info.project.metadata.pele)
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'block-beta\ncolumns 1\n  block:ID\n    B["Middle"]\n  end\n'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok)
  await page.getByText('Middle', { exact: true }).click()
  const action = page.getByTitle('Add block beside', { exact: true })
  await action.focus()
  await page.evaluate(() => { window.canvas.pauseRendering(); window.canvas.editor.setCode(window.canvas.editor.code + '%% unrelated\n', 'external') })
  await expect.poll(() => page.evaluate(() => window.canvas.renderHeld())).toBe(true)
  await page.keyboard.press('Enter')
  await page.evaluate(() => { while (window.canvas.renderHeld()) window.canvas.releaseRender() })
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('B["Middle"]\n    newBlock["New Block"]\n  end')
})

for (const scenario of [scenarios[0], scenarios[2]]) test(`${scenario.type} refuses a focused action when an ordinary owner becomes directive-hidden`, async ({ page }, info) => {
  test.skip(!!info.project.metadata.pele)
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), scenario.code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok)
  await page.getByText(scenario.label, { exact: true }).first().click()
  const action = page.getByTitle(scenario.action, { exact: true })
  await action.focus()
  const changed = scenario.code.replace(scenario.from, '%%{init: {}}%% ' + scenario.from)
  await page.evaluate(code => { window.canvas.pauseRendering(); window.canvas.editor.setCode(code, 'api') }, changed)
  await expect.poll(() => page.evaluate(() => window.canvas.renderHeld())).toBe(true)
  await page.keyboard.press('Enter')
  await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
  await page.evaluate(() => { while (window.canvas.renderHeld()) window.canvas.releaseRender() })
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(changed)
})
