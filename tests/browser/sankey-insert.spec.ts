import { expect, test } from '@playwright/test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { basename, resolve } from 'node:path'
import { SAMPLES } from '../../apps/js-playground/src/samples'

test.use({ video: process.env.CONTEXT_EVIDENCE ? 'on' : 'off' })

for (const header of ['sankey-beta', 'sankey'] as const) test(`adds a flow from a target-only node in the shipped ${header} sample`, async ({ page }, { project }) => {
  test.skip(!!project.metadata.pele || (header === 'sankey' && Number(project.name.split('.')[0]) < 13))
  const origin = 'http://visimer.test'
  const result = await build({ stdin: { contents: "import './canvas'", resolveDir: resolve('tests/browser') }, bundle: true, splitting: true, format: 'esm', outdir: 'dist', entryNames: 'canvas', write: false, alias: { mermaid: createRequire(project.metadata.manifest).resolve('mermaid') }, loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' } })
  const scripts = new Map(result.outputFiles.map(file => [origin + '/' + basename(file.path), file.contents]))
  await page.route('**/*', route => {
    if (route.request().url() === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<main style="width:1000px;height:800px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(route.request().url())
    return body ? route.fulfill({ contentType: 'text/javascript', body: Buffer.from(body) }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = SAMPLES.find(sample => sample.typeId === 'sankey')!.code.replace('sankey-beta', header)
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  if (process.env.CONTEXT_EVIDENCE) await page.evaluate(() => {
    document.body.style.display = 'flex'
    document.querySelector('main')!.style.width = '760px'
    const pane = document.createElement('pre')
    pane.style.cssText = 'width:260px;white-space:pre-wrap;font:14px monospace'
    pane.textContent = window.canvas.editor.code
    window.canvas.editor.on('change', event => { pane.textContent = event.code })
    document.body.append(pane)
  })
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.evaluate(() => window.canvas.editor.setSelection([window.canvas.editor.entityAt(window.canvas.editor.code.indexOf(',Liquid,') + 1)!], 'code'))
  await expect(page.locator('.node-labels [data-mw-sankey-name="Liquid"]')).toHaveClass(/mw-selected/)
  await page.locator('.node-labels [data-mw-sankey-name="Bio-conversion"]').click()
  await expect(page.locator('.node-labels [data-mw-sankey-name="Bio-conversion"]')).toHaveClass(/mw-selected/)
  await page.locator('.node-labels [data-mw-sankey-name="Liquid"]').click()
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([await page.evaluate(() => window.canvas.editor.entityAt(window.canvas.editor.code.indexOf(',Liquid,') + 1))])
  expect(await page.evaluate(() => window.canvas.editor.canDeleteEntities(window.canvas.editor.selection))).toBe(true)
  await expect(page.locator('.node-labels [data-mw-sankey-name="Liquid"]')).toHaveClass(/mw-selected/)
  await expect(page.locator('.node-labels [data-mw-sankey-name="Bio-conversion"]')).not.toHaveClass(/mw-selected/)
  await page.getByTitle('Add flow from this node').click()
  await expect(page.getByRole('dialog', { name: 'Add flow from Liquid' })).toContainText('Add flow from Liquid')
  if (process.env.CONTEXT_EVIDENCE) await page.waitForTimeout(900)
  if (process.env.CONTEXT_EVIDENCE) await page.screenshot({ path: resolve(process.env.CONTEXT_EVIDENCE, `${project.name}-${header}-origin.png`) })
  const target = page.getByLabel('Target node')
  await expect(target).toBeFocused()
  await target.fill('Bio-conversion')
  await page.getByRole('button', { name: 'Add flow', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('cycle')
  await expect(target).toHaveAttribute('aria-invalid', 'true')
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
  if (process.env.CONTEXT_EVIDENCE) { await target.fill(''); await target.pressSequentially('New, destination', { delay: 100 }) }
  else await target.fill('New, destination')
  await page.getByLabel('Flow value').fill('2.5')
  await page.getByRole('button', { name: 'Add flow', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('Liquid,"New, destination",2.5')
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([])
  await page.keyboard.press('ControlOrMeta+Z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
  const shared = `${header}\nA,C,1\nB,C,2`
  await page.evaluate(code => window.canvas.editor.setCode(code, 'external'), shared)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, shared)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.locator('.node-labels [data-mw-sankey-name="C"]').click()
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['sankey-node:C'])
  expect(await page.evaluate(() => window.canvas.editor.canDeleteEntities(window.canvas.editor.selection))).toBe(false)
  await expect(page.getByTitle('Add flow from this node')).toBeVisible()
  await page.evaluate(() => { window.canvas.editor.clearSelection('api'); window.canvas.editor.setSelection(['sankey-node:C'], 'code') })
  await page.getByTitle('Add flow from this node').click()
  await expect(page.getByRole('dialog', { name: 'Add flow from C' })).toBeVisible()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  if (process.env.CONTEXT_EVIDENCE) {
    const video = page.video()!
    await page.close()
    await video.saveAs(resolve(process.env.CONTEXT_EVIDENCE, `${project.name}-${header}-origin.webm`))
  }
})

test('a target-only node body selects the actual node', async ({ page }, { project }) => {
  test.skip(!!project.metadata.pele)
  const origin = 'http://visimer.test'
  const result = await build({ stdin: { contents: "import './canvas'", resolveDir: resolve('tests/browser') }, bundle: true, splitting: true, format: 'esm', outdir: 'dist', entryNames: 'canvas', write: false, alias: { mermaid: createRequire(project.metadata.manifest).resolve('mermaid') }, loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' } })
  const scripts = new Map(result.outputFiles.map(file => [origin + '/' + basename(file.path), file.contents]))
  await page.route('**/*', route => {
    if (route.request().url() === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<main style="width:1000px;height:800px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(route.request().url())
    return body ? route.fulfill({ contentType: 'text/javascript', body: Buffer.from(body) }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = SAMPLES.find(sample => sample.typeId === 'sankey')!.code
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.locator('main svg g.node').nth(4).locator('rect').click()
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([await page.evaluate(() => window.canvas.editor.entityAt(window.canvas.editor.code.indexOf(',Solid,') + 1))])
  await expect(page.getByTitle('Add flow from this node')).toBeVisible()
  expect(await page.evaluate(() => window.canvas.editor.canDeleteEntities(window.canvas.editor.selection))).toBe(true)
})

test('cancels the flow form if the source changes while it is open', async ({ page }, { project }) => {
  test.skip(!!project.metadata.pele)
  const origin = 'http://visimer.test'
  const result = await build({ stdin: { contents: "import './canvas'", resolveDir: resolve('tests/browser') }, bundle: true, splitting: true, format: 'esm', outdir: 'dist', entryNames: 'canvas', write: false, alias: { mermaid: createRequire(project.metadata.manifest).resolve('mermaid') }, loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' } })
  const scripts = new Map(result.outputFiles.map(file => [origin + '/' + basename(file.path), file.contents]))
  await page.route('**/*', route => {
    if (route.request().url() === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<main style="width:1000px;height:800px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(route.request().url())
    return body ? route.fulfill({ contentType: 'text/javascript', body: Buffer.from(body) }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'sankey-beta\nA,B,1\nB,C,2'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.locator('.node-labels [data-mw-sankey-name="A"]').click()
  await page.getByTitle('Add flow from this node').click()
  await page.getByLabel('Target node').fill('D')
  const replacement = code.replace('A,B,1', 'Z,B,1')
  await page.evaluate(code => window.canvas.editor.setCode(code, 'external'), replacement)
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(page.getByRole('status')).toContainText('Discarded flow insertion')
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(replacement)
})

test('does not retarget a selected node after external source replacement', async ({ page }, { project }) => {
  test.skip(!!project.metadata.pele)
  const origin = 'http://visimer.test'
  const result = await build({ stdin: { contents: "import './canvas'", resolveDir: resolve('tests/browser') }, bundle: true, splitting: true, format: 'esm', outdir: 'dist', entryNames: 'canvas', write: false, alias: { mermaid: createRequire(project.metadata.manifest).resolve('mermaid') }, loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' } })
  const scripts = new Map(result.outputFiles.map(file => [origin + '/' + basename(file.path), file.contents]))
  await page.route('**/*', route => {
    if (route.request().url() === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<main style="width:1000px;height:800px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(route.request().url())
    return body ? route.fulfill({ contentType: 'text/javascript', body: Buffer.from(body) }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'sankey-beta\nA,B,1\nB,C,2'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.locator('.node-labels [data-mw-sankey-name="C"]').click()
  const replacement = code.replace('B,C,2', 'B,D,2')
  await page.evaluate(code => window.canvas.editor.setCode(code, 'external'), replacement)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, replacement)
  await expect(page.getByTitle('Add flow from this node')).toHaveCount(0)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(replacement)
})

test('does not guess between visually identical names with different whitespace', async ({ page }, { project }) => {
  test.skip(!!project.metadata.pele)
  const origin = 'http://visimer.test'
  const result = await build({ stdin: { contents: "import './canvas'", resolveDir: resolve('tests/browser') }, bundle: true, splitting: true, format: 'esm', outdir: 'dist', entryNames: 'canvas', write: false, alias: { mermaid: createRequire(project.metadata.manifest).resolve('mermaid') }, loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' } })
  const scripts = new Map(result.outputFiles.map(file => [origin + '/' + basename(file.path), file.contents]))
  await page.route('**/*', route => {
    if (route.request().url() === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<main style="width:1000px;height:800px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(route.request().url())
    return body ? route.fulfill({ contentType: 'text/javascript', body: Buffer.from(body) }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'sankey-beta\nA  B,C,1\nA B,D,2'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await page.evaluate(() => window.canvas.settlePresses())
  const label = page.locator('main svg text').filter({ hasText: /A\s+B/ }).first()
  await expect(label.locator('xpath=ancestor-or-self::*[@data-mw-entity]')).toHaveCount(0)
  await label.click()
  await expect(page.getByTitle('Add flow from this node')).toHaveCount(0)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

for (const [kind, code] of [['sources', 'sankey-beta\nA,B,5\nA 5,C,2'], ['targets', 'sankey-beta\nX,A,5\nY,A 5,2']] as const) test(`numeric name prefixes do not select different Sankey ${kind}`, async ({ page }, { project }) => {
  test.skip(!!project.metadata.pele)
  const origin = 'http://visimer.test'
  const result = await build({ stdin: { contents: "import './canvas'", resolveDir: resolve('tests/browser') }, bundle: true, splitting: true, format: 'esm', outdir: 'dist', entryNames: 'canvas', write: false, alias: { mermaid: createRequire(project.metadata.manifest).resolve('mermaid') }, loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' } })
  const scripts = new Map(result.outputFiles.map(file => [origin + '/' + basename(file.path), file.contents]))
  await page.route('**/*', route => {
    if (route.request().url() === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<main style="width:1000px;height:800px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(route.request().url())
    return body ? route.fulfill({ contentType: 'text/javascript', body: Buffer.from(body) }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await page.evaluate(() => window.canvas.settlePresses())
  const names = page.locator('.node-labels text').filter({ hasText: /^A\s+5(?:\s|$)/ })
  if (process.env.CONTEXT_EVIDENCE) await page.evaluate(() => {
    document.body.style.display = 'flex'
    document.querySelector('main')!.style.width = '760px'
    const pane = document.createElement('pre')
    pane.style.cssText = 'width:260px;white-space:pre-wrap;font:14px monospace'
    pane.textContent = window.canvas.editor.code
    document.body.append(pane)
  })
  expect(await names.count()).toBe(2)
  for (const [index, label] of (await names.all()).entries()) {
    await expect(label).toHaveAttribute('data-mw-sankey-name', index === 0 ? 'A' : 'A 5')
    await expect(label).toHaveAttribute('data-mw-entity', `item:${index + 1}`)
    await label.click()
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([`item:${index + 1}`])
    await expect(page.getByTitle('Add flow from this node')).toHaveCount(0)
    if (process.env.CONTEXT_EVIDENCE) await page.waitForTimeout(700)
  }
  for (const [position, index] of (code.includes('A,B,5') ? [0, 2] : [1, 3]).entries()) {
    const body = page.locator('g.node').nth(index)
    await expect(body).toHaveAttribute('data-mw-sankey-name', position === 0 ? 'A' : 'A 5')
    await body.locator('rect').click()
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([`item:${position + 1}`])
    await expect(page.getByTitle('Add flow from this node')).toHaveCount(0)
    expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
  }
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
  if (process.env.CONTEXT_EVIDENCE) {
    const name = code.includes('A,B,5') ? 'source-prefix' : 'target-prefix'
    await page.screenshot({ path: resolve(process.env.CONTEXT_EVIDENCE, `${project.name}-${name}.png`) })
    const video = page.video()!
    await page.close()
    await video.saveAs(resolve(process.env.CONTEXT_EVIDENCE, `${project.name}-${name}.webm`))
  }
})

for (const gesture of ['double-click label', 'label toolbar', 'body toolbar'] as const) test(`Sankey source rename stays at the caption from ${gesture}`, async ({ page }, { project }) => {
  test.skip(!!project.metadata.pele)
  const origin = 'http://visimer.test'
  const result = await build({ stdin: { contents: "import './canvas'", resolveDir: resolve('tests/browser') }, bundle: true, splitting: true, format: 'esm', outdir: 'dist', entryNames: 'canvas', write: false, alias: { mermaid: createRequire(project.metadata.manifest).resolve('mermaid') }, loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' } })
  const scripts = new Map(result.outputFiles.map(file => [origin + '/' + basename(file.path), file.contents]))
  await page.route('**/*', route => {
    if (route.request().url() === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<main style="width:1000px;height:800px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(route.request().url())
    return body ? route.fulfill({ contentType: 'text/javascript', body: Buffer.from(body) }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'sankey-beta\nCoal,Power,10\nPower,Homes,6\nPower,Industry,4'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  if (process.env.CONTEXT_EVIDENCE) await page.evaluate(() => {
    document.body.style.display = 'flex'
    document.querySelector('main')!.style.width = '760px'
    const pane = document.createElement('pre')
    pane.style.cssText = 'width:260px;white-space:pre-wrap;font:14px monospace'
    pane.textContent = window.canvas.editor.code
    window.canvas.editor.on('change', event => { pane.textContent = event.code })
    document.body.append(pane)
  })
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await page.evaluate(() => window.canvas.settlePresses())
  const label = page.locator('.node-labels [data-mw-sankey-name="Coal"]')
  if (gesture === 'double-click label') await label.dblclick()
  else {
    if (gesture === 'body toolbar') await page.locator('g.node[data-mw-sankey-name="Coal"] rect').click()
    else await label.click()
    await page.getByTitle('Edit text', { exact: true }).click()
  }
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeFocused()
  const box = (await input.boundingBox())!, caption = (await label.boundingBox())!
  expect(Math.abs(box.y - caption.y)).toBeLessThan(40)
  if (process.env.CONTEXT_EVIDENCE) {
    await page.screenshot({ path: resolve(process.env.CONTEXT_EVIDENCE, `${project.name}-sankey-rename.png`) })
    await page.waitForTimeout(900)
  }
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.insertText('Wood')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code.replace('Coal', 'Wood'))
  if (process.env.CONTEXT_EVIDENCE) {
    await page.waitForTimeout(900)
    const video = page.video()!
    await page.close()
    await video.saveAs(resolve(process.env.CONTEXT_EVIDENCE, `${project.name}-sankey-rename.webm`))
  }
})

test('a queued sink click cannot delete its former incoming row', async ({ page }, { project }) => {
  test.skip(!!project.metadata.pele)
  const origin = 'http://visimer.test'
  const result = await build({ stdin: { contents: "import './canvas'", resolveDir: resolve('tests/browser') }, bundle: true, splitting: true, format: 'esm', outdir: 'dist', entryNames: 'canvas', write: false, alias: { mermaid: createRequire(project.metadata.manifest).resolve('mermaid') }, loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' } })
  const scripts = new Map(result.outputFiles.map(file => [origin + '/' + basename(file.path), file.contents]))
  await page.route('**/*', route => {
    if (route.request().url() === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<main style="width:1000px;height:800px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(route.request().url())
    return body ? route.fulfill({ contentType: 'text/javascript', body: Buffer.from(body) }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'sankey-beta\nA,B,1'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  if (process.env.CONTEXT_EVIDENCE) await page.evaluate(() => {
    document.body.style.display = 'flex'
    document.querySelector('main')!.style.width = '760px'
    const pane = document.createElement('pre')
    pane.style.cssText = 'width:260px;white-space:pre-wrap;font:14px monospace'
    pane.textContent = window.canvas.editor.code
    window.canvas.editor.on('change', event => { pane.textContent = event.code })
    document.body.append(pane)
  })
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await page.evaluate(() => window.canvas.settlePresses())
  const sink = page.locator('.node-labels [data-mw-sankey-name="B"]')
  await sink.click()
  await page.getByTitle('Add flow from this node').click()
  await page.getByLabel('Target node').fill('C')
  await page.evaluate(() => window.canvas.holdValidation())
  await page.getByRole('button', { name: 'Add flow', exact: true }).click()
  await page.waitForFunction(() => window.canvas.checkedSources.some(code => code.includes('B,C,1')))
  await sink.click()
  await page.keyboard.press('Delete')
  await expect(page.getByRole('status')).toContainText('pending selection')
  if (process.env.CONTEXT_EVIDENCE) await page.waitForTimeout(900)
  await page.evaluate(() => window.canvas.resumeValidation())
  await page.evaluate(async () => await window.canvas.view.whenWritesSettle())
  expect(await page.evaluate(() => window.canvas.editor.selection)).not.toContain('item:1')
  if (process.env.CONTEXT_EVIDENCE) {
    await page.waitForTimeout(900)
    await page.screenshot({ path: resolve(process.env.CONTEXT_EVIDENCE, `${project.name}-queued-delete.png`) })
  }
  await page.keyboard.press('Delete')
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code + '\nB,C,1')
  if (process.env.CONTEXT_EVIDENCE) {
    await page.waitForTimeout(900)
    const video = page.video()!
    await page.close()
    await video.saveAs(resolve(process.env.CONTEXT_EVIDENCE, `${project.name}-queued-delete.webm`))
  }
})

test('an unchanged node click continues after a pending flow insertion', async ({ page }, { project }) => {
  test.skip(!!project.metadata.pele)
  const origin = 'http://visimer.test'
  const result = await build({ stdin: { contents: "import './canvas'", resolveDir: resolve('tests/browser') }, bundle: true, splitting: true, format: 'esm', outdir: 'dist', entryNames: 'canvas', write: false, alias: { mermaid: createRequire(project.metadata.manifest).resolve('mermaid') }, loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' } })
  const scripts = new Map(result.outputFiles.map(file => [origin + '/' + basename(file.path), file.contents]))
  await page.route('**/*', route => {
    if (route.request().url() === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<main style="width:1000px;height:800px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(route.request().url())
    return body ? route.fulfill({ contentType: 'text/javascript', body: Buffer.from(body) }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'sankey-beta\nA,B,1\nB,C,2'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.locator('.node-labels [data-mw-sankey-name="B"]').click()
  await page.getByTitle('Add flow from this node').click()
  await page.getByLabel('Target node').fill('D')
  await page.evaluate(() => window.canvas.holdValidation())
  await page.getByRole('button', { name: 'Add flow', exact: true }).click()
  await page.waitForFunction(() => window.canvas.checkedSources.some(code => code.includes('B,D,1')))
  await page.locator('.node-labels [data-mw-sankey-name="A"]').click()
  await page.evaluate(() => window.canvas.resumeValidation())
  await page.evaluate(async () => await window.canvas.view.whenWritesSettle())
  await expect.poll(() => page.evaluate(() => window.canvas.editor.selection)).toEqual(['item:1'])
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code + '\nB,D,1')
})

test('names sharing a first word retain their own selectable nodes after insertion', async ({ page }, { project }) => {
  test.skip(!!project.metadata.pele)
  const origin = 'http://visimer.test'
  const result = await build({ stdin: { contents: "import './canvas'", resolveDir: resolve('tests/browser') }, bundle: true, splitting: true, format: 'esm', outdir: 'dist', entryNames: 'canvas', write: false, alias: { mermaid: createRequire(project.metadata.manifest).resolve('mermaid') }, loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' } })
  const scripts = new Map(result.outputFiles.map(file => [origin + '/' + basename(file.path), file.contents]))
  await page.route('**/*', route => {
    if (route.request().url() === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<main style="width:1000px;height:800px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(route.request().url())
    return body ? route.fulfill({ contentType: 'text/javascript', body: Buffer.from(body) }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'sankey-beta\nB,A,2'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  if (process.env.CONTEXT_EVIDENCE) await page.evaluate(() => {
    document.body.style.display = 'flex'
    document.querySelector('main')!.style.width = '760px'
    const pane = document.createElement('pre')
    pane.style.cssText = 'width:260px;white-space:pre-wrap;font:14px monospace'
    pane.textContent = window.canvas.editor.code
    window.canvas.editor.on('change', event => { pane.textContent = event.code })
    document.body.append(pane)
  })
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.locator('.node-labels [data-mw-sankey-name="B"]').click()
  await page.getByTitle('Add flow from this node').click()
  if (process.env.CONTEXT_EVIDENCE) await page.getByLabel('Target node').pressSequentially('A West', { delay: 120 })
  else await page.getByLabel('Target node').fill('A West')
  await page.getByRole('button', { name: 'Add flow', exact: true }).click()
  const next = code + '\nB,A West,1'
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, next)
  await page.evaluate(() => window.canvas.settlePresses())
  for (const name of ['A', 'A West']) {
    const exact = page.locator(`.node-labels [data-mw-sankey-name="${name}"]`)
    await expect(exact).toHaveCount(1)
    await exact.click()
    await expect(exact).toHaveClass(/mw-selected/)
    if (process.env.CONTEXT_EVIDENCE) await page.waitForTimeout(700)
  }
  if (process.env.CONTEXT_EVIDENCE) await page.screenshot({ path: resolve(process.env.CONTEXT_EVIDENCE, `${project.name}-shared-prefix.png`) })
  await page.keyboard.press('ControlOrMeta+Z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
  await page.keyboard.press('Delete')
  await page.evaluate(async () => await window.canvas.view.whenWritesSettle())
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
  if (process.env.CONTEXT_EVIDENCE) {
    await page.waitForTimeout(700)
    const video = page.video()!
    await page.close()
    await video.saveAs(resolve(process.env.CONTEXT_EVIDENCE, `${project.name}-shared-prefix.webm`))
  }
})

test('a duplicate flow is refused without losing the selected node', async ({ page }, { project }) => {
  test.skip(!!project.metadata.pele)
  const origin = 'http://visimer.test'
  const result = await build({ stdin: { contents: "import './canvas'", resolveDir: resolve('tests/browser') }, bundle: true, splitting: true, format: 'esm', outdir: 'dist', entryNames: 'canvas', write: false, alias: { mermaid: createRequire(project.metadata.manifest).resolve('mermaid') }, loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' } })
  const scripts = new Map(result.outputFiles.map(file => [origin + '/' + basename(file.path), file.contents]))
  await page.route('**/*', route => {
    if (route.request().url() === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<main style="width:1000px;height:800px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(route.request().url())
    return body ? route.fulfill({ contentType: 'text/javascript', body: Buffer.from(body) }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'sankey-beta\nA,B,1\nB,C,2'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  if (process.env.CONTEXT_EVIDENCE) await page.evaluate(() => {
    document.body.style.display = 'flex'
    document.querySelector('main')!.style.width = '760px'
    const pane = document.createElement('pre')
    pane.style.cssText = 'width:260px;white-space:pre-wrap;font:14px monospace'
    pane.textContent = window.canvas.editor.code
    window.canvas.editor.on('change', event => { pane.textContent = event.code })
    document.body.append(pane)
  })
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await page.evaluate(() => window.canvas.settlePresses())
  const label = page.locator('.node-labels [data-mw-sankey-name="A"]')
  await label.click()
  await page.getByTitle('Add flow from this node').click()
  await page.getByLabel('Target node').fill('B ')
  await page.getByRole('button', { name: 'Add flow', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('leading or trailing spaces')
  await page.getByLabel('Target node').fill('B')
  await page.getByRole('button', { name: 'Add flow', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('duplicate')
  if (process.env.CONTEXT_EVIDENCE) {
    await page.waitForTimeout(900)
    await page.screenshot({ path: resolve(process.env.CONTEXT_EVIDENCE, `${project.name}-duplicate-flow.png`) })
  }
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(label).toHaveAttribute('data-mw-entity', 'item:1')
  await expect(label).toHaveClass(/mw-selected/)
  if (process.env.CONTEXT_EVIDENCE) {
    const video = page.video()!
    await page.close()
    await video.saveAs(resolve(process.env.CONTEXT_EVIDENCE, `${project.name}-duplicate-flow.webm`))
  }
})

test('an API selection is not cleared as an old canvas pick on a later source edit', async ({ page }, { project }) => {
  test.skip(!!project.metadata.pele)
  const origin = 'http://visimer.test'
  const result = await build({ stdin: { contents: "import './canvas'", resolveDir: resolve('tests/browser') }, bundle: true, splitting: true, format: 'esm', outdir: 'dist', entryNames: 'canvas', write: false, alias: { mermaid: createRequire(project.metadata.manifest).resolve('mermaid') }, loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' } })
  const scripts = new Map(result.outputFiles.map(file => [origin + '/' + basename(file.path), file.contents]))
  await page.route('**/*', route => {
    if (route.request().url() === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<main style="width:1000px;height:800px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(route.request().url())
    return body ? route.fulfill({ contentType: 'text/javascript', body: Buffer.from(body) }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'sankey-beta\nA,B,1\nB,C,2'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.locator('.node-labels [data-mw-sankey-name="A"]').click()
  await page.evaluate(() => window.canvas.editor.setSelection(['item:2'], 'api'))
  await page.evaluate(code => window.canvas.editor.setCode(code + '\n%% unrelated', 'external'), code)
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['item:2'])
})

test('a selected shared sink survives removal of one incoming row', async ({ page }, { project }) => {
  test.skip(!!project.metadata.pele)
  const origin = 'http://visimer.test'
  const result = await build({ stdin: { contents: "import './canvas'", resolveDir: resolve('tests/browser') }, bundle: true, splitting: true, format: 'esm', outdir: 'dist', entryNames: 'canvas', write: false, alias: { mermaid: createRequire(project.metadata.manifest).resolve('mermaid') }, loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' } })
  const scripts = new Map(result.outputFiles.map(file => [origin + '/' + basename(file.path), file.contents]))
  await page.route('**/*', route => {
    if (route.request().url() === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<main style="width:1000px;height:800px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(route.request().url())
    return body ? route.fulfill({ contentType: 'text/javascript', body: Buffer.from(body) }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'sankey-beta\nA,Z,1\nB,Z,2'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.locator('.node-labels [data-mw-sankey-name="Z"]').click()
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['sankey-node:Z'])
  expect(await page.evaluate(() => window.canvas.editor.dispatch({ type: 'li.deleteItem', itemId: 'item:1' }))).not.toBeNull()
  const next = await page.evaluate(() => window.canvas.editor.code)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, next)
  const surviving = await page.evaluate(() => window.canvas.editor.entityAt(window.canvas.editor.code.indexOf(',Z,') + 1))
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([surviving])
  await expect(page.locator('.node-labels [data-mw-sankey-name="Z"]')).toHaveClass(/mw-selected/)
  await expect(page.locator('.node-labels [data-mw-sankey-name="B"]')).not.toHaveClass(/mw-selected/)
})

for (const name of ['New target', 'New target 2', 'VisimerTarget 2', 'VisimerTarget2 5']) test(`a node named ${name} does not hide a valid flow action`, async ({ page }, { project }) => {
  test.skip(!!project.metadata.pele)
  const origin = 'http://visimer.test'
  const result = await build({ stdin: { contents: "import './canvas'", resolveDir: resolve('tests/browser') }, bundle: true, splitting: true, format: 'esm', outdir: 'dist', entryNames: 'canvas', write: false, alias: { mermaid: createRequire(project.metadata.manifest).resolve('mermaid') }, loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' } })
  const scripts = new Map(result.outputFiles.map(file => [origin + '/' + basename(file.path), file.contents]))
  await page.route('**/*', route => {
    if (route.request().url() === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<main style="width:1000px;height:800px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(route.request().url())
    return body ? route.fulfill({ contentType: 'text/javascript', body: Buffer.from(body) }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = `sankey-beta\nA,${name},1\n`
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.locator('.node-labels [data-mw-sankey-name="A"]').click()
  await expect(page.getByTitle('Add flow from this node')).toBeVisible({ timeout: 2000 })
  await page.getByTitle('Add flow from this node').click()
  await page.getByLabel('Target node').fill('Fresh')
  await page.getByRole('button', { name: 'Add flow', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code + 'A,Fresh,1\n')
  await page.keyboard.press('ControlOrMeta+Z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
})
