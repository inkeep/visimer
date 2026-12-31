import { expect, test } from '@playwright/test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { copyFileSync, readFileSync, readdirSync } from 'node:fs'
import { basename, resolve } from 'node:path'

const origin = 'http://visimer.test'
const scripts = new Map<string, Buffer>()
let major = 0
let supported = false
const evidence = process.env.VISIMER_RAILROAD_EVIDENCE
const baseline = process.env.VISIMER_RAILROAD_BASE
test.use({ video: evidence && !baseline ? { mode: 'on', size: { width: 1280, height: 1000 } } : 'off' })

test.beforeAll(async ({}, info) => {
  const manifest = info.project.metadata.manifest
  if (typeof manifest !== 'string') return
  const version = JSON.parse(readFileSync(manifest, 'utf8')).version as string
  const [m, minor] = version.split('.').map(Number)
  major = m
  if (m < 11 || m === 11 && minor < 16) return
  supported = true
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

test.afterEach(async ({ page }, info) => {
  if (evidence && !baseline && info.status === 'passed') {
    const video = page.video()
    await page.close()
    if (video) copyFileSync(await video.path(), resolve(evidence, `${info.title.split(' ')[0]}.webm`))
  }
})

for (const [header, rule] of [
  ['railroad', 'rule = terminal("old") ;'],
  ['railroad-ebnf', 'rule = "old" ;'],
  ['railroad-abnf', 'rule = "old" ;'],
  ['railroad-peg', 'rule <- "old" ;'],
]) for (const beta of [false, true]) {
  test(`${header}${beta ? '-beta' : ''} edits a terminal`, async ({ page }) => {
    test.skip(!supported || major < 13 && !beta)
    const code = `${header}${beta ? '-beta' : ''}\n${rule}\n`
    await page.goto(origin)
    await page.waitForFunction(() => typeof window.mount === 'function')
    await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
    await page.waitForFunction(() => window.canvas.renders.length > 0)
    await page.evaluate(() => {
      const source = document.querySelector('pre')!
      source.textContent = window.canvas.editor.code
      window.canvas.editor.on('change', event => { source.textContent = event.code })
    })
    expect(await page.evaluate(() => window.canvas.renders[0].ok)).toBe(true)
    if (baseline) {
      await page.locator('g.railroad-terminal').first().dblclick()
      await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
      if (evidence) await page.screenshot({ path: resolve(evidence, `${header}-base.png`) })
      return
    }
    await page.locator('g.railroad-terminal[data-mw-entity="railroad:rule:0"]').dblclick()
    await expect(page.locator('main [contenteditable=true]')).toBeVisible()
    if (evidence) { await page.screenshot({ path: resolve(evidence, `${header}-head.png`) }); await page.waitForTimeout(800) }
    await page.keyboard.press('ControlOrMeta+a')
    if (evidence) await page.keyboard.type('new', { delay: 150 })
    else await page.keyboard.insertText('new')
    await page.keyboard.press('Enter')
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code.replace('old', 'new'))
    if (evidence) await page.waitForTimeout(800)
    const beforeUndo = await page.evaluate(() => window.canvas.renders.length)
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
    await page.waitForFunction(({ code, before }) => window.canvas.renders.slice(before).some(render => render.code === code && render.ok), { code, before: beforeUndo })
    await page.evaluate(() => window.canvas.settlePresses(true))
    await page.locator('g.railroad-terminal[data-mw-entity="railroad:rule:0"]').click()
    await page.getByTitle('Add alternative', { exact: true }).click()
    await expect(page.locator('main [contenteditable=true]')).toBeVisible()
    if (evidence) await page.waitForTimeout(800)
    await page.keyboard.press('ControlOrMeta+a')
    if (evidence) await page.keyboard.type('extra', { delay: 150 })
    else await page.keyboard.insertText('extra')
    await page.keyboard.press('Enter')
    const second = header === 'railroad' ? code.replace('terminal("old")', 'choice(terminal("old"), terminal("extra"))')
      : code.replace('"old"', `"old" ${header === 'railroad-ebnf' ? '|' : '/'} "extra"`)
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(second)
    if (evidence) await page.waitForTimeout(800)
    await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code && window.canvas.renders.at(-1)?.ok, second)
    await page.evaluate(() => window.canvas.settlePresses(true))
    await page.locator('g.railroad-terminal[data-mw-entity="railroad:rule:0"]').click()
    await page.getByTitle('Add alternative', { exact: true }).click()
    await expect(page.locator('main [contenteditable=true]')).toBeVisible()
    await page.keyboard.press('ControlOrMeta+a')
    if (evidence) await page.keyboard.type('third', { delay: 150 })
    else await page.keyboard.insertText('third')
    await page.keyboard.press('Enter')
    const third = header === 'railroad' ? second.replace('terminal("extra"))', 'terminal("extra"), terminal("third"))')
      : second.replace('"extra"', `"extra" ${header === 'railroad-ebnf' ? '|' : '/'} "third"`)
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(third)
    if (evidence) await page.waitForTimeout(800)
    await page.keyboard.press('ControlOrMeta+z')
    await page.keyboard.press('ControlOrMeta+z')
    await page.keyboard.press('ControlOrMeta+z')
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
    if (evidence) await page.waitForTimeout(800)
  })
}

