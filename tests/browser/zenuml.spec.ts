import { test, expect } from '@playwright/test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { basename } from 'node:path'

const origin = 'http://zenuml-probe.test'
const scripts = new Map<string, Buffer>()
const evidence = process.env.VISIMER_EVIDENCE
test.use({ video: evidence ? { mode: 'on', size: { width: 1280, height: 1000 } } : 'off' })
test.beforeAll(async ({}, info) => {
  if (!/^1[123]\./.test(info.project.name)) return
  const alias = { mermaid: createRequire(info.project.metadata.manifest).resolve('mermaid') }
  const bundle = await build({ entryPoints: ['tests/browser/canvas.ts'], bundle: true, splitting: true, format: 'esm', outdir: 'dist', write: false, alias, loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' } })
  for (const file of bundle.outputFiles) scripts.set(origin + '/' + basename(file.path), Buffer.from(file.contents))
})
test('edit flat ZenUML participants and messages', async ({ page }, info) => {
  test.skip(!/^1[123]\./.test(info.project.name), 'requires Mermaid plugin or native ZenUML')
  if (evidence) await page.addInitScript(() => {
    window.addEventListener('DOMContentLoaded', () => {
      const cursor = document.createElement('div')
      cursor.style.cssText = 'position:fixed;width:12px;height:12px;border:2px solid black;border-radius:50%;background:white;pointer-events:none;z-index:9999;transform:translate(-50%,-50%)'
      document.body.append(cursor)
      window.addEventListener('mousemove', event => { cursor.style.left = event.clientX + 'px'; cursor.style.top = event.clientY + 'px' })
    })
  })
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><style>body{display:flex;gap:24px;font:16px sans-serif}main{width:700px;height:700px}main .mw-svg-host>svg{max-height:650px}pre{width:460px;white-space:pre-wrap;font:16px/1.6 monospace}</style><main></main><pre></pre><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'zenuml\n  @Actor Alice as "Buyer"\n  Bob\n  Alice->Bob: Hello\n  Bob->Alice: Reply\n'
  await page.evaluate(args => window.mount(args), { code, plugin: /^1[12]\./.test(info.project.name), usePele: false })
  await page.evaluate(() => {
    const pre = document.querySelector('pre')!
    pre.textContent = window.canvas.editor.code
    window.canvas.editor.on('change', event => { pre.textContent = event.code })
    window.canvas.editor.on('external', source => { pre.textContent = source })
  })
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  expect((await page.evaluate(() => window.canvas.renders[0])).ok).toBe(true)
  if (evidence) { await page.waitForTimeout(1000); await page.screenshot({ path: `${evidence}/${info.project.name}-before.png` }) }
  await expect(page.locator('[data-mw-entity="item:1"]')).toBeVisible()
  await page.locator('[data-mw-entity="item:1"]').dblclick()
  if (evidence) await page.waitForTimeout(600)
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Customer', { delay: evidence ? 120 : 0 })
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code.replace('Buyer', 'Customer'))
  if (evidence) await page.waitForTimeout(900)
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.ok && window.canvas.renders.at(-1)?.code === code, code)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.locator('[data-mw-entity="item:3"]').click()
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['item:3'])
  expect(await page.evaluate(() => window.canvas.editor.selectionSpans())).toEqual([{ start: code.indexOf('Alice->Bob'), end: code.indexOf('\n  Bob->Alice') }])
  if (evidence) await page.waitForTimeout(700)
  await page.getByTitle('Add message after').click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code.replace('  Bob->Alice', '  Alice->Bob: New message\n  Bob->Alice'))
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.code?.includes('New message'))
  await expect(page.locator('[contenteditable="true"]')).toBeVisible()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Purchase', { delay: evidence ? 120 : 0 })
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('Alice->Bob: Purchase')
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok && window.canvas.renders.at(-1)?.code?.includes('Purchase'))
  const collisions = await page.evaluate(() => {
    const bar = document.querySelector('.mw-popover')!.getBoundingClientRect()
    return [...document.querySelectorAll('.zenuml-seq-num,.seq-number,.zenuml-message-label,.message-label,.zenuml-arrowhead,.arrow-head')].filter(el => {
      const rect = el.getBoundingClientRect()
      return bar.left < rect.right && bar.right > rect.left && bar.top < rect.bottom && bar.bottom > rect.top
    }).map(el => el.textContent)
  })
  expect(collisions).toEqual([])
  if (evidence) { await page.waitForTimeout(1000); await page.screenshot({ path: `${evidence}/${info.project.name}-after.png` }) }
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('Alice->Bob: New message')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.ok && window.canvas.renders.at(-1)?.code === code, code)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.locator('[data-mw-entity="item:2"]').click()
  if (evidence) await page.waitForTimeout(700)
  await page.getByTitle('Add participant after').click()
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code.replace('  Alice->Bob', '  NewParticipant\n  Alice->Bob'))
  await expect(page.locator('[contenteditable="true"]')).toBeVisible()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Seller', { delay: evidence ? 120 : 0 })
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('NewParticipant as "Seller"')
  if (evidence) await page.waitForTimeout(900)
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('  NewParticipant\n')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
  if (evidence) await page.waitForTimeout(1000)
  await page.evaluate(() => window.canvas.view.setReadOnly(true))
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.ok && window.canvas.renders.at(-1)?.code === code, code)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.locator('[data-mw-entity="item:3"]').dblclick()
  expect(await page.locator('[contenteditable="true"]').count()).toBe(0)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
  const nested = 'zenuml\nAlice\nBob\nAlice.call() {\n  Bob->Alice: Nested\n}\n'
  await page.evaluate(source => { window.canvas.view.setReadOnly(false); window.canvas.editor.setCode(source, 'external') }, nested)
  await page.waitForFunction(source => window.canvas.renders.at(-1)?.ok && window.canvas.renders.at(-1)?.code === source, nested)
  expect(await page.locator('[data-mw-entity]').count()).toBe(0)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(nested)
  const duplicate = 'zenuml\nAlice\nBob\nAlice->Bob: Hi\nBob->Alice: Hi\n'
  await page.evaluate(source => window.canvas.editor.setCode(source, 'external'), duplicate)
  await page.waitForFunction(source => window.canvas.renders.at(-1)?.ok && window.canvas.renders.at(-1)?.code === source, duplicate)
  expect(await page.locator('[data-mw-entity]').count()).toBe(0)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(duplicate)
  await page.evaluate(source => window.canvas.editor.setCode(source, 'external'), code)
  await page.waitForFunction(source => window.canvas.renders.at(-1)?.ok && window.canvas.renders.at(-1)?.code === source, code)
  if (evidence) await page.waitForTimeout(1000)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.locator('[data-mw-entity]').filter({ hasText: 'Buyer' }).click()
  await page.keyboard.press('Enter')
  await expect(page.locator('[contenteditable="true"]')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('[contenteditable="true"]')).toHaveCount(0)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.locator('[data-mw-entity]').filter({ hasText: 'Buyer' }).dblclick()
  await expect(page.locator('[contenteditable="true"]')).toBeVisible()
  const changed = code.replaceAll('Alice', 'Carol')
  await page.evaluate(source => window.canvas.editor.setCode(source, 'external'), changed)
  await expect(page.locator('[contenteditable="true"]')).toHaveCount(0)
  await page.keyboard.type('Wrong target')
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(changed)
  await page.evaluate(source => window.canvas.editor.setCode(source, 'external'), code)
  await page.waitForFunction(source => window.canvas.renders.at(-1)?.ok && window.canvas.renders.at(-1)?.code === source, code)
  if (evidence) {
    await page.waitForTimeout(1000)
    const video = await page.video()?.path()
    await page.close()
    if (video) (await import('node:fs')).copyFileSync(video, `${evidence}/${info.project.name}.webm`)
  }
})

