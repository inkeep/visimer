import { test, expect } from '@playwright/test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { basename, resolve } from 'node:path'

test.use({ video: process.env.ISHIKAWA_EVIDENCE ? 'on' : 'off' })

for (const header of ['ishikawa-beta', 'ishikawa']) test(`Ishikawa ${header} edits a cause and adds a subcause`, async ({ page }, info) => {
  const major = Number(info.project.name.split('.')[0])
  test.skip(info.project.metadata.pele || !Number.isFinite(major) || major < 12)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (['warning', 'error'].includes(message.type())) errors.push(message.text()) })
  const { outputFiles } = await build({
    stdin: { contents: "import './canvas'", resolveDir: resolve('tests/browser') },
    bundle: true, splitting: true, format: 'esm', entryNames: 'canvas', outdir: 'dist', write: false,
    alias: { mermaid: createRequire(info.project.metadata.manifest).resolve('mermaid') },
    loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' },
  })
  const scripts = new Map(outputFiles.map(file => ['http://visimer.test/' + basename(file.path), file.contents]))
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === 'http://visimer.test/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><style>body{display:flex;gap:20px;font:16px system-ui}main{width:720px;height:850px}main .mw-svg-host>svg{max-height:750px;max-width:100%}pre{width:490px;white-space:pre-wrap;background:#f4f5f6;padding:20px;line-height:1.6}</style><main></main><pre aria-label="Diagram source"></pre><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    if (body) return route.fulfill({ contentType: 'text/javascript', body: Buffer.from(body) })
    errors.push(`Blocked ${url}`)
    return route.abort()
  })
  await page.goto('http://visimer.test/')
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = `${header}\n  Blurry Photo\n  Process\n    Out of focus\n  Equipment\n    Lens\n`
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok === true)
  info.annotations.push({ type: 'canvas-render' })
  await page.evaluate(() => {
    const pane = document.querySelector('pre')!
    pane.textContent = window.canvas.editor.code
    window.canvas.editor.on('change', event => { pane.textContent = event.code })
  })
  if (process.env.ISHIKAWA_EVIDENCE) {
    await page.waitForTimeout(1000)
    await page.screenshot({ path: resolve(process.env.ISHIKAWA_EVIDENCE, 'ishikawa-before.png') })
  }
  await page.getByText('Process', { exact: true }).click()
  await page.getByTitle('Edit text', { exact: true }).click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Method', { delay: process.env.ISHIKAWA_EVIDENCE ? 180 : 0 })
  await page.keyboard.press('Enter')
  const renamed = code.replace('Process', 'Method')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(renamed)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, renamed)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.getByText('Method', { exact: true }).click()
  if (process.env.ISHIKAWA_EVIDENCE) await page.getByTitle('Add subcause (Tab)').click()
  else {
    await page.locator('main').focus()
    await page.keyboard.press('Tab')
  }
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(renamed.replace('    Out of focus\n', '    Out of focus\n    New cause\n'))
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Motion', { delay: process.env.ISHIKAWA_EVIDENCE ? 180 : 0 })
  await page.keyboard.press('Enter')
  const added = renamed.replace('    Out of focus\n', '    Out of focus\n    Motion\n')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(added)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, added)
  if (process.env.ISHIKAWA_EVIDENCE) {
    await page.waitForTimeout(1000)
    await page.screenshot({ path: resolve(process.env.ISHIKAWA_EVIDENCE, 'ishikawa-after.png') })
  }
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('New cause')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(renamed)
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
  if (process.env.ISHIKAWA_EVIDENCE) await page.waitForTimeout(1000)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, code)
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.canvas.settlePresses())
  await page.getByText('Equipment', { exact: true }).click()
  await page.getByText('Process', { exact: true }).click()
  await expect(page.getByTitle('Add sibling cause (Shift+Enter)')).toBeVisible()
  if (process.env.ISHIKAWA_EVIDENCE) await page.getByTitle('Add sibling cause (Shift+Enter)').click()
  else {
    await page.locator('main').focus()
    await page.keyboard.press('Shift+Enter')
  }
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code.replace('    Out of focus\n', '    Out of focus\n  New cause\n'))
  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, code)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.evaluate(() => window.canvas.view.setReadOnly(true))
  await page.getByText('Equipment', { exact: true }).click()
  await expect(page.getByTitle('Add subcause (Tab)')).toHaveCount(0)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
  const punctuated = `${header}\n  Why are photos blurry?\n  Low light (night)\n    Slow shutter!\n  Other\n`
  await page.evaluate(code => {
    window.canvas.view.setReadOnly(false)
    window.canvas.editor.setCode(code, 'api')
  }, punctuated)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, punctuated)
  await page.evaluate(() => window.canvas.settlePresses())
  const problem = await page.evaluate(() => window.canvas.editor.result.lineItems!.items[0].entityId)
  await page.locator(`[data-mw-entity="${problem}"]`).first().click()
  await expect(page.getByTitle('Add cause (Tab)', { exact: true })).toBeVisible()
  if (process.env.ISHIKAWA_EVIDENCE) {
    await page.waitForTimeout(1000)
    await page.screenshot({ path: resolve(process.env.ISHIKAWA_EVIDENCE, 'ishikawa-problem-action.png') })
  }
  await page.getByTitle('Add cause (Tab)', { exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(punctuated + '  New cause\n')
  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(punctuated)
  expect(errors).toEqual([])
})
