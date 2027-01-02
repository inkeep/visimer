import { test, expect } from '@playwright/test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { basename } from 'node:path'

const origin = 'http://architecture-insert.test'
const scripts = new Map<string, Buffer>()
const evidence = process.env.VISIMER_EVIDENCE
test.use({ video: evidence ? { mode: 'on', size: { width: 1280, height: 1000 } } : 'off' })
test.beforeAll(async ({}, info) => {
  if (info.project.metadata.pele) return
  const alias = { mermaid: createRequire(info.project.metadata.manifest).resolve('mermaid') }
  const bundle = await build({ entryPoints: ['tests/browser/canvas.ts'], bundle: true, splitting: true, format: 'esm', outdir: 'dist', write: false, alias, loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' } })
  for (const file of bundle.outputFiles) scripts.set(origin + '/' + basename(file.path), Buffer.from(file.contents))
})

test('adds a service beside a group member and keeps its parent', async ({ page }, info) => {
  test.skip(!!info.project.metadata.pele)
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
  const code = 'architecture-beta\n  group api(cloud)[API]\n  service db(database)[Database] in api\n'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.evaluate(() => { const pre = document.querySelector('pre')!; pre.textContent = window.canvas.editor.code; window.canvas.editor.on('change', e => { pre.textContent = e.code }) })
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok)
  if (evidence) await page.waitForTimeout(1000)
  await page.locator('[data-mw-entity="item:2"]').first().click()
  if (process.env.VISIMER_BASE) {
    expect(await page.getByTitle('Add service beside').count()).toBe(0)
    if (evidence) await page.screenshot({ path: `${evidence}/architecture-${info.project.name}-base.png` })
    return
  }
  if (evidence) await page.waitForTimeout(1000)
  await page.getByTitle('Add service beside').click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('service newService(server)[New service] in api')
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Cache', { delay: evidence ? 180 : 0 })
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('service newService(server)[Cache] in api')
  if (evidence) { await page.waitForTimeout(1000); await page.screenshot({ path: `${evidence}/architecture-${info.project.name}-after.png` }) }
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
  if (evidence) { await page.waitForTimeout(1000); const video = await page.video()?.path(); await page.close(); if (video) (await import('node:fs')).copyFileSync(video, `${evidence}/architecture-${info.project.name}.webm`) }
  else {
    await page.evaluate(() => window.canvas.view.setReadOnly(true))
    await page.getByText('Database', { exact: true }).click()
    await expect(page.getByTitle('Add service beside')).toHaveCount(0)
    expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
  }
})

test('targets the selected service when captions match', async ({ page }, info) => {
  test.skip(!!info.project.metadata.pele)
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><style>body{display:flex;gap:24px;font:16px sans-serif}main{width:700px;height:700px}pre{width:460px;white-space:pre-wrap}</style><main></main><pre></pre><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'architecture-beta\n  group api(cloud)[API]\n  service disk1(disk)[Storage] in api\n  service disk2(disk)[Storage] in api\n'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.evaluate(() => { const pre = document.querySelector('pre')!; pre.textContent = window.canvas.editor.code; window.canvas.editor.on('change', e => { pre.textContent = e.code }) })
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok)
  await page.locator('[data-mw-entity="item:2"]').first().click()
  await page.getByTitle('Add service beside').click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('service disk1(disk)[Storage] in api\n  service newService(server)[New service] in api\n  service disk2')
  if (evidence) await page.screenshot({ path: `${evidence}/architecture-duplicate-${info.project.name}.png` })
  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
})

for (const header of ['architecture-beta', 'architecture']) test(`adds a service in a selected group: ${header}`, async ({ page }, info) => {
  test.skip(!!info.project.metadata.pele)
  test.skip(header === 'architecture' && !info.project.name.startsWith('13.'), 'Bare architecture requires Mermaid 13')
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = `${header}\n  group api(cloud)[API]\n  service db(database)[Database] in api\n`
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok)
  await expect(page.locator('[data-mw-entity="item:1"]').first()).toBeVisible({ timeout: 5000 })
  await page.getByText('API', { exact: true }).click()
  await page.getByTitle('Add service in group').click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('group api(cloud)[API]\n  service newService(server)[New service] in api')
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
})

test('refuses an insertion pressed while its group changes during redraw', async ({ page }, info) => {
  test.skip(!!info.project.metadata.pele)
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'architecture-beta\n  group api(cloud)[API]\n  service db(database)[Database] in api\n'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok)
  await page.getByText('Database', { exact: true }).click()
  const action = page.getByTitle('Add service beside')
  await expect(action).toBeVisible()
  await page.evaluate(() => {
    window.canvas.pauseRendering()
    window.canvas.editor.setCode(window.canvas.editor.code.replace('group api', 'group other').replace(' in api', ' in other'), 'external')
    void window.canvas.view.render()
  })
  await expect.poll(() => page.evaluate(() => window.canvas.renderHeld())).toBe(true)
  await expect(action).not.toBeVisible()
  await page.evaluate(() => { while (window.canvas.renderHeld()) window.canvas.releaseRender() })
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code.replace('group api', 'group other').replace(' in api', ' in other'))
})
