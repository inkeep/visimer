import { test, expect } from '@playwright/test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { basename } from 'node:path'

const origin = 'http://block-insert.test'
const scripts = new Map<string, Buffer>()
const evidence = process.env.VISIMER_EVIDENCE
test.use({ video: evidence ? { mode: 'on', size: { width: 1280, height: 1000 } } : 'off' })
test.beforeAll(async ({}, info) => {
  if (info.project.metadata.pele) return
  const alias = { mermaid: createRequire(info.project.metadata.manifest).resolve('mermaid') }
  const bundle = await build({ entryPoints: ['tests/browser/canvas.ts'], bundle: true, splitting: true, format: 'esm', outdir: 'dist', write: false, alias, loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' } })
  for (const file of bundle.outputFiles) scripts.set(origin + '/' + basename(file.path), Buffer.from(file.contents))
})

test('inserts inside an anonymous composite block', async ({ page }, info) => {
  test.skip(!!info.project.metadata.pele)
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><style>body{display:flex;gap:24px;font:16px sans-serif}main{width:700px;height:700px}pre{width:460px;white-space:pre-wrap}</style><main></main><pre></pre><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'block-beta\ncolumns 1\n  block\n    A["Middle"]\n  end\n  B["Outside"]\n'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.evaluate(() => { const pre = document.querySelector('pre')!; pre.textContent = window.canvas.editor.code; window.canvas.editor.on('change', e => { pre.textContent = e.code }) })
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok)
  await page.getByText('Middle', { exact: true }).first().click()
  await page.getByTitle('Add block beside').click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('A["Middle"]\n    newBlock["New Block"]\n  end')
  if (evidence) await page.screenshot({ path: `${evidence}/block-anonymous-${info.project.name}.png` })
  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

for (const header of ['block-beta', 'block']) test(`adds a block beside a nested block: ${header}`, async ({ page }, info) => {
  test.skip(!!info.project.metadata.pele)
  test.skip(header === 'block' && !info.project.name.startsWith('13.'), 'Bare block requires Mermaid 13')
  if (evidence) await page.addInitScript(() => window.addEventListener('DOMContentLoaded', () => {
    const cursor = document.createElement('div')
    cursor.style.cssText = 'position:fixed;width:12px;height:12px;border:2px solid black;border-radius:50%;background:white;pointer-events:none;z-index:9999;transform:translate(-50%,-50%)'
    document.body.append(cursor)
    window.addEventListener('mousemove', event => { cursor.style.left = event.clientX + 'px'; cursor.style.top = event.clientY + 'px' })
  }))
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><style>body{display:flex;gap:24px;font:16px sans-serif}main{width:700px;height:700px}pre{width:460px;white-space:pre-wrap}</style><main></main><pre></pre><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = `${header}\ncolumns 1\n  block:ID\n    A\n    B["Middle"]\n    C\n  end\n  D\n`
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.evaluate(() => { const pre = document.querySelector('pre')!; pre.textContent = window.canvas.editor.code; window.canvas.editor.on('change', e => { pre.textContent = e.code }) })
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok)
  if (evidence) await page.waitForTimeout(1000)
  await page.locator('[data-mw-entity="item:4"]').first().click()
  if (process.env.VISIMER_BASE) {
    expect(await page.getByTitle('Add block beside').count()).toBe(0)
    if (evidence) await page.screenshot({ path: `${evidence}/block-${info.project.name}-base.png` })
    return
  }
  if (evidence) await page.waitForTimeout(1000)
  await page.getByTitle('Add block beside').click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('B["Middle"]\n    newBlock["New Block"]\n    C')
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Next', { delay: evidence ? 180 : 0 })
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('newBlock["Next"]')
  if (evidence) { await page.waitForTimeout(1000); await page.screenshot({ path: `${evidence}/block-${info.project.name}-after.png` }) }
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
  if (evidence) { await page.waitForTimeout(1000); const video = await page.video()?.path(); await page.close(); if (video) (await import('node:fs')).copyFileSync(video, `${evidence}/block-${info.project.name}.webm`) }
  else {
    await page.evaluate(() => window.canvas.view.setReadOnly(true))
    await page.getByText('Middle', { exact: true }).click()
    await expect(page.getByTitle('Add block beside')).toHaveCount(0)
    expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
  }
})

test('inserts inside two nested composite blocks', async ({ page }, info) => {
  test.skip(!!info.project.metadata.pele)
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'block-beta\n  block:AA\n    block:BB\n      A["Middle"]\n    end\n  end\n'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok)
  await page.getByText('Middle', { exact: true }).click()
  await page.getByTitle('Add block beside').click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code.replace('      A["Middle"]', '      A["Middle"]\n      newBlock["New Block"]'))
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

test('inserts beside a single block with other valid rows in the grid', async ({ page }, info) => {
  test.skip(!!info.project.metadata.pele)
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'block-beta\ncolumns 3\na b c\ne("Round")\nd["Target"]\na -- "link" --> d\n'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok)
  await page.getByText('Target', { exact: true }).click()
  await page.getByTitle('Add block beside').click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code.replace('d["Target"]', 'd["Target"]\nnewBlock["New Block"]'))
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
})