test('refuses duplicate terminals and keeps read-only source unchanged', async ({ page }) => {
  test.skip(!supported)
  const header = major < 13 ? 'railroad-ebnf-beta' : 'railroad-ebnf'
  const code = `${header}\nfirst = "same" ;\nsecond = "same" ;\n`
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.locator('g.railroad-terminal').first().dblclick()
  await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
  const unique = `${header}\nfirst = "one" ;\nsecond = "two" ;\n`
  await page.evaluate(code => window.canvas.editor.setCode(code, 'external'), unique)
  await page.waitForFunction(code => window.canvas.renders.some(render => render.code === code && render.ok), unique)
  await page.evaluate(() => window.canvas.view.setReadOnly(true))
  await page.locator('g.railroad-terminal[data-mw-entity="railroad:first:0"]').dblclick()
  await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(unique)
})

test('uses a distinct placeholder when another rule already contains it', async ({ page }) => {
  test.skip(!supported)
  const header = major < 13 ? 'railroad-ebnf-beta' : 'railroad-ebnf'
  const code = `${header}\nfirst = "one" ;\nsecond = "New terminal" ;\n`
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.locator('g.railroad-terminal[data-mw-entity="railroad:first:0"]').click()
  await page.getByTitle('Add alternative', { exact: true }).click()
  await expect(page.locator('main [contenteditable=true]')).toHaveText('New terminal 2')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code.replace('"one"', '"one" | "New terminal 2"'))
})

test('does not commit a terminal drawn differently by Mermaid 12', async ({ page }) => {
  test.skip(!supported || major !== 12)
  const code = 'railroad-ebnf-beta\nrule = "old" ;\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.locator('g.railroad-terminal[data-mw-entity="railroad:rule:0"]').dblclick()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('<')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('status')).toContainText('Cannot apply this edit safely')
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

test('does not commit a Mermaid entity code as literal text', async ({ page }) => {
  test.skip(!supported)
  const header = major < 13 ? 'railroad-ebnf-beta' : 'railroad-ebnf'
  const code = `${header}\nrule = "old" ;\n`
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.locator('g.railroad-terminal[data-mw-entity="railroad:rule:0"]').dblclick()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('#35;')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('status')).toContainText('Cannot apply this edit safely')
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

test('preserves significant spaces in a terminal and on undo', async ({ page }) => {
  test.skip(!supported || major < 13)
  const code = 'railroad-ebnf\nrule = " x " ;\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.evaluate(() => {
    const source = document.querySelector('pre')!
    source.textContent = window.canvas.editor.code
    window.canvas.editor.on('change', event => { source.textContent = event.code })
  })
  const terminal = page.locator('g.railroad-terminal[data-mw-entity="railroad:rule:0"]')
  await terminal.dblclick()
  if (evidence) { await page.screenshot({ path: resolve(evidence, 'whitespace-before.png') }); await page.waitForTimeout(800) }
  await page.keyboard.press('Enter')
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
  await terminal.dblclick()
  await page.keyboard.press('ControlOrMeta+a')
  if (evidence) await page.keyboard.type(' y ', { delay: 150 })
  else await page.keyboard.insertText(' y ')
  await page.keyboard.press('Enter')
  const edited = code.replace(' x ', ' y ')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(edited)
  if (evidence) { await page.waitForTimeout(800); await page.screenshot({ path: resolve(evidence, 'whitespace-after.png') }) }
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code && window.canvas.renders.at(-1)?.ok, code)
  await terminal.dblclick()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('  x  ', { delay: evidence ? 150 : 0 })
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code.replace(' x ', '  x  '))
  if (evidence) await page.waitForTimeout(800)
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
  if (evidence) await page.waitForTimeout(800)
})

test('preserves nonbreaking spaces in a terminal', async ({ page }) => {
  test.skip(!supported || major < 13)
  const code = 'railroad-ebnf\nrule = "\u00a0x\u00a0" ;\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.locator('g.railroad-terminal[data-mw-entity="railroad:rule:0"]').dblclick()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('\u00a0y\u00a0')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code.replace('x', 'y'))
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

test('preserves spaces when typing is queued during validation', async ({ page }) => {
  test.skip(!supported || major < 13)
  const code = 'railroad-ebnf\nfirst = " draft " ;\nsecond = "old" ;\n'
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  await page.evaluate(() => window.canvas.holdValidation())
  await page.locator('g.railroad-terminal[data-mw-entity="railroad:second:0"]').dblclick()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('new')
  await page.keyboard.press('Enter')
  await page.locator('g.railroad-terminal[data-mw-entity="railroad:first:0"]').dblclick()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('  y  ')
  await page.keyboard.press('Enter')
  await page.evaluate(() => window.canvas.resumeValidation())
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe('railroad-ebnf\nfirst = "  y  " ;\nsecond = "new" ;\n')
})

test('preserves standalone notation comments and accessibility metadata', async ({ page }) => {
  test.skip(!supported)
  const header = major < 13 ? 'railroad-ebnf-beta' : 'railroad-ebnf'
  const code = `${header}\naccDescr {\nexample\n}\n(* keep *)\nrule = "old" ;\n`
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  expect(await page.evaluate(() => window.canvas.renders[0].ok)).toBe(true)
  await page.locator('g.railroad-terminal[data-mw-entity="railroad:rule:0"]').dblclick()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('new')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code.replace('old', 'new'))
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
})