test('edits ordinary punctuation and Unicode message captions', async ({ page }, info) => {
  test.skip(!/^1[123]\./.test(info.project.name), 'requires Mermaid plugin or native ZenUML')
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const source = (label: string) => `zenuml\nAlice\nBob\nAlice->Bob:\t${label}\n`
  const labels = ['Hello Bob, how are you?', "What's up", 'Get order (id)', 'état 你好', 'GET /orders', 'a: b', 'x = 1; y', 'say "hi"']
  await page.evaluate(args => window.mount(args), { code: source(labels[0]), plugin: /^1[12]\./.test(info.project.name), usePele: false })
  for (const label of labels) {
    const code = source(label)
    if (label !== labels[0]) await page.evaluate(value => window.canvas.editor.setCode(value, 'external'), code)
    await page.waitForFunction(value => window.canvas.renders.at(-1)?.ok && window.canvas.renders.at(-1)?.code === value, code)
    await page.evaluate(() => window.canvas.settlePresses())
    const caption = page.locator('[data-mw-entity]').filter({ hasText: label })
    await expect(caption).toHaveCount(1)
    await caption.dblclick()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.insertText(`${label}!`)
    await page.keyboard.press('Enter')
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(source(`${label}!`))
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
  }
})

test('binds self messages and preserves ordinary comments and alias spacing', async ({ page }, info) => {
  test.skip(!/^1[123]\./.test(info.project.name), 'requires Mermaid plugin or native ZenUML')
  if (evidence) await page.addInitScript(() => {
    window.addEventListener('DOMContentLoaded', () => {
      const cursor = document.createElement('div')
      cursor.style.cssText = 'position:fixed;width:12px;height:12px;border:2px solid black;border-radius:50%;background:white;pointer-events:none;z-index:9999;transform:translate(-50%,-50%)'
      document.body.append(cursor)
      window.addEventListener('mousemove', event => { cursor.style.left = event.clientX + 'px'; cursor.style.top = event.clientY + 'px' })
    })
  })
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><style>body{display:flex;gap:24px;font:16px sans-serif}main{width:700px;height:700px}main .mw-svg-host>svg{max-height:650px}pre{width:460px;white-space:pre-wrap;font:16px/1.6 monospace}</style><main></main><pre></pre><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'zenuml\n%% retained comment\nAlice as " Buyer "\nBob\nAlice->Alice: Prepare\nAlice->Bob: Send\n'
  await page.evaluate(args => window.mount(args), { code, plugin: /^1[12]\./.test(info.project.name), usePele: false })
  await page.evaluate(() => {
    const pre = document.querySelector('pre')!
    pre.textContent = window.canvas.editor.code
    window.canvas.editor.on('change', event => { pre.textContent = event.code })
  })
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  expect(await page.evaluate(() => window.canvas.renders[0])).toEqual({ code, ok: true })
  await expect(page.locator('[data-mw-entity]').filter({ hasText: 'Prepare' })).toHaveCount(1)
  await expect(page.locator('[data-mw-entity]').filter({ hasText: 'Send' })).toHaveCount(1)
  if (evidence) { await page.waitForTimeout(1000); await page.screenshot({ path: `${evidence}/${info.project.name}-self-before.png` }) }
  await page.locator('[data-mw-entity]').filter({ hasText: 'Prepare' }).dblclick()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Ready', { delay: evidence ? 200 : 0 })
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code.replace('Prepare', 'Ready'))
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok && window.canvas.renders.at(-1)?.code?.includes('Ready'))
  if (evidence) { await page.waitForTimeout(1000); await page.screenshot({ path: `${evidence}/${info.project.name}-self-after.png` }) }
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
  await page.waitForFunction(source => window.canvas.renders.at(-1)?.ok && window.canvas.renders.at(-1)?.code === source, code)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.locator('[data-mw-entity]').filter({ hasText: 'Prepare' }).click()
  if (evidence) await page.waitForTimeout(600)
  await page.getByTitle('Add message after').click()
  await expect(page.locator('[contenteditable="true"]')).toBeVisible()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Again', { delay: evidence ? 200 : 0 })
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code.replace('Alice->Bob: Send', 'Alice->Alice: Again\nAlice->Bob: Send'))
  if (evidence) await page.waitForTimeout(1000)
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('Alice->Alice: New message')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
  if (evidence) {
    await page.waitForFunction(source => window.canvas.renders.at(-1)?.ok && window.canvas.renders.at(-1)?.code === source, code)
    await page.waitForTimeout(1000)
    const video = await page.video()?.path()
    await page.close()
    if (video) (await import('node:fs')).copyFileSync(video, `${evidence}/${info.project.name}-self.webm`)
  }
})

