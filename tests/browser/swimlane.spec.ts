import { expect, test } from '@playwright/test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { basename, resolve } from 'node:path'

const scripts = new Map<string, Uint8Array>()
const origin = 'http://visimer.test'

function supports(project: { name: string; metadata: Record<string, unknown> }, header: string) {
  if (project.metadata.pele) return false
  const [major, minor] = project.name.split('.').map(Number)
  return major === 13 || ((major === 12 || major === 11 && minor >= 16) && header === 'swimlane-beta')
}

test.beforeAll(async ({}, { project }) => {
  if (!supports(project, 'swimlane-beta')) return
  const result = await build({
    stdin: { contents: "import './canvas'", resolveDir: resolve('tests/browser') },
    bundle: true, splitting: true, format: 'esm', outdir: 'dist', entryNames: 'canvas', write: false,
    alias: { mermaid: createRequire(project.metadata.manifest).resolve('mermaid') },
    loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' },
  })
  for (const file of result.outputFiles) scripts.set(origin + '/' + basename(file.path), file.contents)
})

for (const header of ['swimlane-beta', 'swimlane']) {
  for (const editorMode of ['slim', 'all'] as const) {
    test(`selected ${editorMode} editor inserts a swimlane step: ${header}`, async ({ page }, { project }) => {
      test.skip(!supports(project, header))
      await page.route('**/*', route => {
        if (route.request().url() === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<main style="width:850px;height:900px"></main><script type="module" src="/canvas.js"></script>' })
        const body = scripts.get(route.request().url())
        return body ? route.fulfill({ contentType: 'text/javascript', body: Buffer.from(body) }) : route.abort()
      })
      await page.goto(origin)
      await page.waitForFunction(() => typeof window.mount === 'function')
      const code = `${header} LR\n  subgraph support [Support]\n    triage[Triage]\n  end`
      await page.evaluate(({ code, editorMode }) => window.mount({ code, plugin: false, usePele: false, editorMode }), { code, editorMode })
      await page.waitForFunction(() => window.canvas.renders.length > 0)
      await page.evaluate(() => window.canvas.settlePresses())
      await page.getByText('Support', { exact: true }).click()
      await page.getByTitle('Add step in lane').click()
      await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code.replace('    triage[Triage]\n', '    triage[Triage]\n    step1[New step]\n'))
      await expect(page.locator('main [contenteditable=true]')).toBeFocused()
      await page.keyboard.press('Escape')
      await page.keyboard.press('ControlOrMeta+Z')
      await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
    })
  }
  test(`canvas correlation and lane controls: ${header}`, async ({ page }, { project }) => {
    test.skip(!supports(project, header))
    await page.route('**/*', route => {
      if (route.request().url() === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<style>body{display:flex;font:16px sans-serif} main .mw-svg-host > svg{max-height:650px} pre{white-space:pre-wrap;width:340px;padding:12px;background:#f3f3f3}</style><main style="width:850px;height:900px"></main><pre aria-label="Diagram source"></pre><script type="module" src="/canvas.js"></script>' })
      const body = scripts.get(route.request().url())
      return body ? route.fulfill({ contentType: 'text/javascript', body: Buffer.from(body) }) : route.abort()
    })
    await page.goto(origin)
    await page.waitForFunction(() => typeof window.mount === 'function')
    const code = `${header} LR\n  subgraph customer [Customer]\n    request[Request]\n    subgraph details [Details]\n      inspect[Inspect]\n    end\n  end\n  subgraph support [Support]\n    triage[Triage]\n  end\n  request -->|Handoff| triage`
    await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
    await page.waitForFunction(() => window.canvas.renders.length > 0)
    await page.evaluate(() => {
      const source = document.querySelector('pre')!
      source.textContent = window.canvas.editor.code
      window.canvas.editor.on('change', event => { source.textContent = event.code })
    })
    await page.evaluate(() => window.canvas.settlePresses())
    const nested = page.locator('[data-mw-entity="subgraph:details"] > rect').first()
    await expect(nested).toBeVisible()
    await nested.click({ position: { x: 2, y: 2 } })
    await expect.poll(() => page.evaluate(() => window.canvas.editor.selection)).toEqual(['subgraph:details'])
    await expect(page.getByTitle('Rename subgraph')).toBeVisible()
    await expect(page.getByTitle('Add lane with step')).toHaveCount(0)
    const edit = async (locator: ReturnType<typeof page.locator>, value: string) => {
      await page.evaluate(() => window.canvas.settlePresses())
      await locator.dblclick()
      const input = page.locator('main [contenteditable=true]')
      await expect(input).toBeFocused()
      await page.keyboard.press('ControlOrMeta+A')
      await page.keyboard.type(value)
      await page.keyboard.press('Enter')
      await page.evaluate(() => window.canvas.view.whenWritesSettle())
    }
    await edit(page.getByText('Customer', { exact: true }), 'Buyer')
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('subgraph customer [Buyer]')
    await edit(page.getByText('Handoff', { exact: true }), 'Sent')
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('-->|Sent|')
    const lane = page.locator('[data-mw-entity="subgraph:support"]').first()
    await expect(lane).toBeVisible()
    await expect(page.locator('[data-mw-entity="node:request"]').first()).toBeVisible()
    await expect(page.locator('[data-mw-entity="edge:request->triage#0"]').first()).toBeAttached()
    await page.evaluate(() => window.canvas.settlePresses())
    await lane.getByText('Support', { exact: true }).click()
    await expect.poll(() => page.evaluate(() => window.canvas.editor.selection)).toEqual(['subgraph:support'])
    await expect(page.getByTitle('Add step in lane')).toBeVisible()
    await expect(page.getByTitle('Add lane with step')).toBeVisible()
    const icons = await page.locator('.mw-popover > button').evaluateAll(buttons => buttons.filter(button => ['Add step in lane', 'Add lane with step'].includes(button.getAttribute('title') ?? '')).map(button => button.innerHTML))
    expect(icons).toHaveLength(2)
    expect(icons[0]).not.toBe(icons[1])
    await page.getByTitle('Add step in lane').click()
    let expected = code.replace('[Customer]', '[Buyer]').replace('|Handoff|', '|Sent|').replace('    triage[Triage]\n', '    triage[Triage]\n    step1[New step]\n')
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(expected)
    const input = page.locator('main [contenteditable=true]')
    await expect(input).toBeFocused()
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.type('Review request')
    await page.keyboard.press('Enter')
    expected = expected.replace('step1[New step]', 'step1[Review request]')
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(expected)
    await page.evaluate(() => window.canvas.view.whenWritesSettle())
    await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, expected)
    await page.evaluate(() => window.canvas.settlePresses())
    await page.getByText('Support', { exact: true }).click()
    await page.getByTitle('Add lane with step').click()
    await expect(input).toBeFocused()
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.type('Operations')
    await page.keyboard.press('Enter')
    expected = expected.replace('  end\n  request -->', '  end\n  subgraph lane1 [Operations]\n    step2[New step]\n  end\n  request -->')
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(expected)
    await page.evaluate(() => window.canvas.view.whenWritesSettle())
    await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, expected)
    await expect(page.getByText('Operations', { exact: true })).toBeVisible()
    await expect(page.locator('[data-mw-entity="node:step2"]').first()).toBeVisible()
    await page.evaluate(() => window.canvas.settlePresses())
    const from = (await page.locator('[data-mw-entity="node:triage"]').first().boundingBox())!
    const to = (await page.locator('[data-mw-entity="node:request"]').first().boundingBox())!
    await page.keyboard.down('Alt')
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 20 })
    await page.mouse.up()
    await page.keyboard.up('Alt')
    expected += '\n  triage --> request'
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(expected)
    await page.evaluate(() => window.canvas.view.whenWritesSettle())
    await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, expected)
    await expect(page.locator('[data-mw-entity="edge:triage->request#0"]').first()).toBeAttached()
    await expect(page.getByText('Operations', { exact: true })).toBeVisible()
    for (let i = 0; i < 7; i++) {
      await page.keyboard.press('ControlOrMeta+Z')
    }
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
    await page.evaluate(() => window.canvas.view.setReadOnly(true))
    await page.getByText('Customer', { exact: true }).dblclick()
    await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
    await expect(page.getByTitle('Add step in lane')).toHaveCount(0)
    await page.keyboard.press('Delete')
    expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
  })

  test(`lane endpoints and implicit names: ${header}`, async ({ page }, { project }) => {
    test.skip(!supports(project, header))
    await page.route('**/*', route => {
      if (route.request().url() === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<style>body{display:flex;font:16px sans-serif} main .mw-svg-host > svg{max-height:650px} pre{white-space:pre-wrap;width:340px;padding:12px;background:#f3f3f3}</style><main style="width:850px;height:900px"></main><pre aria-label="Diagram source"></pre><script type="module" src="/canvas.js"></script>' })
      const body = scripts.get(route.request().url())
      return body ? route.fulfill({ contentType: 'text/javascript', body: Buffer.from(body) }) : route.abort()
    })
    await page.goto(origin)
    await page.waitForFunction(() => typeof window.mount === 'function')
    const code = `${header} LR\n  subgraph customer [Customer]\n    A[Request]\n  end\n  subgraph shop [Shop]\n    B[Work]\n  end\n  customer -->|Handoff| shop`
    await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
    await page.waitForFunction(() => window.canvas.renders.length > 0)
    await page.evaluate(() => { const source = document.querySelector('pre')!; source.textContent = window.canvas.editor.code; window.canvas.editor.on('change', event => { source.textContent = event.code }) })
    await page.evaluate(() => window.canvas.settlePresses())
    await page.getByText('Customer', { exact: true }).click()
    await expect(page.getByTitle('Add step in lane')).toBeVisible()
    await expect(page.getByTitle('Rename lane')).toBeVisible()
    await page.getByText('Handoff', { exact: true }).dblclick()
    const input = page.locator('main [contenteditable=true]')
    await expect(input).toBeFocused()
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.type('Sent')
    await page.keyboard.press('Enter')
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('|Sent|')
    await page.evaluate(() => window.canvas.view.whenWritesSettle())
    await page.keyboard.press('Delete')
    expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code.replace('|Handoff|', '|Sent|'))
    await page.keyboard.press('ControlOrMeta+Z')
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(code)
    for (const heading of ['Customer Team', '"Customer Team"', '"Customer"']) {
      const implicit = `${header}\n  subgraph ${heading}\n    A[Work]\n  end`
      await page.evaluate(code => window.canvas.editor.setCode(code, 'external'), implicit)
      await page.waitForFunction(code => window.canvas.renders.some(render => render.ok && render.code === code), implicit)
      await page.evaluate(() => window.canvas.settlePresses())
      await page.getByText(heading.replaceAll('"', ''), { exact: true }).click()
      await expect.poll(() => page.evaluate(() => window.canvas.editor.selection)).toEqual([`subgraph:${heading}`])
      await expect(page.getByTitle('Add step in lane')).toBeVisible()
      await expect(page.getByTitle('Rename lane')).toHaveAttribute('aria-disabled', 'true')
      await page.getByText(heading.replaceAll('"', ''), { exact: true }).dblclick()
      await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
      await page.getByTitle('Add step in lane').click()
      await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('step1[New step]')
      await page.evaluate(() => window.canvas.view.whenWritesSettle())
      await expect(page.locator('main [contenteditable=true]')).toBeFocused()
      await page.keyboard.press('Escape')
      await page.keyboard.press('ControlOrMeta+Z')
      await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(implicit)
      if (heading === '"Customer"') {
        await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, implicit)
        await page.evaluate(() => window.canvas.settlePresses())
        await page.getByText('Customer', { exact: true }).click()
        await expect(page.getByTitle('Add lane with step')).not.toHaveAttribute('aria-disabled', 'true')
        await page.getByTitle('Add lane with step').click()
        const added = `${implicit}\n  subgraph lane1 [New lane]\n    step1[New step]\n  end`
        await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(added)
        await expect(page.locator('main [contenteditable=true]')).toBeFocused()
        await page.keyboard.press('Escape')
        await page.keyboard.press('ControlOrMeta+Z')
        await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(implicit)
      }
    }
  })

  test(`ambiguous generated lane IDs: ${header}`, async ({ page }, { project }) => {
    test.skip(!supports(project, header))
    await page.route('**/*', route => {
      if (route.request().url() === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<main style="width:1000px;height:900px"></main><script type="module" src="/canvas.js"></script>' })
      const body = scripts.get(route.request().url())
      return body ? route.fulfill({ contentType: 'text/javascript', body: Buffer.from(body) }) : route.abort()
    })
    await page.goto(origin)
    await page.waitForFunction(() => typeof window.mount === 'function')
    for (const id of ['subGraph0', '"subGraph0"']) {
      const code = `${header}\n  subgraph Customer Team\n    A[First]\n  end\n  subgraph ${id} [Other]\n    B[Second]\n  end`
      if (await page.evaluate(() => !!window.canvas)) await page.evaluate(code => window.canvas.editor.setCode(code, 'external'), code)
      else await page.evaluate(code => window.mount({ code, plugin: false, usePele: false }), code)
      await page.waitForFunction(code => window.canvas.renders.some(render => render.ok && render.code === code), code)
      await expect(page.locator('[data-mw-entity^="subgraph:"]')).toHaveCount(0)
      expect(await page.evaluate(lane => window.canvas.editor.preview({ type: 'swimlane.addStep', lane }), id)).toBeNull()
      expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
    }
  })
}
