import { expect, test } from '@playwright/test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { basename, resolve } from 'node:path'
import { SAMPLES } from '../../apps/js-playground/src/samples'

test('adds a point near a selected point in the shipped sample', async ({ page }, { project }) => {
  test.skip(!!project.metadata.pele)
  const origin = 'http://visimer.test'
  const result = await build({
    stdin: { contents: "import './canvas'", resolveDir: resolve('tests/browser') },
    bundle: true, splitting: true, format: 'esm', outdir: 'dist', entryNames: 'canvas', write: false,
    alias: { mermaid: createRequire(project.metadata.manifest).resolve('mermaid') },
    loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' },
  })
  const scripts = new Map(result.outputFiles.map(file => [origin + '/' + basename(file.path), file.contents]))
  await page.route('**/*', route => {
    if (route.request().url() === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<main style="width:1000px;height:800px"></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(route.request().url())
    return body ? route.fulfill({ contentType: 'text/javascript', body: Buffer.from(body) }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = SAMPLES.find(sample => sample.typeId === 'quadrant')!.code
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.getByText('Campaign A', { exact: true }).click()
  await page.getByTitle('Add point nearby').click()
  const x = page.getByLabel('X coordinate (0 to 1)')
  await expect(x).toBeFocused()
  await expect(x).toHaveValue('0.1')
  await x.fill('0.3')
  await page.getByRole('button', { name: 'Add point', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('do not overlap')
  await expect(x).toHaveAttribute('aria-invalid', 'true')
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
  await x.fill('0.1')
  await page.getByLabel('Y coordinate (0 to 1)').fill('0.62')
  await page.getByRole('button', { name: 'Add point', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('New point: [0.1, 0.62]')
  await expect(page.locator('main [contenteditable=true]')).toBeFocused()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.insertText('Campaign D')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('Campaign D: [0.1, 0.62]')
  await page.keyboard.press('ControlOrMeta+Z')
  await page.keyboard.press('ControlOrMeta+Z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

test('cancels the coordinate form when its anchor changes', async ({ page }, { project }) => {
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
  const code = 'quadrantChart\n A: [0.2, 0.2]\n B: [0.8, 0.8]'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.getByText('A', { exact: true }).click()
  await page.getByTitle('Add point nearby').click()
  await expect(page.getByLabel('X coordinate (0 to 1)')).toBeFocused()
  const replacement = code.replace('[0.2, 0.2]', '[0.3, 0.2]')
  await page.evaluate(code => window.canvas.editor.setCode(code, 'external'), replacement)
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(page.getByRole('status')).toContainText('Discarded point insertion')
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(replacement)
})
