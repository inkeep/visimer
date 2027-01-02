import { test, expect } from '@playwright/test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { basename } from 'node:path'

const origin = 'http://c4-requirement-insert.test'
const scripts = new Map<string, Buffer>()
const evidence = process.env.VISIMER_EVIDENCE
test.use({ video: evidence ? { mode: 'on', size: { width: 1280, height: 1000 } } : 'off' })
test.beforeAll(async ({}, info) => {
  if (info.project.metadata.pele) return
  const alias = { mermaid: createRequire(info.project.metadata.manifest).resolve('mermaid') }
  const bundle = await build({ entryPoints: ['tests/browser/canvas.ts'], bundle: true, splitting: true, format: 'esm', outdir: 'dist', write: false, alias, loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' } })
  for (const file of bundle.outputFiles) scripts.set(origin + '/' + basename(file.path), Buffer.from(file.contents))
})

for (const scenario of [
  { name: 'C4', code: 'C4Context\n Person(u, "User")\n System(s, "Shop")\n Rel(u, s, "Uses")\n', select: 'User', action: 'Add system', added: 'System(newSystem, "New System")', nameAfter: 'System(newSystem, "Portal")' },
  { name: 'requirement', code: 'requirementDiagram\n requirement req {\n  id: 1\n  text: hello\n  risk: high\n  verifymethod: test\n }\n element sys {\n  type: simulation\n }\n sys - satisfies -> req\n', select: 'req', action: 'Add element', added: 'element new_element {', nameAfter: 'element "portal" {' },
]) test(`${scenario.name} adds after the selected item`, async ({ page }, info) => {
  test.skip(!!info.project.metadata.pele)
  if (evidence) await page.addInitScript(() => window.addEventListener('DOMContentLoaded', () => {
    const cursor = document.createElement('div')
    cursor.style.cssText = 'position:fixed;width:12px;height:12px;border:2px solid black;border-radius:50%;background:white;pointer-events:none;z-index:9999;transform:translate(-50%,-50%)'
    document.body.append(cursor)
    window.addEventListener('mousemove', event => { cursor.style.left = event.clientX + 'px'; cursor.style.top = event.clientY + 'px' })
  }))
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><style>body{display:flex;gap:24px;font:16px sans-serif}main{width:700px;height:700px}main .mw-svg-host>svg{width:100%;height:auto;max-height:620px}pre{width:460px;white-space:pre-wrap}</style><main></main><pre></pre><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), scenario.code)
  await page.evaluate(() => { const pre = document.querySelector('pre')!; pre.textContent = window.canvas.editor.code; window.canvas.editor.on('change', e => { pre.textContent = e.code }) })
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok)
  if (evidence) await page.waitForTimeout(1000)
  await page.locator('[data-mw-entity]').filter({ hasText: scenario.select }).first().click()
  if (process.env.VISIMER_BASE) {
    expect(await page.getByTitle(scenario.action, { exact: true }).count()).toBe(0)
    if (evidence) await page.screenshot({ path: `${evidence}/${scenario.name}-${info.project.name}-base.png` })
    return
  }
  if (evidence) await page.waitForTimeout(1000)
  const choiceNames = scenario.name === 'C4' ? ['Add person', 'Add system'] : ['Add requirement', 'Add element']
  for (const name of choiceNames) await expect(page.getByTitle(name, { exact: true })).toBeVisible()
  if (evidence) await page.screenshot({ path: `${evidence}/${scenario.name}-${info.project.name}-choices.png` })
  await page.getByTitle(scenario.action, { exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain(scenario.added)
  if (scenario.name === 'requirement') {
    expect(await page.evaluate(() => window.canvas.editor.code)).toContain(' }\n element new_element {\n   type: document\n }\n element sys {')
  }
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type(scenario.name === 'C4' ? 'Portal' : 'portal', { delay: evidence ? 180 : 0 })
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain(scenario.nameAfter)
  if (evidence) { await page.waitForTimeout(1000); await page.screenshot({ path: `${evidence}/${scenario.name}-${info.project.name}-after.png` }) }
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(scenario.code)
  if (evidence) { await page.waitForTimeout(1000); const video = await page.video()?.path(); await page.close(); if (video) (await import('node:fs')).copyFileSync(video, `${evidence}/${scenario.name}-${info.project.name}.webm`) }
  else {
    await page.evaluate(() => window.canvas.view.setReadOnly(true))
    await page.getByText(scenario.select, { exact: true }).first().click()
    await expect(page.getByTitle(scenario.action, { exact: true })).toHaveCount(0)
    expect(await page.evaluate(() => window.canvas.editor.code)).toBe(scenario.code)
  }
})

test('adds a requirement with valid defaults outside the selected element', async ({ page }, info) => {
  test.skip(!!info.project.metadata.pele)
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'requirementDiagram\n element sys {\n  type: simulation\n }\n'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok)
  await page.locator('[data-mw-entity="item:1"]').first().click()
  await page.getByTitle('Add requirement', { exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('requirement newRequirement {\n   id: 1\n   text: New requirement\n   risk: low\n   verifymethod: test\n }')
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
})

test('adds a person inside a classic C4 boundary', async ({ page }, info) => {
  test.skip(!!info.project.metadata.pele)
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'C4Context\n Enterprise_Boundary(bank, "Bank") {\n  System(app, "App")\n }\n'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok)
  await page.getByText('Bank', { exact: true }).first().click()
  await page.getByTitle('Add person', { exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('  Person(newPerson, "New Person")\n }')
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
})

test('adds after renaming a connected requirement element', async ({ page }, info) => {
  test.skip(!!info.project.metadata.pele)
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'requirementDiagram\n requirement req {\n  id: 1\n  text: hello\n  risk: low\n  verifymethod: test\n }\n element sys {\n  type: simulation\n }\n sys - satisfies -> req\n'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok)
  await page.getByText('sys', { exact: true }).first().dblclick()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('portal')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('"portal" - satisfies -> req')
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok && window.canvas.renders.at(-1)?.code?.includes('"portal"'))
  await page.evaluate(() => window.canvas.settlePresses())
  await page.getByText('portal', { exact: true }).first().click()
  await page.getByTitle('Add element', { exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('element new_element {')
})

test('keeps a C4 label draft when only its description changes', async ({ page }, info) => {
  test.skip(!!info.project.metadata.pele)
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'C4Context\nPerson(u, "User", "Old")\n'
  await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok)
  await page.getByText('User', { exact: true }).first().dblclick()
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Customer')
  await page.evaluate(code => window.canvas.editor.setCode(code.replace('Old', 'New'), 'external'), code)
  await expect(input).toBeFocused()
  await expect(input).toHaveText('Customer')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe('C4Context\nPerson(u, "Customer", "New")\n')
})
