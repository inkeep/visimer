import { expect, test } from '@playwright/test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { basename, resolve } from 'node:path'
import { SAMPLES } from '../../apps/js-playground/src/samples'

for (const type of ['quadrant', 'sankey', 'gitgraph'] as const) test(`legacy ${type} defaults render and undo`, async ({ page }, { project }) => {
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
  const code = SAMPLES.find(sample => sample.typeId === type)!.code
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  for (let i = 0; i < 2; i++) {
    expect(await page.evaluate(() => window.canvas.editor.dispatch({ type: 'li.addItem' }))).not.toBeNull()
    const next = await page.evaluate(() => window.canvas.editor.code)
    await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, next)
    expect(await page.evaluate(() => window.canvas.renders.at(-1)?.ok)).toBe(true)
  }
  await page.evaluate(() => { window.canvas.editor.undo(); window.canvas.editor.undo() })
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

for (const [name, code, initiallyValid] of [
  ['quadrant with axes', 'quadrantChart\n title Hello\n x-axis Low --> High\n y-axis Poor --> Great', true],
  ['quadrant with class', 'quadrantChart\n A: [0.2, 0.2]\n classDef highlight color: #ff0000', true],
  ['gitgraph with unborn branch', 'gitGraph\n branch dev', true],
  ['empty sankey', 'sankey-beta', false],
  ['quadrant with frontmatter', '---\nconfig:\n  theme: default\n---\nquadrantChart\n A: [0.2, 0.2]', true],
  ['quadrant with accessibility title', 'quadrantChart\n accTitle: Reach\n A: [0.2, 0.2]', true],
  ['gitgraph with accessibility title', 'gitGraph\n accTitle: History\n commit', true],
  ['gitgraph with cherry-pick', 'gitGraph\n commit id: "Root"\n branch dev\n commit id: "Work"\n checkout main\n cherry-pick id: "Work"', true],
  ['sankey with ampersand', 'sankey-beta\nR&D,Sales,1', true],
  ['sankey with occupied placeholder prefix', 'sankey-beta\nSource 2024,Sales,1', true],
] as const) test(`legacy first item renders for ${name}`, async ({ page }, { project }) => {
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
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  expect(await page.evaluate(() => window.canvas.renders.at(-1)?.ok)).toBe(initiallyValid)
  expect(await page.evaluate(() => window.canvas.editor.dispatch({ type: 'li.addItem' }))).not.toBeNull()
  const next = await page.evaluate(() => window.canvas.editor.code)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, next)
  expect(await page.evaluate(() => window.canvas.renders.at(-1)?.ok)).toBe(true)
  await page.evaluate(() => window.canvas.editor.undo())
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
})