for (const [changeOrigin, timing] of [['external', 'before'], ['external', 'after'], ['api', 'before'], ['code', 'before']] as const) test(`keeps formatting-only drafts and refuses ${changeOrigin} queued retargets when typing ${timing}`, async ({ page }, info) => {
  test.skip(!/^1[123]\./.test(info.project.name), 'requires Mermaid plugin or native ZenUML')
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'zenuml\nAlice\nBob\nAlice->Bob: Hello\n'
  await page.evaluate(args => window.mount(args), { code, plugin: /^1[12]\./.test(info.project.name), usePele: false })
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok)
  await page.locator('[data-mw-entity]').filter({ hasText: 'Hello' }).dblclick()
  const inline = page.locator('main [contenteditable=true]')
  await expect(inline).toBeFocused()
  await page.keyboard.press('End')
  await page.keyboard.type(' world')
  const formatted = code.replace('Alice->Bob: Hello', 'Alice -> Bob:  Hello')
  await page.evaluate(value => window.canvas.editor.setCode(value, 'external'), formatted)
  await expect(inline).toBeFocused()
  await expect(inline).toHaveText('Hello world')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(formatted.replace('Hello', 'Hello world'))
  await page.evaluate(async value => {
    window.canvas.editor.setCode(value, 'external')
    await window.canvas.view.render()
    await window.canvas.settlePresses()
  }, code)
  await page.locator('[data-mw-entity]').filter({ hasText: 'Hello' }).click()
  await page.evaluate(() => {
    window.canvas.pauseRendering()
    window.canvas.editor.setCode(window.canvas.editor.code + '// pending redraw\n', 'external')
    void window.canvas.view.render()
  })
  await expect.poll(() => page.evaluate(() => window.canvas.renderHeld())).toBe(true)
  await page.keyboard.press('Enter')
  await expect(page.locator('main textarea')).toBeFocused()
  if (timing === 'before') await page.keyboard.type(' wrong')
  const changed = code.replace('Alice->Bob', 'Bob->Alice') + '// pending redraw\n'
  await page.evaluate(({ value, origin }) => window.canvas.editor.setCode(value, origin), { value: changed, origin: changeOrigin })
  if (timing === 'after') {
    await expect(page.locator('main textarea')).toHaveCount(0)
    await page.keyboard.type(' wrong')
  }
  await page.evaluate(() => { while (window.canvas.renderHeld()) window.canvas.releaseRender() })
  await page.waitForFunction(value => window.canvas.renders.at(-1)?.ok && window.canvas.renders.at(-1)?.code === value, changed)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(changed)
  await expect(page.locator('main [contenteditable=true], main textarea')).toHaveCount(0)
})

