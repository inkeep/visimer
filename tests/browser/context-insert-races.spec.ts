import { expect, test } from '@playwright/test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { basename, resolve } from 'node:path'

test.use({ video: process.env.CONTEXT_EVIDENCE ? 'on' : 'off' })

const cases = [
  { type: 'quadrant', code: 'quadrantChart\n A: [0.3, 0.6]\n B: [0.8, 0.1]', from: 'A: [0.3, 0.6]', to: 'A: [0.4, 0.6]', selector: 'text="A"', title: 'Add point nearby' },
  { type: 'sankey', code: 'sankey-beta\nA,B,1\nB,C,2', from: 'A,B,1', to: 'Z,B,1', selector: '[data-mw-sankey-name="A"]', title: 'Add flow from this node' },
  { type: 'gitgraph', code: 'gitGraph\n commit\n branch dev\n commit\n checkout main\n commit', from: 'branch dev', to: 'branch new', selector: 'text="dev"', title: 'Commit on this branch' },
] as const

for (const item of cases) for (const changeOrigin of ['external', 'api', 'code'] as const) test(`${item.type} refuses a held insertion after ${changeOrigin} replaces its anchor`, async ({ page }, { project }) => {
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
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), item.code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.locator(item.selector).first().click()
  const button = page.getByTitle(item.title)
  const bounds = (await button.boundingBox())!
  await button.evaluate(element => element.addEventListener('pointerdown', () => element.setAttribute('data-test-pressed', 'yes'), { once: true }))
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
  await page.mouse.down()
  await expect(button).toHaveAttribute('data-test-pressed', 'yes')
  const replacement = item.code.replace(item.from, item.to)
  await page.evaluate(({ replacement, changeOrigin }) => window.canvas.editor.setCode(replacement, changeOrigin), { replacement, changeOrigin })
  await page.mouse.up()
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(replacement)
  await expect(page.locator('dialog[open]')).toHaveCount(0)
})

for (const item of cases) test(`${item.type} has no insertion control in read-only mode`, async ({ page }, { project }) => {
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
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), item.code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await page.evaluate(() => { window.canvas.view.setReadOnly(true) })
  await page.locator(item.selector).first().click()
  await expect(page.getByTitle(item.title)).toHaveCount(0)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(item.code)
})

for (const item of cases.filter(item => item.type !== 'sankey')) test(`${item.type} retains immediately typed input while validation is pending`, async ({ page }, { project }) => {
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
  const code = item.code.replaceAll('\n', '\r\n')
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
  await page.locator(item.selector).first().click()
  await page.evaluate(() => window.canvas.holdValidation())
  await page.getByTitle(item.title).click()
  if (item.type === 'quadrant') await page.getByRole('button', { name: 'Add point', exact: true }).click()
  await page.waitForFunction(() => window.canvas.checkedSources.some(code => /New (?:commit|point)/.test(code)), null, { timeout: 5000 })
  await page.keyboard.type('TypedSoon', { delay: process.env.CONTEXT_EVIDENCE ? 120 : 0 })
  await page.keyboard.press('Enter')
  await page.evaluate(() => window.canvas.resumeValidation())
  await page.evaluate(async () => await window.canvas.view.whenWritesSettle())
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('TypedSoon')
  if (process.env.CONTEXT_EVIDENCE) await page.waitForTimeout(900)
  if (process.env.CONTEXT_EVIDENCE) await page.screenshot({ path: resolve(process.env.CONTEXT_EVIDENCE, `${project.name}-${item.type}-queued.png`) })
  await page.keyboard.press('ControlOrMeta+Z')
  await page.keyboard.press('ControlOrMeta+Z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
  if (process.env.CONTEXT_EVIDENCE) await page.waitForTimeout(900)
  if (process.env.CONTEXT_EVIDENCE) {
    const video = page.video()!
    await page.close()
    await video.saveAs(resolve(process.env.CONTEXT_EVIDENCE, `${project.name}-${item.type}-queued.webm`))
  }
})

for (const item of cases.filter(item => item.type !== 'sankey')) for (const changeOrigin of ['external', 'api', 'code'] as const) test(`${item.type} discards queued typing when ${changeOrigin} changes the anchor`, async ({ page }, { project }) => {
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
  const code = item.code.replaceAll('\n', '\r\n')
  const replacement = code.replace(item.from, item.to)
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.locator(item.selector).first().click()
  await page.evaluate(() => window.canvas.holdValidation())
  await page.getByTitle(item.title).click()
  if (item.type === 'quadrant') await page.getByRole('button', { name: 'Add point', exact: true }).click()
  await page.waitForFunction(() => window.canvas.checkedSources.some(code => /New (?:commit|point)/.test(code)), null, { timeout: 5000 })
  await page.keyboard.type('Early')
  await page.evaluate(({ replacement, changeOrigin }) => window.canvas.editor.setCode(replacement, changeOrigin), { replacement, changeOrigin })
  await page.keyboard.type('Late')
  await page.keyboard.press('Enter')
  await page.evaluate(() => window.canvas.resumeValidation())
  await page.evaluate(async () => await window.canvas.view.whenWritesSettle())
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(replacement)
})

for (const item of [
  { type: 'quadrant', code: 'quadrantChart\n A: [0.3, 0.6]\n B: [0.8, 0.1]', selector: 'text="A"', title: 'Add point nearby', id: 'item:1', from: 'A: [0.3, 0.6]', to: 'A: [0.4, 0.6]' },
  { type: 'gitgraph', code: 'gitGraph\n commit\n branch dev\n commit\n checkout main\n commit', selector: 'text="main"', title: 'Commit on this branch', id: 'item:4', from: 'checkout main', to: 'checkout dev' },
] as const) test(`${item.type} refuses pending insertion after host dispatch retargets the anchor`, async ({ page }, { project }) => {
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
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), item.code)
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
  await page.locator(item.selector).first().click()
  await page.evaluate(() => window.canvas.holdValidation())
  await page.getByTitle(item.title).click()
  if (item.type === 'quadrant') await page.getByRole('button', { name: 'Add point', exact: true }).click()
  await page.waitForFunction(() => window.canvas.checkedSources.some(code => /New (?:commit|point)/.test(code)))
  expect(await page.evaluate(({ id, text }) => window.canvas.editor.dispatch({ type: 'li.setLine', itemId: id, text }), { id: item.id, text: item.to })).not.toBeNull()
  const replacement = item.code.replace(item.from, item.to)
  await page.evaluate(() => window.canvas.resumeValidation())
  await page.evaluate(async () => await window.canvas.view.whenWritesSettle())
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(replacement)
  await expect(page.getByRole('status')).toContainText(item.type === 'quadrant' ? 'new point' : 'new commit')
  if (process.env.CONTEXT_EVIDENCE) {
    await page.waitForTimeout(900)
    await page.screenshot({ path: resolve(process.env.CONTEXT_EVIDENCE, `${project.name}-${item.type}-host-dispatch.png`) })
    const video = page.video()!
    await page.close()
    await video.saveAs(resolve(process.env.CONTEXT_EVIDENCE, `${project.name}-${item.type}-host-dispatch.webm`))
  }
})
