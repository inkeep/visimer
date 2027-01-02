import { expect, test } from '@playwright/test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { basename, resolve } from 'node:path'
import { SAMPLES } from '../../apps/js-playground/src/samples'

test.use({ video: process.env.CONTEXT_EVIDENCE ? 'on' : 'off' })

test('adds a commit to the selected branch in the shipped GitGraph sample', async ({ page }, { project }) => {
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
  const code = SAMPLES.find(sample => sample.typeId === 'gitgraph')!.code
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.getByText('develop', { exact: true }).click()
  await page.getByTitle('Commit on this branch').click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('checkout develop\n  commit id: "New commit"\n  checkout main')
  await expect(page.locator('main [contenteditable=true]')).toBeFocused()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.insertText('Feature work')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('commit id: "Feature work"')
  await page.keyboard.press('ControlOrMeta+Z')
  await page.keyboard.press('ControlOrMeta+Z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

test('a bare commit is selectable as a branch member', async ({ page }, { project }) => {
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
  const code = SAMPLES.find(sample => sample.typeId === 'gitgraph')!.code
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.locator('main [data-mw-entity="item:5"]').click()
  await page.getByTitle('Commit on this branch').click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('checkout develop\n  commit id: "New commit"\n  checkout main')
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.locator('main [data-mw-entity="item:5"]').click()
  await page.getByTitle('Commit on this branch').click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('commit id: "New commit 2"')
  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+Z')
  await page.keyboard.press('ControlOrMeta+Z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

test('a branch caption owned by a merge inserts on that branch', async ({ page }, { project }) => {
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
  const code = 'gitGraph\n commit\n branch dev\n commit\n merge main'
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
  await page.getByText('main', { exact: true }).click()
  if (process.env.CONTEXT_EVIDENCE) await page.waitForTimeout(800)
  await page.getByTitle('Commit on this branch').click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code + '\n checkout main\n commit id: "New commit"\n checkout dev')
  await expect(page.locator('main [contenteditable=true]')).toBeFocused()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.type('Review', { delay: process.env.CONTEXT_EVIDENCE ? 120 : 0 })
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('commit id: "Review"')
  if (process.env.CONTEXT_EVIDENCE) {
    await page.waitForTimeout(800)
    await page.screenshot({ path: resolve(process.env.CONTEXT_EVIDENCE, `${project.name}-merge-branch.png`) })
  }
  await page.keyboard.press('ControlOrMeta+Z')
  await page.keyboard.press('ControlOrMeta+Z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
  if (process.env.CONTEXT_EVIDENCE) {
    await page.waitForTimeout(800)
    const video = page.video()!
    await page.close()
    await video.saveAs(resolve(process.env.CONTEXT_EVIDENCE, `${project.name}-merge-branch.webm`))
  }
})

test('a host-configured main branch does not offer a misdirected commit', async ({ page }, { project }) => {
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
  const code = 'gitGraph\n commit\n branch dev\n commit'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await page.evaluate(() => window.canvas.view.setMermaidConfig({ gitGraph: { mainBranchName: 'trunk' } }))
  await expect(page.getByText('trunk', { exact: true })).toBeVisible()
  await page.evaluate(() => window.canvas.settlePresses())
  await page.getByText('dev', { exact: true }).click()
  expect(await page.evaluate(() => window.canvas.editor.selection)).toHaveLength(1)
  await expect(page.getByTitle('Commit on this branch')).toHaveCount(0)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

test('a merge row without its own branch caption appends on its receiving branch', async ({ page }, { project }) => {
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
  const code = 'gitGraph\n commit\n branch dev\n commit\n checkout main\n merge dev'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  expect(await page.evaluate(() => window.canvas.editor.dispatch({ type: 'gitgraph.addCommit', after: 'item:5' }))).not.toBeNull()
  const next = code + '\n commit id: "New commit"'
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(next)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, next)
  expect(await page.evaluate(() => window.canvas.renders.at(-1)?.ok)).toBe(true)
  await page.evaluate(() => window.canvas.editor.undo())
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

for (const branch of ['commit', 'feature/work']) test(`quoted ${branch} branch remains renderable after insertion`, async ({ page }, { project }) => {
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
  const code = `gitGraph\n commit\n branch "${branch}"\n commit\n checkout main\n commit`
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  expect(await page.evaluate(() => window.canvas.renders.at(-1)?.ok)).toBe(true)
  expect(await page.evaluate(() => window.canvas.editor.dispatch({ type: 'gitgraph.addCommit', after: 'item:2' }))).not.toBeNull()
  const next = await page.evaluate(() => window.canvas.editor.code)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, next)
  expect(await page.evaluate(() => window.canvas.renders.at(-1)?.ok)).toBe(true)
  expect(next).toContain(`checkout "${branch}"`)
})