test('keeps a queued draft through a multi-line formatting-only update', async ({ page }, info) => {
  test.skip(!/^1[123]\./.test(info.project.name), 'requires Mermaid plugin or native ZenUML')
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'zenuml\nAlice as "Buyer"\nBob\nAlice->Bob: Hello\nBob->Alice: Reply\n'
  await page.evaluate(args => window.mount(args), { code, plugin: /^1[12]\./.test(info.project.name), usePele: false })
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok)
  await page.locator('[data-mw-entity]').filter({ hasText: 'Hello' }).click()
  await page.evaluate(() => {
    window.canvas.pauseRendering()
    window.canvas.editor.setCode(window.canvas.editor.code + '// pending redraw\n', 'external')
    void window.canvas.view.render()
  })
  await expect.poll(() => page.evaluate(() => window.canvas.renderHeld())).toBe(true)
  await page.keyboard.press('Enter')
  await expect(page.locator('main textarea')).toBeFocused()
  await page.keyboard.type('Draft')
  const formatted = code.replace('Alice as "Buyer"', 'Alice  as " Buyer "').replace('Alice->Bob: Hello', 'Alice -> Bob:\tHello').replace('Bob->Alice: Reply', 'Bob -> Alice:  Reply') + '// pending redraw\n'
  await page.evaluate(value => window.canvas.editor.setCode(value, 'external'), formatted)
  await expect(page.locator('main textarea')).toBeFocused()
  await page.keyboard.press('Enter')
  await page.evaluate(() => { while (window.canvas.renderHeld()) window.canvas.releaseRender() })
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(formatted.replace('Hello', 'Draft'))
})

test('keeps an open participant draft through alias formatting', async ({ page }, info) => {
  test.skip(!/^1[123]\./.test(info.project.name), 'requires Mermaid plugin or native ZenUML')
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main></main><script type="module" src="/canvas.js"></script>' })
    const body = scripts.get(url)
    return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  const code = 'zenuml\nAlice as "Buyer"\nBob\nAlice->Bob: Hello\n'
  await page.evaluate(args => window.mount(args), { code, plugin: /^1[12]\./.test(info.project.name), usePele: false })
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.ok)
  await page.locator('[data-mw-entity]').filter({ hasText: 'Buyer' }).dblclick()
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Customer')
  const formatted = code.replace('Alice as "Buyer"', 'Alice  as " Buyer "')
  await page.evaluate(value => window.canvas.editor.setCode(value, 'external'), formatted)
  await expect(input).toBeFocused()
  await expect(input).toHaveText('Customer')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(formatted.replace('Buyer', 'Customer'))
})
