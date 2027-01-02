import { expect, test as base, type Locator, type Page } from '@playwright/test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { setTimeout as gestureGap } from 'node:timers/promises'
import { basename, resolve } from 'node:path'
import type { HostKind, HostSeen } from './canvas'
import { labelCenters } from './label-centers'
import { correlations, expectedIdentity, firstOnRow } from './identity'
import { drawnLabels, REPLACED, savedElsewhere } from './drawn-labels'
import { knownClosed } from './not-editable'
import { cases, peleCoverage, rows, type Edit } from './samples'
import { MermaidWysiwygEditor, SHAPE_DELIMS, type EditorOp } from '@visimer/core'

const origin = 'http://visimer.test'
const EMPTY_LABEL = "This label can't be empty. Type some text or press Escape to cancel."
const scripts = new Map<string, Buffer>()
const expectedPageErrors = new Set<string>()

base.beforeAll(async ({}, info) => {
  const alias: Record<string, string> = {}
  if (!info.project.metadata.pele) alias.mermaid = createRequire(info.project.metadata.manifest).resolve('mermaid')
  const htmlLabels = process.env.MERMAID_HTML_LABELS_PATH
  if (htmlLabels) alias['@mermaid-js/plugin-html-labels'] = resolve(htmlLabels)
  const math = process.env.MERMAID_MATH_PATH
  const icons = process.env.MERMAID_ICONS_PATH
  if (math) alias['@mermaid-js/plugin-math'] = resolve(math)
  if (icons) alias['@mermaid-js/plugin-icons'] = resolve(icons)
  const extensions = [htmlLabels && 'htmlLabels', math && 'math', icons && 'icons'].filter(Boolean)
  const { outputFiles } = await build({
    stdin: {
      contents: extensions.length
        ? `import mermaid from 'mermaid'
           ${htmlLabels ? "import {htmlLabels} from '@mermaid-js/plugin-html-labels'" : ''}
           ${math ? "import {math} from '@mermaid-js/plugin-math'" : ''}
           ${icons ? "import {icons} from '@mermaid-js/plugin-icons'" : ''}
           await mermaid.registerPlugins([${extensions.join(',')}])
           ${icons ? `mermaid.registerIconPacks(['fa', 'fab', 'fas', 'fad', 'fak', 'fal', 'far'].map(name => ({
             name, loader: async () => ({prefix: name, icons: {
               car: {body: '<path d="M0 0h10v10z"/>'}, bell: {body: '<circle cx="8" cy="8" r="4"/>'}
             }})
           })))` : ''}
           await import('./canvas')`
        : "import './canvas'",
      resolveDir: resolve('tests/browser'),
    },
    entryNames: 'canvas',
    bundle: true,
    splitting: true,
    format: 'esm',
    outdir: 'dist',
    write: false,
    alias,
    loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' },
  })
  for (const file of outputFiles) scripts.set(origin + '/' + basename(file.path), Buffer.from(file.contents))
})

const test = base.extend({
  page: async ({ page, browserName }, use) => {
    const errors: string[] = []
    let firefoxC4 = false
    page.on('console', (msg) => {
      if (['warning', 'error'].includes(msg.type())) errors.push(msg.text())
    })
    page.on('pageerror', (err) => errors.push(err.message))
    await page.context().route('**/*', (route) => {
      const url = route.request().url()
      if (url === origin + '/')
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><style>main .mw-svg-host > svg{max-height:850px}</style><main style="width:1000px;height:900px"></main><script type="module" src="/canvas.js"></script>',
        })
      if (browserName === 'firefox' && /\/c4Diagram-[\w-]+\.js$/.test(url)) firefoxC4 = true
      const body = scripts.get(url)
      if (body) return route.fulfill({ contentType: 'text/javascript', body })
      errors.push('Blocked ' + url)
      return route.abort()
    })
    await page.context().routeWebSocket('**/*', (socket) => {
      errors.push('Blocked ' + socket.url())
      return socket.close()
    })
    await page.goto(origin)
    await page.waitForFunction(() => typeof window.mount === 'function')
    if (process.env.SMOKE_PLANT_CONSOLE) await page.evaluate(() => console.error('PLANTED console error'))
    await use(page)
    const { annotations } = base.info()
    if (!annotations.some(({ type }) => type === 'canvas-render') &&
      await page.evaluate(() => !!(window.canvas?.renders.length || window.react || window.tiptap))) annotations.push({ type: 'canvas-render' })
    const expected = [...expectedPageErrors]
    expectedPageErrors.clear()
    for (const message of expected) await expect.poll(() => errors.some(error => error.includes(message)), 'expected page error: ' + message).toBe(true)
    await page.close()
    await page.context().unrouteAll({ behavior: 'wait' })
    errors.splice(0, errors.length, ...errors.filter(error => !expected.some(message => error.includes(message))))
    if (firefoxC4) {
      expect(errors).toEqual([expect.stringMatching(/^\[JavaScript Warning: "Fingerprinting Protection is altering screen\.availWidth and screen\.availHeight\. These values may not match your actual screen dimensions\. This protection helps prevent websites building a fingerprint that can be used to track users\. Learn more: https:\/\/support\.mozilla\.org\/kb\/firefox-protection-against-fingerprinting" \{file: "http:\/\/visimer\.test\/c4Diagram-[\w-]+\.js" line: \d+\}\]$/)])
    } else expect(errors).toEqual([])
  },
})

async function point(page: Page, label: string) {
  return page.evaluate(text => {
    const svg = document.querySelector('main .mw-svg-host > svg')!
    const el = [...svg.querySelectorAll('text, p, span, tspan, div.label, div.html-label')].find(
      (node) => node.textContent?.trim().startsWith(text) && node.getBoundingClientRect().width > 0,
    )
    if (!el) throw new Error('No rendered label: ' + text)
    const rect = el.getBoundingClientRect()
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  }, label)
}

async function settleChecks(page: Page) {
  await page.evaluate(async () => {
    let settled = false
    void window.canvas.view.whenWritesSettle().then(() => { settled = true })
    while (!settled) {
      if (window.canvas.renderHeld()) window.canvas.releaseRender(true)
      await new Promise(resolve => requestAnimationFrame(resolve))
    }
  })
}

async function settledCode(page: Page) {
  return page.evaluate(async () => {
    await window.canvas.view.whenWritesSettle()
    return window.canvas.editor.code
  })
}

async function settledChanges(page: Page) {
  return page.evaluate(async () => {
    await window.canvas.view.whenWritesSettle()
    return window.canvas.changes
  })
}

async function stopClock(page: Page) {
  await page.clock.install({ time: 0 })
  await page.clock.pauseAt(60_000)
}

async function recordNotices(page: Page) {
  await page.evaluate(() => {
    const seen: string[] = []
    Object.assign(window, { seenNotices: seen })
    new MutationObserver(() => {
      for (const status of document.querySelectorAll('main [role=status]')) if (status.textContent && seen.at(-1) !== status.textContent) seen.push(status.textContent)
    }).observe(document.querySelector('main')!, { subtree: true, childList: true, characterData: true })
  })
  return () => page.evaluate(() => (window as unknown as { seenNotices: string[] }).seenNotices.join('\n'))
}

async function drawnAfter(page: Page, code: string) {
  const render = await page.waitForFunction(code => window.canvas.renders.slice(1).find(render => !render.ok || render.code === code), code)
  return render.jsonValue()
}

async function checkEdit(page: Page, op: EditorOp) {
  const expected = await page.evaluate((operation) => window.canvas.expected(operation), op)
  const actual = await settledCode(page)
  expect(actual, 'source differs from engine oracle').toBe(process.env.SMOKE_PLANT_MISMATCH ? expected + 'X' : expected)
  await page.waitForFunction(
    (code) => window.canvas.renders.some((render) => render.code === code || !render.ok),
    expected,
  )
  const renders = await page.evaluate(() => window.canvas.renders)
  expect(renders.filter((render) => !render.ok)).toEqual([])
  expect(renders).toContainEqual({ code: expected, ok: true })
  expect(await page.evaluate(() => window.canvas.changes)).toEqual([expected])
}

function pathPoint(el: SVGPathElement) {
  const screen = el.getScreenCTM()
  if (!screen) throw new Error('Edge has no screen transform')
  const p = DOMPoint.fromPoint(el.getPointAtLength(el.getTotalLength() / 4)).matrixTransform(screen)
  return { x: p.x, y: p.y }
}

async function rename(page: Page, edit: Edit, ribbon?: string) {
  const { x, y } = ribbon
    ? await page.locator(ribbon).evaluate(pathPoint)
    : await point(page, edit.label)
  await page.mouse.click(x, y)
  expect.soft(await page.evaluate(() => window.canvas.editor.selection)).toEqual([edit.entity])
  expect(await page.evaluate(() => window.canvas.changes)).toEqual([])
  await page.mouse.dblclick(x, y)
  expect(await page.evaluate(() => window.canvas.changes)).toEqual([])
  const opened = await page.evaluate(
    () => document.activeElement instanceof HTMLElement && document.activeElement.isContentEditable,
  )
  expect(opened, 'double-click opened editor').toBe(true)
  if (edit.op.type === 'li.setLabel') {
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe(edit.label)
  }
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type(edit.text)
  expect(await page.evaluate(() => document.activeElement?.textContent?.replaceAll('\u00a0', ' '))).toBe(edit.text)
  await page.keyboard.press('Enter')
  await checkEdit(page, edit.op)
  await page.evaluate(() => window.canvas.settlePresses())
  const renamed = (await page.evaluate(labelCenters)).find(row => row.value === edit.text)
  if (!renamed) throw Error('Missing updated caption for ' + edit.entity)
  await page.mouse.dblclick(renamed.x, renamed.y)
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([renamed.id])
  expect(await page.evaluate(() => document.activeElement?.textContent)).toBe(edit.text)
  await page.keyboard.press('Escape')
}

async function mountDiagram(page: Page, project: string, code: string, panZoom = false) {
  await page.evaluate(args => window.mount(args), { code, plugin: false, usePele: project === 'pele', panZoom })
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  test.info().annotations.push({ type: 'canvas-render' })
  expect(await page.evaluate(() => window.canvas.renders[0])).toEqual({ code, ok: true })
}

for (const [button, option, key] of [
  ['Node shape', 'Hexagon', 'ControlOrMeta+z'],
  ['Colors', 'Fill: #ef4444', 'Delete'],
  ['Duplicate', '', 'Delete'],
  ['Delete', '', 'ControlOrMeta+z'],
]) {
  test('canvas shortcut after popover ' + button, async ({ page }, { project }) => {
    const code = 'flowchart TD\n A[Start] --> B{Check}\n B -->|yes| C[Do it]\n C --> E[Store]'
    await mountDiagram(page, project.name, code, true)
    await page.locator('[data-mw-entity="node:C"]').click()
    await page.getByTitle(button, { exact: true }).click()
    if (option) await page.getByTitle(option, { exact: true }).click()
    const after = await settledCode(page)
    expect(after).not.toBe(code)
    await page.waitForFunction(code => window.canvas.renders.some(r => r.ok && r.code === code), after)
    const selected = await page.evaluate(() => window.canvas.editor.selection)
    await page.keyboard.press(key)
    await settledCode(page)
    if (key === 'Delete') {
      expect(selected).toHaveLength(1)
      expect(await page.evaluate(id => window.canvas.editor.entityExists(id), selected[0])).toBe(false)
      await page.keyboard.press('ControlOrMeta+z')
      expect(await settledCode(page)).toBe(after)
    } else expect(await settledCode(page)).toBe(code)
    await expect(page.locator('main')).toBeFocused()
  })
}

test('a keyboard-activated toolbar action leaves Undo on the canvas', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A[Start] --> B[Done]'
  await mountDiagram(page, project.name, code)
  await page.locator('[data-mw-entity="node:A"]').click()
  await page.getByTitle('Duplicate').focus()
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).not.toBe(code)
  await page.keyboard.press('ControlOrMeta+z')
  expect(await settledCode(page)).toBe(code)
})

test('an open panel follows its entity through redraw with fresh actions', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A[Start] --> B[Done]'
  await mountDiagram(page, project.name, code, true)
  const node = page.locator('[data-mw-entity="node:A"]')
  await node.click()
  await page.getByTitle('Node shape').click()
  const panel = page.locator('.mw-popover-panel')
  await expect(panel).toBeVisible()
  await page.evaluate(() => window.canvas.editor.dispatch({ type: 'setNodeShape', id: 'A', shape: 'diamond' }))
  await checkEdit(page, { type: 'setNodeShape', id: 'A', shape: 'diamond' })
  expect(await panel.isVisible()).toBe(true)
  await expect(panel.getByTitle('Diamond')).toHaveClass(/selected/)
  const box = await node.evaluate(el => el.getBoundingClientRect().toJSON())
  const toolbar = await page.locator('.mw-popover').evaluate(el => el.getBoundingClientRect().toJSON())
  expect(toolbar.x + toolbar.width / 2).toBeCloseTo(box.x + box.width / 2, 0)
  await page.evaluate(() => window.canvas.settlePresses())
  await panel.getByTitle('Hexagon').click()
  await expect(panel).toHaveCount(0)
  await settledCode(page)
  expect(await page.evaluate(() => window.canvas.editor.result.flowchart?.nodeById.get('A')?.shape)).toBe('hexagon')
  await page.waitForFunction(() => window.canvas.renders.length === 3)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.getByTitle('Node shape').click()
  await page.locator('[data-mw-entity="node:B"]').click()
  await expect(panel).toHaveCount(0)
})

for (const pointer of ['mouse', 'touch'] as const) {
  test.describe(() => {
    test.use({ hasTouch: pointer === 'touch' })

    test(`the page and onEntityClick receive each ${pointer} click on an item`, async ({ page, browserName }, { project }) => {
      test.skip(pointer === 'touch' && browserName === 'firefox', 'Firefox has no touch input here')
      await mountDiagram(page, project.name, 'flowchart TD\n A[Start] --> B[Done]', true)
      const log = await page.evaluateHandle(() => {
        const entries: string[] = []
        window.canvas.view.setHooks({
          onEntityClick: (id, event) => entries.push(`hook ${id} ${event.type} ${event.detail} ${event.isTrusted}`),
          onEntityDoubleClick: id => {
            entries.push('double ' + id)
            return true
          },
        })
        document.body.addEventListener('click', () => entries.push('page'))
        return entries
      })
      const taken = () => log.evaluate(entries => entries.splice(0))
      const press = (x: number, y: number) => pointer === 'touch' ? page.touchscreen.tap(x, y) : page.mouse.click(x, y)
      const a = await point(page, 'Start')
      await press(a.x, a.y)
      await expect.poll(taken).toEqual(['hook node:A click 1 true', 'page'])
      expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['node:A'])
      const button = await page.getByTitle('Node shape').boundingBox()
      if (!button) throw Error('Missing shape button')
      await press(button.x + button.width / 2, button.y + button.height / 2)
      await expect(page.locator('.mw-popover-panel')).toHaveCount(1)
      expect(await taken()).toEqual([])
      const b = await point(page, 'Done')
      if (pointer === 'touch') {
        await stopClock(page)
        await press(b.x, b.y)
        await press(b.x, b.y)
        await page.clock.resume()
        await expect.poll(() => log.evaluate(entries => entries.length)).toBe(4)
        expect(await taken()).toEqual(['hook node:B click 1 true', 'page', 'double node:B', 'page'])
      } else {
        await page.mouse.dblclick(b.x, b.y)
        await expect.poll(() => log.evaluate(entries => entries.length)).toBe(5)
        expect(await taken()).toEqual(['hook node:B click 1 true', 'page', 'hook node:B click 2 true', 'page', 'double node:B'])
      }
    })
  })
}

for (const { kind, code, id, after } of [
  { kind: 'commit between others', code: 'gitGraph\n commit id: "one"\n commit id: "two"\n commit id: "three"', id: 'item:2', after: 'gitGraph\n commit id: "one"\n commit id: "three"' },
  { kind: 'commit a branch starts after', code: 'gitGraph\n commit id: "one"\n commit id: "two"\n branch dev\n commit id: "three"\n checkout main\n merge dev', id: 'item:2', after: 'gitGraph\n commit id: "one"\n branch dev\n commit id: "three"\n checkout main\n merge dev' },
  { kind: 'empty kanban column', code: 'kanban\n todo[Todo]\n  t1[Write]\n done[Done]', id: 'item:3', after: 'kanban\n todo[Todo]\n  t1[Write]' },
  { kind: 'block with a labeled edge', code: 'block-beta\n columns 3\n a["A"]\n space\n b["B"]\n a -- "goes" --> b', id: 'item:2', after: 'block-beta\n columns 3\n space\n b["B"]' },
]) {
  test(`Delete removes a ${kind} and one undo restores it`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    const box = await page.locator(`main [data-mw-entity="${id}"]:not(text):visible`).first().boundingBox()
    if (!box) throw Error('Missing ' + kind)
    await page.mouse.click(box.x + box.width / 2, box.y + (kind === 'empty kanban column' ? 12 : box.height / 2))
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([id])
    await page.keyboard.press('Delete')
    expect(await settledCode(page)).toBe(after)
    await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, after)
    await page.keyboard.press('ControlOrMeta+z')
    expect(await settledCode(page)).toBe(code)
  })
}

test('a kanban card with an assignee and ticket keeps an editable caption', async ({ page }, { project }) => {
  const code = 'kanban\n todo[Todo]\n  t1[Write it]@{ assigned: "Sam", ticket: "T-1" }\n done[Done]'
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'Write it')
  await page.mouse.dblclick(p.x, p.y)
  await expect(page.locator('main [contenteditable=true]')).toHaveText('Write it')
  await page.keyboard.type('Rewrite')
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(code.replace('Write it', 'Rewrite'))
  await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
})

for (const { kind, code, label, line, next, only = false, adds = [] } of [
  { kind: 'journey', code: 'journey\n title Day\n section Go\n  Make tea: 5: Me\n  Sit: 3: Me', label: 'Make tea', line: 'Make tea: 5: Me', next: 'Make tea: 2: Me, Bob', adds: ['Add task after'] },
  { kind: 'quadrant', code: 'quadrantChart\n title Reach\n Item A: [0.3, 0.6]\n Item B: [0.8, 0.1]', label: 'Item A', line: 'Item A: [0.3, 0.6]', next: 'Item A: [0.7, 0.2]', adds: ['Add point nearby'] },
  { kind: 'packet', code: 'packet-beta\n 0-15: "Source"\n 16-31: "Dest"', label: 'Dest', line: '16-31: "Dest"', next: '16-23: "Dest"', adds: ['Next field'] },
  { kind: 'treemap', code: 'treemap-beta\n"Root"\n    "Leaf A": 10\n    "Leaf B": 20', label: 'Leaf A', line: '"Leaf A": 10', next: '"Leaf A": 15', adds: ['Add sibling'] },
  { kind: 'radar', code: 'radar-beta\n axis m["Math"], s["Sci"], e["Eng"]\n curve a["Alice"]{85, 90, 80}', label: 'Alice', line: 'curve a["Alice"]{85, 90, 80}', next: 'curve a["Alice"]{15, 90, 80}', adds: ['Add series'] },
  { kind: 'timeline', code: 'timeline\n 2002 : LinkedIn\n 2004 : Facebook', label: 'LinkedIn', line: '2002 : LinkedIn', next: '2003 : LinkedIn', adds: ['Add event'] },
  { kind: 'sankey', code: 'sankey-beta\n\nA,B,10\nB,C,5', label: 'A', line: 'A,B,10', next: 'A,B,20', adds: ['Add flow from this node'] },
  { kind: 'kanban', code: 'kanban\n todo[Todo]\n  t1[Write]\n done[Done]', label: 'Write', line: 't1[Write]', next: 't1[Write]@{ assigned: "Kim" }', adds: ['Add card below'] },
  { kind: 'C4', code: 'C4Context\n Person(u, "User", "A person")\n System(s, "Shop", "Main")\n Rel(u, s, "Uses")', label: 'User', line: 'Person(u, "User", "A person")', next: 'Person(u, "User", "Someone")', adds: ['Add person', 'Add system'] },
  { kind: 'architecture', code: 'architecture-beta\n service db(database)[Store]\n service web(server)[Web]', label: 'Store', line: 'service db(database)[Store]', next: 'service db(disk)[Store]', adds: ['Add service beside'] },
  { kind: 'block row', code: 'block-beta\n columns 2\n a["Alpha"] b["Beta"]\n c["Gamma"]', label: 'Alpha', line: 'a["Alpha"] b["Beta"]', next: 'a["Alpha"] b["Better"]', only: true },
]) {
  test(`Edit line changes the whole source line of a ${kind} item`, async ({ page }, { project }) => {
    await page.clock.install()
    await mountDiagram(page, project.name, code, true)
    const p = await point(page, label)
    await page.mouse.click(p.x, p.y)
    const selected = await page.evaluate(() => window.canvas.editor.selection)
    expect(selected).toHaveLength(1)
    const buttons = await page.locator('.mw-popover > button').evaluateAll(els => els.map(el => el.getAttribute('title')))
    expect(buttons.slice(0, -1)).toEqual(only ? ['Edit line'] : ['Edit text', ...adds, 'Edit line'])
    await page.getByTitle('Edit line', { exact: true }).click()
    const input = page.locator('main [contenteditable=true]')
    await expect(input).toHaveText(line)
    await expect(input).toBeFocused()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.insertText(next)
    await page.clock.fastForward(500)
    expect(await settledCode(page)).toBe(code)
    await page.keyboard.press('Enter')
    expect(await settledCode(page)).toBe(code.replace(line, next))
    await expect(input).toHaveCount(0)
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(selected)
    await page.keyboard.press('ControlOrMeta+z')
    expect(await settledCode(page)).toBe(code)
    expect(await page.evaluate(() => window.canvas.editor.canUndo)).toBe(false)
  })
}

const treemapLines = 'treemap-beta\n"Root"\n    "Item 10": 10\n    "Leaf B": 20'

for (const { name, code, press, opens } of [
  { name: 'a treemap value opens its line', code: treemapLines, press: '10', opens: '"Item 10": 10' },
  { name: 'a treemap caption opens the caption', code: treemapLines, press: 'Item 10', opens: 'Item 10' },
  { name: 'one of several blocks on a line opens that line', code: 'block-beta\n a["Alpha"] b["Beta"]', press: 'Alpha', opens: 'a["Alpha"] b["Beta"]' },
]) {
  test('a double-click on ' + name, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    const p = await point(page, press)
    await page.mouse.dblclick(p.x, p.y)
    await expect(page.locator('main [contenteditable=true]')).toHaveText(opens)
  })
}

async function linePoint(page: Page, text: string, nth = 0) {
  return page.evaluate(({ text, nth }) => {
    const lines = [...document.querySelectorAll('main .mw-svg-host > svg :is(text, tspan, p, span, .html-label)')].filter(el =>
      !el.childElementCount && el.textContent?.trim() === text && el.getBoundingClientRect().width)
    if (!lines[nth]) throw Error('Missing ' + text)
    const box = lines[nth].getBoundingClientRect()
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }, { text, nth })
}

async function textPoint(page: Page, text: string) {
  return page.evaluate(text => {
    const svg = document.querySelector('main .mw-svg-host > svg')!
    const walker = document.createTreeWalker(svg, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.textContent?.trim() !== text || node.parentElement?.closest('style, title, defs')) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      const box = [...range.getClientRects()].find(rect => rect.width && rect.height)
      if (box) return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    }
    throw Error('Missing ' + text)
  }, text)
}

const c4Long = 'Rel(a, b, "Uses the<br/>second line", "HTTPS<br/>and JSON")'

for (const { name, body } of [
  { name: 'C4 label and technology', body: 'C4Context\n Person(a, "Alice")\n System(b, "Bank")\n Rel(a, b, "Uses", "HTTP")' },
  { name: 'two-line C4 label and technology', body: 'C4Context\n Person(a, "Alice")\n System(b, "Bank")\n ' + c4Long },
  { name: 'C4 label with a two-line technology', body: 'C4Context\n Person(a, "Alice")\n System(b, "Bank")\n Rel(a, b, "Uses", "HTTPS<br/>and JSON")' },
  { name: 'state with four descriptions', body: 'stateDiagram-v2\n Idle --> L\n L : one\n L : two\n L : tri<br>quad\n L : five' },
  { name: 'packet with shared rows', body: 'packet-beta\n 0-15: "Port"\n 16-47: "Data"\n 48-55: "Port"\n 56-63: "End"' },
]) {
  for (const look of ['classic', 'handDrawn']) {
    test(`every line of a ${look} ${name} stays where it was drawn`, async ({ page }, { project }) => {
      await mountDiagram(page, project.name, `---\nconfig:\n  look: ${look}\n---\n${body}`)
      const { lines, ...changes } = await page.evaluate(() => window.canvas.changedDrawing())
      expect(lines).toBeGreaterThan(3)
      expect(changes).toEqual({ moved: [], added: 0, repeatedIds: [] })
    })
  }
}

const stateRows = [
  { name: 'a quoted title and a description', code: 'stateDiagram-v2\n state "Long named" as L\n Idle --> L\n L : with detail', rows: ['Long named', 'with detail'] },
  { name: 'a description before the quoted title', code: 'stateDiagram-v2\n L : with detail\n state "Long named" as L\n Idle --> L', rows: ['with detail', 'Long named'] },
  { name: 'two descriptions', code: 'stateDiagram-v2\n Idle --> L\n L : one\n L : two', rows: ['one', 'two'] },
  { name: 'three descriptions, a link and a note', code: 'stateDiagram-v2\n L : one\n L : two\n L : five\n L --> A : go\n note right of L : aside', rows: ['one', 'two', 'five'] },
  { name: 'only a description', code: 'stateDiagram-v2\n Idle --> L\n L : only', rows: ['only'] },
  { name: 'a title and a description inside a composite', code: 'stateDiagram-v2\n state "Outer" as C {\n  state "In" as L\n  L : detail\n  L --> M\n }\n C --> X', rows: ['Outer', 'In', 'detail'] },
]

for (const { name, code, rows } of stateRows) {
  test(`a state with ${name} opens and saves only the line pressed`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    const input = page.locator('main [contenteditable=true]')
    for (const row of rows) {
      const p = await linePoint(page, row)
      await page.mouse.dblclick(p.x, p.y)
      await expect(input).toHaveText(row)
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.insertText('Changed')
      await page.keyboard.press('Enter')
      expect(await settledCode(page)).toBe(code.replace(row, 'Changed'))
      await expect(input).toHaveCount(0)
      await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, code.replace(row, 'Changed'))
      await linePoint(page, 'Changed')
      await page.keyboard.press('ControlOrMeta+z')
      expect(await settledCode(page)).toBe(code)
      await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, code)
      await page.evaluate(() => window.canvas.settlePresses())
    }
  })
}

test('a state description keeps its line when the host adds one above it', async ({ page }, { project }) => {
  const code = stateRows[0].code
  await mountDiagram(page, project.name, code, true)
  const p = await linePoint(page, 'with detail')
  await page.mouse.dblclick(p.x, p.y)
  await page.keyboard.insertText('Changed')
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.press('Enter')
  const host = await page.evaluate(() => {
    const { editor } = window.canvas
    const at = editor.code.indexOf(' Idle')
    editor.applyEdits([{ start: at, end: at, text: ' Idle --> Extra\n' }])
    return editor.code
  })
  await page.evaluate(() => window.canvas.resumeValidation())
  expect(await settledCode(page)).toBe(host.replace('with detail', 'Changed'))
})

for (const { form, node, shown, saved } of [
  { form: 'a quoted label', node: 'H@{ shape: cyl, label: "Disk" }', shown: 'Disk', saved: 'H@{ shape: cyl, label: "Tape" }' },
  { form: 'a bare label before other attributes', node: 'H@{ label: Disk two, shape: rect }', shown: 'Disk two', saved: 'H@{ label: Tape, shape: rect }' },
  { form: 'a label over a bracket label', node: 'H[Old]@{ label: "Disk" }', shown: 'Disk', saved: 'H[Old]@{ label: "Tape" }' },
  { form: 'escaped quotes', node: 'H@{ label: "a \\"b\\" c", shape: rect }', shown: 'a "b" c', saved: 'H@{ label: "Tape", shape: rect }' },
  { form: 'a block of attributes', node: 'H@{\n  shape: cyl\n  label: "Disk"\n }', shown: 'Disk', saved: 'H@{\n  shape: cyl\n  label: "Tape"\n }' },
]) {
  test(`a node with ${form} opens and saves the drawn label`, async ({ page }, { project }) => {
    const code = 'flowchart TD\n A[Alpha] --> B\n ' + node
    await mountDiagram(page, project.name, code, true)
    const p = await linePoint(page, shown)
    await page.mouse.dblclick(p.x, p.y)
    const input = page.locator('main [contenteditable=true]')
    await expect(input).toHaveText(shown)
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.insertText('Tape')
    await page.keyboard.press('Enter')
    await expect(input).toHaveCount(0)
    expect(await settledCode(page)).toBe(code.replace(node, saved))
    await page.waitForFunction(() => window.canvas.renders.at(-1)?.code?.includes('Tape'))
    await linePoint(page, 'Tape')
    await page.keyboard.press('ControlOrMeta+z')
    expect(await settledCode(page)).toBe(code)
  })
}

test('a node whose attribute label cannot be saved offers no text editor', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A[Alpha] --> B\n H@{ label: "\\x41bc" }'
  await mountDiagram(page, project.name, code, true)
  const p = await linePoint(page, 'Abc')
  await page.mouse.dblclick(p.x, p.y)
  await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
  await expect(page.getByTitle('Node shape')).toHaveCount(1)
  await expect(page.getByTitle('Edit text', { exact: true })).toHaveCount(0)
})

for (const [value, code, line] of [
  ['T-1', 'kanban\n todo[Todo]\n  t1[Write it]@{ assigned: "Sam", ticket: "T-1" }\n  t2[Plain]', 't1[Write it]@{ assigned: "Sam", ticket: "T-1" }'],
  ['Sam', 'kanban\n todo[Todo]\n  t1[Write it]@{ assigned: "Sam", ticket: "T-1" }\n  t2[Plain]', 't1[Write it]@{ assigned: "Sam", ticket: "T-1" }'],
]) {
  test(`a kanban card opens its line from ${value}`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    const p = await linePoint(page, value)
    await page.mouse.dblclick(p.x, p.y)
    const input = page.locator('main [contenteditable=true]')
    await expect(input).toHaveText(line)
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.insertText(line.replace(value, 'Kim'))
    await page.keyboard.press('Enter')
    expect(await settledCode(page)).toBe(code.replace(value, 'Kim'))
    await expect(input).toHaveCount(0)
  })
}

test('a commit that is cherry-picked later opens and saves with its references', async ({ page }, { project }) => {
  const code = 'gitGraph\n commit id: "one"\n branch dev\n commit id: "three"\n checkout main\n commit id: "four"\n cherry-pick id: "three"'
  await mountDiagram(page, project.name, code, true)
  const p = await linePoint(page, 'three')
  await page.mouse.dblclick(p.x, p.y)
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toHaveText('three')
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['item:3'])
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('picked')
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(code.replaceAll('three', 'picked'))
  await expect(input).toHaveCount(0)
})

for (const [kind, type] of [['Enterprise_Boundary', '[ENTERPRISE]'], ['System_Boundary', '[SYSTEM]']]) {
  test(`a C4 ${kind} opens its name from the name and its line from the type`, async ({ page }, { project }) => {
    const code = `C4Context\n Person(u, "User")\n ${kind}(z, "Zone") {\n  System(s, "Shop")\n }\n Rel(u, s, "Uses")`
    await mountDiagram(page, project.name, code, true)
    const input = page.locator('main [contenteditable=true]')
    for (const text of [type, 'Zone']) {
      const p = await linePoint(page, text)
      await page.mouse.dblclick(p.x, p.y)
      const shown = text === 'Zone' ? 'Zone' : `${kind}(z, "Zone") {`
      await expect(input).toHaveText(shown)
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.insertText(shown.replace('Zone', 'Area'))
      await page.keyboard.press('Enter')
      expect(await settledCode(page)).toBe(code.replace('Zone', 'Area'))
      await expect(input).toHaveCount(0)
      await page.keyboard.press('ControlOrMeta+z')
      expect(await settledCode(page)).toBe(code)
      await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, code)
      await page.evaluate(() => window.canvas.settlePresses())
    }
    const inner = await linePoint(page, 'Shop')
    await page.mouse.click(inner.x, inner.y)
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['item:3'])
  })
}

test('every radar axis name selects its row, and only the first opens as text', async ({ page }, { project }) => {
  const code = 'radar-beta\n axis m["Math"], s["Sci"], e\n axis f["Fun"], g["Gym"]\n curve a["Al"]{85, 90, 80, 60, 70}'
  await mountDiagram(page, project.name, code, true)
  const input = page.locator('main [contenteditable=true]')
  const [first, second] = code.split('\n').slice(1, 3).map(line => line.trim())
  for (const [name, id, opens] of [
    ['Math', 'item:1', 'Math'], ['Sci', 'item:1', first], ['e', 'item:1', first], ['Fun', 'item:2', 'Fun'], ['Gym', 'item:2', second],
  ]) {
    const p = await linePoint(page, name)
    await page.mouse.dblclick(p.x, p.y)
    await expect(input, name).toHaveText(opens)
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([id])
    await page.keyboard.press('Escape')
    await expect(input).toHaveCount(0)
    await page.evaluate(() => window.canvas.settlePresses())
  }
  const p = await linePoint(page, 'Sci')
  await page.mouse.dblclick(p.x, p.y)
  await expect(input).toHaveText(first)
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(code)
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.canvas.settlePresses())
  await page.mouse.dblclick(p.x, p.y)
  await expect(input).toHaveText(first)
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText(first.replace('Sci', 'Art'))
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(code.replace('Sci', 'Art'))
})

test('a radar axis name used twice belongs to no row', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, 'radar-beta\n axis m["Math"], s["Same"]\n axis f["Fun"], g["Same"]\n curve a["Al"]{85, 90, 80, 60}', true)
  const p = await linePoint(page, 'Same')
  await page.mouse.click(p.x, p.y)
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([])
})

async function drawnLines(page: Page) {
  return page.evaluate(() => {
    const parts = 'text, tspan, p, div, span'
    const lines: { text: string; x: number; y: number }[] = []
    for (const el of document.querySelectorAll(`main .mw-svg-host > svg :is(${parts})`)) {
      const text = el.textContent?.replace(/[\s\u200b]+/g, ' ').trim()
      const mixed = [...el.childNodes].some(node => node instanceof Text && node.data.trim())
      if (!text || el.closest('style, title, defs') || (!mixed && [...el.children].some(child => child.matches(parts) && child.textContent?.trim()))) continue
      const range = document.createRange()
      range.selectNodeContents(el)
      const box = el.closest('[textLength]')?.getBoundingClientRect() ?? [...range.getClientRects()].find(rect => rect.width && rect.height)
      if (!box || getComputedStyle(el).visibility === 'hidden') continue
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
      if (!lines.some(line => line.text === text && Math.hypot(line.x - x, line.y - y) < 4)) lines.push({ text, x, y })
    }
    return lines
  })
}

test('a numbered sequence message can be edited', async ({ page }, { project }) => {
  const code = 'sequenceDiagram\n autonumber\n A->>B: hello\n B->>B: selfie'
  await mountDiagram(page, project.name, code, true)
  for (const text of ['hello', 'selfie']) {
    const p = await linePoint(page, text)
    await page.mouse.dblclick(p.x, p.y)
    await expect(page.locator('main [contenteditable=true]')).toHaveText(text)
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.insertText('ping')
    await page.keyboard.press('Enter')
    expect(await settledCode(page)).toBe(code.replace(text, 'ping'))
    await page.keyboard.press('ControlOrMeta+z')
    expect(await settledCode(page)).toBe(code)
    await page.evaluate(() => window.canvas.settlePresses())
  }
})

for (const [kind, code] of Object.entries(drawnLabels)) {
  test(`every ${kind} label that opens shows the text that saving replaces, and the rest is known`, async ({ page }, { project }) => {
    test.setTimeout(120_000)
    test.skip(kind === 'archPlain' && project.name === '11.13.0', 'Mermaid 11.13.0 logs a warning for every link without a label')
    await mountDiagram(page, project.name, code, true)
    const input = page.locator('main [contenteditable=true]')
    const reset = () => page.evaluate(async code => {
      const { editor, view, settlePresses } = window.canvas
      if (editor.code !== code) editor.setCode(code, 'external')
      editor.clearSelection()
      await view.render()
      view.fitView()
      await settlePresses()
    }, code)
    const sourceLines = code.split('\n').map(line => line.trim())
    await reset()
    const closed: string[] = []
    for (const [index, { text }] of (await drawnLines(page)).entries()) {
      const press = async () => {
        const { x, y } = (await drawnLines(page))[index]
        await page.mouse.dblclick(x, y)
      }
      await press()
      if (!await input.count()) {
        if (kind !== 'sequence' || !/^\d+$/.test(text)) closed.push(text.replace(/^\d+-[\da-f]{7}$/, 'automatic commit name'))
        await reset()
        continue
      }
      const shown = (await input.innerText()).replace(/\s+/g, ' ').trim()
      await page.keyboard.press('Enter')
      expect(await settledCode(page), `${text}: saved unchanged`).toBe(code)
      await reset()
      await press()
      await expect(input, text).toBeFocused()
      if (sourceLines.includes(shown) && !savedElsewhere[`${kind}/${shown}`] && !/^[\w ]+$/.test(shown)) {
        await page.keyboard.press('Escape')
        await reset()
        continue
      }
      const replacement = /^\d+$/.test(shown) ? '77' : /^PK\b/.test(shown) ? 'UK' : REPLACED
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.insertText(replacement)
      await page.keyboard.press('Enter')
      const saved = await settledCode(page)
      expect(saved, `${text}: ${shown} was not saved`).not.toBe(code)
      const elsewhere = savedElsewhere[`${kind}/${shown}`]
      if (elsewhere) expect(saved, text).toBe(elsewhere)
      else expect(saved.replaceAll(replacement, shown), text).toBe(code)
      await reset()
    }
    expect(closed.sort(), 'the texts that do not open, listed in not-editable.ts').toEqual(knownClosed(kind, project.name))
  })
}

const c4Head = 'C4Context\n Person(a, "Alice")\n System(b, "Bank")\n'

for (const link of ['Rel', 'BiRel', 'Rel_U', 'Rel_D', 'Rel_L', 'Rel_R', 'Rel_Back']) {
  for (const technology of ['', ', "HTTP"']) {
    test(`a C4 ${link} label is edited on its own ${technology ? 'beside' : 'without'} a technology`, async ({ page }, { project }) => {
      const code = c4Head + ` ${link}(a, b, "Uses"${technology})`
      await mountDiagram(page, project.name, code, true)
      const p = await linePoint(page, 'Uses')
      await page.mouse.dblclick(p.x, p.y)
      const input = page.locator('main [contenteditable=true]')
      await expect(input).toHaveText('Uses')
      await page.keyboard.insertText('Calls')
      await page.keyboard.press('Enter')
      expect(await settledCode(page)).toBe(code.replace('Uses', 'Calls'))
      await expect(input).toHaveCount(0)
      await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, code.replace('Uses', 'Calls'))
      await linePoint(page, 'Calls')
      if (technology) await linePoint(page, '[HTTP]')
      await page.keyboard.press('ControlOrMeta+z')
      expect(await settledCode(page)).toBe(code)
    })
  }
}

test('C4 links that share a pair or a label keep their own text', async ({ page }, { project }) => {
  const collapses = /^1[12]/.test(project.name) || project.name === 'pele'
  const code = c4Head + ' System(c, "Shop")\n Rel(a, b, "Uses", "HTTP")\n Rel(b, c, "Uses", "TCP")' + (collapses ? '' : '\n Rel(b, c, "Pays", "UDP")')
  await mountDiagram(page, project.name, code, true)
  const second = await page.locator('main .mw-svg-host > svg').evaluate(svg => {
    const uses = [...svg.querySelectorAll('text, tspan, .html-label')].filter(el => !el.childElementCount && el.textContent?.trim() === 'Uses')
    const near = [...svg.querySelectorAll('text, tspan, .html-label')].find(el => !el.childElementCount && el.textContent?.trim() === '[TCP]')!.getBoundingClientRect()
    const gaps = uses.map(el => el.getBoundingClientRect()).map(box => Math.hypot(box.x + box.width / 2 - near.x - near.width / 2, box.y - near.y))
    return gaps.indexOf(Math.min(...gaps))
  })
  const p = await linePoint(page, 'Uses', second)
  await page.mouse.dblclick(p.x, p.y)
  await expect(page.locator('main [contenteditable=true]')).toHaveText('Uses')
  await page.keyboard.insertText('Calls')
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(code.replace('"Uses", "TCP"', '"Calls", "TCP"'))
})

for (const { name, code, presses } of [
  {
    name: 'a person, a system and a link',
    code: 'C4Context\n Person(u, "User", "Buys")\n SystemDb(s, "Shop", "Sells")\n Rel(u, s, "Uses", "HTTP")',
    presses: [[/^(<<person>>|\[Person\]|«person»)$/, 1, 'Buys'], [/^Buys$/, 1, 'Buys'], [/^Sells$/, 2, 'Sells'], [/^\[HTTP\]$/, 3, 'HTTP']],
  },
  {
    name: 'a container and its boundary',
    code: 'C4Container\n Container_Boundary(z, "Zone") {\n  Container(w, "Webapp", "React", "Pages")\n }',
    presses: [[/^\[CONTAINER\]$/, 1, 'Zone'], [/React\]$/, 2, 'React'], [/^Pages$/, 2, 'Pages']],
  },
] satisfies { name: string; code: string; presses: [RegExp, number, string][] }[]) {
  test(`the type, description and technology of ${name} open the line`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    const input = page.locator('main [contenteditable=true]')
    for (const [drawn, row, text] of presses) {
      const line = code.split('\n')[row].trim()
      const at = (await drawnLines(page)).find(entry => drawn.test(entry.text))
      if (!at) throw Error('Missing ' + drawn)
      await page.mouse.click(at.x, at.y)
      expect(await page.evaluate(() => window.canvas.editor.selection), String(drawn)).toEqual(['item:' + row])
      await expect(page.locator('.mw-popover')).toBeVisible()
      await page.evaluate(() => window.canvas.editor.clearSelection())
      await gestureGap(450)
      await page.mouse.dblclick(at.x, at.y)
      await expect(input, String(drawn)).toHaveText(line)
      expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['item:' + row])
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.insertText(line.replace(text, 'Changed'))
      await page.keyboard.press('Enter')
      expect(await settledCode(page)).toBe(code.replace(line, line.replace(text, 'Changed')))
      await page.keyboard.press('ControlOrMeta+z')
      expect(await settledCode(page)).toBe(code)
      await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, code)
      await page.evaluate(() => window.canvas.settlePresses())
    }
  })
}

for (const [kind, shapes] of [
  ['databases', ' SystemDb(s, "Shop", "Sells")\n SystemQueue(q, "Mail")'],
  ['external shapes', ' SystemDb_Ext(s, "Shop")\n SystemQueue_Ext(q, "Mail", "Sends")'],
  ['containers', ' ContainerDb(s, "Shop", "SQL", "Sells")\n ContainerQueue(q, "Mail", "SES")'],
]) {
  test(`C4 links between ${kind} open and save their own label`, async ({ page }, { project }) => {
    const code = `C4Context\n Person(u, "User")\n${shapes}\n Rel(u, s, "Uses", "HTTP")\n Rel(s, q, "Asks")`
    await mountDiagram(page, project.name, code, true)
    const input = page.locator('main [contenteditable=true]')
    for (const [label, id] of [['Uses', 'item:4'], ['Asks', 'item:5']]) {
      const p = await linePoint(page, label)
      await page.mouse.dblclick(p.x, p.y)
      await expect(input).toHaveText(label)
      expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([id])
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.insertText('Calls')
      await page.keyboard.press('Enter')
      expect(await settledCode(page)).toBe(code.replace(label, 'Calls'))
      await page.keyboard.press('ControlOrMeta+z')
      expect(await settledCode(page)).toBe(code)
      await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, code)
      await page.evaluate(() => window.canvas.settlePresses())
    }
  })
}

const archLinks = 'architecture-beta\n group g(cloud)[Zone]\n service a(server)[First] in g\n service b(database)[Second] in g\n service c(disk)[Third]\n service d(internet)[Fourth]\n a:R -[Plain]- L:b\n b:B -[A longer label]-> T:c\n d:R <-[Plain]- L:a'

test('each architecture link label opens and saves only itself', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, archLinks, true)
  const input = page.locator('main [contenteditable=true]')
  const lines = archLinks.split('\n').map(line => line.trim())
  const drawn = await page.locator('main .mw-svg-host > svg').evaluate(svg =>
    [...svg.querySelectorAll('text, .html-label')].map(el => {
      const range = document.createRange()
      range.selectNodeContents(el)
      const box = [...range.getClientRects()].find(rect => rect.width) ?? el.getBoundingClientRect()
      return { text: (el.textContent ?? '').replace(/\s/g, ''), x: box.x + box.width / 2, y: box.y + box.height / 2 }
    }).filter(({ text }) => text === 'Plain' || text === 'Alongerlabel'))
  expect(drawn).toHaveLength(3)
  const saved: string[] = []
  for (const { text, x, y } of drawn) {
    await page.mouse.dblclick(x, y)
    await expect(input).toHaveText(text === 'Plain' ? 'Plain' : 'A longer label')
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.insertText('Changed')
    await page.keyboard.press('Enter')
    const changed = (await settledCode(page)).split('\n').map(line => line.trim()).filter((line, i) => line !== lines[i])
    expect(changed).toHaveLength(1)
    saved.push(changed[0])
    await page.keyboard.press('ControlOrMeta+z')
    expect(await settledCode(page)).toBe(archLinks)
    await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, archLinks)
    await page.evaluate(() => window.canvas.settlePresses())
  }
  expect(saved.sort()).toEqual(['a:R -[Changed]- L:b', 'b:B -[Changed]-> T:c', 'd:R <-[Changed]- L:a'])
})

test('an architecture link opens its line and can be deleted', async ({ page }, { project }) => {
  const code = archLinks.replace('\n d:R <-[Plain]- L:a', '')
  await mountDiagram(page, project.name, code, true)
  const p = await linePoint(page, 'Plain')
  await page.mouse.click(p.x, p.y)
  await page.getByTitle('Edit line', { exact: true }).click()
  await expect(page.locator('main [contenteditable=true]')).toHaveText('a:R -[Plain]- L:b')
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('a:R -[Plain]-> L:b')
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(code.replace('[Plain]- L', '[Plain]-> L'))
  await page.keyboard.press('Delete')
  expect(await settledCode(page)).toBe(code.replace('\n a:R -[Plain]- L:b', ''))
})

for (const { kind, code, label, saved } of [
  { kind: 'timeline event', code: 'timeline\n section Old\n  2002 : Steam <br>power : First steam<br>engine', label: ['First steam', 'engine'], saved: 'First steam<br>engine' },
  { kind: 'timeline section', code: 'timeline\n section Old<br>days\n  2002 : Steam', label: ['Old', 'days'], saved: 'Old<br>days' },
  { kind: 'mindmap node', code: 'mindmap\n root((Top))\n  Two<br/>lines\n  Other', label: ['Two', 'lines'], saved: 'Two<br/>lines' },
  { kind: 'kanban card', code: 'kanban\n todo[Todo]\n  t1[Two<br>lines]\n  t2[Other]', label: ['Two', 'lines'], saved: 'Two<br>lines' },
  { kind: 'architecture service', code: 'architecture-beta\n service a(server)[Two<br>lines]\n service b(disk)[Other]', label: ['Two', 'lines'], saved: 'Two<br>lines' },
  { kind: 'state note', code: 'stateDiagram-v2\n A --> B\n note right of A\n   Two\n   lines\n end note', label: ['Two', 'lines'], saved: 'Two\n   lines' },
  { kind: 'inline state note', code: 'stateDiagram-v2\n A --> B\n note right of A : Two<br>lines', label: ['Two', 'lines'], saved: 'Two<br>lines' },
]) {
  test(`a ${kind} with a line break keeps it when edited`, async ({ page }, { project }) => {
    test.skip(project.name === 'pele' && kind === 'timeline section', 'Pele sections are not matched to their lines')
    await mountDiagram(page, project.name, code, true)
    const input = page.locator('main [contenteditable=true]')
    const press = async () => {
      const at = (await drawnLines(page)).find(line => label.join('').startsWith(line.text.replace(/\s/g, '')) || line.text.startsWith(label[0]))
      if (!at) throw Error('Missing ' + label[0])
      await page.mouse.dblclick(at.x, at.y)
      await expect(input).toBeFocused()
      expect((await input.innerText()).trim().split(/\s*\n\s*/)).toEqual(label)
    }
    await press()
    await page.keyboard.press('Enter')
    expect(await settledCode(page)).toBe(code)
    await expect(input).toHaveCount(0)
    await page.evaluate(() => window.canvas.settlePresses())
    await press()
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.press('End')
    await page.keyboard.type('Zq')
    await page.keyboard.press('Enter')
    expect(await settledCode(page)).toBe(code.replace(saved, saved + 'Zq'))
    await expect(input).toHaveCount(0)
    await page.keyboard.press('ControlOrMeta+z')
    expect(await settledCode(page)).toBe(code)
  })
}

for (const { kind, code } of [
  { kind: 'sequence message', code: 'sequenceDiagram\n A->>B: Up to #infin; and #hearts;' },
  { kind: 'state', code: 'stateDiagram-v2\n A : Up to #infin; and #hearts;' },
  { kind: 'flowchart node', code: 'flowchart TD\n A["Up to #infin; and #hearts;"] --> B' },
]) {
  test(`named entities in a ${kind} show as drawn and keep their spelling`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    const input = page.locator('main [contenteditable=true]')
    const press = async () => {
      const p = await linePoint(page, 'Up to ∞ and ♥')
      await page.mouse.dblclick(p.x, p.y)
      await expect(input).toHaveText('Up to ∞ and ♥')
    }
    await press()
    await page.keyboard.press('Enter')
    expect(await settledCode(page)).toBe(code)
    await expect(input).toHaveCount(0)
    await page.evaluate(() => window.canvas.settlePresses())
    await press()
    await page.keyboard.press('End')
    await page.keyboard.type('Zq')
    await page.keyboard.press('Enter')
    expect(await settledCode(page)).toBe(code.replace('#hearts;', '#hearts;Zq'))
    await expect(input).toHaveCount(0)
  })
}

for (const { name, code, line, saved } of [
  { name: 'a state title', code: 'stateDiagram-v2\n A : **bold** then *it*\n A --> B', line: /^it$/, saved: ['*it*', '*itZq*'] },
  { name: 'a state description', code: 'stateDiagram-v2\n A : Title\n A : **bold** then *it*\n A --> B', line: /^it$/, saved: ['*it*', '*itZq*'] },
  { name: 'an ER entity', code: 'erDiagram\n a["*Customer* account"] {\n  string x\n }', line: /account$/, saved: [' account', ' accountZq'] },
  { name: 'an ER relationship', code: 'erDiagram\n direction LR\n a ||--o{ b : "**places** all"', line: /all$/, saved: [' all', ' allZq'] },
  { name: 'a class relation', code: 'classDiagram\n direction LR\n a <|-- b : **owns** all', line: /all$/, saved: [' all', ' allZq'] },
  { name: 'a state title with code', code: 'stateDiagram-v2\n A : **bold** then `code` *it*\n A --> B', line: /^it$/, saved: ['*it*', '*itZq*'] },
]) {
  test(`emphasis in ${name} is kept when the drawing shows it`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    const at = (await drawnLines(page)).find(entry => line.test(entry.text)) ?? (await drawnLines(page)).find(entry => /then/.test(entry.text))
    if (!at) throw Error('Missing label')
    const drawn = await page.locator('main .mw-svg-host > svg').evaluate(svg => svg.textContent?.replace(/\s/g, ''))
    await page.mouse.dblclick(at.x, at.y)
    const input = page.locator('main [contenteditable=true]')
    await expect(input).toBeFocused()
    const shown = (await input.innerText()).trim()
    expect(drawn).toContain(shown.replace(/\s/g, ''))
    await page.keyboard.press('End')
    await page.keyboard.type('Zq')
    await page.keyboard.press('Enter')
    const after = await settledCode(page)
    expect([code.replace(saved[0], saved[1]), code.replace(saved[0], saved[0] + 'Zq')]).toContain(after)
    await expect(input).toHaveCount(0)
  })
}

const erRows = 'erDiagram\n C {\n  List~Data~ items PK\n  int[] ids\n  string *first*Name\n  int *key\n }\n BOOK { string title }\n SHOP { float price }\n SHOP { bool open }'

for (const { cell, value, from, to, since12 } of [
  { cell: 'List<Data>', value: 'Map<K,Data>', from: 'List~Data~', to: 'Map~K,Data~' },
  { cell: 'items', value: 'rows', from: 'items', to: 'rows' },
  { cell: 'PK', value: 'FK', from: 'PK', to: 'FK' },
  { cell: 'int[]', value: 'long[]', from: 'int[]', to: 'long[]' },
  { cell: 'ids', value: 'keys', from: 'ids', to: 'keys' },
  { cell: 'firstName', value: null, from: '*first*Name', to: '*first*NameZq' },
  { cell: '*key', value: '*name', from: '*key', to: '*name' },
  { cell: 'title', value: 'name', from: 'title', to: 'name' },
  { cell: 'float', value: 'int', from: 'float', to: 'int' },
  { cell: 'open', value: 'closed', from: 'open', to: 'closed' },
  { cell: 'DECIMAL(10,2)', value: 'DECIMAL(9,2)', from: 'DECIMAL(10,2)', to: 'DECIMAL(9,2)', since12: true },
  { cell: 'bed.type', value: 'bed.size', from: 'bed.type', to: 'bed.size', since12: true },
]) {
  test(`the ER attribute cell ${cell} opens as drawn and saves in its source`, async ({ page }, { project }) => {
    test.skip(!!since12 && project.name.startsWith('11.'), 'Attributes with dots and commas parse from Mermaid 12')
    const code = since12 ? 'erDiagram\n R {\n  DECIMAL(10,2) cost\n  string bed.type\n }' : erRows
    await mountDiagram(page, project.name, code, true)
    const at = (await drawnLines(page)).find(entry => entry.text === cell || (value === null && cell.startsWith(entry.text)))
    if (!at) throw Error('Missing ' + cell)
    await page.mouse.dblclick(at.x, at.y)
    const input = page.locator('main [contenteditable=true]')
    await expect(input).toBeFocused()
    expect((await input.innerText()).trim()).toBe(cell)
    await page.keyboard.press(value === null ? 'End' : 'ControlOrMeta+a')
    await page.keyboard.insertText(value ?? 'Zq')
    await page.keyboard.press('Enter')
    expect(await settledCode(page)).toBe(code.replace(from, to))
    await expect(input).toHaveCount(0)
  })
}

test('a single-quoted architecture title is edited without its quotes', async ({ page }, { project }) => {
  test.skip(project.name.startsWith('11.') || project.name.startsWith('12.'), 'Single-quoted titles do not parse before Mermaid 13')
  const code = "architecture-beta\n service web(server)['Main site']"
  await mountDiagram(page, project.name, code, true)
  const at = (await drawnLines(page)).find(entry => entry.text === 'Main site')
  if (!at) throw Error('Missing title')
  await page.mouse.dblclick(at.x, at.y)
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toHaveText('Main site')
  await page.keyboard.press('End')
  await page.keyboard.type('Zq')
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(code.replace('site', 'siteZq'))
})

test('markup in an architecture label is edited as drawn, or as its line', async ({ page }, { project }) => {
  test.skip(project.name.startsWith('11.') || project.name.startsWith('12.'), 'Quoted Markdown labels do not parse before Mermaid 13')
  const code = 'architecture-beta\n service a(server)["`**bold** *it*`"]\n service b(disk)[<b>Tag</b> <u>line</u>]'
  await mountDiagram(page, project.name, code, true)
  const input = page.locator('main [contenteditable=true]')
  const lines = await drawnLines(page)
  const bold = lines.find(entry => /bold/.test(entry.text))
  const tag = lines.find(entry => /Tag/.test(entry.text))
  if (!bold || !tag) throw Error('Missing labels')
  await page.mouse.dblclick(bold.x, bold.y)
  const shown = (await input.innerText()).trim()
  expect(['bold it', 'service a(server)["`**bold** *it*`"]']).toContain(shown)
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText(shown === 'bold it' ? 'plain' : shown.replace('**bold** *it*', 'plain'))
  await page.keyboard.press('Enter')
  expect((await settledCode(page)).replace(/\**plain\**/, 'plain')).toBe(code.replace('**bold** *it*', 'plain'))
  await page.keyboard.press('ControlOrMeta+z')
  expect(await settledCode(page)).toBe(code)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, code)
  await page.evaluate(() => window.canvas.settlePresses())
  const next = (await drawnLines(page)).find(entry => /Tag/.test(entry.text))!
  await page.mouse.dblclick(next.x, next.y)
  await expect(input).toBeFocused()
  const line = (await input.innerText()).trim()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText(line.replace('Tag', 'Mark'))
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(code.replace('Tag', 'Mark'))
})

test('every text of a requirement box and of its links opens the line that draws it', async ({ page }, { project }) => {
  const code = 'requirementDiagram\n requirement spec:::blue {\n id: 27\n text: hello\n risk: high\n }\n element part {\n type: simulation\n docref: a/b\n }\n part - satisfies -> spec\n spec <- traces - other\n element other {\n type: file\n }\n classDef blue fill:#ccf'
  await mountDiagram(page, project.name, code, true)
  const input = page.locator('main [contenteditable=true]')
  for (const [text, shown] of [
    [/^(<<|«)Requirement/, 'requirement spec:::blue {'], [/27$/, 'id: 27'], [/hello$/, 'text: hello'], [/High$/, 'risk: high'],
    [/simulation$/, 'type: simulation'], [/a\/b$/, 'docref: a/b'], [/satisfies/, 'part - satisfies -> spec'], [/traces/, 'spec <- traces - other'],
    [/^spec$/, 'spec'], [/^part$/, 'part'],
  ] as const) {
    const at = (await drawnLines(page)).find(entry => text.test(entry.text))
    if (!at) throw Error('Missing ' + text)
    await page.mouse.dblclick(at.x, at.y)
    await expect(input, shown).toHaveText(shown)
    await page.keyboard.press('Escape')
    await expect(input).toHaveCount(0)
    await page.evaluate(() => window.canvas.settlePresses())
  }
  for (const [text, from, to] of [[/27$/, 'id: 27', 'id: 3'], [/^spec$/, 'spec', 'goal']] as const) {
    const before = await settledCode(page)
    const at = (await drawnLines(page)).find(entry => text.test(entry.text))
    if (!at) throw Error('Missing ' + text)
    await page.mouse.dblclick(at.x, at.y)
    await expect(input).toBeFocused()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.insertText(to)
    await page.keyboard.press('Enter')
    expect((await settledCode(page)).replaceAll('"goal"', 'goal')).toBe(before.replaceAll(from, to))
    await page.evaluate(() => window.canvas.view.render())
    await page.evaluate(() => window.canvas.settlePresses())
  }
})

for (const { kind, code, opens, pele } of [
  { kind: 'C4 system named like its boundary',
    code: 'C4Context\n Enterprise_Boundary(e, "Ent") {\n System_Boundary(s, "Shop") {\n System(sys, "Shop", "deep")\n }\n }',
    opens: { 'deep': ['item:3 System(sys, "Shop", "deep")'], '[SYSTEM]': ['item:2 System_Boundary(s, "Shop") {'], 'Ent': ['item:1 Ent'] } },
  { kind: 'kanban with two cards of the same name', code: 'kanban\n one[Left]\n  a[Card]\n two[Right]\n  b[Card]',
    opens: { Card: ['item:2 Card', 'item:4 Card'], Left: ['item:1 Left'], Right: ['item:3 Right'] } },
  { kind: 'journey with tasks named twice and without actors', code: 'journey\n section On\n  Sign up: 5:\n  Browse: 3:\n section Go\n  Browse: 2\n  Leave: 4: Me',
    opens: { 'Sign up': ['item:2 Sign up'], Browse: ['item:3 Browse', 'item:5 Browse'], Leave: ['item:6 Leave'] } },
  { kind: 'timeline with an event named like its section', code: 'timeline\n section Alpha\n  2002 : Alpha\n  2004 : Beta : Gamma\n       : Delta',
    opens: { Gamma: ['item:3 Gamma'], Delta: ['item:4 Delta'] } },
  { kind: 'timeline whose rows share an event', code: 'timeline\n title H\n section Same\n  2002 : Same : Other\n  2003 : Same',
    opens: { Other: ['item:3 Other'], 2002: ['item:3 2002 : Same : Other'], 2003: ['item:4 2003 : Same'] } },
  { kind: 'quadrant with two points of one name', code: 'quadrantChart\n x-axis Cat --> Emu\n Cat: [0.2, 0.2]\n Dog: [0.5, 0.5]\n Cat: [0.8, 0.7]',
    opens: { Dog: ['item:3 Dog'] }, pele: 'Pele names both points alike' },
  { kind: 'journey whose actor is named like a task', code: 'journey\n title Day\n section Go\n  Cat: 5: Cat\n  Dog: 3: Cat', opens: { Dog: ['item:4 Dog'], Go: ['item:2 Go'] } },
  { kind: 'kanban whose card is named like a later column', code: 'kanban\n a[Dog]\n  b[Cat]@{ ticket: "Emu" }\n  e[Emu]\n c[Cat]', opens: { Dog: ['item:1 Dog'] } },
  { kind: 'C4 diagram with two nodes of one name', code: 'C4Deployment\n Deployment_Node(a, "Tomcat", "one") {\n Container(x, "Shop")\n }\n Deployment_Node(b, "Tomcat", "two") {\n Container(y, "Mail")\n }',
    opens: { Tomcat: ['item:1 Tomcat', 'item:4 Tomcat'], '[one]': ['item:1 Deployment_Node(a, "Tomcat", "one") {'], '[two]': ['item:4 Deployment_Node(b, "Tomcat", "two") {'] } },
  { kind: 'C4 diagram with a node inside one of the same name', code: 'C4Deployment\n Deployment_Node(a, "Tomcat", "outer") {\n Deployment_Node(b, "Tomcat", "inner") {\n Container(x, "Shop")\n }\n }',
    opens: { '[outer]': ['item:1 Deployment_Node(a, "Tomcat", "outer") {'], '[inner]': ['item:2 Deployment_Node(b, "Tomcat", "inner") {'] } },
  { kind: 'kanban whose cards share an id', code: 'kanban\n one[Todo]\n  docs[Write]\n  docs[Review]', opens: { Write: ['item:2 Write'], Review: ['item:3 Review'] } },
  { kind: 'quadrant chart with points on one line', code: 'quadrantChart\n Cat: [0.15, 0.6]\n Dog: [0.6, 0.55]\n Cat: [0.15, 0.3]\n Emu: [0.6, 0.2]\n Fox: [0.1, 0.9]',
    opens: { Dog: ['item:2 Dog'], Emu: ['item:4 Emu'] } },
  { kind: 'timeline whose section comes back', code: 'timeline\n section Early\n  2000 : first\n section Later\n  2010 : second', opens: { first: ['item:2 first'], second: ['item:4 second'] } },
  { kind: 'mindmap with clouds and bangs', code: 'mindmap\n root((R))\n  a))Bang((\n  b)Cloud(\n  Same\n   Same',
    opens: { R: ['item:1 R'], Bang: ['item:2 Bang'], Cloud: ['item:3 Cloud'] } },
  { kind: 'requirement box named like an element', code: 'requirementDiagram\n requirement shared {\n id: 31\n }\n element shared {\n type: thing\n }\n element last {\n type: other\n }',
    opens: { '/(^|Type: )thing$/': ['item:5 type: thing'], '/(^|Type: )other$/': ['item:8 type: other'], last: ['item:7 last'] } },
  { kind: 'block diagram with arrows and boxes named alike', code: 'block-beta\n columns 2\n a<["Go"]>(right)\n b<["Go"]>(right)\n c["Same"]\n d["Same"]',
    opens: { Go: ['item:2 Go', 'item:3 Go'], Same: ['item:4 Same', 'item:5 Same'] } },
  { kind: 'C4 diagram whose second system starts with the first one', code: 'C4Context\n System(b, "Shop")\n System(a, "Shopfloor")', opens: { Shop: ['item:1 Shop'] } },
  { kind: 'architecture with an empty icon', code: 'architecture-beta\n service d ""[Empty]\n service e(server)[Full]', opens: { Empty: ['item:1 Empty'], Full: ['item:2 Full'] } },
  { kind: 'quadrant point named like an axis', code: 'quadrantChart\n x-axis L --> R\n y-axis B --> T\n A: [0.2, 0.2]\n B: [0.9, 0.5]',
    opens: { A: ['item:3 A'], B: ['', 'item:4 B'] } },
  { kind: 'treemap with repeated names', code: 'treemap-beta\n"A"\n  "x": 11\n  "x": 12\n"A"\n  "x": 13\n  "z": 5\n"b"\n  "y": 40',
    opens: { 11: ['item:2 "x": 11'], 12: ['item:3 "x": 12'], 13: ['item:5 "x": 13'], y: ['item:8 y'] }, pele: 'Pele names repeated tiles alike' },
  { kind: 'pie with slices too small to draw', code: 'pie showData\n "Mid" : 900\n "Tiny" : 2\n "Big" : 1200\n "Big x" : 100',
    opens: { 'Mid [900]': ['slice:1 900'], 'Tiny [2]': ['slice:2 2'], 'Big [1200]': ['slice:3 1200'], 'Big x [100]': ['slice:4 100'] } },
  { kind: 'pie with a line break in a name', code: 'pie\n "Rats<br>mice" : 15\n "Cats" : 20', opens: { Cats: ['slice:2 20'] } },
  { kind: 'sankey with a prefix and a suffix', code: '---\nconfig:\n  sankey:\n    prefix: "$"\n    suffix: " bn"\n---\nsankey-beta\n\nIn,Mid,30\nMid,Out 2,20\nMid,Tax,10',
    opens: { '/^In( |$)/': ['item:8 In'], '/^Mid( |$)/': ['item:9 Mid'], '/^Out 2( |$)/': ['item:9 Mid,Out 2,20'], '/^Tax( |$)/': ['item:10 Mid,Tax,10'] } },
] as { kind: string; code: string; opens: Record<string, string[]>; pele?: string }[]) {
  test(`each text opens its own item in a ${kind}`, async ({ page }, { project }) => {
    test.skip(!!pele && project.name === 'pele', pele)
    test.skip(kind.startsWith('requirement') && project.name.startsWith('12.'), 'Mermaid 12 logs an error for two boxes of one name')
    await mountDiagram(page, project.name, code, true)
    for (const [text, expected] of Object.entries(opens)) {
      const matches = text.startsWith('/') ? (line: string) => new RegExp(text.slice(1, -1)).test(line) : (line: string) => line === text
      const lines = (await drawnLines(page)).filter(line => matches(line.text)).sort((a, b) => a.x - b.x)
      const opened: string[] = []
      for (const { x, y } of lines) {
        await page.evaluate(() => window.canvas.settlePresses())
        await page.evaluate(() => window.canvas.editor.clearSelection())
        await page.mouse.dblclick(x, y)
        opened.push(await page.evaluate(() => {
          const input = document.querySelector<HTMLElement>('main [contenteditable=true]')
          return (window.canvas.editor.selection + ' ' + (input?.innerText.trim() ?? '')).trim()
        }))
        await page.keyboard.press('Escape')
        await page.keyboard.press('Escape')
      }
      expect(opened, text).toEqual(expected)
    }
    expect(await settledCode(page)).toBe(code)
  })
}

for (const { name, note, press, shown, saved } of [
  { name: 'emphasis', note: 'note **bold** _ital_', press: /ital$/, shown: /^note bold ital$/, saved: 'note **bold** _italZq_' },
  { name: 'emphasis beside code', note: '`x_1` and __bold__', press: /bold$/, shown: /^`?x_1`? and bold$/, saved: '`x_1` and __boldZq__' },
  { name: 'code', note: 'run `go` now', press: /now$/, shown: /^run `?go`? now$/, saved: 'run `go` nowZq' },
  { name: 'an icon', note: 'fa:fa-bell quiet', press: /quiet$/, shown: /^fa:fa-bell quiet$/, saved: 'fa:fa-bell quietZq' },
]) {
  test(`a state note with ${name} opens and keeps its markup`, async ({ page }, { project }) => {
    const code = 'stateDiagram-v2\n A : first\n note right of A\n  ' + note + '\n end note\n A --> B'
    await mountDiagram(page, project.name, code, true)
    const at = (await drawnLines(page)).find(line => press.test(line.text))
    if (!at) throw Error('Missing note')
    await page.mouse.dblclick(at.x, at.y)
    const input = page.locator('main [contenteditable=true]')
    await expect(input).toBeFocused()
    expect((await input.innerText()).trim()).toMatch(shown)
    await page.keyboard.press('End')
    await page.keyboard.type('Zq')
    await page.keyboard.press('Enter')
    expect(await settledCode(page)).toBe(code.replace(note, saved))
    await expect(input).toHaveCount(0)
  })
}

for (const { name, code } of [
  { name: 'Gantt name', code: 'gantt\n dateFormat YYYY-MM-DD\n section Text\n  first :a1, 2024-01-02, 6d\n  two\\nlines :a2, after a1, 9d' },
  { name: 'transition label', code: 'stateDiagram-v2\n direction LR\n a --> b : two\\nlines' },
]) {
  test(`a ${name} with an escaped line break opens as drawn and keeps its escape`, async ({ page }, { project }) => {
    test.skip(project.name === 'pele' && name === 'Gantt name', 'Pele draws only the first line of such a name')
    await mountDiagram(page, project.name, code, true)
    const at = (await drawnLines(page)).find(line => /two/.test(line.text))
    if (!at) throw Error('Missing name')
    await page.mouse.dblclick(at.x, at.y)
    const input = page.locator('main [contenteditable=true]')
    await expect(input).toBeFocused()
    expect((await input.innerText()).trim()).toBe(at.text.includes('\\n') ? 'two\\nlines' : 'two\nlines')
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.type('Zq')
    await page.keyboard.press('Enter')
    expect(await settledCode(page)).toBe(code.replace('lines', 'linesZq'))
    await expect(input).toHaveCount(0)
  })
}

test('a class member with a formula opens as its source', async ({ page }, { project }) => {
  const code = 'classDiagram\n class V {\n  +dot($$x^2$$) float\n  +plain\n }'
  await mountDiagram(page, project.name, code, true)
  const row = await page.locator('main .mw-svg-host > svg [data-mw-member-line="2"]').first().boundingBox()
  if (!row) throw Error('Missing member')
  await page.mouse.dblclick(row.x + 3, row.y + row.height / 2)
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toHaveText('+dot($$x^2$$) : float')
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('+dot($$x^3$$) : int')
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(code.replace('x^2$$) float', () => 'x^3$$) int'))
  await expect(input).toHaveCount(0)
})

for (const { kind, code, text } of [
  { kind: 'a timeline', code: 'timeline\n title H\n section Emu\n  2002 : Same : Other\n  2003 : Same\n  2004 : Same', text: 'Same' },
  { kind: 'a timeline whose title, section and event agree', code: 'timeline\n title Same\n section Same\n  2002 : Same', text: 'Same' },
  { kind: 'a quadrant chart', code: 'quadrantChart\n x-axis Low --> Same\n Same: [0.2, 0.2]\n Dog: [0.5, 0.5]\n Same: [0.8, 0.7]\n Same: [0.3, 0.9]', text: 'Same' },
  { kind: 'a quadrant chart with points on one line', code: 'quadrantChart\n Same: [0.15, 0.6]\n Dog: [0.6, 0.55]\n Same: [0.15, 0.3]\n Same: [0.6, 0.2]', text: 'Same' },
  { kind: 'a journey', code: 'journey\n title Same\n section Same\n  Same: 5: Me\n  Dog: 3: Same', text: 'Same' },
  { kind: 'a kanban board', code: 'kanban\n a[Dog]\n  b[Same]\n c[Same]\n  d[Same]\n e[Emu]\n  f[Fox]@{ ticket: "Same" }\n  g[Same]', text: 'Same' },
  { kind: 'a Git graph', code: 'gitGraph\n commit id: "Same"\n branch Same\n commit id: "Dog"', text: 'Same' },
  { kind: 'a C4 diagram', code: 'C4Context\n title Same\n System_Boundary(z, "Same") {\n Person(a, "Same", "Same")\n System(b, "Same", "Main")\n }', text: 'Same' },
  { kind: 'a mindmap', code: 'mindmap\n root((Same))\n  a[Dog]\n   b(Same)\n  c((Same))', text: 'Same' },
  { kind: 'a block diagram', code: 'block-beta\n columns 2\n block:g\n  a["Same"]\n  b["Same"]\n end\n c["Same"]', text: 'Same' },
]) {
  test(`a repeated text in ${kind} is renamed where it was pressed or not at all`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    const input = page.locator('main [contenteditable=true]')
    const copies = async (names: string[]) => (await drawnLines(page)).filter(line => names.includes(line.text))
    const count = (await copies([text])).length
    let renamed = 0
    for (let nth = 0; nth < count; nth++) {
      const { x, y } = (await copies([text]))[nth]
      await page.mouse.dblclick(x, y)
      const opens = await input.count() ? (await input.innerText()).trim() : null
      if (opens !== text) {
        await page.keyboard.press('Escape')
        await page.evaluate(() => window.canvas.settlePresses())
        continue
      }
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.insertText('Renamed')
      await page.keyboard.press('Enter')
      const saved = await settledCode(page)
      expect(saved).not.toBe(code)
      await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, saved)
      expect((await copies([text, 'Renamed'])).map(line => line.text)).toEqual(Array.from({ length: count }, (_, i) => i === nth ? 'Renamed' : text))
      renamed++
      await page.keyboard.press('ControlOrMeta+z')
      expect(await settledCode(page)).toBe(code)
      await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, code)
      await page.evaluate(() => window.canvas.settlePresses())
    }
    expect(renamed).toBeGreaterThan(project.name === 'pele' ? -1 : 0)
  })
}

for (const { kind, code, press, value, saved } of [
  { kind: 'a sankey node with a prefix and a suffix', code: '---\nconfig:\n  sankey:\n    prefix: "$"\n    suffix: " bn"\n---\nsankey-beta\n\nIn,Mid,30\nMid,Out,20', press: /^Mid/, value: 'Core', saved: ['In,Mid,30\nMid,', 'In,Core,30\nCore,'] },
  { kind: 'the line of a sankey node without links out', code: 'sankey-beta\n\nIn,Mid,30\nMid,Out,20', press: /^Out/, value: 'Mid,Sold,20', saved: ['Mid,Out,20', 'Mid,Sold,20'] },
  { kind: 'an ER entity that an unread style line names', code: 'erDiagram\n CAR {\n  string a\n }\n style CAR fill:#f96', press: /^CAR$/, value: 'VAN', saved: ['CAR {', 'CAR["VAN"] {'] },
  { kind: 'an ER entity that a relationship with cardinality words names', code: 'erDiagram\n CAR {\n  string a\n }\n MAKER only one to zero or more CAR : makes', press: /^CAR$/, value: 'VAN', saved: [/CAR/g, 'VAN'] },
  { kind: 'an ER relationship with a line break', code: 'erDiagram\n direction LR\n a ||--o{ b : "has<br />one"', press: /one$/, value: 'owns', saved: ['has<br />one', 'owns'] },
  { kind: 'a class member with a spaced visibility sign', code: 'classDiagram\n class V {\n  - String id\n }', press: /String id$/, value: '- String key', saved: ['String id', 'String key'] },
  { kind: 'a mindmap label with emphasis', code: 'mindmap\n root((R))\n  a["`one **two** three`"]', press: /three/, value: 'plain', saved: ['one **two** three', 'plain'] },
  { kind: 'an ER attribute whose name has a space', code: 'erDiagram\n C {\n  string `first name` PK\n  int age\n }', press: /^first name$/, value: 'last name', saved: ['first name', 'last name'] },
  { kind: 'a class attribute without HTML labels', code: '---\nconfig:\n  htmlLabels: false\n---\nclassDiagram\n class C {\n  <<service>>\n  +int one\n  List~int~ ids\n }', press: /^(\+int one|one)$/, value: '+int two', saved: ['+int one', '+int two'] },
  { kind: 'a class method without HTML labels', code: '---\nconfig:\n  htmlLabels: false\n---\nclassDiagram\n class C {\n  +int one\n }\n C : run()$', press: /^run\(\)$/, value: 'stop()', saved: ['run()', 'stop()'] },
  { kind: 'an ER relationship between two subgraphs', code: 'erDiagram\n subgraph north\n  A ||--|| B : in\n end\n subgraph south\n  C\n end\n north ||--|| south : links', press: /^links$/, value: 'joins', saved: ['links', '"joins"'] },
  { kind: 'a hand-drawn ER relationship', code: '---\nconfig:\n  look: handDrawn\n---\nerDiagram\n direction LR\n A ||--o{ B : places', press: /^places$/, value: 'owns', saved: ['places', '"owns"'] },
  { kind: 'a mindmap bang', code: 'mindmap\n root((R))\n  a))Bang((', press: /^Bang$/, value: 'Boom', saved: ['Bang', 'Boom'] },
  { kind: 'an architecture service with an empty icon', code: 'architecture-beta\n service d ""[Empty]', press: /^Empty$/, value: 'Filled', saved: ['Empty', 'Filled'] },
  { kind: 'the second of two cards with the same name', code: 'kanban\n one[Left]\n  a[Card]\n two[Right]\n  b[Card]', press: /^Card$/, value: 'Second', saved: ['b[Card]', 'b[Second]'] },
  { kind: 'a journey task without an actor', code: 'journey\n section On\n  Sign up: 5:\n  Browse: 3:', press: /^Browse$/, value: 'Look', saved: ['Browse', 'Look'] },
] as const) {
  test(`an edit saves in ${kind}`, async ({ page }, { project }) => {
    test.skip(code.includes('`first name`') && project.name === '11.13.0', 'Mermaid 11.13.0 does not read a name in backticks')
    await mountDiagram(page, project.name, code, true)
    const at = (await drawnLines(page)).filter(line => press.test(line.text)).sort((a, b) => b.x - a.x)[0]
    if (!at) throw Error('Missing ' + press)
    await page.mouse.dblclick(at.x, at.y)
    const input = page.locator('main [contenteditable=true]')
    await expect(input).toBeFocused()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.insertText(value)
    await page.keyboard.press('Enter')
    expect(await settledCode(page)).toBe(code.replace(saved[0], saved[1]))
    await expect(input).toHaveCount(0)
  })
}

test('a sankey line whose value is not a number is not saved', async ({ page }, { project }) => {
  const code = 'sankey-beta\n\nIn,Mid,30\nMid,Out,20'
  await mountDiagram(page, project.name, code, true)
  const at = (await drawnLines(page)).find(line => /^Out/.test(line.text))
  if (!at) throw Error('Missing Out')
  await page.mouse.dblclick(at.x, at.y)
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeFocused()
  await page.keyboard.press('End')
  await page.keyboard.type('x')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('status')).toContainText('Cannot')
  await expect(input).toHaveText('Mid,Out,20x')
  expect(await settledCode(page)).toBe(code)
})

for (const { kind, code, press, gone } of [
  { kind: 'a journey task whose name wraps', code: 'journey\n section Go\n  A task name that is much too long for its box: 4: Me\n  Sit: 3: Me', press: /^A task name/, gone: '  A task name that is much too long for its box: 4: Me\n' },
  { kind: 'a journey task named like a very long word', code: 'journey\n section Go\n  Supercalifragilisticexpialidociousness: 5: Me\n  Sit: 3: Me', press: /^Superc/, gone: '  Supercalifragilisticexpialidociousness: 5: Me\n' },
  { kind: 'a timeline row whose section is drawn twice', code: 'timeline\n section Early\n  2000 : first\n  2001 : other\n section Later\n  2010 : second\n section Early\n  2020 : third', press: /^first$/, gone: '  2000 : first\n' },
  { kind: 'a Sankey link into a node without links out', code: 'sankey-beta\n\nSolar,Grid,10\nGrid,Homes,6\nGrid,Works,4', press: /^Homes/, gone: 'Grid,Homes,6\n' },
  { kind: 'an outlined Sankey link', code: '---\nconfig:\n  sankey:\n    labelStyle: outlined\n---\nsankey-beta\n\nSolar,Grid,10\nGrid,Homes,6\nGrid,Works,4', press: /^Homes/, gone: 'Grid,Homes,6\n' },
]) {
  test(`Delete removes ${kind}`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    const at = (await drawnLines(page)).find(line => press.test(line.text))
    if (!at) throw Error('Missing ' + press)
    await page.mouse.click(at.x, at.y)
    await page.keyboard.press('Delete')
    expect(await settledCode(page)).toBe(code.replace(gone, ''))
    await expect(page.getByRole('status')).toBeEmpty()
    await page.keyboard.press('ControlOrMeta+z')
    expect(await settledCode(page)).toBe(code)
  })
}

const packetTwins = 'packet-beta\n 0-15: "Port"\n 16-47: "Data"\n 48-55: "Port"\n 56-63: "End"'

test('adds a chosen-width packet field after the last occupied bit', async ({ page }, { project }) => {
  const code = 'packet-beta\n0-15: "Source"\n16-31: "Destination"\n32-63: "Sequence"\n'
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'Destination')
  await page.mouse.click(p.x, p.y)
  await page.getByTitle('Next field', { exact: true }).click()
  await page.getByTitle('8 bits', { exact: true }).click()
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeVisible()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('Flags')
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(code + '64-71: "Flags"\n')
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.press('ControlOrMeta+z')
  expect(await settledCode(page)).toBe(code)
})

test('adds a Packet field using the bare header', async ({ page }, { project }) => {
  const code = 'packet\n0-7: "First"\n8-15: "Second"\n'
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'Second')
  await page.mouse.click(p.x, p.y)
  await page.getByTitle('Next field', { exact: true }).click()
  await page.getByTitle('1 bit', { exact: true }).click()
  await expect(page.locator('main [contenteditable=true]')).toBeVisible()
  expect(await settledCode(page)).toBe(code + '16: "New Field"\n')
})

for (const { kind, code, owns } of [
  { kind: 'one-row packet', code: 'packet-beta\n 0-15: "Source"\n 16-31: "Dest"', owns: { Source: 1, 0: 1, 15: 1, Dest: 2, 16: 2, 31: 2 } },
  { kind: 'packet with a row per field', code: 'packet-beta\n 0-15: "Source"\n 16-31: "Dest"\n 32-63: "Seq"\n 64-95: "Ack"', owns: { Source: 1, 0: 1, Dest: 2, 16: 2, Seq: 3, 32: 3, 63: 3, Ack: 4, 64: 4 } },
  { kind: 'packet with a repeated name', code: packetTwins, owns: { 0: 1, 15: 1, 16: 2, 31: 2, 32: 2, 47: 2, 48: 3, 55: 3, End: 4, 56: 4 } },
  { kind: 'radar', code: 'radar-beta\n axis m["Math"], s["Sci"], e["Eng"]\n curve a["Al"]{85, 90, 80}\n curve b["Bo"]{5, 9, 80}', owns: { Math: 1, Sci: 1, Eng: 1, Al: 2, Bo: 3 } },
  { kind: 'sankey', code: 'sankey-beta\n\nA,B,10\nB,C,5', owns: { A: 2, B: 3, C: 3 } },
]) {
  test(`a press on any text of a ${kind} never selects another item`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    for (const [text, line] of Object.entries(owns)) {
      const p = await page.locator('main .mw-svg-host > svg').evaluate((svg, text) => {
        const el = [...svg.querySelectorAll('text, .html-label')].find(el => el.textContent?.trim().replace(/\s+[\d.]+$/, '') === text)
        const box = el?.getBoundingClientRect()
        return box && { x: box.x + box.width / 2, y: box.y + box.height / 2 }
      }, text)
      if (!p) throw Error('Missing ' + text)
      await page.evaluate(() => window.canvas.editor.clearSelection())
      await page.mouse.click(p.x, p.y)
      const selection = await page.evaluate(() => window.canvas.editor.selection)
      expect(selection.filter(id => id !== 'item:' + line), text).toEqual([])
      if (/[a-z]/.test(text)) {
        const outlined = await page.locator('main .mw-selected').allTextContents()
        for (const [other] of Object.entries(owns).filter(([other, row]) => row !== line && /[a-z]/.test(other))) {
          expect(outlined.join(' '), text).not.toContain(other)
        }
      }
      await page.evaluate(() => window.canvas.settlePresses())
    }
  })
}

test('a packet field is edited in the row that was pressed', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, packetTwins, true)
  const p = await page.locator('main .mw-svg-host > svg').evaluate(svg => {
    const [first, second] = [...svg.querySelectorAll('text, .html-label')].filter(el => el.textContent === 'Data').map(el => el.getBoundingClientRect())
    return { x: second.x + second.width / 2, y: second.y + second.height / 2, above: first.bottom }
  })
  await page.mouse.dblclick(p.x, p.y)
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toHaveText('Data')
  await page.keyboard.insertText('Body')
  await page.evaluate(() => window.canvas.settleLayout())
  expect((await input.boundingBox())!.y).toBeGreaterThan(p.above)
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(packetTwins.replace('Data', 'Body'))
})

test('the bit numbers of a packet field open that field or nothing', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, packetTwins, true)
  const input = page.locator('main [contenteditable=true]')
  for (const [bit, line] of [['15', '0-15: "Port"'], ['32', '16-47: "Data"'], ['48', '48-55: "Port"']]) {
    const p = await point(page, bit)
    await page.mouse.dblclick(p.x, p.y)
    if (project.name === 'pele') await expect(input).toHaveCount(0)
    else {
      await expect(input).toHaveText(line)
      await page.keyboard.press('Escape')
    }
    await page.evaluate(() => window.canvas.settlePresses())
  }
})

test('empty space and Delete in a packet leave the other fields alone', async ({ page }, { project }) => {
  const code = 'packet-beta\n 0-15: "Source"\n 16-23: "Dest"'
  await mountDiagram(page, project.name, code, true)
  const places = await page.locator('main .mw-svg-host > svg').evaluate(svg => {
    const boxes = [...svg.querySelectorAll('rect.packetBlock, .pele-node > rect')].map(el => el.getBoundingClientRect())
    const last = boxes[boxes.length - 1]
    return { corner: { x: boxes[0].left + 6, y: boxes[0].bottom - 6 }, empty: { x: last.right + 30, y: last.top + last.height / 2 } }
  })
  await page.mouse.click(places.empty.x, places.empty.y)
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([])
  await page.mouse.click(places.corner.x, places.corner.y)
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['item:1'])
  const toolbar = await page.locator('.mw-popover').boundingBox()
  expect(toolbar!.x + toolbar!.width / 2).toBeLessThan(places.empty.x - 30)
  await page.keyboard.press('Delete')
  expect(await settledCode(page)).toBe(code)
})

async function inkTop(page: Page, box: { x: number; y: number; width: number; height: number }) {
  const shot = (await page.screenshot()).toString('base64')
  return page.evaluate(async ([png, { x, y, width, height }]) => {
    const image = new Image()
    image.src = 'data:image/png;base64,' + png
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d', { willReadFrequently: true })!
    context.drawImage(image, 0, 0)
    for (let row = Math.floor(y); row < y + height; row++) {
      const pixels = context.getImageData(Math.floor(x) - 4, row, Math.ceil(width) + 4, 1).data
      for (let i = 4; i < pixels.length; i += 4) {
        if (Math.abs(pixels[i] - pixels[0]) + Math.abs(pixels[i + 1] - pixels[1]) + Math.abs(pixels[i + 2] - pixels[2]) > 150) return row
      }
    }
    throw Error('No ink in the box')
  }, [shot, box] as const)
}

const longCaption = 'Extraordinarilylongcaption and then some more words'

for (const font of ['Verdana, "DejaVu Sans"', '"Arial Narrow", "Liberation Sans Narrow"', '"Comic Sans MS", "Noto Sans"']) {
  const setFont = (page: Page) => page.addStyleTag({
    content: `svg text, svg foreignObject * { font-family: ${font}, sans-serif !important }`,
  })

  for (const { kind, code } of [
    { kind: 'treemap section', code: `treemap-beta\n"${longCaption}"\n    "Leaf A": 10\n    "Leaf B": 20` },
    { kind: 'kanban card', code: `kanban\n todo[Todo]\n  t1[${longCaption}]@{ assigned: "Sam", ticket: "T-1" }\n done[Done]` },
    { kind: 'C4 person', code: `C4Context\n Person(u, "${longCaption}", "A person")\n System(s, "Shop", "Main")\n Rel(u, s, "Uses")` },
    { kind: 'packet field', code: `packet-beta\n 0-15: "${longCaption}"\n 16-31: "Dest"` },
    { kind: 'timeline event', code: `timeline\n 2002 : ${longCaption}\n 2004 : Google` },
    { kind: 'Git commit', code: `gitGraph\n commit id: "${longCaption}" tag: "v1"\n commit id: "two"` },
    { kind: 'sankey node', code: `sankey-beta\n\n${longCaption},B,10\nB,C,5` },
    { kind: 'quadrant point', code: `quadrantChart\n title Reach\n ${longCaption}: [0.3, 0.6]` },
    { kind: 'journey section', code: `journey\n section ${longCaption}\n  Make tea: 5: Me` },
  ]) {
    test(`a double-click on a long ${kind} caption opens the caption in ${font}`, async ({ page }, { project }) => {
      await setFont(page)
      await mountDiagram(page, project.name, code, true)
      const p = await page.locator('main .mw-svg-host > svg').evaluate(svg => {
        const caption = [...svg.querySelectorAll('text, p, div.label, .html-label')].find(el =>
          el.textContent?.trim().startsWith('Extra') && el.getBoundingClientRect().width)
        if (!caption) throw Error('Missing caption')
        const range = document.createRange()
        range.selectNodeContents(caption)
        const [line] = [...range.getClientRects()].filter(box => box.width)
        return { x: line.x + line.width / 2, y: line.y + line.height / 2 }
      })
      await page.mouse.dblclick(p.x, p.y)
      await expect(page.locator('main [contenteditable=true]')).toHaveText(longCaption)
    })
  }

  for (const caption of ['Leaf A', 'Leaf A ' + 'Z'.repeat(120)]) {
    test(`only the digits of a treemap value open its line, with a ${caption.length} character caption in ${font}`, async ({ page }, { project }) => {
      const line = `"${caption}": 15`
      await setFont(page)
      await mountDiagram(page, project.name, `treemap-beta\n"Root"\n    "Leaf B": 20\n    ${line}`, true)
      const input = page.locator('main [contenteditable=true]')
      const { caption: middle, value } = await page.locator('main [data-mw-entity="item:3"]').first().evaluate(tile => {
        const box = tile.querySelector('rect')!.getBoundingClientRect()
        const value = [...tile.querySelectorAll('text')].find(el => el.textContent === '15')?.getBoundingClientRect()
        return { caption: [box.left + box.width / 2, box.top + box.height / 2], value: value?.height ? value.toJSON() as DOMRect : null }
      })
      const roomAbove = value ? await inkTop(page, value) - value.top : 0
      const captions = value && roomAbove >= 3 ? [middle, [middle[0], value.top + 1]] : [middle]
      for (const [x, y] of captions) {
        await page.mouse.dblclick(x, y)
        await expect(input).toHaveText(caption)
        await page.keyboard.press('Escape')
        await expect(input).toHaveCount(0)
      }
      if (!value) return
      await page.mouse.dblclick(middle[0], value.top + value.height / 2)
      await expect(input).toHaveText(line)
    })
  }
}

test('a value pressed while another edit is checked keeps the text typed for its line', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, treemapLines, true)
  await page.evaluate(() => window.canvas.holdValidation())
  const p = await point(page, 'Leaf B')
  await page.mouse.dblclick(p.x, p.y)
  await page.keyboard.insertText('Leaf C')
  await page.keyboard.press('Enter')
  await page.evaluate(() => window.canvas.settlePresses())
  const value = await point(page, '10')
  await page.mouse.dblclick(value.x, value.y)
  await expect(page.locator('main textarea')).toHaveValue('"Item 10": 10')
  await page.keyboard.insertText('"Item 10": 12')
  await page.keyboard.press('Enter')
  await page.evaluate(() => window.canvas.resumeValidation())
  expect(await settledCode(page)).toBe(treemapLines.replace('Leaf B', 'Leaf C').replace(': 10', ': 12'))
})

for (const submitted of [false, true]) test(`an outside update names the ${submitted ? 'submitted ' : ''}typing it discards while an earlier edit is checked`, async ({ page }, { project }) => {
  const code = 'flowchart LR\n  A[Start] --> B[Box]\n'
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => window.canvas.holdValidation())
  const p = await point(page, 'Start')
  await page.mouse.dblclick(p.x, p.y)
  await page.keyboard.insertText('Begin')
  await page.keyboard.press('Enter')
  await page.evaluate(() => window.canvas.settlePresses())
  const q = await point(page, 'Box')
  await page.mouse.dblclick(q.x, q.y)
  await page.keyboard.insertText('Crate')
  if (submitted) await page.keyboard.press('Enter')
  await page.evaluate(code => window.canvas.editor.setCode(code.replace('Box', 'Other'), 'external'), code)
  await expect(page.locator('main [role=status]')).toContainText('Crate')
  await page.evaluate(() => window.canvas.resumeValidation())
  expect(await settledCode(page)).toContain('B[Other]')
})

test('the overlay commit after a live write checks the source it writes', async ({ page }, { project }) => {
  test.skip(!project.name.startsWith('13.') || !!process.env.MERMAID_HTML_LABELS_PATH, 'Mermaid 13 draws node labels as SVG text, so they open in the live overlay')
  const code = 'flowchart LR\n  A[Start] --> B[Box]\n'
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'Start')
  await page.mouse.dblclick(p.x, p.y)
  await expect(page.locator('main .mw-inplace-editor')).toBeFocused()
  await page.keyboard.press('End')
  await page.keyboard.type(' now')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('Start now')
  await page.evaluate(() => window.canvas.holdLiveWrites())
  await page.keyboard.type('!')
  await page.evaluate(() => { window.canvas.checkedSources.length = 0 })
  await page.keyboard.press('Enter')
  const saved = await settledCode(page)
  expect(saved).toBe('flowchart LR\n  A[Start now!] --> B[Box]\n')
  expect(await page.evaluate(() => window.canvas.checkedSources)).toContain(saved)
})

for (const { kind, change, saved, named } of [
  { kind: 'elsewhere keeps the label open', change: (code: string) => code.replace('Far', 'Near'), saved: 'flowchart LR\n  A[Start now] --> B[Box]\n  C[Near]\n', named: false },
  { kind: 'of the label closes it and names the text', change: (code: string) => code.replace(/A\[[^\]]*\]/, 'A[Theirs]'), saved: 'flowchart LR\n  A[Theirs] --> B[Box]\n  C[Far]\n', named: true },
]) {
  test(`a source pane change ${kind}`, async ({ page }, { project }) => {
    test.skip(project.name === 'pele' || !!process.env.MERMAID_HTML_LABELS_PATH, 'Mermaid 13 opens this label in the overlay and 11 in place; the HTML-labels plugin and Pele are covered by the same paths')
    const code = 'flowchart LR\n  A[Start] --> B[Box]\n  C[Far]\n'
    await mountDiagram(page, project.name, code, true)
    const p = await point(page, 'Start')
    await page.mouse.dblclick(p.x, p.y)
    const input = page.locator('main [contenteditable=true], main .mw-inplace-editor').first()
    await expect(input).toBeFocused()
    await page.keyboard.press('End')
    await page.keyboard.type(' no')
    await page.evaluate(source => window.canvas.editor.setCode(source, 'code'), change(await page.evaluate(() => window.canvas.editor.code)).toString())
    await page.keyboard.type('w')
    if (named) {
      await expect(page.locator('main [role=status]')).toContainText('Start')
      expect(await settledCode(page)).toBe(saved)
      return
    }
    await expect(input).toBeFocused()
    await page.keyboard.press('Enter')
    expect(await settledCode(page)).toBe(saved)
  })
}

test('a mouse press on a toolbar action leaves Enter to the canvas after the redraw', async ({ page }, { project }) => {
  test.skip(project.name === 'pele', 'Pele draws no Duplicate action for flowchart nodes')
  const code = 'flowchart LR\n  A[Start] --> B[Box]\n'
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'Start')
  await page.mouse.click(p.x, p.y)
  const before = await page.evaluate(() => window.canvas.renders.length)
  await page.getByRole('button', { name: 'Duplicate', exact: true }).click()
  await page.waitForFunction(count => window.canvas.renders.length > count, before)
  const duplicated = await settledCode(page)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.keyboard.press('Enter')
  await expect(page.locator('main [contenteditable=true], main .mw-inplace-editor').first()).toBeFocused()
  expect(await settledCode(page)).toBe(duplicated)
})

test('a redraw keeps keyboard focus on a toolbar button that stays', async ({ page }, { project }) => {
  const code = 'flowchart LR\n  A[Start] --> B[Box]\n  C[Far]\n'
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'Start')
  await page.mouse.click(p.x, p.y)
  const button = page.getByRole('button', { name: 'Delete', exact: true })
  await button.focus()
  await expect(button).toBeFocused()
  const before = await page.evaluate(() => window.canvas.renders.length)
  await page.evaluate(() => window.canvas.editor.setCode(window.canvas.editor.code.replace('Far', 'Near'), 'code'))
  await page.waitForFunction(count => window.canvas.renders.length > count, before)
  await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeFocused()
})

test('Delete keeps keyboard focus when a redraw makes it available or unavailable', async ({ page }, { project }) => {
  const code = 'pie\n"Calcium" : 42'
  await mountDiagram(page, project.name, code)
  const p = await point(page, 'Calcium')
  await page.mouse.click(p.x, p.y)
  const button = page.getByRole('button', { name: 'Delete', exact: true })
  await expect(button).toBeDisabled()
  await button.focus()
  for (const next of [code + '\n"Potassium" : 50', code]) {
    await page.evaluate(code => window.canvas.editor.setCode(code, 'code'), next)
    await expect(button).toBeEnabled({ enabled: next !== code })
    await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, next)
    await expect(button).toBeFocused()
  }
})

for (const press of ['click', 'tap', 'Enter'] as const) {
  test.describe('an unavailable Delete', () => {
    test.use({ hasTouch: press === 'tap' })
    test(`says why after a ${press}`, async ({ page }, { project }) => {
      const code = 'pie\n"Calcium" : 42'
      await mountDiagram(page, project.name, code)
      const p = await point(page, 'Calcium')
      if (press === 'tap') await page.touchscreen.tap(p.x, p.y)
      else await page.mouse.click(p.x, p.y)
      const button = page.getByRole('button', { name: 'Delete', exact: true })
      await expect(button).toBeDisabled()
      const status = page.getByRole('status')
      await expect(status).toHaveText('')
      const toolbar = page.locator('.mw-popover')
      const before = await toolbar.boundingBox()
      await page.evaluate(() => window.canvas.settlePresses())
      if (press === 'Enter') await button.press('Enter')
      else {
        const box = await button.boundingBox()
        if (!box) throw Error('No Delete button')
        const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
        if (press === 'tap') await page.touchscreen.tap(x, y)
        else await page.mouse.click(x, y)
      }
      await expect(status).toHaveText('Cannot delete this selection safely. Edit the diagram source instead.')
      expect(await toolbar.boundingBox()).toEqual(before)
      expect(await settledChanges(page)).toEqual([])
    })
  })
}

test('the label editor has an accessible name', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, 'flowchart LR\n  A[Start] --> B[Box]\n', true)
  const p = await point(page, 'Start')
  await page.mouse.dblclick(p.x, p.y)
  const editor = page.locator('main [contenteditable=true], main .mw-inplace-editor').first()
  await expect(editor).toBeFocused()
  if (await editor.evaluate(el => el.classList.contains('mw-inplace-editor'))) await expect(page.getByRole('textbox', { name: 'Edit label' })).toBeFocused()
})

async function openLine(page: Page, label: string) {
  const p = await point(page, label)
  await page.mouse.click(p.x, p.y)
  await page.getByTitle('Edit line', { exact: true }).click()
  await expect(page.locator('main [contenteditable=true]')).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
}

const links = 'C4Context\n Person(a, "Alice")\n System(b, "Bank")\n Rel(a, b, "Uses")\n Rel(b, a, "Emails")'

for (const { name, code, label, text } of [
  { name: 'does not parse', code: 'journey\n section Go\n  Make tea: 5: Me', label: 'Make tea', text: 'Make tea' },
  { name: 'hides another item', code: 'journey\n section Go\n  Make tea: 5: Me\n  Sit: 3: Me', label: 'Make tea', text: 'section Later' },
  { name: 'comments the item out', code: 'journey\n section Go\n  Make tea: 5: Me\n  Sit: 3: Me', label: 'Make tea', text: '%% Make tea: 5: Me' },
]) {
  test(`a line that ${name} stays open and leaves the source alone`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    await openLine(page, label)
    await page.keyboard.insertText(text)
    await page.keyboard.press('Enter')
    await expect(page.locator('main').getByRole('status')).toContainText('Cannot apply this edit safely')
    const input = page.locator('main [contenteditable=true]')
    await expect(input).toHaveText(text)
    await expect(input).toBeFocused()
    expect(await settledCode(page)).toBe(code)
    await page.keyboard.press('Escape')
    await expect(input).toHaveCount(0)
    expect(await settledCode(page)).toBe(code)
  })
}

test('emptying a line deletes the item and one undo restores it', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, links, true)
  await openLine(page, 'Bank')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe('C4Context\n Person(a, "Alice")')
  await page.keyboard.press('ControlOrMeta+z')
  expect(await settledCode(page)).toBe(links)
})

test('the selection follows a line that becomes another kind of item', async ({ page }, { project }) => {
  const code = 'journey\n section Go\n  Wake: 5: Me\n  Make tea: 5: Me\n  Sit: 3: Me'
  await mountDiagram(page, project.name, code, true)
  await openLine(page, 'Make tea')
  await page.keyboard.insertText('section Later')
  await page.keyboard.press('Enter')
  const after = code.replace('Make tea: 5: Me', 'section Later')
  expect(await settledCode(page)).toBe(after)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, after)
  await expect(page.locator('main .mw-selected').first()).toContainText('Later')
  await page.evaluate(() => window.canvas.settlePresses())
  await page.keyboard.press('Enter')
  await expect(page.locator('main [contenteditable=true]')).toHaveText('Later')
})

for (const change of ['the same line', 'another line'] as const) {
  test(`a line edit in flight meets a host change to ${change}`, async ({ page }, { project }) => {
    const code = 'journey\n section Go\n  Make tea: 5: Me\n  Sit: 3: Me'
    await mountDiagram(page, project.name, code, true)
    await openLine(page, 'Make tea')
    await page.keyboard.insertText('Make tea: 1: Me')
    await page.evaluate(() => window.canvas.holdValidation())
    await page.keyboard.press('Enter')
    const host = await page.evaluate(same => {
      const { editor } = window.canvas
      const start = editor.code.indexOf(same ? '5: Me' : '3: Me')
      editor.applyEdits([{ start, end: start + 1, text: '4' }])
      return editor.code
    }, change === 'the same line')
    await page.evaluate(() => window.canvas.resumeValidation())
    expect(await settledCode(page)).toBe(change === 'the same line' ? host : host.replace('5: Me', '1: Me'))
    if (change === 'the same line') await expect(page.locator('main').getByRole('status')).toContainText('Discarded the edit to Make tea: 5: Me')
  })
}

for (const { kind, code, label, id, cleared } of [
  { kind: 'flowchart edge', code: 'flowchart TD\n A ---->|yes| B', label: 'yes', id: 'edge:A->B#0', cleared: 'flowchart TD\n A ----> B' },
  { kind: 'state transition', code: 'stateDiagram-v2\n A --> B : go', label: 'go', id: 'trans:A->B#0', cleared: 'stateDiagram-v2\n A --> B' },
  { kind: 'class relation', code: 'classDiagram\n A --> B : eats', label: 'eats', id: 'rel:A->B#0', cleared: 'classDiagram\n A --> B' },
  { kind: 'ER relation', code: 'erDiagram\n A ||--o{ B : has', label: 'has', id: 'erel:A->B#0', cleared: 'erDiagram\n A ||--o{ B : ""' },
  { kind: 'sequence message', code: 'sequenceDiagram\n A->>B: hi\n B->>A: yo\n A->>B: ', label: 'hi', id: 'event:1', cleared: 'sequenceDiagram\n A->>B: \n B->>A: yo\n A->>B: ' },
]) {
  for (const exit of ['Enter', 'a click outside'] as const) {
    test(`clearing a ${kind} removes its label on ${exit}, and it can get one again`, async ({ page }, { project }) => {
      await page.clock.install()
      await mountDiagram(page, project.name, code, true)
      const p = await point(page, label)
      await page.mouse.dblclick(p.x, p.y)
      const input = page.locator('main [contenteditable=true]')
      await expect(input).toBeFocused()
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.press('Backspace')
      await page.clock.fastForward(500)
      expect(await settledCode(page)).toBe(code)
      if (exit === 'Enter') await page.keyboard.press('Enter')
      else await page.mouse.click(12, 12)
      await expect(input).toHaveCount(0)
      expect(await settledCode(page)).toBe(cleared)
      await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, cleared)
      await page.evaluate(() => window.canvas.settlePresses())
      const line = await page.locator(`main [data-mw-entity="${id}"]`).evaluateAll(owners => {
        const shape = owners.flatMap(owner => owner.matches('path, line') ? [owner] : [...owner.querySelectorAll('path, line')])
          .find((el): el is SVGGeometryElement => el instanceof SVGGeometryElement && el.getTotalLength() > 20)
        const matrix = shape?.getScreenCTM()
        if (!shape || !matrix) throw Error('Missing line')
        const middle = DOMPoint.fromPoint(shape.getPointAtLength(shape.getTotalLength() / 2)).matrixTransform(matrix)
        return { x: middle.x, y: middle.y }
      })
      await page.mouse.dblclick(line.x, line.y)
      await expect(input).toBeFocused()
      await page.keyboard.type('again')
      await page.keyboard.press('Enter')
      await expect(input).toHaveCount(0)
      expect(await settledCode(page)).toContain('again')
      await page.keyboard.press('ControlOrMeta+z')
      expect(await settledCode(page)).toBe(cleared)
      await page.keyboard.press('ControlOrMeta+z')
      expect(await settledCode(page)).toBe(code)
    })
  }
}

for (const { kind, code, label } of [
  { kind: 'node', code: 'flowchart TD\n A[One] --> B', label: 'One' },
  { kind: 'subgraph title', code: 'flowchart TD\n subgraph G [Group]\n A\n end', label: 'Group' },
  { kind: 'pie slice', code: 'pie title Pets\n "Dogs" : 3\n "Cats" : 4', label: 'Dogs' },
  { kind: 'participant', code: 'sequenceDiagram\n participant A as Alice\n A->>A: hi', label: 'Alice' },
  { kind: 'note', code: 'sequenceDiagram\n A->>B: hi\n Note over A: remember', label: 'remember' },
  { kind: 'class', code: 'classDiagram\n class Cat', label: 'Cat' },
  { kind: 'entity', code: 'erDiagram\n CAT {\n string name\n }', label: 'CAT' },
]) {
  test(`an emptied ${kind} says why it stays open`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    const p = await point(page, label)
    await page.mouse.click(p.x, p.y)
    if (kind === 'pie slice') await page.getByTitle('Edit label', { exact: true }).click()
    else await page.mouse.dblclick(p.x, p.y)
    const input = page.locator('main [contenteditable=true]')
    await expect(input).toBeFocused()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Enter')
    await expect(page.locator('main').getByRole('status')).toHaveText(EMPTY_LABEL)
    await expect(input).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(input).toHaveCount(0)
    expect(await settledCode(page)).toBe(code)
  })
}

const refitCode = 'flowchart TD\n A[Order placed] --> B{In stock?}\n B -->|yes| C[Pack it]\n B -->|no| D[Back order]'

async function resizeCanvas(page: Page, width: number, height: number, hidden = false) {
  await page.evaluate(async ({ width, height, hidden }) => {
    const main = document.querySelector('main')!
    Object.assign(main.style, { width: width + 'px', height: height + 'px', display: hidden ? 'none' : '' })
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  }, { width, height, hidden })
}

const camera = (page: Page) => page.locator('main .mw-svg-host > svg').evaluate(svg => (svg as SVGSVGElement).style.transform)

async function expectFitted(page: Page) {
  const shown = await camera(page)
  await page.getByTitle('Fit diagram').click()
  expect(shown).toBe(await camera(page))
}

for (const [name, width, height] of [['shrinks', 480, 400], ['grows', 1200, 940]] as const) {
  test(`the diagram fits again when its container ${name}`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, refitCode, true)
    const before = await camera(page)
    await resizeCanvas(page, width, height)
    expect(await camera(page)).not.toBe(before)
    await expectFitted(page)
  })
}

test('the diagram fits when its hidden container is shown at another size', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, refitCode, true)
  await resizeCanvas(page, 480, 400, true)
  await resizeCanvas(page, 480, 400)
  await expectFitted(page)
})

for (const move of ['pan', 'zoom'] as const) {
  test(`a resize keeps the view after a ${move}`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, refitCode, true)
    const fitted = await camera(page)
    if (move === 'zoom') await page.getByTitle('Zoom in').click()
    else {
      await page.mouse.move(30, 400)
      await page.mouse.down()
      await page.mouse.move(70, 420, { steps: 4 })
      await page.mouse.up()
    }
    const moved = await camera(page)
    expect(moved).not.toBe(fitted)
    await resizeCanvas(page, 700, 600)
    expect(await camera(page)).toBe(moved)
    await page.getByTitle('Fit diagram').click()
    await resizeCanvas(page, 480, 400)
    await expectFitted(page)
  })
}

test('the diagram fits again when its container shrinks after an edit', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, refitCode, true)
  const p = await point(page, 'Pack it')
  await page.mouse.dblclick(p.x, p.y)
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Pack them all')
  await page.keyboard.press('Enter')
  await checkEdit(page, { type: 'renameNode', id: 'C', label: 'Pack them all' })
  await resizeCanvas(page, 480, 400)
  await expectFitted(page)
})

for (const { target, label, close } of [
  { target: 'node', label: 'Pack it', close: 'Enter' }, { target: 'node', label: 'Pack it', close: 'Escape' },
  { target: 'edge', label: 'yes', close: 'Enter' }, { target: 'edge', label: 'yes', close: 'unchanged' },
]) {
  test(`a resize while typing in ${target === 'node' ? 'a node' : 'an edge'} waits for the label to close: ${close}`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, refitCode, true)
    const p = await point(page, label)
    await page.mouse.dblclick(p.x, p.y)
    const input = page.locator('main [contenteditable=true]')
    await expect(input).toBeFocused()
    await page.keyboard.press('End')
    if (close !== 'unchanged') await page.keyboard.type(' now')
    await page.evaluate(() => window.canvas.settleLayout())
    const typing = await camera(page)
    await resizeCanvas(page, 940, 860)
    await expect(input).toBeFocused()
    expect(await camera(page)).toBe(typing)
    await resizeCanvas(page, 480, 400)
    await expect(input).toBeFocused()
    expect(await input.evaluate(el => {
      const box = el.getBoundingClientRect()
      const main = el.closest('main')!.getBoundingClientRect()
      return box.left >= main.left - 1 && box.right <= main.right + 1 && box.top >= main.top - 1 && box.bottom <= main.bottom + 1
    })).toBe(true)
    await page.keyboard.press(close === 'Escape' ? 'Escape' : 'Enter')
    await expect(input).toHaveCount(0)
    const expected = close === 'Enter' ? refitCode.replace(label, label + ' now') : refitCode
    expect(await settledCode(page)).toBe(expected)
    await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, expected)
    await page.evaluate(() => window.canvas.settleLayout())
    await expectFitted(page)
  })
}

async function holdSizeReports(page: Page) {
  const reports = await page.evaluateHandle(() => {
    const held: Array<() => void> = []
    const Native = window.ResizeObserver
    window.ResizeObserver = class extends Native {
      constructor(report: ResizeObserverCallback) {
        super((entries, observer) => { held.push(() => report(entries, observer)) })
      }
    }
    return held
  })
  return () => expect.poll(() => reports.evaluate(held => held.splice(0).map(run => run()).length)).toBeGreaterThan(0)
}

test('the first size report of a new canvas keeps the plus button under the pointer', async ({ page }, { project }) => {
  const release = await holdSizeReports(page)
  await mountDiagram(page, project.name, heldSequence, true)
  const alice = await point(page, 'Alice')
  const y = await point(page, 'First')
  await page.mouse.move(alice.x, y.y)
  const plus = page.locator('.mw-lifeline-plus').first()
  await expect(plus).toBeVisible()
  await release()
  await expect(plus).toBeVisible()
})

test('the first size report of a new canvas keeps the view of a label that is already open', async ({ page }, { project }) => {
  const release = await holdSizeReports(page)
  await mountDiagram(page, project.name, refitCode, true)
  const p = await point(page, 'Pack it')
  await page.mouse.dblclick(p.x, p.y)
  await expect(page.locator('main [contenteditable=true]')).toBeFocused()
  await release()
  await page.keyboard.press('End')
  await page.keyboard.type(' now')
  await page.evaluate(() => window.canvas.settleLayout())
  const typing = await camera(page)
  await page.keyboard.press('Enter')
  const expected = refitCode.replace('Pack it', 'Pack it now')
  expect(await settledCode(page)).toBe(expected)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, expected)
  await page.evaluate(() => window.canvas.settleLayout())
  expect(await camera(page)).toBe(typing)
})

test('Duplicate reveals the selected copy and toolbar without re-zooming', async ({ page }, { project }) => {
  await page.addStyleTag({ content: 'main{width:520px!important;height:580px!important}' })
  await mountDiagram(page, project.name, 'flowchart TD\n A[One] --> B[Two] --> C[Three]', true)
  await page.evaluate(() => window.canvas.zoom(1.5))
  const scale = await page.evaluate(() => window.canvas.labelLayout().scale)
  await page.locator('[data-mw-entity="node:B"]').click()
  await page.getByTitle('Duplicate').click()
  await checkEdit(page, { type: 'duplicateNode', id: 'B' })
  const selected = page.locator('.mw-selected[data-mw-entity^="node:"]')
  expect(await selected.getAttribute('data-mw-entity')).not.toBe('node:B')
  await expect(selected).toHaveText('Two')
  expect(await page.evaluate(() => window.canvas.labelLayout().scale)).toBe(scale)
  const box = (target: Locator) => target.evaluate(el => el.getBoundingClientRect().toJSON() as DOMRect)
  const bounds = await box(page.locator('main'))
  for (const target of [selected, page.locator('.mw-popover')]) {
    const drawn = await box(target)
    expect(drawn.x).toBeGreaterThanOrEqual(bounds.x)
    expect(drawn.y).toBeGreaterThanOrEqual(bounds.y)
    expect(drawn.x + drawn.width).toBeLessThanOrEqual(bounds.x + bounds.width)
    expect(drawn.y + drawn.height).toBeLessThanOrEqual(bounds.y + bounds.height)
  }
})


async function redrawDuringPress(page: Page, op: EditorOp, clockStopped = false) {
  if (!clockStopped) await stopClock(page)
  await page.evaluate(op => {
    if (!window.canvas.editor.dispatch(op)) throw Error('Could not redraw fixture')
  }, op)
  await page.clock.runFor(300)
  await page.waitForFunction(() => window.canvas.renders.length === 2)
  await page.clock.resume()
}

test('held press across redraw: the next node after Enter', async ({ page }, { project }) => {
  const code = 'flowchart TD\n  A[Start] --> B{Check}\n  B -->|yes| C[Do it]\n  C --> E[(Store)]\n'
  await mountDiagram(page, project.name, code, true)
  await page.locator('[data-mw-entity="node:C"]').dblclick()
  await page.evaluate(() => window.canvas.holdValidation())
  const start = page.locator('[data-mw-entity="node:A"]')
  const original = await start.elementHandle()
  await page.keyboard.insertText('Renamed')
  await page.evaluate(() => window.canvas.settleLayout())
  await page.keyboard.press('Enter')
  await start.hover()
  await page.mouse.down()
  expect(await original.evaluate(el => el.isConnected)).toBe(true)
  await page.evaluate(() => window.canvas.resumeValidation())
  await checkEdit(page, { type: 'renameNode', id: 'C', label: 'Renamed' })
  expect(await original.evaluate(el => el.isConnected)).toBe(false)
  await page.mouse.up()
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['node:A'])
  await expect(page.locator('.mw-popover')).toBeVisible()
})

const recolor: EditorOp = { type: 'setNodeColor', id: 'A', prop: 'fill', value: '#ef4444' }

test('held press across redraw: second click opens the intended editor', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, 'flowchart TD\n A[Start] --> B[End]', true)
  await page.locator('main').evaluate(canvas => {
    document.body.contentEditable = 'true'
    canvas.setAttribute('contenteditable', 'false')
  })
  const p = await point(page, 'Start')
  await stopClock(page)
  await page.mouse.click(p.x, p.y)
  await page.mouse.down({ clickCount: 2 })
  await redrawDuringPress(page, recolor, true)
  await page.mouse.up({ clickCount: 2 })
  await expect(page.locator('main [contenteditable=true]')).toHaveText('Start')
  await page.keyboard.insertText('First')
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toContain('A[First]')
})

test('held press across redraw: a connection drag keeps its source', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, 'flowchart TD\n A[Start] --> B[Middle] --> C[End]', true)
  const p = await point(page, 'Start')
  await page.keyboard.down('Alt')
  await page.mouse.move(p.x, p.y)
  await page.mouse.down()
  await page.mouse.move(p.x + 30, p.y + 30, { steps: 3 })
  await redrawDuringPress(page, recolor)
  const q = await point(page, 'End')
  await page.mouse.move(q.x, q.y, { steps: 3 })
  await page.mouse.up()
  await page.keyboard.up('Alt')
  await settledCode(page)
  expect(await page.evaluate(() => window.canvas.editor.result.flowchart?.edges.map(edge => edge.entityId)))
    .toEqual(['edge:A->B#0', 'edge:B->C#0', 'edge:A->C#0'])
})

async function outsideChange(page: Page, code: string, redrawn: boolean) {
  const renders = await page.evaluate(code => {
    window.canvas.editor.setCode(code, 'external')
    return window.canvas.renders.length
  }, code)
  if (!redrawn) return
  await page.clock.runFor(300)
  await page.waitForFunction(renders => window.canvas.renders.length > renders, renders)
}

const heldChart = 'flowchart LR\n A[Start] --> B[Middle] --> C[End]'
const edgeIds = (page: Page) => page.evaluate(() => window.canvas.editor.result.flowchart?.edges.map(edge => edge.entityId).sort())

for (const redrawn of [false, true]) {
  const when = redrawn ? 'after' : 'before'

  test(`a connection dragged during an outside change is written, released ${when} the redraw`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, heldChart, true)
    const from = await point(page, 'Start')
    const to = await point(page, 'End')
    await stopClock(page)
    await page.keyboard.down('Alt')
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 3 })
    await outsideChange(page, heldChart.replace('Middle', 'Center'), redrawn)
    await page.mouse.up()
    await page.keyboard.up('Alt')
    const refused = project.name === 'pele' && !redrawn
    if (refused) await expect(page.locator('main [role=status]')).toContainText('Cannot connect while the diagram updates')
    await page.clock.resume()
    expect(await settledCode(page)).toContain('B[Center]')
    expect(await edgeIds(page)).toEqual(['edge:A->B#0', ...refused ? [] : ['edge:A->C#0'], 'edge:B->C#0'])
  })

  test(`a click held during an outside change selects, released ${when} the redraw`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, heldChart, true)
    const p = await point(page, 'Start')
    await stopClock(page)
    await page.mouse.move(p.x, p.y)
    await page.mouse.down()
    await outsideChange(page, heldChart.replace('Middle', 'Center'), redrawn)
    await page.mouse.up()
    await page.clock.resume()
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['node:A'])
    await expect(page.locator('.mw-popover')).toBeVisible()
  })

  test(`a menu choice held during an outside change is applied, released ${when} the redraw`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, heldChart, true)
    await page.locator('[data-mw-entity="node:A"]').click()
    await page.getByTitle('Node shape').click()
    await page.getByTitle('Hexagon').hover()
    await stopClock(page)
    await page.mouse.down()
    await outsideChange(page, heldChart.replace('Middle', 'Center'), redrawn)
    await page.mouse.up()
    await page.clock.resume()
    await settledCode(page)
    expect(await page.evaluate(() => window.canvas.editor.result.flowchart?.nodeById.get('A')?.shape)).toBe('hexagon')
  })

  test(`a toolbar button held during an outside change acts once, released ${when} the redraw`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, heldChart, true)
    await page.locator('[data-mw-entity="node:A"]').click()
    await page.getByTitle('Duplicate', { exact: true }).hover()
    await stopClock(page)
    await page.mouse.down()
    await outsideChange(page, heldChart.replace('Middle', 'Center'), redrawn)
    await page.mouse.up()
    await page.clock.resume()
    await settledCode(page)
    expect(await page.evaluate(() => window.canvas.editor.result.flowchart?.nodes.map(node => node.label).sort()))
      .toEqual(['Center', 'End', 'Start', 'Start'])
  })

  test(`a message dragged during an outside change moves, released ${when} the redraw`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, heldSequence, true)
    const p = await point(page, 'First')
    const q = await point(page, 'Last')
    await stopClock(page)
    await page.mouse.move(p.x, p.y)
    await page.mouse.down()
    await page.mouse.move(q.x, q.y + 36, { steps: 4 })
    const changed = heldSequence.replace('Bob', 'Ben')
    await outsideChange(page, changed, redrawn)
    await page.mouse.up()
    const refused = project.name === 'pele' && !redrawn
    if (refused) await expect(page.locator('main [role=status]')).toContainText('Cannot move while the diagram updates')
    await page.clock.resume()
    expect(await settledCode(page)).toBe(refused ? changed : changed.replace(' A->>B: First\n', '') + ' A->>B: First\n')
  })
}

const checkedEdits: { name: string; op: EditorOp; act: (page: Page) => Promise<void> }[] = [
  {
    name: 'a new color',
    op: { type: 'setNodeColor', id: 'B', prop: 'fill', value: '#ef4444' },
    act: async page => {
      await page.locator('[data-mw-entity="node:B"]').click()
      await page.getByTitle('Colors').click()
      await page.getByTitle('Fill: #ef4444').click()
    },
  },
  {
    name: 'a delete',
    op: { type: 'deleteNode', id: 'C' },
    act: async page => {
      await page.locator('[data-mw-entity="node:C"]').click()
      await page.keyboard.press('Delete')
    },
  },
  {
    name: 'a new connection',
    op: { type: 'connect', source: 'A', target: 'C', line: 'solid', arrowEnd: 'arrow' },
    act: async page => {
      const from = await point(page, 'Start')
      const to = await point(page, 'End')
      await page.keyboard.down('Alt')
      await page.mouse.move(from.x, from.y)
      await page.mouse.down()
      await page.mouse.move(to.x, to.y, { steps: 3 })
      await page.mouse.up()
      await page.keyboard.up('Alt')
    },
  },
]

for (const { name, op, act } of checkedEdits) {
  test(`${name} is kept when an outside change lands during its check`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, heldChart, true)
    await page.evaluate(() => window.canvas.holdValidation())
    await act(page)
    expect(await page.evaluate(() => window.canvas.changes)).toEqual([])
    const outside = heldChart.replace('Middle', 'Center')
    await page.evaluate(code => {
      window.canvas.editor.setCode(code, 'external')
      window.canvas.resumeValidation()
    }, outside)
    const both = await page.evaluate(({ op, outside }) => window.canvas.expected(op, outside), { op, outside })
    expect(await settledCode(page)).toBe(both)
    expect(await page.evaluate(() => window.canvas.changes)).toEqual([outside, both])
  })
}

const arrivingEdits: typeof checkedEdits = [
  ...checkedEdits,
  {
    name: 'a new name',
    op: { type: 'renameNode', id: 'B', label: 'Finish' },
    act: async page => {
      await page.locator('[data-mw-entity="node:B"]').dblclick()
      await page.keyboard.type('Finish')
      await page.keyboard.press('Enter')
    },
  },
]

const arriveDuringCheck = (page: Page, outside: string[]) => page.evaluate(outside => {
  const written = window.canvas.view.whenWritesSettle()
  for (const code of outside) {
    const { port1, port2 } = new MessageChannel()
    port1.onmessage = () => window.canvas.editor.setCode(code, 'external')
    port2.postMessage(null)
  }
  window.canvas.resumeValidation()
  return written
}, outside)

for (const arriving of [1, 3]) for (const { name, op, act } of arrivingEdits) {
  test(`${name} is written after ${arriving === 1 ? 'an outside change that arrives' : `${arriving} outside changes that arrive`} during its check`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, heldChart, true)
    await page.evaluate(() => window.canvas.holdValidation())
    await act(page)
    expect(await page.evaluate(() => window.canvas.changes)).toEqual([])
    const outside = ['Began', 'Begins', 'Begun'].slice(0, arriving).map(text => heldChart.replace('Start', text))
    const written = await arriveDuringCheck(page, outside)
    const both = await page.evaluate(({ op, from }) => window.canvas.expected(op, from), { op, from: outside.at(-1)! })
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(both)
    expect(written).toBe(true)
    expect(await settledCode(page)).toBe(both)
    expect(await page.evaluate(() => window.canvas.changes)).toEqual([...outside, both])
  })
}

const mindmap = 'mindmap\n  root((Product))\n    Design\n      Colors\n    Build\n'
const treeAfter = (lines: string) => `mindmap\n  root((Product))\n${lines}`

for (const { how, act, name, saved } of [
  { how: 'the toolbar', act: (page: Page) => page.getByTitle('Add child (Tab)').click(), name: 'a child', saved: treeAfter('    Design\n      Colors\n      Icons\n    Build\n') },
  { how: 'Tab', act: (page: Page) => page.keyboard.press('Tab'), name: 'a child', saved: treeAfter('    Design\n      Colors\n      Icons\n    Build\n') },
  { how: 'the toolbar', act: (page: Page) => page.getByTitle('Add sibling (Shift+Enter)').click(), name: 'a sibling', saved: treeAfter('    Design\n      Colors\n    Icons\n    Build\n') },
  { how: 'Shift+Enter', act: (page: Page) => page.keyboard.press('Shift+Enter'), name: 'a sibling', saved: treeAfter('    Design\n      Colors\n    Icons\n    Build\n') },
]) {
  test(`${how} adds ${name} to a mindmap node and opens it for typing`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, mindmap, true)
    await page.locator('[data-mw-entity="item:2"]').first().click()
    await act(page)
    await page.keyboard.type('Icons')
    await page.keyboard.press('Enter')
    expect(await settledCode(page)).toBe(saved)
    await page.evaluate(() => window.canvas.editor.undo())
    await page.evaluate(() => window.canvas.editor.undo())
    expect(await settledCode(page)).toBe(mindmap)
  })
}

test('a mindmap grows from the keyboard without waiting for a redraw', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, mindmap, true)
  await page.locator('[data-mw-entity="item:4"]').first().click()
  for (const [key, text] of [['Tab', 'Tests'], ['Shift+Enter', 'Release'], ['Tab', 'Notes']]) {
    await page.keyboard.press(key)
    await page.keyboard.insertText(text)
    await page.keyboard.press('Enter')
  }
  expect(await settledCode(page)).toBe(treeAfter('    Design\n      Colors\n    Build\n      Tests\n      Release\n        Notes\n'))
  await expect(page.locator('main [role=status]')).toBeEmpty()
})

test('text for a new mindmap node is kept while the node before it is still being written', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, mindmap, true)
  await page.locator('[data-mw-entity="item:4"]').first().click()
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.press('Tab')
  await page.keyboard.insertText('Tests')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  await page.keyboard.insertText('No')
  await page.evaluate(() => window.canvas.resumeValidation())
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('Tests')
  await page.keyboard.insertText('tes')
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(treeAfter('    Design\n      Colors\n    Build\n      Tests\n        Notes\n'))
})

for (const opened of [false, true]) test(`Tab in a new mindmap node saves its name and adds a child, ${opened ? 'typed into the label' : 'typed before the label opens'}`, async ({ page }, { project }) => {
  await mountDiagram(page, project.name, mindmap, true)
  await page.locator('[data-mw-entity="item:4"]').first().click()
  if (!opened) await page.evaluate(() => window.canvas.holdValidation())
  for (const text of ['Tests', 'Unit', 'Fast']) {
    await page.keyboard.press('Tab')
    if (opened) await expect(page.locator('main [contenteditable=true]')).toHaveText('New idea')
    else await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
    await page.keyboard.insertText(text)
  }
  await page.keyboard.press('Enter')
  if (!opened) await page.evaluate(() => window.canvas.resumeValidation())
  expect(await settledCode(page)).toBe(treeAfter('    Design\n      Colors\n    Build\n      Tests\n        Unit\n          Fast\n'))
})

test('Tab in a mindmap label that is refused keeps it open and adds nothing', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, mindmap, true)
  await page.locator('[data-mw-entity="item:4"]').first().dblclick()
  const label = page.locator('main [contenteditable=true]')
  await expect(label).toHaveText('Build')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Tab')
  await expect(label).toBeFocused()
  expect(await settledCode(page)).toBe(mindmap)
})

for (const { key, saved } of [
  { key: 'Tab', saved: treeAfter('    Design\n      Colors\n    Build\n      New idea\n') },
  { key: 'Enter', saved: treeAfter('    Design\n      Colors\n    Build\n    New idea\n') },
]) test(`holding ${key === 'Tab' ? key : 'Shift+Enter'} adds one mindmap node`, async ({ page }, { project }) => {
  await mountDiagram(page, project.name, mindmap, true)
  await page.locator('[data-mw-entity="item:4"]').first().click()
  if (key === 'Enter') await page.keyboard.down('Shift')
  for (let i = 0; i < 8; i++) {
    await page.keyboard.down(key)
    await page.waitForTimeout(30)
  }
  await page.keyboard.up(key)
  if (key === 'Enter') await page.keyboard.up('Shift')
  expect(await settledCode(page)).toBe(saved)
})

test('someone who tabs through the page reaches the toolbar of a selected mindmap node and changes nothing', async ({ page, browserName }, { project }) => {
  test.skip(browserName === 'webkit', 'Tab skips buttons in WebKit')
  await mountDiagram(page, project.name, mindmap, true)
  await page.evaluate(() => {
    const before = document.createElement('button')
    before.id = 'before'
    document.body.prepend(before)
    before.focus()
    window.canvas.editor.setSelection(['item:4'])
  })
  await expect(page.getByTitle('Add child (Tab)')).toBeVisible()
  for (let i = 0; i < 12; i++) {
    if (await page.evaluate(() => !!document.activeElement?.closest('.mw-popover'))) break
    await page.keyboard.press('Tab')
  }
  expect(await page.evaluate(() => !!document.activeElement?.closest('.mw-popover'))).toBe(true)
  expect(await settledCode(page)).toBe(mindmap)
})

test('Alt+F10 moves from a selected mindmap node to its toolbar, and Escape back', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, mindmap, true)
  await page.locator('[data-mw-entity="item:4"]').first().click()
  await page.keyboard.press('Alt+F10')
  await expect(page.locator('.mw-popover button').first()).toBeFocused()
  await page.evaluate(() => {
    const reached: string[] = []
    document.addEventListener('keydown', event => reached.push(event.key))
    Object.assign(window, { reached })
  })
  await page.keyboard.press('Escape')
  await expect(page.locator('main')).toBeFocused()
  expect(await page.evaluate(() => (window as unknown as { reached: string[] }).reached)).toEqual([])
  await expect(page.locator('.mw-popover button').first()).toBeVisible()
  expect(await settledCode(page)).toBe(mindmap)
  await page.keyboard.press('Tab')
  await page.keyboard.type('Tests')
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(treeAfter('    Design\n      Colors\n    Build\n      Tests\n'))
})

test('the name of a new mindmap node is kept when someone renames its parent meanwhile', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, mindmap, true)
  await page.locator('[data-mw-entity="item:4"]').first().click()
  await page.evaluate(() => {
    window.canvas.editor.on('change', ({ origin, code }) => {
      if (origin === 'canvas' && code.includes('New idea')) queueMicrotask(() => window.canvas.editor.setCode(window.canvas.editor.code.replace('Build', 'Make'), 'external'))
    })
  })
  await page.keyboard.press('Tab')
  await page.keyboard.insertText('Tests')
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(treeAfter('    Design\n      Colors\n    Make\n      Tests\n'))
})

test('nodes added in a row are all kept while someone else never stops typing', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, mindmap, true)
  await page.locator('[data-mw-entity="item:4"]').first().click()
  await page.evaluate(() => {
    const { editor } = window.canvas
    const type = () => editor.setCode(editor.code.replace(/Design(x*)/, 'Design$1x'), 'external')
    Object.assign(window, { typing: setInterval(type, 70) })
  })
  for (const text of ['One', 'Two', 'Three']) {
    await page.keyboard.press('Shift+Enter')
    await page.keyboard.type(text, { delay: 20 })
    await page.keyboard.press('Enter')
  }
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('Three')
  await page.evaluate(() => clearInterval((window as unknown as { typing: number }).typing))
  const saved = await settledCode(page)
  expect(saved).toMatch(/Designx+/)
  expect(saved.replace(/Designx+/, 'Design')).toBe(treeAfter('    Design\n      Colors\n    Build\n    One\n    Two\n    Three\n'))
})

test('a node added while someone else interrupts the name before it is kept', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, mindmap, true)
  await page.locator('[data-mw-entity="item:4"]').first().dblclick()
  await expect(page.locator('main [contenteditable=true]')).toHaveText('Build')
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.insertText('Make')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.insertText('Ship')
  await page.keyboard.press('Enter')
  await page.evaluate(() => {
    const { editor } = window.canvas
    editor.setCode(editor.code.replace('Colors', 'Icons'), 'external')
  })
  await page.waitForFunction(() => window.canvas.checkedSources.some(source => source.includes('Icons') && source.includes('Make')))
  await page.evaluate(() => window.canvas.resumeValidation())
  expect(await settledCode(page)).toBe(treeAfter('    Design\n      Icons\n    Make\n    Ship\n'))
})

for (const { name, meanwhile, saved, notice } of [
  { name: 'is undone', meanwhile: 'undo', saved: mindmap, notice: 'Discarded "Tests"' },
  { name: 'gets another name from someone else', meanwhile: 'external', saved: treeAfter('    Design\n      Colors\n    Build\n      Specs\n'), notice: 'Discarded "Tests"' },
  { name: 'gets another name in the source', meanwhile: 'code', saved: treeAfter('    Design\n      Colors\n    Build\n      Specs\n'), notice: 'Discarded "Tests"' },
]) test(`the typed name of a new mindmap node goes nowhere else when the node ${name}`, async ({ page }, { project }) => {
  await mountDiagram(page, project.name, mindmap, true)
  const notices = await recordNotices(page)
  await page.locator('[data-mw-entity="item:4"]').first().click()
  await page.evaluate(meanwhile => {
    const { editor } = window.canvas
    window.canvas.holdValidation()
    const off = editor.on('change', ({ code }) => {
      if (!code.includes('New idea')) return
      off()
      queueMicrotask(() => meanwhile === 'undo' ? editor.undo() : editor.setCode(code.replace('New idea', 'Specs'), meanwhile as 'external' | 'code'))
    })
  }, meanwhile)
  await page.keyboard.press('Tab')
  await page.keyboard.insertText('Tests')
  await page.keyboard.press('Enter')
  expect(await page.evaluate(() => {
    const written = window.canvas.view.whenWritesSettle()
    window.canvas.resumeValidation()
    return written
  })).toBe(false)
  expect(await settledCode(page)).toBe(saved)
  expect(await notices()).toContain(notice)
})

test('the typed name of a new kanban card does not go to a card that replaces it', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, 'kanban\n todo[To do]\n  a[Write docs]\n  b[Test]\n', true)
  const notices = await recordNotices(page)
  const { x, y } = await point(page, 'Write docs')
  await page.mouse.click(x, y)
  await page.evaluate(() => {
    const { editor } = window.canvas
    window.canvas.holdValidation()
    const off = editor.on('change', ({ code }) => {
      if (!code.includes('[New card]')) return
      off()
      queueMicrotask(() => editor.setCode(code.replace('  [New card]\n  b[Test]', '  other[New card]\n  b[Try]'), 'external'))
    })
  })
  await page.getByTitle('Add card below').click()
  await page.keyboard.insertText('Second')
  await page.keyboard.press('Enter')
  await page.evaluate(() => window.canvas.resumeValidation())
  expect(await settledCode(page)).toBe('kanban\n todo[To do]\n  a[Write docs]\n  other[New card]\n  b[Try]\n')
  expect(await notices()).toContain('Discarded "Second"')
})

test('the typed name of a new mindmap node is named when someone replaces the diagram meanwhile', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, mindmap, true)
  const notices = await recordNotices(page)
  await page.locator('[data-mw-entity="item:4"]').first().click()
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.press('Tab')
  await page.keyboard.insertText('Tests')
  await page.keyboard.press('Enter')
  const other = 'flowchart LR\n X[Other] --> Y[Diagram]\n'
  await page.evaluate(code => {
    window.canvas.editor.setCode(code, 'external')
    window.canvas.resumeValidation()
  }, other)
  expect(await settledCode(page)).toBe(other)
  expect(await notices()).toContain('Discarded "Tests"')
})

for (const { name, id, rows } of [
  { name: 'its parent', id: 'item:4', rows: ['    Build\n', '    Alpha\n    Beta\n'] },
  { name: 'its parent and the node after it', id: 'item:2', rows: ['    Design\n      Icons\n    Build\n', '    Alpha\n    Beta\n'] },
]) test(`a mindmap node added while it waits for the drawing goes nowhere when someone replaces ${name}`, async ({ page }, { project }) => {
  await mountDiagram(page, project.name, mindmap, true)
  const notices = await recordNotices(page)
  await page.locator(`[data-mw-entity="${id}"]`).first().click()
  await page.evaluate(() => {
    window.canvas.pauseRendering()
    window.canvas.editor.setCode(window.canvas.editor.code.replace('Colors', 'Icons'), 'external')
  })
  await page.keyboard.press('Tab')
  await page.keyboard.insertText('Tests')
  await page.keyboard.press('Enter')
  const outside = treeAfter('    Design\n      Icons\n    Build\n').replace(rows[0], rows[1])
  await page.evaluate(code => window.canvas.editor.setCode(code, 'external'), outside)
  await expect.poll(() => page.evaluate(() => window.canvas.renderHeld())).toBe(true)
  await page.evaluate(() => {
    while (window.canvas.renderHeld()) window.canvas.releaseRender()
  })
  expect(await settledCode(page)).toBe(outside)
  expect(await notices()).toContain('Discarded "Tests"')
})

test('nothing is added under a mindmap node that someone has just replaced', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, mindmap, true)
  const notices = await recordNotices(page)
  await page.locator('[data-mw-entity="item:4"]').first().click()
  await expect(page.getByTitle('Add child (Tab)', { exact: true })).toBeVisible()
  const replaced = mindmap.replace('    Build\n', '    Alpha\n    Beta\n')
  await page.evaluate(code => {
    window.canvas.pauseRendering()
    window.canvas.editor.setCode(code, 'external')
  }, replaced)
  await expect.poll(() => page.evaluate(() => window.canvas.renderHeld())).toBe(true)
  await page.keyboard.press('Tab')
  await page.keyboard.insertText('Tests')
  await page.keyboard.press('Enter')
  await page.evaluate(() => {
    while (window.canvas.renderHeld()) window.canvas.releaseRender()
  })
  expect(await settledCode(page)).toBe(replaced)
  expect(await notices()).toContain('Discarded "Tests"')
})

test('a mindmap node takes a child again once a change to it has been taken back', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, mindmap, true)
  await page.locator('[data-mw-entity="item:4"]').first().click()
  await expect(page.getByTitle('Add child (Tab)', { exact: true })).toBeVisible()
  await page.evaluate(code => {
    const { editor, view } = window.canvas
    editor.setCode(code.replace('Colors', 'Colorz').replace('Build', 'Guild'), 'external')
    editor.setCode(code, 'external')
    return view.render()
  }, mindmap)
  await page.keyboard.press('Tab')
  await page.keyboard.insertText('Tests')
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(treeAfter('    Design\n      Colors\n    Build\n      Tests\n'))
})

test('a child goes under the node that is marked after changes have been taken back', async ({ page }, { project }) => {
  const code = treeAfter('    Design\n      Colors\n    Build\n    Road\n')
  await mountDiagram(page, project.name, code, true)
  const { x, y } = await point(page, 'Build')
  await page.mouse.click(x, y)
  await expect(page.getByTitle('Add child (Tab)', { exact: true })).toBeVisible()
  await page.evaluate(code => {
    const { editor, view } = window.canvas
    for (const rows of ['    Guild\n    Load\n', '    Load\n    Guild\n', '    Build\n    Road\n']) editor.setCode(code.replace('    Build\n    Road\n', rows), 'external')
    return view.render()
  }, code)
  const marked = await page.evaluate(() => {
    const id = window.canvas.editor.selection[0]
    return document.querySelector(`main [data-mw-entity="${id}"]`)?.textContent?.trim()
  })
  await page.keyboard.press('Tab')
  await page.keyboard.insertText('Tests')
  await page.keyboard.press('Enter')
  expect(marked).toMatch(/^(Build|Road)$/)
  expect(await settledCode(page)).toBe(code.replace(`    ${marked}\n`, `    ${marked}\n      Tests\n`))
})

test('a child that finds its mindmap node replaced counts as not written, also without a name', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, mindmap, true)
  await page.locator('[data-mw-entity="item:4"]').first().click()
  await expect(page.getByTitle('Add child (Tab)', { exact: true })).toBeVisible()
  await page.evaluate(code => {
    window.canvas.pauseRendering()
    window.canvas.editor.setCode(code, 'external')
  }, mindmap.replace('    Build\n', '    Alpha\n    Beta\n'))
  await expect.poll(() => page.evaluate(() => window.canvas.renderHeld())).toBe(true)
  await page.keyboard.press('Tab')
  expect(await page.evaluate(() => {
    const written = window.canvas.view.whenWritesSettle()
    while (window.canvas.renderHeld()) window.canvas.releaseRender()
    return written
  })).toBe(false)
})

for (const { kind, code, text, title, label, next = label, saved } of [
  { kind: 'mindmap node', code: mindmap, text: 'Build', title: 'Add sibling (Shift+Enter)', label: 'New idea', next: 'New idea 2', saved: / {4}Build\n {4}New idea\n {4}Second\n$/ },
  { kind: 'shape', code: 'flowchart LR\n A[Start] --> B[End]\n', text: 'Start', title: 'Add connected shape', label: 'New node', saved: / A --> (\w+)\[New node\]\n \1 --> \w+\[Second\]\n/ },
  { kind: 'Gantt task', code: 'gantt\n dateFormat YYYY-MM-DD\n section Dock\n Survey :a1, 2026-01-05, 5d\n', text: 'Survey', title: 'Add task below', label: 'New task', saved: / New task :5d\n Second :5d\n$/ },
  { kind: 'kanban card', code: 'kanban\n todo[To do]\n  a[Write docs]\n', text: 'Write docs', title: 'Add card below', label: 'New card', next: 'New card 2', saved: / {2}\[New card\]\n {2}\["?Second"?\]\n$/ },
  { kind: 'timeline event', code: 'timeline\n 2026 : Launch\n 2027 : Grow\n', text: 'Launch', title: 'Add event', label: 'New event', next: 'New event 2', saved: /: New event\n {6}: Second\n 2027/ },
]) test(`a second ${kind} opens for typing although the first one kept its name`, async ({ page }, { project }) => {
  await mountDiagram(page, project.name, code, true)
  const { x, y } = await point(page, text)
  await page.mouse.click(x, y)
  const input = page.locator('main [contenteditable=true]')
  await page.getByTitle(title, { exact: true }).click()
  await expect(input).toHaveText(label)
  await page.keyboard.press('Escape')
  await settledCode(page)
  await page.evaluate(() => window.canvas.settleLayout())
  await page.getByTitle(title, { exact: true }).click()
  await expect(input).toHaveText(next)
  await page.keyboard.type('Second')
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toMatch(saved)
  await expect(page.locator('main [role=status]')).toBeEmpty()
})

test('a new mindmap node that cannot be drawn is refused with its typed name', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, mindmap, true)
  await page.evaluate(() => window.canvas.share('New idea'))
  const notices = await recordNotices(page)
  await page.locator('main [data-mw-entity="item:4"]').first().click()
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.press('Tab')
  await page.keyboard.insertText('Tests')
  await page.keyboard.press('Enter')
  await page.evaluate(() => window.canvas.resumeValidation())
  expect(await settledCode(page)).toBe(mindmap)
  expect(await notices()).toContain('Discarded "Tests": this item cannot be added safely')
  await expect(page.locator('main').getByTitle('Add child (Tab)')).toBeVisible()
})

test('a sibling typed for the root of a mindmap is refused with the reason', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, mindmap, true)
  const notices = await recordNotices(page)
  await page.locator('[data-mw-entity="item:1"]').first().dblclick()
  await expect(page.locator('main [contenteditable=true]')).toHaveText('Product')
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.insertText('Thing')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.insertText('Two')
  await page.keyboard.press('Enter')
  await page.evaluate(() => window.canvas.resumeValidation())
  expect(await settledCode(page)).toBe(mindmap.replace('Product', 'Thing'))
  expect(await notices()).toContain('Discarded "Two": a mindmap has one root')
})

test('Tab builds a branch right after the source line of a node was edited', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, mindmap, true)
  await page.locator('[data-mw-entity="item:4"]').first().click()
  await page.getByTitle('Edit line', { exact: true }).click()
  await expect(page.locator('main [contenteditable=true]')).toHaveText('Build')
  await page.keyboard.press('ControlOrMeta+a')
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.insertText('Make')
  await page.keyboard.press('Enter')
  for (const text of ['One', 'Two']) {
    await page.keyboard.press('Tab')
    await page.keyboard.insertText(text)
  }
  await page.keyboard.press('Enter')
  await page.evaluate(() => window.canvas.resumeValidation())
  expect(await settledCode(page)).toBe(treeAfter('    Design\n      Colors\n    Make\n      One\n        Two\n'))
})

test('Tab in the source line of a mindmap node adds nothing', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, mindmap, true)
  await page.locator('[data-mw-entity="item:4"]').first().click()
  await page.getByTitle('Edit line', { exact: true }).click()
  await expect(page.locator('main [contenteditable=true]')).toHaveText('Build')
  await page.keyboard.press('Tab')
  expect(await settledCode(page)).toBe(mindmap)
})

test('the name of a new mindmap node never lands in a label that is refused late', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, mindmap, true)
  await page.evaluate(() => window.canvas.share('Renamed'))
  await page.locator('main [data-mw-entity="item:4"]').first().dblclick()
  await expect(page.locator('main [contenteditable=true]')).toHaveText('Build')
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.insertText('Renamed')
  await page.keyboard.press('Tab')
  await page.keyboard.insertText('Child')
  await page.keyboard.press('Enter')
  await page.evaluate(() => window.canvas.resumeValidation())
  await expect(page.locator('main [role=status]')).toContainText('Discarded "Child"')
  expect(await settledCode(page)).toBe(mindmap)
  await expect(page.locator('main [contenteditable=true]')).toHaveText('Renamed')
  await expect(page.locator('main [contenteditable=true]')).toBeFocused()
})

test('a sibling follows the first child of a mindmap root without a pause', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, 'mindmap\n  root((Product))\n', true)
  await page.locator('[data-mw-entity="item:1"]').first().click()
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.press('Tab')
  await page.keyboard.insertText('One')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.insertText('Two')
  await page.keyboard.press('Enter')
  await page.evaluate(() => window.canvas.resumeValidation())
  expect(await settledCode(page)).toBe('mindmap\n  root((Product))\n    One\n    Two\n')
})

test('the root of a mindmap gets children but no sibling', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, mindmap, true)
  await page.locator('[data-mw-entity="item:1"]').first().click()
  await expect(page.getByTitle('Add child (Tab)')).toBeVisible()
  await expect(page.getByTitle('Add sibling (Shift+Enter)')).toHaveCount(0)
  await page.keyboard.press('Shift+Enter')
  await expect(page.locator('main [role=status]')).toContainText('A mindmap has one root')
  expect(await settledCode(page)).toBe(mindmap)
})

test('Tab leaves a mindmap that has no selected node or is read-only', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, mindmap, true)
  const node = page.locator('[data-mw-entity="item:2"]').first()
  const tabMovesFocus = async () => {
    await page.evaluate(() => {
      const moved = new Promise<boolean>(resolve => {
        window.addEventListener('keydown', event => resolve(!event.defaultPrevented), { once: true })
      })
      Object.assign(window, { moved })
    })
    await page.keyboard.press('Tab')
    return page.evaluate(() => (window as unknown as { moved: Promise<boolean> }).moved)
  }
  await node.click()
  await page.keyboard.press('Escape')
  expect(await tabMovesFocus()).toBe(true)
  await page.evaluate(() => window.canvas.view.setReadOnly(true))
  await node.click()
  expect(await tabMovesFocus()).toBe(true)
  expect(await settledCode(page)).toBe(mindmap)
})

test('a child added while someone else edits the mindmap lands under the same node', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, mindmap, true)
  await page.locator('[data-mw-entity="item:2"]').first().click()
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.press('Tab')
  await page.keyboard.type('Icons')
  const outside = mindmap.replace('    Design', '    Research\n    Design')
  await arriveDuringCheck(page, [outside])
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(outside.replace('      Colors\n', '      Colors\n      Icons\n'))
})

for (const { name, code, text, title, saved } of [
  {
    name: 'a shape connected to the selected one', text: 'Middle', title: 'Add connected shape',
    code: 'flowchart LR\n A[Start] --> B[Middle]\n B --> C[End]\n',
    saved: /^flowchart LR\n A\[Start\] --> B\[Middle\]\n B --> \w+\[Added\]\n B --> C\[End\]\n$/,
  },
  {
    name: 'a Gantt task below the selected one', text: 'Survey', title: 'Add task below',
    code: 'gantt\n dateFormat YYYY-MM-DD\n section Dock\n Survey :a1, 2026-01-05, 5d\n Repair :after a1, 7d\n',
    saved: /5d\n Added :5d\n Repair/,
  },
  {
    name: 'a kanban card below the selected one', text: 'Write docs', title: 'Add card below',
    code: 'kanban\n todo[To do]\n  a[Write docs]\n  b[Test]\n done[Done]\n  c[Ship]\n',
    saved: /  a\[Write docs\]\n  \["?Added"?\]\n  b\[Test\]/,
  },
  {
    name: 'a kanban card to the selected column', text: 'To do', title: 'Add card',
    code: 'kanban\n todo[To do]\n  a[Write docs]\n  b[Test]\n done[Done]\n  c[Ship]\n',
    saved: /  b\[Test\]\n  \["?Added"?\]\n done\[Done\]/,
  },
  {
    name: 'a timeline event to the selected period', text: 'Launch', title: 'Add event',
    code: 'timeline\n title Plan\n 2026 : Launch\n 2027 : Grow\n',
    saved: / 2026 : Launch\n {6}: Added\n 2027 : Grow/,
  },
]) {
  test(`the toolbar adds ${name} and opens it for typing`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    const { x, y } = await point(page, text)
    await page.mouse.click(x, y)
    await page.getByTitle(title, { exact: true }).click()
    await page.keyboard.type('Added')
    await page.keyboard.press('Enter')
    expect(await settledCode(page)).toMatch(saved)
    await expect(page.locator('main [role=status]')).toBeEmpty()
    await page.evaluate(() => { while (window.canvas.editor.undo()); })
    expect(await settledCode(page)).toBe(code)
  })
}

test('a flowchart whose styled connections cannot be counted has no button to add a shape', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, 'flowchart LR\n A[Start] --> B[End]\n X --> Y; linkStyle 1 stroke:red\n', true)
  const { x, y } = await point(page, 'Start')
  await page.mouse.click(x, y)
  await expect(page.getByTitle('Duplicate', { exact: true })).toBeVisible()
  await expect(page.getByTitle('Add connected shape')).toHaveCount(0)
})

test('edits a label beside another flowchart statement without rewriting its neighbors', async ({ page }, { project }) => {
  const code = 'flowchart LR\n  %% Keep this\n  A[Draft] --> B{Review}; B --> C[Publish]\n'
  await mountDiagram(page, project.name, code, true)
  const { x, y } = await linePoint(page, 'Publish')
  await page.mouse.dblclick(x, y)
  await expect(page.locator('main [contenteditable=true]')).toHaveText('Publish')
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('Send')
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(code.replace('Publish', 'Send'))
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.code?.includes('Send'))
  await linePoint(page, 'Send')
  await page.keyboard.press('ControlOrMeta+z')
  expect(await settledCode(page)).toBe(code)
})

test('a new shape does not take the name of one on a line with two connections', async ({ page }, { project }) => {
  const code = 'flowchart LR\n C[Keep] --> D; E --> F\n A[Start] --> B[End]\n'
  await mountDiagram(page, project.name, code, true)
  const { x, y } = await point(page, 'Start')
  await page.mouse.click(x, y)
  await page.getByTitle('Add connected shape').click()
  await page.keyboard.type('Added')
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(code + ' A --> G[Added]\n')
  const drawing = page.locator('main .mw-svg-host')
  await expect(drawing.getByText('Added', { exact: true }).first()).toBeVisible()
  await expect(drawing.getByText('Keep', { exact: true }).first()).toBeVisible()
})

test('a connection that is drawn but refused says so', async ({ page }, { project }) => {
  const code = 'flowchart LR\n A[Start] --> B[End]\n X --> Y; linkStyle 1 stroke:red\n'
  await mountDiagram(page, project.name, code, true)
  const from = await point(page, 'End')
  const to = await point(page, 'Start')
  await page.keyboard.down('Alt')
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 4 })
  await page.mouse.up()
  await page.keyboard.up('Alt')
  await expect(page.locator('main [role=status]')).toContainText('Cannot connect these safely')
  expect(await settledCode(page)).toBe(code)
})

test('a Gantt chart that refers to a task by its number has no button to add one', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, 'gantt\n dateFormat YYYY-MM-DD\n section Dock\n Survey :2026-01-05, 5d\n Repair :r1, after task1, 7d\n', true)
  const { x, y } = await point(page, 'Survey')
  await page.mouse.click(x, y)
  await expect(page.getByTitle('Rename task')).toBeVisible()
  await expect(page.getByTitle('Add task below')).toHaveCount(0)
})

test('text still being typed counts as not written when an outside change takes its label', async ({ page }, { project }) => {
  test.skip(project.name === 'pele', 'Pele checks text only once the label is left')
  await mountDiagram(page, project.name, heldChart, true)
  await page.locator('[data-mw-entity="node:B"]').dblclick()
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.type('Mine')
  await page.waitForFunction(() => window.canvas.checkedSources.some(source => source.includes('Mine')))
  const outside = heldChart.replace('Middle', 'Theirs')
  expect(await arriveDuringCheck(page, [outside])).toBe(false)
  expect(await settledCode(page)).toBe(outside)
})

test('a label typed while another edit is checked is not called discarded when it is written', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, heldChart, true)
  const p = await point(page, 'End')
  await page.evaluate(() => window.canvas.holdValidation())
  await checkedEdits[0].act(page)
  await page.mouse.dblclick(p.x, p.y)
  await page.keyboard.type('Mine')
  await page.keyboard.press('Enter')
  await page.evaluate(() => {
    window.canvas.resumeValidation()
    window.canvas.holdValidation()
  })
  await page.waitForFunction(() => window.canvas.checkedSources.some(source => source.includes('Mine')))
  expect(await page.evaluate(() => {
    const { editor } = window.canvas
    editor.setCode(editor.code.replace('Start', 'Began'), 'external')
    return document.querySelector('main [role=status]')?.textContent
  })).toBe('')
  await page.evaluate(() => window.canvas.resumeValidation())
  const code = await settledCode(page)
  expect(code).toContain('A[Began] --> B[Middle] --> C[Mine]')
  expect(code).toContain('style B fill:#ef4444')
  await expect(page.locator('main [role=status]')).toBeEmpty()
})

test('the host hears of an edit before the canvas measures lines for its toolbar', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, 'flowchart TD\n A[Start] --> B[Middle]\n A --> C[End]\n B --> D[Last]\n C --> D', true)
  await page.locator('[data-mw-entity="node:B"]').click()
  await page.getByTitle('Colors').click()
  await page.evaluate(() => {
    const seen = { measured: 0, atChange: -1 }
    const measure = SVGPathElement.prototype.getPointAtLength
    SVGPathElement.prototype.getPointAtLength = function (at) {
      seen.measured++
      return measure.call(this, at)
    }
    const { editor } = window.canvas
    const dispatch = editor.dispatch.bind(editor)
    editor.dispatch = (...args) => {
      seen.measured = 0
      return dispatch(...args)
    }
    editor.on('change', () => { seen.atChange = seen.measured })
    Object.assign(window, { seen })
  })
  await page.getByTitle('Fill: #ef4444').click()
  await settledCode(page)
  const seen = await page.evaluate(() => (window as unknown as { seen: { measured: number; atChange: number } }).seen)
  expect(seen.atChange).toBe(0)
  expect(seen.measured).toBeGreaterThan(0)
})

test('an edit is checked again when an outside change arrives during its check', async ({ page }, { project }) => {
  test.skip(project.name === 'pele', 'Pele draws without the hook that spoils a drawing')
  const code = 'flowchart LR\n A[Start] --> B[Middle]\n B --> C[End]\n D[Other]'
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => {
    window.canvas.distortRenders('A[Began] --> B[Middle]\n D[', 'Other')
    window.canvas.holdValidation()
  })
  await checkedEdits[1].act(page)
  const outside = code.replace('Start', 'Began')
  expect(await arriveDuringCheck(page, [outside])).toBe(false)
  await expect(page.locator('main [role=status]')).toContainText('Discarded the edit')
  expect(await settledCode(page)).toBe(outside)
  expect(await page.evaluate(() => window.canvas.changes)).toEqual([outside])
})

test('an edit under check is dropped with a notice when an outside change removes its node', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, heldChart, true)
  await page.evaluate(() => window.canvas.holdValidation())
  await checkedEdits[0].act(page)
  const code = 'flowchart LR\n A[Start] --> C[End]'
  const written = await page.evaluate(async code => {
    const written = window.canvas.view.whenWritesSettle()
    window.canvas.editor.setCode(code, 'external')
    window.canvas.resumeValidation()
    return written
  }, code)
  expect(written).toBe(false)
  expect(await settledCode(page)).toBe(code)
  await expect(page.locator('main [role=status]')).toContainText('Discarded the edit')
})

const messages = ['First', 'Second', 'Third', 'Fourth'].map((text, i) => ` A${i % 2 ? '-->>' : '->>'}B: ${text}\n`)
const fourMessages = 'sequenceDiagram\n participant A as Alice\n participant B as Bob\n' + messages.join('')
const parallelLinks = 'flowchart LR\n A -->|one| B\n A -->|two| B\n B --> C\n'

for (const { name, code, label, outside } of [
  {
    name: 'a message removed next to one that is rewritten',
    code: fourMessages, label: 'Second',
    outside: fourMessages.replace(messages[1], '').replace('Third', 'Third by Ann'),
  },
  {
    name: 'a message inserted above one that is rewritten',
    code: fourMessages, label: 'Second',
    outside: fourMessages.replace(messages[1], ' A->>B: New by Ann\n A-->>B: Second!\n'),
  },
  {
    name: 'a link removed next to a parallel one that is rewritten',
    code: parallelLinks, label: 'one',
    outside: 'flowchart LR\n A -->|two by Ann| B\n B --> C\n',
  },
]) {
  for (const waiting of ['its check', 'the redraw']) {
    test(`a delete that waits for ${waiting} spares ${name}`, async ({ page }, { project }) => {
      await mountDiagram(page, project.name, code, true)
      const p = await point(page, label)
      await page.mouse.click(p.x, p.y)
      expect(await page.evaluate(() => window.canvas.editor.selection)).toHaveLength(1)
      const change = () => page.evaluate(code => window.canvas.editor.setCode(code, 'external'), outside)
      if (waiting === 'its check') {
        await page.evaluate(() => window.canvas.holdValidation())
        await page.keyboard.press('Delete')
        await change()
        await page.evaluate(() => window.canvas.resumeValidation())
      } else {
        await stopClock(page)
        await change()
        await page.keyboard.press('Delete')
        await page.clock.resume()
      }
      expect(await settledCode(page)).toBe(outside)
      await expect(page.locator('main [role=status]')).toContainText(/Discarded the edit|Cannot delete/)
    })
  }
}

test('a message can be reversed while someone else types in it', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, fourMessages, true)
  const p = await point(page, 'Second')
  await page.mouse.click(p.x, p.y)
  await page.evaluate(() => window.canvas.holdValidation())
  await page.getByTitle('Reverse direction').click()
  await page.evaluate(code => {
    window.canvas.editor.setCode(code, 'external')
    window.canvas.resumeValidation()
  }, fourMessages.replace('Second', 'Seconds'))
  expect(await settledCode(page)).toBe(fourMessages.replace('A-->>B: Second', 'B-->>A: Seconds'))
})

test('a message can be dragged while someone else types in it', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, fourMessages, true)
  const p = await point(page, 'Second')
  const q = await point(page, 'Fourth')
  await stopClock(page)
  await page.mouse.move(p.x, p.y)
  await page.mouse.down()
  await page.mouse.move(q.x, q.y + 36, { steps: 4 })
  await outsideChange(page, fourMessages.replace('Second', 'Seconds'), true)
  await page.mouse.up()
  await page.clock.resume()
  expect(await settledCode(page)).toBe(fourMessages.replace(messages[1], '') + messages[1].replace('Second', 'Seconds'))
})

test('a delete under check spares a new node that takes the freed ID', async ({ page }, { project }) => {
  const code = 'flowchart LR\n A[Start]\n B[Middle]\n C[End]\n A --> B\n'
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => window.canvas.holdValidation())
  await checkedEdits[1].act(page)
  const outside = code.replace(' C[End]\n', '').replace(' A --> B\n', ' A --> B\n C[New from Ann]\n')
  await page.evaluate(code => {
    window.canvas.editor.setCode(code, 'external')
    window.canvas.resumeValidation()
  }, outside)
  expect(await settledCode(page)).toBe(outside)
  await expect(page.locator('main [role=status]')).toContainText('Discarded the edit')
})

for (const outside of [false, true]) {
  test(`an edit under check is reported as not written when the canvas turns read-only${outside ? ' after an outside change' : ''}`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, heldChart, true)
    await page.evaluate(() => window.canvas.holdValidation())
    await checkedEdits[0].act(page)
    const written = await page.evaluate(async code => {
      const { editor, view } = window.canvas
      const written = view.whenWritesSettle()
      if (code) editor.setCode(code, 'external')
      view.setReadOnly(true)
      window.canvas.resumeValidation()
      return written
    }, outside ? heldChart.replace('Start', 'Begin') : '')
    expect(written).toBe(false)
    expect(await page.evaluate(() => window.canvas.editor.code)).not.toContain('#ef4444')
    await expect(page.locator('main [role=status]')).toContainText('Discarded the edit')
  })
}

test('a delete written early and then refused comes back with a notice', async ({ page }, { project }) => {
  test.skip(project.name === 'pele', 'Pele draws without the hook that spoils a drawing')
  const code = 'flowchart LR\n A[Start] --> B[Middle]\n B --> C[End]\n D[Other]'
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => {
    window.canvas.distortRenders('B[Middle]\n D[', 'Start')
    window.canvas.holdValidation()
  })
  await checkedEdits[1].act(page)
  const { early, written } = await page.evaluate(async code => {
    const { editor, view } = window.canvas
    const written = view.whenWritesSettle()
    const writtenEarly = new Promise<void>(resolve => {
      editor.on('change', ({ origin }) => { if (origin === 'canvas') resolve() })
    })
    for (const text of ['One', 'Two']) editor.setCode(code.replace('Other', text), 'external')
    await writtenEarly
    const early = editor.code
    window.canvas.resumeValidation()
    return { early, written: await written }
  }, code)
  expect(early).toBe('flowchart LR\n A[Start] --> B[Middle]\n D[Two]')
  expect(written).toBe(false)
  expect(await settledCode(page)).toBe(code.replace('Other', 'Two'))
  await expect(page.locator('main [role=status]')).toContainText('Discarded the edit')
})

for (const waiting of [false, true]) {
  test(`Backspace after someone else renames the label being typed deletes nothing${waiting ? ', with the label still waiting' : ''}`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, heldChart, true)
    await page.locator('[data-mw-entity="node:C"]').click()
    if (waiting) await page.evaluate(code => {
      window.canvas.pauseRendering()
      window.canvas.editor.setCode(code, 'external')
    }, heldChart.replace('Start', 'Begin'))
    await page.keyboard.press('Enter')
    if (!waiting) await expect(page.locator('main [contenteditable=true], main .mw-inplace-editor').first()).toBeFocused()
    await page.keyboard.type('Finjs')
    const outside = heldChart.replace('End', 'Ann wrote this')
    await page.evaluate(code => window.canvas.editor.setCode(code, 'external'), outside)
    await expect(page.locator('main [role=status]')).toContainText('Discarded')
    await page.keyboard.press('Backspace')
    if (waiting) await page.evaluate(() => window.canvas.releaseRender())
    await page.keyboard.press('Backspace')
    expect(await settledCode(page)).toBe(outside)
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([])
  })
}

test('text typed for a node that someone else deleted is named', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, heldChart, true)
  await page.locator('[data-mw-entity="node:C"]').click()
  await page.evaluate(code => {
    window.canvas.pauseRendering()
    window.canvas.editor.setCode(code, 'external')
  }, heldChart.replace('Start', 'Begin'))
  await page.keyboard.press('Enter')
  const outside = 'flowchart LR\n A[Begin] --> B[Middle]'
  await page.evaluate(code => window.canvas.editor.setCode(code, 'external'), outside)
  await page.keyboard.type('Finish')
  await page.evaluate(() => window.canvas.releaseRender())
  await expect(page.locator('main [role=status]')).toContainText('Discarded "Finish"')
  expect(await settledCode(page)).toBe(outside)
})

test('undo and redo on the canvas leave what someone else changed since', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, heldChart, true)
  await checkedEdits[0].act(page)
  await settledCode(page)
  await page.locator('[data-mw-entity="node:C"]').click()
  await page.keyboard.press('Enter')
  await expect(page.locator('main [contenteditable=true], main .mw-inplace-editor').first()).toBeFocused()
  await page.keyboard.insertText('Mine')
  await page.keyboard.press('Enter')
  const mine = await settledCode(page)
  expect(mine).toContain('C[Mine]')
  const theirs = (code: string) => code.replace('Start', 'Written by Ann') + '\n D[Added by Ann]'
  for (const code of [mine.replace('Start', 'Written by Ann'), theirs(mine)]) {
    await page.evaluate(code => window.canvas.editor.setCode(code, 'external'), code)
  }
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => settledCode(page)).toBe(theirs(mine.replace('Mine', 'End')))
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => settledCode(page)).toBe(theirs(heldChart))
  await page.keyboard.press('ControlOrMeta+z')
  expect(await settledCode(page)).toBe(theirs(heldChart))
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await expect.poll(() => settledCode(page)).toBe(theirs(mine))
})

test('text typed after Enter is kept when someone else changed that label before the first key', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, heldChart, true)
  await page.locator('[data-mw-entity="node:C"]').click()
  await page.evaluate(code => {
    window.canvas.pauseRendering()
    window.canvas.editor.setCode(code, 'external')
  }, heldChart.replace('Start', 'Begin'))
  await page.keyboard.press('Enter')
  const outside = heldChart.replace('Start', 'Begin').replace('End', 'Close')
  await page.evaluate(code => window.canvas.editor.setCode(code, 'external'), outside)
  await page.keyboard.type('Finish')
  await page.keyboard.press('Enter')
  await page.evaluate(() => window.canvas.releaseRender())
  expect(await settledCode(page)).toBe(outside.replace('Close', 'Finish'))
})

test('an edit to a one-line chart is dropped with a notice when someone else rewrites that line', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, 'flowchart LR\n A -->|one| B', true)
  await page.locator('[data-mw-entity="node:A"]').click()
  await page.getByTitle('Colors').click()
  await page.evaluate(() => window.canvas.holdValidation())
  await page.getByTitle('Fill: #ef4444').click()
  const outside = 'flowchart LR\n B -->|two| A'
  await page.evaluate(code => {
    window.canvas.editor.setCode(code, 'external')
    window.canvas.resumeValidation()
  }, outside)
  expect(await settledCode(page)).toBe(outside)
  await expect(page.locator('main [role=status]')).toContainText('Discarded the edit')
})

test('an edit under check does not reach another diagram that replaces the source', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, heldChart, true)
  await page.evaluate(() => window.canvas.holdValidation())
  await checkedEdits[0].act(page)
  const code = 'flowchart LR\n X[Other] --> Y[Diagram]'
  await page.evaluate(code => {
    window.canvas.editor.setCode(code, 'external')
    window.canvas.resumeValidation()
  }, code)
  expect(await settledCode(page)).toBe(code)
  await expect(page.locator('main [role=status]')).toBeEmpty()
})

const editsWhileTyping: { name: string; op: EditorOp; done: RegExp; act: (page: Page) => Promise<void> }[] = [
  { ...checkedEdits[0], done: /fill:#ef4444/ },
  { ...checkedEdits[1], done: /^(?![\s\S]*End)/ },
  {
    name: 'a duplicate',
    op: { type: 'duplicateNode', id: 'B' },
    done: /Middle[\s\S]*Middle/,
    act: page => page.getByTitle('Duplicate', { exact: true }).click(),
  },
  {
    name: 'a new name',
    op: { type: 'renameNode', id: 'B', label: 'Finish' },
    done: /Finish/,
    act: async page => {
      await page.keyboard.press('Enter')
      await page.keyboard.type('Finish', { delay: 30 })
      await page.keyboard.press('Enter')
    },
  },
]

for (const { name, op, done, act } of editsWhileTyping) {
  test(`${name} is kept while someone else never stops typing`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, heldChart, true)
    await page.locator(`[data-mw-entity="node:${'id' in op ? op.id : ''}"]`).click()
    await page.evaluate(() => {
      const { editor } = window.canvas
      const type = () => editor.setCode(editor.code.replace(/A\[(\w+)\]/, (_, text) => `A[${text}x]`), 'external')
      type()
      Object.assign(window, { typing: setInterval(type, 80) })
    })
    await act(page)
    await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toMatch(done)
    await page.evaluate(() => clearInterval((window as unknown as { typing: number }).typing))
    const saved = await settledCode(page)
    const typed = /A\[(\w+)\]/.exec(saved)?.[1] ?? ''
    expect(typed).toMatch(/^Startx+$/)
    expect(saved).toBe(await page.evaluate(({ op, from }) => window.canvas.expected(op, from), { op, from: heldChart.replace('Start', typed) }))
  })
}

const grownChart = heldChart + ' --> D[Extra] --> E[Last]'

test('a double-click opens the label it began on when an outside change moves that label between its presses', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, heldChart, true)
  const p = await point(page, 'End')
  await stopClock(page)
  await page.mouse.click(p.x, p.y)
  await outsideChange(page, grownChart, true)
  await page.clock.runFor(150)
  expect(await page.evaluate(({ x, y }) => document.elementsFromPoint(x, y).some(el => el.closest('[data-mw-entity="node:C"]')), p)).toBe(false)
  await page.mouse.down({ clickCount: 2 })
  await page.mouse.up({ clickCount: 2 })
  await page.clock.resume()
  await expect(page.locator('main [contenteditable=true]')).toHaveText('End')
})

test('a connection released right after a redraw goes to the node that was under the pointer', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, heldChart, true)
  const from = await point(page, 'Start')
  const to = await point(page, 'End')
  await stopClock(page)
  await page.keyboard.down('Alt')
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 3 })
  await outsideChange(page, grownChart, true)
  expect(await page.evaluate(({ x, y }) => document.elementsFromPoint(x, y).some(el => el.closest('[data-mw-entity="node:C"]')), to)).toBe(false)
  await page.mouse.up()
  await page.keyboard.up('Alt')
  await page.clock.resume()
  await settledCode(page)
  expect(await edgeIds(page)).toEqual(['edge:A->B#0', 'edge:A->C#0', 'edge:B->C#0', 'edge:C->D#0', 'edge:D->E#0'])
})

test('a message released right after a redraw lands in the gap that was under the pointer', async ({ page }, { project }) => {
  const sequence = 'sequenceDiagram\n participant A as Alice\n participant B as Bob\n A->>B: First\n B->>A: Second\n A->>B: Third\n B->>A: Last\n'
  await mountDiagram(page, project.name, sequence, true)
  const p = await point(page, 'First')
  const second = await point(page, 'Second')
  const third = await point(page, 'Third')
  await stopClock(page)
  await page.mouse.move(p.x, p.y)
  await page.mouse.down()
  await page.mouse.move(second.x, (second.y + third.y) / 2, { steps: 4 })
  const added = ' A->>B: Added\n B->>A: Also added\n'
  await outsideChange(page, sequence.replace(' A->>B: First', added + ' A->>B: First'), true)
  await page.mouse.up()
  await page.clock.resume()
  expect(await settledCode(page)).toBe(sequence.replace(' A->>B: First\n', added).replace(' A->>B: Third', ' A->>B: First\n A->>B: Third'))
})

test('a lifeline drag released right after a redraw goes to the participant that was under the pointer', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, heldSequence, true)
  const alice = await point(page, 'Alice')
  const bob = await point(page, 'Bob')
  const y = await point(page, 'First')
  await page.mouse.move(alice.x, y.y)
  await page.locator('.mw-lifeline-plus').first().hover()
  await stopClock(page)
  await page.mouse.down()
  await page.mouse.move(bob.x, bob.y, { steps: 5 })
  const code = heldSequence.replace(' participant B', ' participant X as Eve\n participant Y as Una\n participant B')
  await outsideChange(page, code, true)
  expect(await page.evaluate(({ x, y }) => document.elementsFromPoint(x, y).some(el => el.closest('[data-mw-entity="participant:B"]')), bob)).toBe(false)
  await page.mouse.up()
  await page.clock.resume()
  expect(await settledCode(page)).toBe(code.replace(' A->>B: First', ' A->>B: message\n A->>B: First'))
})

test('a message drag is refused when an outside change removes the message above the chosen gap', async ({ page }, { project }) => {
  const sequence = heldSequence + ' B->>A: After\n'
  await mountDiagram(page, project.name, sequence, true)
  const p = await point(page, 'First')
  const last = await point(page, 'Last')
  const after = await point(page, 'After')
  await stopClock(page)
  await page.mouse.move(p.x, p.y)
  await page.mouse.down()
  await page.mouse.move(last.x, (last.y + after.y) / 2, { steps: 4 })
  const code = sequence.replace(' A->>B: Last\n', '')
  await outsideChange(page, code, true)
  await page.mouse.up()
  await expect(page.locator('main [role=status]')).toContainText('Cannot move this event')
  await page.clock.resume()
  expect(await settledCode(page)).toBe(code)
})

test('a lifeline drag works on a page that keeps pointer events inside the canvas', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, heldSequence, true)
  await page.locator('main').evaluate(canvas => {
    for (const type of ['pointerdown', 'pointermove', 'pointerup']) canvas.addEventListener(type, event => event.stopPropagation())
  })
  const alice = await point(page, 'Alice')
  const bob = await point(page, 'Bob')
  const first = await point(page, 'First')
  await page.mouse.move(alice.x, first.y)
  await page.locator('.mw-lifeline-plus').first().hover()
  await page.mouse.down()
  await page.mouse.move(bob.x, first.y, { steps: 5 })
  await expect(page.locator('.mw-ghost-edge')).toHaveCount(1)
  await page.mouse.up()
  await expect(page.locator('.mw-ghost-edge')).toHaveCount(0)
  expect(await settledCode(page)).toBe(heldSequence.replace(' A->>B: First', ' A->>B: message\n A->>B: First'))
})

test('a lifeline drag in a diagram drawn while hidden reaches the other lifeline once shown', async ({ page }, { project }) => {
  await page.evaluate(() => document.querySelector('main')?.style.setProperty('display', 'none'))
  await mountDiagram(page, project.name, heldSequence, true)
  await page.evaluate(() => document.querySelector('main')?.style.removeProperty('display'))
  await page.evaluate(() => window.canvas.settleLayout())
  const alice = await point(page, 'Alice')
  const bob = await point(page, 'Bob')
  const first = await point(page, 'First')
  const plus = page.locator('.mw-lifeline-plus').first()
  await expect.poll(async () => {
    await page.mouse.move(alice.x + 3, first.y)
    await page.mouse.move(alice.x, first.y)
    return plus.count()
  }).toBeGreaterThan(0)
  await plus.hover()
  await page.mouse.down()
  await page.mouse.move(bob.x, first.y, { steps: 5 })
  await page.mouse.up()
  expect(await settledCode(page)).toBe(heldSequence.replace(' A->>B: First', ' A->>B: message\n A->>B: First'))
})

test('the line of a lifeline drag starts at the source lifeline after an outside change moves it', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, heldSequence, true)
  const alice = await point(page, 'Alice')
  const bob = await point(page, 'Bob')
  const first = await point(page, 'First')
  await page.mouse.move(alice.x, first.y)
  await page.locator('.mw-lifeline-plus').first().hover()
  await stopClock(page)
  await page.mouse.down()
  await page.mouse.move(bob.x, first.y, { steps: 5 })
  await outsideChange(page, heldSequence.replace(' participant A', ' participant X as Eve\n participant A'), true)
  const start = await point(page, 'Alice')
  expect(Math.abs(start.x - alice.x)).toBeGreaterThan(10)
  expect(Math.abs((await ghostEnds(page))[0].x - start.x)).toBeLessThan(4)
})

const ghostEnds = (page: Page) => page.locator('.mw-ghost-edge').evaluate((el: SVGLineElement) => {
  const matrix = el.getScreenCTM()
  if (!matrix) throw Error('The line has no screen position')
  return (['1', '2'] as const).map(end => {
    const { x, y } = new DOMPoint(el[`x${end}`].baseVal.value, el[`y${end}`].baseVal.value).matrixTransform(matrix)
    return { x, y }
  })
})

test('the line of a connection drag ends at a still pointer after an outside change moves the drawing', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, heldChart, true)
  const from = await point(page, 'Start')
  const to = await point(page, 'End')
  await stopClock(page)
  await page.keyboard.down('Alt')
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 3 })
  await outsideChange(page, grownChart, true)
  const start = await point(page, 'Start')
  const line = await ghostEnds(page)
  expect(Math.hypot(line[0].x - start.x, line[0].y - start.y)).toBeLessThan(4)
  expect(Math.hypot(line[1].x - to.x, line[1].y - to.y)).toBeLessThan(2)
  await expect(page.locator('.mw-connect-source')).toHaveCount(1)
})

test('the drop line of a message drag moves with the gaps when an outside change redraws them', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, heldSequence, true)
  const p = await point(page, 'First')
  const q = await point(page, 'Last')
  await stopClock(page)
  await page.mouse.move(p.x, p.y)
  await page.mouse.down()
  await page.mouse.move(q.x, q.y + 20, { steps: 4 })
  const top = () => page.locator('.mw-drop-indicator').evaluate(el => el.getBoundingClientRect().top)
  const before = await top()
  await outsideChange(page, heldSequence.replace(' A->>B: First', ' A->>B: Added\n A->>B: First'), true)
  await page.clock.runFor(200)
  const shown = await top()
  expect(Math.abs(shown - before)).toBeGreaterThan(4)
  await page.mouse.move(q.x + 1, q.y + 20)
  expect(shown).toBeCloseTo(await top(), 0)
})

test('an outside change that removes the pressed node keeps another node selected', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, heldChart, true)
  await page.locator('[data-mw-entity="node:C"]').click()
  const p = await point(page, 'Start')
  await stopClock(page)
  await page.mouse.move(p.x, p.y)
  await page.mouse.down()
  await outsideChange(page, 'flowchart LR\n B[Middle] --> C[End]', true)
  await page.mouse.up()
  await page.clock.resume()
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['node:C'])
})

test('an open toolbar menu stays open and focused through an outside change', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, 'flowchart LR\n A[Start] --> B[Middle] --> C[End]', true)
  await page.locator('[data-mw-entity="node:A"]').click()
  await page.getByTitle('Node shape').click()
  const option = page.getByTitle('Hexagon')
  await option.focus()
  const renders = await page.evaluate(() => {
    const { editor, renders } = window.canvas
    editor.setCode(editor.code.replace('Middle', 'A longer middle'), 'external')
    return renders.length
  })
  await page.waitForFunction(renders => window.canvas.renders.length > renders, renders)
  await expect(option).toBeVisible()
  await expect(option).toBeFocused()
})

test('a connection dragged from a node that an outside change removes is not written', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, 'flowchart LR\n A[Start] --> B[Middle] --> C[End]', true)
  const from = await point(page, 'Start')
  const to = await point(page, 'End')
  await page.keyboard.down('Alt')
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 3 })
  await expect(page.locator('.mw-ghost-edge')).toHaveCount(1)
  const code = 'flowchart LR\n B[Middle] --> C[End]'
  await page.evaluate(code => window.canvas.editor.setCode(code, 'external'), code)
  await expect(page.locator('.mw-ghost-edge')).toHaveCount(0)
  await expect(page.locator('main [role=status]')).toHaveText('The diagram changed. Try again.')
  await page.mouse.up()
  await page.keyboard.up('Alt')
  expect(await settledCode(page)).toBe(code)
})

for (const label of ['first', 'second']) {
  test('held press across redraw: parallel edge ' + label, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, 'flowchart LR\n A -->|first| B\n A -.->|second| B\n B --> C', true)
    const p = await point(page, label)
    await page.mouse.move(p.x, p.y)
    await page.mouse.down()
    await page.evaluate(() => window.canvas.editor.deleteEntities(['edge:A->B#0']))
    await page.waitForFunction(() => window.canvas.renders.length === 2)
    await page.mouse.up()
    const survives = label === 'second'
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(survives ? ['edge:A->B#0'] : [])
    if (survives) {
      await page.getByTitle('Edit text', { exact: true }).click()
      await expect(page.locator('[contenteditable=true]')).toHaveText('second')
    }
  })
}

test('held press across redraw: use a refreshed panel action exactly once', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, 'flowchart TD\n A[Start] --> B[End]', true)
  await page.locator('[data-mw-entity="node:A"]').click()
  await page.getByTitle('Node shape').click()
  await page.getByTitle('Hexagon').hover()
  await page.mouse.down()
  await redrawDuringPress(page, { type: 'setNodeShape', id: 'A', shape: 'diamond' })
  await page.mouse.up()
  await settledCode(page)
  expect(await page.evaluate(() => window.canvas.editor.result.flowchart?.nodeById.get('A')?.shape)).toBe('hexagon')
  expect(await page.evaluate(() => window.canvas.changes)).toHaveLength(2)
})

const heldSequence = 'sequenceDiagram\n participant A as Alice\n participant B as Bob\n A->>B: First\n B->>A: Second\n A->>B: Last\n'
const renamePeer: EditorOp = { type: 'seq.renameParticipant', id: 'B', name: 'Ben' }

test('held press across redraw: keep the lower participant instance', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, heldSequence, true)
  const p = await page.locator('[data-mw-entity="participant:A"]').evaluateAll(actors => {
    const boxes = actors.map(el => el.getBoundingClientRect()).filter(box => box.width > 2 && box.height > 2)
    const last = boxes.sort((a, b) => b.top - a.top)[0]
    return { x: last.left + last.width / 2, y: last.top + last.height / 2 }
  })
  await page.mouse.move(p.x, p.y)
  await page.mouse.down()
  await redrawDuringPress(page, renamePeer)
  await page.mouse.up()
  await page.getByTitle('Rename', { exact: true }).click()
  const editor = page.locator('[contenteditable=true]')
  await expect(editor).toHaveText('Alice')
  expect(await editor.evaluate(el => el.getBoundingClientRect().top)).toBeGreaterThan(450)
})

test('held press across redraw: message drag keeps the dragged event', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, heldSequence, true)
  const p = await point(page, 'First')
  await page.mouse.move(p.x, p.y)
  await page.mouse.down()
  await page.mouse.move(p.x, p.y + 20, { steps: 3 })
  await redrawDuringPress(page, renamePeer)
  const q = await point(page, 'Last')
  await page.mouse.move(q.x, q.y + 36, { steps: 4 })
  await page.mouse.up()
  const actual = await settledCode(page)
  expect(actual).toBe(heldSequence.replace('Bob', 'Ben').replace(' A->>B: First\n', '') + ' A->>B: First\n')
})

test('held press across redraw: lifeline drag keeps its insertion gap', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, heldSequence, true)
  const alice = await point(page, 'Alice')
  const y = await point(page, 'First')
  await page.mouse.move(alice.x, y.y)
  const plus = page.locator('.mw-lifeline-plus').first()
  await plus.hover()
  await page.mouse.down()
  await page.mouse.move(alice.x + 30, y.y, { steps: 4 })
  await redrawDuringPress(page, renamePeer)
  const target = await point(page, 'Ben')
  await page.mouse.move(target.x, target.y, { steps: 5 })
  await page.mouse.up()
  const actual = await settledCode(page)
  expect(actual).toBe(heldSequence.replace('Bob', 'Ben').replace(' A->>B: First', ' A->>B: message\n A->>B: First'))
})

test('held press across redraw: moving away cancels a destructive action', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, 'flowchart TD\n A[Start] --> B[End]', true)
  await page.locator('[data-mw-entity="node:A"]').click()
  const box = await page.getByTitle('Delete', { exact: true }).boundingBox()
  if (!box) throw Error('Missing Delete button')
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 42, y)
  await redrawDuringPress(page, recolor)
  await page.mouse.move(x, y)
  await page.mouse.up()
  await settledCode(page)
  expect(await page.evaluate(() => window.canvas.changes)).toHaveLength(1)
  expect(await page.evaluate(() => window.canvas.editor.entityExists('node:A'))).toBe(true)
})

test('held press across redraw: a displaced toolbar button acts on the pressed node', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, 'flowchart TD\n A[Start] --> B[End]', true)
  await page.locator('[data-mw-entity="node:B"]').click()
  await page.getByTitle('Duplicate', { exact: true }).hover()
  await page.mouse.down()
  await redrawDuringPress(page, { type: 'renameNode', id: 'A', label: 'A much wider start with a long label' })
  await page.mouse.up()
  await settledCode(page)
  expect(await page.evaluate(() => window.canvas.changes)).toHaveLength(2)
  expect(await page.evaluate(() => window.canvas.editor.result.flowchart?.nodes.map(n => n.label))).toEqual([
    'A much wider start with a long label', 'End', 'End',
  ])
})

for (const { caption, code, op } of [
  {
    caption: '+String name', code: 'classDiagram\n class Duck {\n +String name\n +int size\n }',
    op: { type: 'cl.setMemberText', id: 'Duck', memberLine: 3, text: '+int length' },
  },
  {
    caption: 'email', code: 'erDiagram\n CUSTOMER {\n string email PK\n string address\n }',
    op: { type: 'er.setAttributeCell', id: 'CUSTOMER', attrLine: 3, cell: 'name', value: 'location' },
  },
] as const) {
  test('held press across redraw: double-click the live cell ' + caption, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    const p = await point(page, caption)
    await stopClock(page)
    await page.mouse.click(p.x, p.y)
    await page.mouse.down({ clickCount: 2 })
    await redrawDuringPress(page, op, true)
    await page.mouse.up({ clickCount: 2 })
    const input = page.locator('[contenteditable=true]')
    expect(await input.count()).toBe(1)
    await expect(input).toHaveText(caption)
    const box = await input.boundingBox()
    const updated = await point(page, caption)
    if (!box) throw Error('No editor')
    expect(updated.y).toBeGreaterThanOrEqual(box.y - 1)
    expect(updated.y).toBeLessThanOrEqual(box.y + box.height + 1)
  })
}

test('held press across redraw: do not transfer Delete to another selection', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, 'flowchart TD\n A[Start] --> B[End]', true)
  await page.locator('[data-mw-entity="node:A"]').click()
  await page.getByTitle('Delete', { exact: true }).hover()
  await page.mouse.down()
  await redrawDuringPress(page, recolor)
  await page.evaluate(() => window.canvas.editor.setSelection(['node:B']))
  await page.mouse.up()
  await settledCode(page)
  expect(await page.evaluate(() => window.canvas.changes)).toHaveLength(1)
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['node:B'])
})

test('a redraw between press and release keeps the panel choice actionable', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A[Start] --> B[Done]'
  await mountDiagram(page, project.name, code)
  await page.locator('[data-mw-entity="node:A"]').click()
  await page.getByTitle('Node shape').click()
  const cell = page.getByTitle('Hexagon')
  await cell.hover()
  await page.mouse.down()
  await page.evaluate(() => window.canvas.editor.dispatch({ type: 'setNodeColor', id: 'A', prop: 'fill', value: '#ef4444' }))
  await page.waitForFunction(() => window.canvas.renders.length === 2)
  await expect(cell).toBeVisible()
  await page.mouse.up()
  await settledCode(page)
  expect(await page.evaluate(() => window.canvas.editor.result.flowchart?.nodeById.get('A')?.shape)).toBe('hexagon')
  expect(await page.evaluate(() => window.canvas.changes)).toHaveLength(2)
  await expect(page.locator('main')).toBeFocused()
})

test('a style change keeps the selected node toolbar visible through the render', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, 'flowchart TD\n A[Apple] --> B[Berry]')
  const { x, y } = await point(page, 'Apple')
  await page.mouse.click(x, y)
  await page.getByTitle('Colors', { exact: true }).click()
  const fill = page.getByTitle('Fill: #ef4444')
  await fill.evaluate(el => el.addEventListener('click', () => {
    const sample = () => {
      if (!document.querySelector('.mw-popover [title="Colors"]')) document.body.dataset.missing = 'yes'
      if (window.canvas.renders.length < 2) requestAnimationFrame(sample)
      else document.body.dataset.sampled = 'yes'
    }
    requestAnimationFrame(sample)
  }, { once: true }))
  await fill.click()
  await checkEdit(page, { type: 'setNodeColor', id: 'A', prop: 'fill', value: '#ef4444' })
  await expect(page.locator('body')).toHaveAttribute('data-sampled', 'yes')
  expect(await page.locator('body').getAttribute('data-missing')).toBeNull()
})

test('a rapid click after styling selects and edits the next node', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A[Apple] --> B[Berry]'
  await mountDiagram(page, project.name, code)
  const a = await point(page, 'Apple')
  const b = await point(page, 'Berry')
  await page.mouse.click(a.x, a.y)
  await page.getByTitle('Colors', { exact: true }).click()
  await page.getByTitle('Fill: #ef4444').click()
  await page.mouse.click(b.x, b.y)
  await expect.poll(() => page.evaluate(() => window.canvas.editor.selection)).toEqual(['node:B'])
  await page.getByTitle('Node shape', { exact: true }).click()
  await page.getByTitle('Diamond', { exact: true }).click()
  const expected = await page.evaluate(() => window.canvas.expected({ type: 'setNodeColor', id: 'A', prop: 'fill', value: '#ef4444' }))
  const final = expected.replace('B[Berry]', 'B{Berry}')
  expect(final).not.toBe(expected)
  expect(await settledCode(page)).toBe(final)
  expect(await page.evaluate(() => window.canvas.changes)).toEqual([expected, final])
  await page.waitForFunction(code => window.canvas.renders.some(r => !r.ok || r.code === code), final)
  expect(await page.evaluate(() => window.canvas.renders.at(-1))).toEqual({ code: final, ok: true })
})

for (const zoom of [1, 0.48]) {
  test(`drag a message crossing a lifeline without grabbing its plus button at ${zoom}x`, async ({ page }, { project }) => {
    const code = `sequenceDiagram
  autonumber
  participant A as Alice
  participant B as Bob
  actor C as Carol
  A->>B: Hello Bob
  alt is sick
    B-->>A: Not so good
  else is well
    B-->>A: Feeling fresh
  end
  Note over A,B: shared note
  A->>+C: activate Carol
  C-->>-A: done
  B->>C: See you
`
    await page.addStyleTag({ content: 'main {width:577px!important; height:846px!important}' })
    await mountDiagram(page, project.name, code, true)
    await page.evaluate(factor => window.canvas.zoom(factor), zoom)
    const { x, y } = await point(page, 'done')
    await page.mouse.move(x - 30, y - 30)
    await page.mouse.move(x, y, { steps: 3 })
    const hit = await page.evaluate(({ x, y }) =>
      document.elementFromPoint(x, y)?.closest('[data-mw-entity]')?.getAttribute('data-mw-entity'), { x, y })
    expect(hit).toBe('event:13')
    await page.mouse.down()
    await page.mouse.move(x, y + 100, { steps: 8 })
    await expect(page.locator('.mw-drop-indicator')).toBeVisible()
    await page.mouse.up()
    await checkEdit(page, { type: 'seq.moveEvent', eventId: 'event:13', afterEvent: 'event:14' })
    await page.keyboard.press('ControlOrMeta+z')
    expect(await settledCode(page)).toBe(code)
  })
}

for (const action of ['Delete', 'ControlOrMeta+z', 'Escape', 'blur']) {
  test('label commit leaves focus ready for ' + action, async ({ page }, { project }) => {
    const code = 'flowchart TD\n A[Start] --> B{Check}\n B -->|yes| C[Original]\n C --> E[Store]'
    const renamed = code.replace('Original', 'Renamed')
    await mountDiagram(page, project.name, code, true)
    await page.evaluate(() => window.canvas.holdLiveWrites())
    await page.locator('[data-mw-entity="node:C"]').dblclick()
    await page.keyboard.type('Renamed')
    if (action === 'blur') {
      await page.evaluate(() => document.body.prepend(document.createElement('input')))
      const host = page.locator('body > input')
      await host.click()
      await page.waitForFunction(text => window.canvas.renders.some(r => r.code === text), renamed)
      await expect(host).toBeFocused()
      await page.keyboard.type('Keep typing')
      await expect(host).toHaveValue('Keep typing')
      expect(await settledCode(page)).toBe(renamed)
      return
    }
    await page.keyboard.press('Enter')
    await page.keyboard.press(action)
    await page.evaluate(() => window.canvas.view.whenWritesSettle())
    expect(await page.evaluate(() => window.canvas.changes[0])).toBe(renamed)
    await expect(page.locator('main')).toBeFocused()
    const result = await page.evaluate(() => ({
      code: window.canvas.editor.code,
      selection: window.canvas.editor.selection,
    }))
    if (action === 'Delete') {
      expect(result.code).not.toContain('Renamed')
      expect(result.selection).toEqual([])
      await page.keyboard.press('ControlOrMeta+z')
      expect(await settledCode(page)).toBe(renamed)
    } else if (action === 'ControlOrMeta+z') {
      expect(result.code).toBe(code)
    } else {
      expect(result).toEqual({ code: renamed, selection: [] })
    }
  })
}

test('an overlay edit returns focus to the canvas after Enter', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, 'sequenceDiagram\n A->>B: Original\n B-->>A: Reply')
  const { x, y } = await point(page, 'Original')
  await page.mouse.dblclick(x, y)
  await expect(page.locator('.mw-inplace-editor')).toBeFocused()
  await page.keyboard.insertText('Renamed')
  await page.keyboard.press('Enter')
  await checkEdit(page, { type: 'seq.setEventText', eventId: 'event:1', text: 'Renamed' })
  await expect(page.locator('main')).toBeFocused()
  await page.keyboard.press('Escape')
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([])
})

test('switching choice back to plain keeps the state toolbar', async ({ page }, { project }) => {
  const code = `stateDiagram-v2
  [*] --> Still
  Still --> [*]
  Still --> Moving : push
  Moving --> Still
  Moving --> Crash
  Crash --> [*]
  note right of Crash : boom
  state Active {
    [*] --> Idle
    Idle --> Busy
  }
  Moving --> Active
`
  await mountDiagram(page, project.name, code, true)
  const moving = page.locator('[data-mw-entity="state:Moving"]')
  await moving.click()
  for (const type of ['choice', 'state']) {
    await page.getByTitle('State type', { exact: true }).click()
    await page.getByTitle(type, { exact: true }).click()
    const decl = type === 'choice' ? 'state Moving <<choice>>' : 'state Moving'
    const expected = code.replace('  [*]', '  ' + decl + '\n  [*]')
    expect(await settledCode(page)).toBe(expected)
    await page.waitForFunction(code => window.canvas.renders.some(r => r.ok && r.code === code), expected)
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['state:Moving'])
    await expect(moving).toHaveClass(/mw-selected/)
    await expect(page.getByTitle('State type', { exact: true })).toBeVisible()
    await page.evaluate(() => window.canvas.settlePresses())
  }
  await page.getByTitle('State type', { exact: true }).click()
  await expect(page.getByTitle('state', { exact: true })).toHaveClass(/selected/)
})

test('Delete is unavailable before removing the last pie slice', async ({ page }, { project }) => {
  const code = 'pie\n"Calcium" : 42\n"Potassium" : 50'
  await mountDiagram(page, project.name, code)
  const select = async (name: string) => {
    await page.evaluate(() => window.canvas.settlePresses())
    const { x, y } = await point(page, name)
    await page.mouse.click(x, y)
  }
  await select('Potassium')
  const button = page.getByRole('button', { name: 'Delete', exact: true })
  await expect(button).toBeEnabled()
  await button.click()
  const remaining = 'pie\n"Calcium" : 42'
  await page.waitForFunction(code => window.canvas.renders.some(r => r.ok && r.code === code), remaining)
  await select('Calcium')
  await expect(button).toBeDisabled()
  await expect(button).toHaveAccessibleDescription(/Cannot delete/)
  expect(await page.evaluate(() => window.canvas.changes)).toEqual([remaining])
  await expect(page.getByTitle('Edit value')).toBeEnabled()
  for (const key of ['Delete', 'Backspace']) {
    await page.keyboard.press(key)
    await expect(page.getByRole('status')).toContainText('Cannot delete')
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['slice:1'])
    expect(await settledChanges(page)).toEqual([remaining])
  }
  await page.keyboard.press('ControlOrMeta+z')
  await page.waitForFunction(() => window.canvas.renders.length >= 3)
  await select('Calcium')
  await expect(button).toBeEnabled()
  await expect(button).toHaveAttribute('title', 'Delete')
})

for (const form of [
  '-->|caption|', '-- caption -->', '---|caption|', '-- caption ---',
  '==>|caption|', '== caption ==>', '===|caption|', '== caption ===',
  '-.->|caption|', '-. caption .->', '-.-|caption|', '-. caption .-',
  '<-->|caption|', '<-- caption -->', '<==>|caption|', '<== caption ==>',
  '<-.->|caption|', '<-. caption .->', '~~~|caption|', '~~~ caption ~~~',
]) {
  test('double-click edge syntax ' + form, async ({ page }, { project }) => {
    const code = 'flowchart LR\n A ' + form + ' B'
    await mountDiagram(page, project.name, code, true)
    const middle = form === '~~~ caption ~~~'
    const id = middle ? 'node:caption' : 'edge:A->B#0'
    const p = await point(page, 'caption')
    await page.mouse.dblclick(p.x, p.y)
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([id])
    const editor = page.locator('[contenteditable=true]')
    expect(await editor.count()).toBe(1)
    expect(await editor.textContent()).toBe('caption')
    await page.keyboard.insertText('updated')
    await page.keyboard.press('Enter')
    await checkEdit(page, middle ? { type: 'renameNode', id: 'caption', label: 'updated' }
      : { type: 'setEdgeLabel', edgeId: id, label: 'updated' })
    expect(await settledCode(page)).toBe(code.replace('caption', middle ? 'caption[updated]' : 'updated'))
    const q = await point(page, 'updated')
    await page.mouse.dblclick(q.x, q.y)
    expect(await editor.count()).toBe(1)
    expect(await editor.textContent()).toBe('updated')
  })
}

async function firstMessagePoint(page: Page, project: string, label: string) {
  return project === 'pele'
    ? await page.locator('g.pele-message[data-mw-entity="event:3"]').evaluate(el => {
      const rect = el.getBoundingClientRect()
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
    }) : await point(page, label)
}

test('an edited sequence label reopens without dismissing its toolbar', async ({ page }, { project }) => {
  const code = 'sequenceDiagram\n  participant Alice\n  participant Bob\n  Alice->>Bob: Hello Bob, how are you?\n  Bob-->>Alice: Not so good :('
  await page.addStyleTag({ content: 'main{width:1080px!important;height:840px!important}' })
  await mountDiagram(page, project.name, code, true)
  const p = await firstMessagePoint(page, project.name, 'Hello Bob')
  await page.mouse.dblclick(p.x, p.y)
  await page.keyboard.press('End')
  await page.keyboard.insertText(' two words')
  await page.keyboard.press('Enter')
  const text = 'Hello Bob, how are you? two words'
  await checkEdit(page, { type: 'seq.setEventText', eventId: 'event:3', text })
  await page.evaluate(() => window.canvas.settlePresses())
  const q = await point(page, 'Hello Bob')
  await page.mouse.dblclick(q.x, q.y)
  expect(await page.evaluate(() => document.activeElement?.textContent)).toBe(text)
})

test('a message wider than the canvas keeps its text center reachable after Enter', async ({ page }, { project }) => {
  const code = 'sequenceDiagram\n  participant A as Alice Smith\n  actor B as Bob\n  A->>B: Hello there\n  Note over A,B: shared note\n  Note right of B: side note\n  loop Every minute\n    B-->>A: Reply text\n  end\n  alt is sick\n    B->>A: Not good\n  else is well\n    B->>A: Fine\n  end\n'
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.addStyleTag({ content: 'body{margin:0}main{width:543px!important;height:846.5px!important;margin-left:1057px}' })
  await mountDiagram(page, project.name, code, true)
  const p = await firstMessagePoint(page, project.name, 'Hello there')
  await page.mouse.dblclick(p.x, p.y)
  const text = 'Hello there Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor'
  await page.keyboard.insertText(text)
  await page.keyboard.press('Enter')
  await checkEdit(page, { type: 'seq.setEventText', eventId: 'event:3', text })
  await page.evaluate(() => window.canvas.settlePresses())
  const q = await point(page, 'Hello there')
  expect(q.x).toBeLessThan(1600)
  expect(q.x).toBeGreaterThan(1057)
  await page.mouse.dblclick(q.x, q.y)
  expect(await page.evaluate(() => document.activeElement?.textContent)).toBe(text)
})

for (const [name, title, id] of [
  ['journey', 'Do work', 'item:5'], ['journey', 'Make tea', 'item:3'],
  ['treemap', 'Tables', 'item:7'], ['treemap', 'Electronics', 'item:2'],
]) {
  test('a renderer-limited caption stays editable: ' + title, async ({ page }, { project }) => {
    const code = cases.find(item => item.name === name)?.code
    if (!code) throw Error('Missing ' + name)
    await mountDiagram(page, project.name, code, true)
    const p = await point(page, title)
    await page.mouse.dblclick(p.x, p.y)
    const label = title + (title !== 'Do work' ? ' ' + 'Z'.repeat(120)
      : ' Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor')
    await page.keyboard.insertText(label)
    await page.evaluate(() => window.canvas.settleLayout())
    await page.keyboard.press('Enter')
    await checkEdit(page, { type: 'li.setLabel', itemId: id, label })
    await page.evaluate(() => window.canvas.settlePresses())
    expect(await settledCode(page)).toBe(code.replace(title, label))
    const legacy = project.name.startsWith('11.') || project.name.startsWith('12.')
    const status = page.getByRole('status')
    if (legacy || name === 'treemap') await expect(status).toContainText('renderer hides part of this label')
    else await expect(status).toBeEmpty()
    const entity = page.locator('[data-mw-entity="' + id + '"]').first()
    const click = await entity.evaluate((owner, { name, title }) => {
      const isHeader = title === 'Electronics'
      const carrier = owner.closest('.treemapLeafGroup, .treemapSection, .pele-node') ?? owner
      const box = name === 'journey' ? owner.closest('foreignObject') ?? owner :
        carrier.querySelector(isHeader ? '.treemapSectionHeader, text' : 'rect') ?? owner
      const text = document.createRange()
      text.selectNodeContents(owner)
      const line = owner.closest('.mermaid-html-label') && [...text.getClientRects()].filter(run => run.width).at(-1)
      const r = line || box.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    }, { name, title })
    await page.mouse.dblclick(click.x, click.y)
    const editor = page.locator('[contenteditable=true]')
    await expect(editor).toBeFocused()
    expect(await editor.textContent()).toBe(label)
    expect(await editor.evaluate(el => {
      const b = el.getBoundingClientRect()
      const canvas = el.closest('.mw-canvas')!.getBoundingClientRect()
      return b.left >= canvas.left - 1 && b.right <= canvas.right + 1 && b.top >= canvas.top - 1 && b.bottom <= canvas.bottom + 1
    })).toBe(true)
    await page.keyboard.insertText('Short')
    await page.keyboard.press('Enter')
    expect(await settledCode(page)).toBe(code.replace(title, 'Short'))
    await expect(status).toBeEmpty()
  })
}

for (const [name, title, id] of [
  ['journey', 'My working day', 'item:1'], ['kanban', 'Create Documentation', 'item:2'],
]) {
  test('an unbroken name reopens from its original ' + name + ' target', async ({ page }, { project }) => {
    const code = cases.find(item => item.name === name)?.code
    if (!code) throw Error('Missing ' + name)
    await mountDiagram(page, project.name, code, true)
    const p = await point(page, title)
    await page.mouse.dblclick(p.x, p.y)
    const label = title + ' ' + 'X'.repeat(123)
    await page.keyboard.insertText(label)
    await page.keyboard.press('Enter')
    await checkEdit(page, { type: 'li.setLabel', itemId: id, label })
    await page.evaluate(() => window.canvas.settlePresses())
    const legacy = project.name.startsWith('11.') || project.name.startsWith('12.')
    if (legacy && name === 'kanban') {
      expect(await page.getByRole('status').textContent()).toContain('renderer hides part of this label')
      const card = page.locator('.items > g.node').filter({ hasText: title }).locator('rect.label-container')
      const height = await card.evaluate(el => el.getBoundingClientRect().height)
      await card.dblclick({ position: { x: 3, y: height / 2 } })
    } else {
      const first = await page.locator('[data-mw-entity="' + id + '"]').first().evaluate(owner => {
        const text = owner.querySelector('tspan, text, p, .html-label') ?? owner
        const b = text.getBoundingClientRect()
        const viewport = owner.closest('.mw-svg-host')!.getBoundingClientRect()
        const left = Math.max(b.left, viewport.left)
        const right = Math.min(b.right, viewport.right)
        const top = Math.max(b.top, viewport.top)
        const bottom = Math.min(b.bottom, viewport.bottom)
        if (right <= left || bottom <= top) throw Error('Caption is outside the canvas')
        const x = (left + right) / 2
        const y = (top + bottom) / 2
        const hit = document.elementFromPoint(x, y)?.closest('[data-mw-entity]')
        return { x, y, id: hit?.getAttribute('data-mw-entity') }
      })
      expect(first.id).toBe(id)
      await page.mouse.dblclick(first.x, first.y)
    }
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe(label)
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([id])
  })
}

test('a peer clipping an intact label warns the editing canvas without blocking it', async ({ page }, { project }) => {
  const code = 'treemap-beta\n"Root"\n  "Leaf": 10\n  "Other": 10'
  await page.addStyleTag({ content: 'body {display:flex} main, aside {width:540px!important;height:700px!important}' })
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => window.canvas.share())
  const primary = page.locator('main')
  const peer = page.locator('aside')
  const label = 'Leaf ' + 'Q'.repeat(72)
  await primary.locator('[data-mw-entity="item:2"]').first().dblclick()
  await page.keyboard.insertText(label)
  await page.keyboard.press('Enter')
  await checkEdit(page, { type: 'li.setLabel', itemId: 'item:2', label })
  await page.waitForFunction(() => window.canvas.peerCode === window.canvas.editor.code)
  const pele = project.name === 'pele' ? primary : peer
  await expect(pele.locator('.pele-leaf title')).toHaveText(label)
  await expect(primary.getByRole('status')).toContainText('renderer hides part of this label')
  await peer.locator('[data-mw-entity="item:2"]').first().dblclick()
  expect(await peer.locator('[contenteditable=true]').textContent()).toBe(label)
  await page.keyboard.press('Escape')
  expect(await settledCode(page)).toBe(code.replace('Leaf', label))
})

test('Escape restores the page and diagram on a narrow screen', async ({ page }, { project }) => {
  await page.setViewportSize({ width: 800, height: 600 })
  await page.addStyleTag({ content: 'body{margin:0}main{margin-top:345px;width:800px!important;height:344px!important}' })
  const code = cases.find(item => item.name === 'flowchart')?.code
  if (!code) throw Error('Missing flowchart')
  await mountDiagram(page, project.name, code, true)
  const camera = () => page.evaluate(() => {
    const svg = document.querySelector<SVGSVGElement>('main .mw-svg-host > svg')!
    const box = svg.getBoundingClientRect()
    return { scrollX, scrollY, x: box.x, y: box.y, transform: svg.style.transform }
  })
  const initial = await camera()
  const p = await point(page, 'Charge payment')
  expect(p.y).toBeLessThan(600)
  await page.mouse.dblclick(p.x, p.y)
  await expect(page.locator('[contenteditable=true]')).toBeFocused()
  await page.keyboard.press('End')
  await page.keyboard.type(' quick brown fox jumps', { delay: 10 })
  await page.evaluate(() => window.canvas.settleLayout())
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.canvas.settleLayout())
  expect(await camera()).toEqual(initial)
  expect(await settledCode(page)).toBe(code)
})

for (const nested of [false, true]) {
  test('paste and caret navigation never scroll the ' + (nested ? 'outer panel' : 'page'), async ({ page }, { project }) => {
    await page.setViewportSize({ width: 800, height: 600 })
    await page.addStyleTag({ content: 'body{margin:0}main{width:800px!important;height:344px!important}' })
    await page.evaluate(nested => {
      const main = document.querySelector('main')!
      const wrapper = document.createElement('section')
      main.before(wrapper)
      wrapper.append(main)
      wrapper.style.cssText = nested ? 'margin-top:110px;height:420px;overflow:auto' : ''
      main.style.marginTop = (nested ? 180 : 0) + 'px'
      document.body.style.minHeight = '900px'
    }, nested)
    const code = cases.find(row => row.name === 'flowchart')?.code
    if (!code) throw Error('Missing order flow')
    await mountDiagram(page, project.name, code, true)
    const start = await point(page, 'Ship')
    const bottom = nested ? 530 : 600
    await page.locator('main').evaluate((el, margin) => { el.style.marginTop = margin + 'px' },
      (nested ? 180 : 0) + bottom - start.y - 5)
    const p = await point(page, 'Ship')
    expect(p.y).toBeCloseTo(bottom - 5, 0)
    await page.evaluate(() => {
      const outer = document.querySelector('section')!
      const sample = () => {
        const delta = Math.abs(outer.scrollTop) + Math.abs(outer.scrollLeft) + Math.abs(scrollX) + Math.abs(scrollY)
        if (delta) outer.dataset.drift = String(delta)
        requestAnimationFrame(sample)
      }
      sample()
    })
    const opening = await page.evaluate(() => window.canvas.labelLayout().camera)
    await page.mouse.dblclick(p.x, p.y)
    const input = page.locator('[contenteditable=true]')
    await expect(input).toBeFocused()
    await page.keyboard.press('End')
    await page.keyboard.insertText(' pasted chunk of considerably longer text that should wrap a couple of times')
    await page.evaluate(() => window.canvas.settleLayout())
    for (const key of ['Home', 'ArrowUp', 'ArrowDown', 'End', 'PageUp', 'PageDown']) await page.keyboard.press(key)
    await page.evaluate(() => window.canvas.settleLayout())
    const cursor = await page.evaluate(() => getSelection()?.getRangeAt(0).getBoundingClientRect().bottom)
    expect(cursor).toBeLessThanOrEqual(bottom)
    await page.keyboard.press('Escape')
    await page.evaluate(() => window.canvas.settleLayout())
    expect(await page.locator('section').getAttribute('data-drift')).toBeNull()
    expect(await page.evaluate(() => window.canvas.labelLayout().camera)).toBe(opening)
    expect(await settledCode(page)).toBe(code)
  })
}

for (const command of ['Delete', 'Backspace', 'Enter', 'Escape', 'ControlOrMeta+z', 'ControlOrMeta+Shift+z']) {
  test('pending rename, Undo and click before ' + command, async ({ page }, { project }) => {
    const code = 'flowchart TD\n  A[Start] --> B{Check}\n  B -->|yes| C[Do it]\n  C --> E[(Store)]\n'
    const renamed = code.replace('Do it', 'Renamed')
    await mountDiagram(page, project.name, code, true)
    await page.locator('[data-mw-entity="node:C"]').dblclick()
    await page.evaluate(() => window.canvas.holdValidation())
    await page.keyboard.insertText('Renamed')
    await page.evaluate(() => window.canvas.settleLayout())
    await page.keyboard.press('Enter')
    await page.keyboard.press('ControlOrMeta+z')
    if (command === 'ControlOrMeta+z') await page.keyboard.press('ControlOrMeta+Shift+z')
    const p = await point(page, 'Start')
    await page.mouse.click(p.x, p.y)
    await page.keyboard.press(command)
    expect(await page.evaluate(() => window.canvas.changes)).toEqual([])
    await page.evaluate(() => window.canvas.resumeValidation())
    const actual = await settledCode(page)
    const deleting = command === 'Delete' || command === 'Backspace'
    const expected = deleting ? await page.evaluate(() => window.canvas.expected({ type: 'deleteNode', id: 'A' }))
      : command === 'ControlOrMeta+Shift+z' ? renamed : code
    expect(actual).toBe(expected)
    await expect(page.getByRole('status')).toBeEmpty()
    if (command === 'Enter') {
      await expect(page.locator('[contenteditable=true]')).toHaveText('Start')
      await expect(page.locator('[contenteditable=true]')).toBeFocused()
    }
    if (command === 'Escape' || deleting) expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([])
  })
}

for (const origin of ['undo', 'redo', 'commit', 'external'] as const) {
  test('keyboard and toolbar wait for the ' + origin + ' drawing', async ({ page }, { project }) => {
    const code = 'flowchart TD\n A[Start] --> B[Done]'
    await mountDiagram(page, project.name, code, true)
    await page.locator('[data-mw-entity="node:A"]').click()
    const change: EditorOp = { type: 'renameNode', id: 'B', label: 'Finish' }
    if (origin === 'undo' || origin === 'redo') {
      await page.evaluate(op => window.canvas.editor.dispatch(op), change)
      await page.waitForFunction(() => window.canvas.renders.length === 2)
      if (origin === 'redo') {
        await page.keyboard.press('ControlOrMeta+z')
        await page.waitForFunction(() => window.canvas.renders.length === 3)
      }
    }
    await page.getByTitle('Node shape', { exact: true }).click()
    const before = await page.evaluate(({ origin, change }) => {
      const { editor, view } = window.canvas
      window.canvas.pauseRendering()
      if (origin === 'commit') editor.dispatch(change)
      if (origin === 'undo') editor.undo()
      if (origin === 'redo') editor.redo()
      if (origin === 'external') {
        editor.setCode(editor.code.replace('Done', 'Finish'), 'external')
        void view.render()
      }
      return editor.code
    }, { origin, change })
    expect(await page.evaluate(() => window.canvas.renderHeld())).toBe(true)
    const hexagon = page.getByTitle('Hexagon', { exact: true })
    expect(await hexagon.isVisible()).toBe(true)
    await hexagon.click()
    await page.keyboard.press('Enter')
    expect(await page.evaluate(() => window.canvas.editor.code)).toBe(before)
    expect(await page.locator('[contenteditable=true]').count()).toBe(0)
    await page.evaluate(() => window.canvas.releaseRender())
    expect(await settledCode(page)).toBe(before.replace('A[Start]', 'A{{Start}}'))
    await expect(page.locator('[contenteditable=true]')).toHaveText('Start')
    await expect(page.getByRole('status')).toBeEmpty()
  })
}

const historyCode = 'flowchart TD\n A[Start] --> B[End]'

async function mountHistoryHost(page: Page, project: string) {
  await mountDiagram(page, project, historyCode, true)
  await page.evaluate(() => {
    const { editor } = window.canvas
    for (const action of ['undo', 'redo'] as const) {
      const button = document.createElement('button')
      button.textContent = action
      button.onclick = () => {
        button.dataset.tookFocus = String(document.activeElement === button)
        button.dataset.result = String(editor[action]())
      }
      document.body.prepend(button)
    }
  })
}

for (const position of ['end', 'middle']) {
  for (const action of ['undo', 'redo'] as const) {
    test('canvas history after typing at the ' + position + ': ' + action, async ({ page }, { project }) => {
      for (const key of ['Backspace', 'Delete']) {
        if (key === 'Delete') {
          await page.goto(origin)
          await page.waitForFunction(() => typeof window.mount === 'function')
        }
        await mountHistoryHost(page, project.name)
        await page.evaluate(() => window.canvas.addCodePane())
        const pane = page.locator('.cm-content')
        await pane.click()
        await page.keyboard.press('ControlOrMeta+End')
        if (position === 'middle') await page.keyboard.press('ArrowLeft')
        const offset = position === 'middle' ? historyCode.length - 1 : historyCode.length
        let inserted = ''
        for (const character of position === 'middle' ? 'New' : ' --> F[New]') {
          const suffix = await pane.evaluate(async content => {
            await new Promise(requestAnimationFrame)
            const selection = document.getSelection()
            if (!selection?.isCollapsed || !selection.focusNode || !content.contains(selection.focusNode)) {
              throw Error('Missing code pane caret')
            }
            const range = document.createRange()
            range.selectNodeContents(content)
            range.setStart(selection.focusNode, selection.focusOffset)
            return range.toString()
          })
          expect(suffix).toBe(historyCode.slice(offset))
          await page.keyboard.type(character)
          inserted += character
          expect(await settledCode(page)).toBe(historyCode.slice(0, offset) + inserted + historyCode.slice(offset))
        }
        const typed = position === 'middle' ? historyCode.replace('End]', 'EndNew]') : historyCode + ' --> F[New]'
        expect(await settledCode(page)).toBe(typed)
        await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, typed)
        await page.evaluate(() => window.canvas.settlePresses())
        await page.locator('main [data-mw-entity="node:B"]').click()
        await page.getByTitle('Colors', { exact: true }).click()
        await page.getByTitle('Fill: #22c55e', { exact: true }).click()
        const styled = await settledCode(page)
        expect(styled).toContain('style B fill:#22c55e')
        await page.evaluate(() => window.canvas.settleLayout())
        await pressHeader(page, 'undo', 0)
        if (action === 'redo') {
          await page.evaluate(() => window.canvas.settleLayout())
          await pressHeader(page, 'redo', 0)
        }
        const before = action === 'undo' ? typed : styled
        expect(await settledCode(page)).toBe(before)
        await page.evaluate(() => window.canvas.settleLayout())
        const stale = await pane.evaluate(element => element.contains(document.getSelection()?.anchorNode ?? null))
        const button = page.getByRole('button', { name: action, exact: true })
        const buttonFocused = await button.getAttribute('data-took-focus') === 'true'
        await expect(buttonFocused ? button : page.locator('main')).toBeFocused()
        expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['node:B'])
        const expected = buttonFocused ? before : await page.evaluate(() => window.canvas.editor.previewDelete(['node:B']))
        await page.keyboard.press(key)
        expect(await settledCode(page), key).toBe(expected)
        await page.evaluate(() => window.canvas.settleLayout())
        expect(await settledCode(page), key).toBe(expected)
        expect(stale, key).toBe(false)
        await expect(pane).not.toBeFocused()
      }
    })
  }
}

test('history does not take a selection away from a focused host input', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, historyCode, true)
  await page.locator('main [data-mw-entity="node:B"]').click()
  const state = await page.evaluate(() => {
    const field = document.createElement('textarea')
    field.value = 'Host draft'
    document.body.prepend(field)
    field.focus()
    field.setSelectionRange(2, 6)
    const { editor } = window.canvas
    editor.dispatch({ type: 'renameNode', id: 'A', label: 'First' })
    editor.undo()
    return [document.activeElement === field, field.selectionStart, field.selectionEnd]
  })
  expect(state).toEqual([true, 2, 6])
})

async function pressHeader(page: Page, action: 'undo' | 'redo', delay: number) {
  const button = page.getByRole('button', { name: action, exact: true })
  const box = await button.boundingBox()
  if (!box) throw Error('Missing history button')
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { delay })
  return button.getAttribute('data-result')
}

async function submittedEdit(page: Page, kind: 'label' | 'shape' | 'delete', hold: boolean) {
  const node = page.locator('main [data-mw-entity="node:A"]')
  if (kind === 'label') {
    await node.dblclick()
    await page.keyboard.insertText('Renamed')
  } else {
    await node.click()
    if (kind === 'shape') await page.getByTitle('Node shape', { exact: true }).click()
  }
  if (hold) await page.evaluate(() => window.canvas.holdValidation())
  if (kind === 'shape') await page.getByTitle('Hexagon', { exact: true }).click()
  else await page.keyboard.press(kind === 'label' ? 'Enter' : 'Delete')
  if (!hold) {
    await settledCode(page)
    await page.evaluate(() => window.canvas.settleLayout())
  }
}

for (const kind of ['label', 'shape', 'delete'] as const) {
  for (const action of ['undo', 'redo'] as const) {
    test('host history: ' + action + ' after ' + kind, async ({ page }, { project }) => {
      await mountHistoryHost(page, project.name)
      await page.evaluate(() => window.canvas.holdLiveWrites())
      const run = async (delay: number | null) => {
        await page.evaluate(code => {
          const { editor } = window.canvas
          editor.setCode(code.replace('End', 'Previous'), 'external')
          editor.setCode(code, 'api')
          editor.setCode(code.replace('End', 'Future'), 'api')
          editor.undo()
          if (!editor.canRedo) throw Error('Nothing to redo')
          editor.clearSelection()
        }, historyCode)
        await page.evaluate(() => window.canvas.view.render())
        await submittedEdit(page, kind, delay !== null)
        const result = await pressHeader(page, action, delay ?? 0)
        if (delay !== null) {
          const pressed = kind === 'label' && action === 'redo' ? historyCode.replace('Start', 'Renamed') : historyCode
          expect(await page.evaluate(() => window.canvas.editor.code)).toBe(pressed)
          await page.evaluate(() => window.canvas.resumeValidation())
        }
        const code = await settledCode(page)
        const state = await page.evaluate(() => ({
          selection: window.canvas.editor.selection,
          canUndo: window.canvas.editor.canUndo,
          canRedo: window.canvas.editor.canRedo,
          editors: document.querySelectorAll('.mw-canvas [contenteditable=true]').length,
          notice: document.querySelector('main [role=status]')?.textContent,
        }))
        if (action === 'undo') expect(await pressHeader(page, 'redo', 0)).toBe('true')
        const replay = await settledCode(page)
        await page.evaluate(() => window.canvas.settleLayout())
        return { result, code, ...state, replay }
      }
      const settled = await run(null)
      expect(settled.result).toBe(String(action === 'undo'))
      expect(settled.editors).toBe(0)
      expect(settled.notice).toBe('')
      expect(settled.replay).not.toBe(historyCode)
      expect(settled.code).toBe(action === 'undo' ? historyCode : settled.replay)
      for (const gap of [0, 10, 20, 50]) expect(await run(gap), gap + ' ms').toEqual(settled)
    })
  }
}

test('host history: cancelling a pending refusal leaves the prior transaction intact', async ({ page }, { project }) => {
  await mountHistoryHost(page, project.name)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  await page.evaluate(() => window.canvas.share('Renamed'))
  const earlier = historyCode.replace('End', 'Earlier')
  await page.evaluate(code => window.canvas.editor.setCode(code, 'api'), earlier)
  await page.evaluate(() => window.canvas.view.render())
  await submittedEdit(page, 'label', true)
  expect(await pressHeader(page, 'undo', 0)).toBe('true')
  await page.evaluate(() => window.canvas.resumeValidation())
  expect(await settledCode(page)).toBe(earlier)
  await expect(page.locator('main [role=status]')).toBeEmpty()
  await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
  expect(await pressHeader(page, 'redo', 0)).toBe('true')
  expect(await settledCode(page)).toBe(earlier)
  await expect(page.locator('main [role=status]')).toContainText('Start')
  expect(await pressHeader(page, 'undo', 0)).toBe('true')
  expect(await settledCode(page)).toBe(historyCode)
})

for (const refused of [true, false]) {
  test('external source wins during ' + (refused ? 'refused' : 'valid') + ' validation', async ({ page }, { project }) => {
    await mountDiagram(page, project.name, historyCode, true)
    await page.evaluate(() => window.canvas.holdLiveWrites())
    if (refused) await page.evaluate(() => window.canvas.share('Renamed'))
    for (const delay of [null, 0, 10, 20]) {
      await page.evaluate(code => window.canvas.editor.setCode(code, 'external'), historyCode)
      await page.evaluate(() => window.canvas.view.render())
      await submittedEdit(page, 'label', delay !== null)
      const source = historyCode.replace('Start', 'Host')
      const immediate = await page.evaluate(async ({ source, delay }) => {
        const { editor } = window.canvas
        if (delay) await new Promise(resolve => setTimeout(resolve, delay))
        editor.setCode(source, 'external')
        return { code: editor.code, editors: document.querySelectorAll('.mw-canvas [contenteditable=true], main textarea').length }
      }, { source, delay })
      expect(immediate).toEqual({ code: source, editors: 0 })
      if (delay !== null) await page.evaluate(() => window.canvas.resumeValidation())
      expect(await settledCode(page)).toBe(source)
      const notice = page.locator('main [role=status]')
      if (refused || delay !== null) await expect(notice).toContainText('Discarded the edit to Start')
      else await expect(notice).toBeEmpty()
    }
  })
}

test('a pending rename follows a surviving parallel connection, not a recycled ID', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A -->|one| B\n A -.->|two| B\n B --> C'
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  const p = await point(page, 'two')
  await page.mouse.dblclick(p.x, p.y)
  await page.keyboard.insertText('Survivor')
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.press('Enter')
  const host = await page.evaluate(() => {
    const { editor } = window.canvas
    const removal = editor.deleteEntities(['edge:A->B#0'])
    return { code: editor.code, next: removal?.idRemap.get('edge:A->B#1') }
  })
  expect(host.next).toBe('edge:A->B#0')
  expect(host.code).toContain('|two|')
  await page.evaluate(() => window.canvas.resumeValidation())
  expect(await settledCode(page)).toBe(host.code.replace('|two|', '|Survivor|'))
  expect(await page.evaluate(() => window.canvas.editor.undo())).toBe(true)
  expect(await settledCode(page)).toBe(host.code)
})

test('a pending write cannot transfer to a parallel connection that inherits its ID', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A -->|one| B\n A -.->|two| B\n B --> C'
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  const p = await point(page, 'one')
  await page.mouse.dblclick(p.x, p.y)
  await page.keyboard.insertText('Deleted')
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.press('Enter')
  const host = await page.evaluate(() => {
    const { editor } = window.canvas
    editor.deleteEntities(['edge:A->B#0'])
    return editor.code
  })
  await page.evaluate(() => window.canvas.resumeValidation())
  expect(await settledCode(page)).toBe(host)
  expect(host).toContain('|two|')
  await expect(page.getByRole('status')).toContainText('Discarded the edit to one')
})

test('a row edit follows a host insertion and preserves a sibling cell', async ({ page }, { project }) => {
  const code = 'erDiagram\n CUSTOMER {\n string email PK\n }'
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'email')
  await page.mouse.dblclick(p.x, p.y)
  await page.keyboard.insertText('address')
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.press('Enter')
  const host = await page.evaluate(() => {
    const { editor } = window.canvas
    editor.applyEdits([{ start: editor.code.indexOf(' string'), end: editor.code.indexOf(' string'), text: ' int id\n' }])
    editor.dispatch({ type: 'er.setAttributeCell', id: 'CUSTOMER', attrLine: 3, cell: 'key', value: 'FK' })
    return editor.code
  })
  expect(host).toContain(' int id\n string email FK')
  await page.evaluate(() => window.canvas.resumeValidation())
  expect(await settledCode(page)).toBe(host.replace('email', 'address'))
})

test('a peer rechecks the combined source after a synchronous host operation', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, historyCode, true)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  await page.evaluate(() => window.canvas.share('Renamed] --> B[Host'))
  await submittedEdit(page, 'label', true)
  const host = await page.evaluate(() => {
    const { editor } = window.canvas
    editor.dispatch({ type: 'renameNode', id: 'B', label: 'Host' })
    return editor.code
  })
  expect(host).toBe(historyCode.replace('End', 'Host'))
  await page.evaluate(() => window.canvas.resumeValidation())
  expect(await settledCode(page)).toBe(host)
  await expect(page.locator('main [role=status]')).toContainText('Cannot apply this edit safely')
  await expect(page.locator('main [contenteditable=true]')).toHaveText('Renamed')
})

test('host-owned history waits for validated writes before reading its own stack', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, historyCode, true)
  await page.evaluate(() => {
    const { editor, view } = window.canvas
    const stack = [editor.code]
    editor.on('change', event => { if (event.origin === 'canvas') stack.push(event.code) })
    const button = document.createElement('button')
    button.textContent = 'Host undo'
    button.onclick = async () => {
      await view.whenWritesSettle()
      if (stack.length > 1) stack.pop()
      editor.setCode(stack[stack.length - 1], 'external')
    }
    document.body.prepend(button)
  })
  await submittedEdit(page, 'label', true)
  await page.getByRole('button', { name: 'Host undo' }).click()
  await page.evaluate(() => window.canvas.resumeValidation())
  await page.waitForFunction(() => window.canvas.changes.length === 2)
  expect(await page.evaluate(() => window.canvas.changes)).toEqual([historyCode.replace('Start', 'Renamed'), historyCode])
})

function watchLabelEditors() {
  const check = () => {
    const editors = document.querySelectorAll('.mw-inplace-editor, .mw-canvas [contenteditable=true]')
    if (editors.length > 1) throw Error('Simultaneous label editors: ' + [...editors].map(e => e.textContent).join(', '))
  }
  new MutationObserver(check).observe(document.body, {
    childList: true, subtree: true, attributes: true, attributeFilter: ['contenteditable'],
  })
  check()
}

const erHandoff = 'erDiagram\n CUSTOMER ||--o{ ORDER : places\n CUSTOMER {\n string email PK\n }\n ORDER {\n date created\n }'
const handoffs: { name: string; code: string; from: string; to: string; op: EditorOp }[] = [
  { name: 'same ER row', code: erHandoff, from: 'email', to: 'PK',
    op: { type: 'er.setAttributeCell', id: 'CUSTOMER', attrLine: 3, cell: 'name', value: 'emailRn' } },
  { name: 'ER cell', code: erHandoff, from: 'created', to: 'email',
    op: { type: 'er.setAttributeCell', id: 'ORDER', attrLine: 6, cell: 'name', value: 'createdRn' } },
  { name: 'ER relation', code: erHandoff, from: 'places', to: 'email',
    op: { type: 'er.setRelationLabel', relId: 'erel:CUSTOMER->ORDER#0', label: 'placesRn' } },
  { name: 'ER entity', code: erHandoff, from: 'ORDER', to: 'email',
    op: { type: 'er.renameEntity', id: 'ORDER', name: 'ORDERRn' } },
  { name: 'class member', code: 'classDiagram\n class Ledger {\n +int age\n +int size\n }', from: '+int age', to: '+int size',
    op: { type: 'cl.setMemberText', id: 'Ledger', memberLine: 2, text: '+int ageRn' } },
  { name: 'flow node', code: 'flowchart TD\n A[Start] --> B[End]', from: 'Start', to: 'End',
    op: { type: 'renameNode', id: 'A', label: 'StartRn' } },
  { name: 'flow edge', code: 'flowchart TD\n A[Start] -->|go| B[End]', from: 'go', to: 'End',
    op: { type: 'setEdgeLabel', edgeId: 'edge:A->B#0', label: 'goRn' } },
  { name: 'transition', code: 'stateDiagram-v2\n A --> B : start\n B --> A : stop', from: 'start', to: 'stop',
    op: { type: 'st.setTransitionLabel', transId: 'trans:A->B#0', label: 'startRn' } },
  { name: 'message', code: 'sequenceDiagram\n A->>B: Hello\n B->>A: Bye', from: 'Hello', to: 'Bye',
    op: { type: 'seq.setEventText', eventId: 'event:1', text: 'HelloRn' } },
  { name: 'Kanban', code: 'kanban\n Todo\n  a[First]\n  b[Second]', from: 'First', to: 'Second',
    op: { type: 'li.setLabel', itemId: 'item:2', label: 'FirstRn' } },
]

test('a diagram switch drops both a validating cell and its queued successor', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, erHandoff, true)
  await page.evaluate(watchLabelEditors)
  const first = await point(page, 'created')
  const second = await point(page, 'email')
  await page.mouse.dblclick(first.x, first.y)
  await page.keyboard.insertText('createdRn')
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.press('Enter')
  await page.mouse.dblclick(second.x, second.y)
  await page.keyboard.type('pending')
  const code = 'sequenceDiagram\n X->>Y: Other chart'
  await page.evaluate(code => window.canvas.editor.setCode(code, 'external'), code)
  const editors = page.locator('main [contenteditable=true], main textarea')
  expect(await editors.count()).toBe(0)
  await page.evaluate(() => window.canvas.resumeValidation())
  await page.waitForFunction(code => window.canvas.renders.some(r => r.code === code), code)
  expect(await settledCode(page)).toBe(code)
  expect(await editors.count()).toBe(0)
  const next = await point(page, 'Other chart')
  await page.mouse.dblclick(next.x, next.y)
  await expect(editors).toHaveText('Other chart')
  await expect(editors).toBeFocused()
})

for (const { name, code, from, to, op } of handoffs) {
  test('double-click during validation: ' + name, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    await page.evaluate(watchLabelEditors)
    await page.evaluate(() => window.canvas.holdLiveWrites())
    const input = page.locator('main [contenteditable=true]')
    const p = await point(page, from)
    await page.mouse.dblclick(p.x, p.y)
    await expect(input).toHaveText(from)
    await page.keyboard.press('End')
    if (name === 'same ER row') await page.evaluate(() => window.canvas.watchMove('PK'))
    await page.keyboard.insertText('Rn')
    await page.evaluate(() => window.canvas.settleLayout())
    const q = await point(page, to)
    await page.evaluate(() => window.canvas.settlePresses(true))
    await page.evaluate(() => window.canvas.holdValidation())
    await page.keyboard.press('Enter')
    if (name === 'same ER row') await page.evaluate(() => window.canvas.pressMoved(10, true))
    else await page.mouse.dblclick(q.x, q.y)
    expect(await input.count()).toBe(1)
    expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
    await page.evaluate(() => window.canvas.resumeValidation())
    await checkEdit(page, op)
    await expect(input).toHaveText(to)
    await expect(input).toBeFocused()
    const replacement = 'sequenceDiagram\n C->>D: Other diagram'
    await page.evaluate(code => window.canvas.editor.setCode(code, 'external'), replacement)
    await page.waitForFunction(code => window.canvas.renders.some(r => r.code === code), replacement)
    await expect(page.locator('.mw-inplace-editor, .mw-canvas [contenteditable=true]')).toHaveCount(0)
  })
}

test('a double-click right after Enter that follows a live write opens the next label', async ({ page }, { project }) => {
  test.skip(project.name === 'pele', 'Pele labels write on Enter only')
  const handoff = handoffs.find(h => h.name === 'flow edge')
  if (!handoff) throw Error('Missing flow edge handoff')
  const { code, from, to, op } = handoff
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(watchLabelEditors)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  const input = page.locator('main [contenteditable=true]')
  const p = await point(page, from)
  await page.mouse.dblclick(p.x, p.y)
  await expect(input).toHaveText(from)
  await page.keyboard.press('End')
  await page.keyboard.insertText('Rn')
  await page.evaluate(() => window.canvas.releaseLiveWrites())
  const expected = await page.evaluate(op => window.canvas.expected(op), op)
  expect(await page.evaluate(() => window.canvas.editor.code), 'live write before Enter').toBe(expected)
  await expect(input).toBeFocused()
  await page.evaluate(() => window.canvas.settleLayout())
  const q = await point(page, to)
  await page.evaluate(() => window.canvas.settlePresses(true))
  await page.keyboard.press('Enter')
  await page.mouse.dblclick(q.x, q.y)
  await expect(input).toHaveText(to)
  await expect(input).toBeFocused()
  await checkEdit(page, op)
})

for (const refused of [false, true]) {
  test('immediate typing moves across canvases after a ' + (refused ? 'refused' : 'valid') + ' commit',
    async ({ page }, { project }) => {
      await mountDiagram(page, project.name, erHandoff, true)
      await page.evaluate(watchLabelEditors)
      await page.evaluate(block => window.canvas.share(block), refused ? 'createdRn' : undefined)
      const p = await point(page, 'created')
      await page.mouse.dblclick(p.x, p.y)
      await page.keyboard.insertText('createdRn')
      await page.evaluate(() => window.canvas.holdValidation())
      await page.keyboard.press('Enter')
      await page.locator('aside').getByText('email', { exact: true }).first().dblclick()
      await page.keyboard.type('address')
      await page.keyboard.press('Enter')
      await page.evaluate(() => window.canvas.resumeValidation())
      const first = refused ? erHandoff : erHandoff.replace('created', 'createdRn')
      const second = first.replace('email', 'address')
      expect(await settledCode(page)).toBe(second)
      expect(await page.evaluate(() => window.canvas.changes)).toEqual(refused ? [second] : [first, second])
      await expect(page.locator('.mw-inplace-editor, .mw-canvas [contenteditable=true]')).toHaveCount(0)
      if (refused) await expect(page.locator('main [role=status]')).toContainText('Discarded the edit to created')
    })
}

for (const shared of [false, true]) {
  for (const scenario of [
    'Enter and type', 'Enter and append', 'Enter then Undo and append', 'Enter and cancel',
    'type after Undo', 'type after Redo', 'type after source change',
    'Duplicate after Delete', 'held pick after Delete', 'shape after Escape', 'Fit after Redo',
    'click a deleted node', 'empty commands',
  ]) {
    test('gesture burst: ' + scenario + (shared ? ' in Compare' : ''), async ({ page }, { project }) => {
      const code = 'flowchart TD\n A[Start] --> B{Check}\n B -->|yes| C[Do it]\n B -->|no| D[Skip]\n C --> E[(Store)]\n D --> E'
      const run = async (pending: boolean) => {
        await mountDiagram(page, project.name, code, true)
        await page.evaluate(watchLabelEditors)
        await page.evaluate(() => window.canvas.holdLiveWrites())
        if (shared) await page.evaluate(() => window.canvas.share())
        const click = async (text: string, twice = false) => {
          const p = await point(page, text)
          await page.mouse.click(p.x, p.y, { clickCount: twice ? 2 : 1 })
        }
        const settle = async () => {
          await settledCode(page)
          await page.evaluate(() => window.canvas.settleLayout())
          if (!pending) await page.evaluate(() => window.canvas.settlePresses())
          if (shared) await page.waitForFunction(() => window.canvas.peerCode === window.canvas.editor.code)
        }
        const key = async (key: string) => {
          await page.keyboard.press(key)
          if (!pending) await settle()
        }
        const rename = scenario.startsWith('Enter')
        if (rename) {
          await click('Do it', true)
          await page.keyboard.insertText('Renamed')
          await settle()
          if (scenario === 'Enter and cancel') await page.evaluate(() => window.canvas.settlePresses(true))
          if (pending) await page.evaluate(() => window.canvas.holdValidation())
          await key('Enter')
        } else {
          await click('Do it')
          const undo = scenario.endsWith('Undo')
          const redo = scenario.endsWith('Redo')
          if (undo || redo) {
            await page.evaluate(() => window.canvas.editor.dispatch({ type: 'renameNode', id: 'C', label: 'Longer task name' }))
            await settle()
            if (redo) {
              await page.keyboard.press('ControlOrMeta+z')
              await settle()
            }
          }
          if (pending) await page.evaluate(() => window.canvas.pauseRendering())
          if (scenario === 'held pick after Delete') {
            await click('Start')
            await key('Delete')
            if (pending) await settleChecks(page)
            await settledCode(page)
          } else if (undo) await key('ControlOrMeta+z')
          else if (redo) await key('ControlOrMeta+Shift+z')
          else {
            await page.evaluate(() => {
              const { editor, view } = window.canvas
              editor.setCode(editor.code + '\n E --> F[New]', 'code')
              void view.render()
            })
            if (!pending) await settle()
          }
          if (pending) expect(await page.evaluate(() => window.canvas.renderHeld())).toBe(true)
        }
        if (scenario.includes('type') || scenario.endsWith('append')) {
          if (scenario === 'Enter then Undo and append') await key('ControlOrMeta+z')
          await key('Enter')
          if (scenario.endsWith('append')) await key('End')
          await page.keyboard.type('Zed')
          await key('Enter')
        } else if (scenario === 'Enter and cancel') {
          await click('Check')
          await key('Enter')
          await key('Escape')
          await click('Renamed')
          await click('Store')
          await key('Delete')
        } else if (scenario === 'held pick after Delete') {
          const p = await point(page, 'Store')
          await page.mouse.move(p.x, p.y)
          await page.mouse.down()
          if (pending) await page.evaluate(() => window.canvas.releaseRender())
          await settle()
          await page.mouse.up()
          await page.locator('main').getByTitle('Duplicate', { exact: true }).click()
        } else if (scenario === 'shape after Escape') {
          await click('Skip')
          await key('Escape')
          const shapes = page.locator('main').getByTitle('Node shape', { exact: true })
          if (await shapes.count()) {
            await shapes.click()
            await page.locator('main').getByTitle('Stadium', { exact: true }).click()
          }
        } else if (scenario === 'click a deleted node') {
          await click('Start')
          await key('Delete')
          if (await page.locator('main [data-mw-entity="node:A"]').count()) await click('Start')
          await click('Store')
        } else if (scenario === 'Duplicate after Delete') {
          await click('Start')
          await key('Delete')
          await click('Store')
          await click('Store')
          await page.locator('main').getByTitle('Zoom out').click()
        } else if (scenario === 'Fit after Redo') {
          await key('Enter')
          await page.locator('main').getByTitle('Fit diagram').click()
        } else {
          await key('Escape')
          await key('Backspace')
          await key('ControlOrMeta+Shift+z')
        }
        if (pending && scenario !== 'held pick after Delete') {
          if (rename) await page.evaluate(() => window.canvas.resumeValidation())
          else await page.evaluate(() => window.canvas.releaseRender())
        }
        if (scenario === 'Duplicate after Delete') await page.locator('main').getByTitle('Duplicate', { exact: true }).click()
        await settle()
        return page.evaluate(() => ({
          code: window.canvas.editor.code,
          selection: window.canvas.editor.selection,
          editor: document.querySelector('main [contenteditable=true], main textarea')?.textContent ?? null,
          notices: [...document.querySelectorAll('[role=status]')].map(el => el.textContent),
          camera: window.canvas.labelLayout().camera,
        }))
      }
      const settled = await run(false)
      if (scenario.includes('type')) expect(settled.code).toContain('C[Zed]')
      if (scenario === 'Enter and append') expect(settled.code).toContain('C[RenamedZed]')
      if (scenario === 'Enter then Undo and append') expect(settled.code).toContain('C[Do itZed]')
      if (scenario === 'Enter and cancel') expect(settled.code).not.toContain('Store')
      if (scenario === 'click a deleted node') expect(settled.selection).toEqual(['node:E'])
      if (scenario === 'Duplicate after Delete' || scenario === 'held pick after Delete') {
        expect(settled.code.match(/Store/g)).toHaveLength(2)
      }
      if (scenario === 'shape after Escape') expect(settled.code).toContain('D[Skip]')
      if (scenario === 'Fit after Redo') expect(settled.editor).toBe('Longer task name')
      else expect(settled.editor).toBeNull()
      expect(settled.notices.every(text => !text)).toBe(true)
      await page.goto(origin)
      await page.waitForFunction(() => typeof window.mount === 'function')
      expect(await run(true)).toEqual(settled)
    })
  }
}

test('a click right after Enter that follows a live write selects the node under it', async ({ page }, { project }) => {
  test.skip(project.name === 'pele', 'Pele labels write on Enter only')
  const code = 'flowchart TD\n A[Start] --> B{Check}\n B -->|yes| C[Do it]\n B -->|no| D[Skip]\n C --> E[(Store)]\n D --> E'
  const renamed = code.replace('Do it', 'Renamed')
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(watchLabelEditors)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  const input = page.locator('main [contenteditable=true]')
  const task = await point(page, 'Do it')
  await page.mouse.dblclick(task.x, task.y)
  await expect(input).toBeFocused()
  await page.keyboard.insertText('Renamed')
  await page.evaluate(() => window.canvas.releaseLiveWrites())
  expect(await page.evaluate(() => window.canvas.editor.code), 'live write before Enter').toBe(renamed)
  const check = await point(page, 'Check')
  await page.keyboard.press('Enter')
  await page.mouse.click(check.x, check.y)
  await expect.poll(() => page.evaluate(() => window.canvas.editor.selection)).toEqual(['node:B'])
  await page.keyboard.press('Enter')
  await expect(input).toHaveText('Check')
  await page.keyboard.press('Escape')
  await expect(input).toHaveCount(0)
  expect(await settledCode(page)).toBe(renamed)
  expect(await page.evaluate(() => window.canvas.changes)).toEqual([renamed])
})

test('Escape restores the selected node toolbar after editing', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A[Start] --> B[End]'
  await mountDiagram(page, project.name, code, true)
  await page.locator('[data-mw-entity="node:A"]').click()
  const duplicate = page.getByTitle('Duplicate', { exact: true })
  await expect(duplicate).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.locator('[contenteditable=true]')).toBeFocused()
  await expect(duplicate).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.locator('main')).toBeFocused()
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['node:A'])
  expect(await duplicate.isVisible()).toBe(true)
  await duplicate.click()
  await checkEdit(page, { type: 'duplicateNode', id: 'A' })
})

test('a deleted edge click does not suggest editing the source', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A[Start] -->|remove| B[End]\n B --> C[Done]'
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'remove')
  await page.mouse.click(p.x, p.y)
  await page.evaluate(() => window.canvas.pauseRendering())
  await page.keyboard.press('Backspace')
  await settleChecks(page)
  expect(await page.evaluate(() => window.canvas.renderHeld())).toBe(true)
  await page.mouse.click(p.x, p.y)
  await page.evaluate(() => window.canvas.releaseRender())
  await checkEdit(page, { type: 'deleteEdge', edgeId: 'edge:A->B#0' })
  await expect(page.getByRole('status')).toBeEmpty()
})

test('Fit uses the settled drawing after a host edit', async ({ page }, { project }) => {
  const code = 'flowchart LR\n A[Start] --> B[End]'
  await mountDiagram(page, project.name, code, true)
  await page.getByTitle('Zoom in', { exact: true }).click()
  const current = await page.evaluate(() => window.canvas.labelLayout().camera)
  await page.evaluate(() => {
    const { editor, view } = window.canvas
    window.canvas.pauseRendering()
    editor.setCode(editor.code.replace('End', 'Much longer label than the original'), 'external')
    void view.render()
  })
  await page.getByTitle('Fit diagram').click()
  expect(await page.evaluate(() => window.canvas.labelLayout().camera)).toBe(current)
  await page.evaluate(() => window.canvas.releaseRender())
  await settledCode(page)
  const fitted = await page.evaluate(() => window.canvas.labelLayout().camera)
  expect(fitted).not.toBe(current)
  await page.getByTitle('Fit diagram').click()
  expect(await page.evaluate(() => window.canvas.labelLayout().camera)).toBe(fitted)
})

test('an unseen replacement cannot inherit a queued Delete by reusing a node ID', async ({ page }, { project }) => {
  const replacement = 'flowchart TD\n A[Different diagram] --> D[Finish]'
  await mountDiagram(page, project.name, 'flowchart TD\n A[Old] --> B[End]', true)
  await page.locator('[data-mw-entity="node:A"]').click()
  const replaced = await page.evaluate(source => {
    const { editor, view } = window.canvas
    let whole = false
    editor.on('change', event => { whole = event.sourceReplaced })
    window.canvas.pauseRendering()
    editor.applyEdits([{ start: 0, end: editor.code.length, text: source }], 'external')
    void view.render()
    return whole
  }, replacement)
  expect(replaced).toBe(true)
  expect(await page.evaluate(() => window.canvas.renderHeld())).toBe(true)
  await page.keyboard.press('Delete')
  await page.evaluate(() => window.canvas.releaseRender())
  expect(await settledCode(page)).toBe(replacement)
  expect(await page.evaluate(() => window.canvas.changes)).toEqual([replacement])
})

const movedLabelSource = 'flowchart TD\n A[start job] --> B[stop]\n B --> C[Third]'
const movingSuffix = ' and a much longer tail of words that wraps onto more lines for sure'

for (const scenario of ['Enter', 'single click', 'Escape', 'chart commit', 'chart Escape']) {
  test('press after label layout: ' + scenario, async ({ page }, { project }) => {
    const chart = scenario.startsWith('chart')
    const cancel = scenario.endsWith('Escape')
    const twice = scenario !== 'single click'
    await mountDiagram(page, project.name, movedLabelSource, true)
    await page.evaluate(() => window.canvas.holdLiveWrites())
    const editor = page.locator('main [contenteditable=true]')
    for (const age of [0, 10, 40, 80, 119, 121, 200]) {
      await page.evaluate(async code => {
        const { editor, view } = window.canvas
        editor.setCode(code, 'external')
        editor.clearSelection()
        await view.render()
        view.fitView()
        await window.canvas.settlePresses()
      }, movedLabelSource)
      const a = chart
        ? await page.locator('path[data-mw-entity="edge:A->B#0"]:not([data-mw-hit-overlay])').evaluate(pathPoint)
        : await point(page, 'start job')
      await page.mouse.dblclick(a.x, a.y)
      await expect(editor).toBeFocused()
      await page.keyboard.press('End')
      if (!cancel) await page.evaluate(() => window.canvas.watchMove())
      await page.keyboard.insertText(chart ? movingSuffix.trim() : movingSuffix)
      if (cancel || chart) {
        await page.evaluate(() => window.canvas.settleLayout())
        if (cancel) await page.evaluate(() => window.canvas.watchMove())
      }
      await page.keyboard.press(cancel ? 'Escape' : 'Enter')
      const committed = await settledCode(page)
      if (cancel) expect(committed).toBe(movedLabelSource)
      else expect(committed).toContain(movingSuffix.trim())
      await page.evaluate(() => window.canvas.settleLayout())
      await expect(editor).toHaveCount(0)
      const { current, selection, swapped } = await page.evaluate(({ age, twice }) =>
        window.canvas.pressMoved(age, twice), { age, twice })
      const when = scenario + ' at ' + age + ' ms'
      if (chart) expect(swapped, when).toBe(true)
      expect(current, when).not.toBe('node:B')
      const target = age < 120 ? 'node:B' : current
      expect(selection, when).toEqual(target ? [target] : [])
      if (twice && target) {
        await expect(editor, when).toBeFocused()
        if (target === 'node:B') {
          await expect(editor).toHaveText('stop')
          await page.keyboard.insertText('Revised')
          await page.keyboard.press('Enter')
          expect(await settledCode(page), when).toBe(committed.replace('B[stop]', 'B[Revised]'))
        } else {
          const caption = await page.evaluate(id => {
            const flow = window.canvas.editor.result.flowchart
            if (id.startsWith('node:')) return flow?.nodeById.get(id.slice(5))?.label
            return flow?.edges.find(edge => edge.entityId === id)?.label ?? ''
          }, target)
          expect(await editor.textContent(), when).toBe(caption)
          await page.keyboard.press('Escape')
        }
      } else await expect(editor, when).toHaveCount(0)
    }
  })
}

const stateMove = 'stateDiagram-v2\n [*] --> Idle\n Idle --> Running : start job\n Running --> Idle : stop\n'

for (const phase of ['before', 'across', 'after'] as const) {
  test('double-click a moved label ' + phase + ' the commit swap', async ({ page }, { project }) => {
    const run = async (state: boolean) => {
      const code = state ? stateMove : movedLabelSource
      await mountDiagram(page, state ? 'pele' : project.name, code, true)
      await page.evaluate(() => window.canvas.share())
      const p = await point(page, 'start job')
      await page.mouse.dblclick(p.x, p.y)
      await page.keyboard.press('End')
      await page.evaluate(() => {
        window.canvas.watchMove()
        window.canvas.holdValidation()
      })
      const suffix = state ? 'Rn extra' : movingSuffix
      await page.keyboard.insertText(suffix)
      await page.evaluate(() => window.canvas.settleLayout())
      await page.keyboard.press('Enter')
      expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
      const target = state ? 'trans:Running->Idle#0' : 'node:B'
      if (phase !== 'after') {
        const first = await page.evaluate(phase =>
          window.canvas.pressMoved(10, true, phase === 'across' ? 'first' : undefined), phase)
        expect(first.swapped).toBe(false)
        expect(first.current).not.toBe(target)
      }
      await page.evaluate(() => window.canvas.resumeValidation())
      const renamed = code.replace('start job', 'start job' + suffix)
      await page.waitForFunction(source => window.canvas.renders.at(-1)?.code === source, renamed)
      if (phase !== 'before') {
        const next = await page.evaluate(phase =>
          window.canvas.pressMoved(40, true, phase === 'across' ? 'second' : undefined), phase)
        expect(next.swapped).toBe(true)
      }
      expect(await settledCode(page)).toBe(renamed)
      expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([target])
      const input = page.locator('[contenteditable=true]')
      await expect(input).toHaveText('stop')
      await expect(input).toBeFocused()
      await page.keyboard.insertText('Halt')
      await page.keyboard.press('Enter')
      expect(await settledCode(page)).toBe(renamed.replace('stop', 'Halt'))
      await expect(input).toHaveCount(0)
    }
    await run(false)
    if (project.name === '12.4.1') {
      await page.goto(origin)
      await page.waitForFunction(() => typeof window.mount === 'function')
      await run(true)
    }
  })
}

const edgeRace = 'flowchart TD\n A[Start] --> B{Check}\n B -->|yes| C[Do it]\n B -->|no| D[Skip]\n C --> E[(Store)]\n D --> E'
const edgeTarget = 'edge:C->E#0'

for (const direction of ['undo', 'redo'] as const) {
  test('exact Delete after edge pick and zoom during ' + direction, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, edgeRace, true)
    const run = async (hold: number | null) => {
      await page.evaluate(async code => {
        const { editor, view } = window.canvas
        editor.setCode(code, 'external')
        editor.setSelection(['node:C'])
        editor.dispatch({ type: 'setNodeShape', id: 'C', shape: 'hexagon' })
        await view.render()
      }, edgeRace)
      if (direction === 'redo') {
        await page.evaluate(() => window.canvas.editor.undo())
        await page.evaluate(() => window.canvas.settleLayout())
      }
      await page.evaluate(() => window.canvas.settlePresses())
      const expected = await page.evaluate(({ direction, hold, id }) => {
        const { editor } = window.canvas
        if (hold !== null) window.canvas.pauseRendering()
        if (!editor[direction]()) throw Error('Missing history step')
        return editor.previewDelete([id])
      }, { direction, hold, id: edgeTarget })
      if (hold === null) {
        await page.evaluate(() => window.canvas.settleLayout())
        await page.evaluate(() => window.canvas.settlePresses())
      } else expect(await page.evaluate(() => window.canvas.renderHeld())).toBe(true)
      const p = await page.locator('path[data-mw-entity="' + edgeTarget + '"]:not([data-mw-hit-overlay])').evaluate(pathPoint)
      await page.mouse.click(p.x, p.y, { delay: hold ?? 0 })
      expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([edgeTarget])
      const camera = await page.evaluate(() => window.canvas.labelLayout().camera)
      await page.getByTitle('Zoom in', { exact: true }).click()
      expect(await page.evaluate(() => window.canvas.labelLayout().camera)).not.toBe(camera)
      await page.keyboard.press('Backspace')
      if (hold !== null) {
        await page.evaluate(undo => {
          window.canvas.editor.setSelection(['node:C'], undo ? 'canvas' : 'history')
          window.canvas.releaseRender()
        }, direction === 'undo')
      }
      const code = await settledCode(page)
      expect(code).toBe(expected)
      expect(code).toContain('Do it')
      expect(code).toContain('B -->|yes| C')
      await page.evaluate(() => window.canvas.settleLayout())
      await page.evaluate(() => window.canvas.settlePresses())
      await page.locator('[data-mw-entity="node:D"]').click()
      await page.getByTitle('Fit diagram').click()
      await settledCode(page)
      return page.evaluate(() => ({
        code: window.canvas.editor.code, selection: window.canvas.editor.selection,
        notice: document.querySelector('[role=status]')?.textContent,
      }))
    }
    const control = await run(null)
    expect(control.selection).toEqual(['node:D'])
    expect(control.notice).toBe('')
    for (const hold of [0, 10, 20, 50, 100]) expect(await run(hold), hold + ' ms').toEqual(control)
  })
}

for (const scenario of ['edge', 'moved', 'removed', 'toolbar', 'edit', 'connect', 'pan'] as const) {
  test('press across paint: ' + scenario, async ({ page }, { project }) => {
    const code = edgeRace.replace('C[Do it]', 'C{{Do it}}')
    await mountDiagram(page, project.name, code, true)
    const center = await page.evaluate(async scenario => {
      const { view, editor } = window.canvas
      if (scenario === 'removed') {
        editor.deleteEntities(['node:D'])
        await view.render()
      }
      view.fitView()
      const box = document.querySelector('[data-mw-entity="node:C"]')?.getBoundingClientRect()
      if (!box) throw Error('Missing target C')
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
    }, scenario)
    for (const age of [0, 2, 10, 60, 119, 120, 121]) {
      const old = age < 120
      const id = old ? scenario === 'edge' ? edgeTarget : scenario === 'removed' || scenario === 'pan' ? null : 'node:D' : 'node:C'
      const result = await page.evaluate(async ({ age, code, center, scenario, id }) => {
        const { editor, view } = window.canvas
        editor.setCode(code, 'external')
        editor.clearSelection()
        await view.render()
        view.fitView()
        view.setTool(scenario === 'connect' ? 'connect' : 'select')
        const svg = document.querySelector<SVGSVGElement>('main .mw-svg-host > svg')
        const edge = svg?.querySelector<SVGPathElement>('path[data-mw-entity="edge:C->E#0"]')
        const box = svg?.querySelector('[data-mw-entity="node:D"]')?.getBoundingClientRect()
        const matrix = edge?.getScreenCTM()
        if (!svg || !edge || !box || !matrix) throw Error('Missing old drawing')
        const from = scenario === 'edge' ? DOMPoint.fromPoint(edge.getPointAtLength(edge.getTotalLength() / 4)).matrixTransform(matrix)
          : { x: box.left + box.width / 2, y: box.top + box.height / 2 }
        if (scenario === 'toolbar') editor.setSelection(['node:D'])
        else {
          const dx = scenario === 'pan' ? 1000 : center.x - from.x
          svg.style.transform = `translate(${dx}px,${center.y - from.y}px) ` + svg.style.transform
        }
        await new Promise(resolve => requestAnimationFrame(resolve))
        if (scenario === 'removed') editor.deleteEntities(['node:D'])
        else editor.dispatch({ type: 'setNodeColor', id: 'A', prop: 'fill', value: '#ef4444' })
        await Promise.resolve()
        const button = document.querySelector<HTMLButtonElement>('.mw-popover button[title="Delete"]')
        if (scenario === 'toolbar' && button) {
          const rect = button.getBoundingClientRect()
          button.style.translate = `${center.x - rect.x - rect.width / 2}px ${center.y - rect.y - rect.height / 2}px`
        }
        const at = (x = center.x, y = center.y) => {
          const el = document.elementFromPoint(x, y)
          if (!el) throw Error('Press outside viewport')
          return el
        }
        const owner = () => at().closest('[data-mw-entity]')?.getAttribute('data-mw-entity') ?? at().closest('button')?.title ?? null
        const prior = owner()
        await view.render()
        if (scenario === 'removed') view.fitView()
        const painted = await new Promise<number>(resolve => requestAnimationFrame(resolve))
        if (age === 2) await window.canvas.settlePresses()
        const current = owner()
        const before = editor.code
        const expected = id ? editor.previewDelete([id]) : before
        const send = (name: string, x = center.x, y = center.y) => {
          const event = new PointerEvent(name, { bubbles: true, cancelable: true, clientX: x, clientY: y,
            button: 0, buttons: name === 'pointerup' ? 0 : 1, pointerId: 1, pointerType: 'mouse', isPrimary: true })
          Object.defineProperty(event, 'timeStamp', { value: painted + age })
          at(x, y).dispatchEvent(event)
        }
        const start = window.canvas.labelLayout().camera
        send('pointerdown')
        if (scenario === 'pan') {
          send('pointermove', center.x + 30)
          send('pointerup', center.x + 30)
        } else if (scenario === 'connect') {
          const a = document.querySelector('[data-mw-entity="node:A"]')?.getBoundingClientRect()
          if (!a) throw Error('Missing connection target A')
          const x = a.left + a.width / 2
          const y = a.top + a.height / 2
          send('pointermove', x, y)
          send('pointerup', x, y)
        } else {
          send('pointerup')
          if (scenario === 'edit') {
            send('pointerdown')
            send('pointerup')
            at().dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: center.x, clientY: center.y }))
          }
        }
        await view.whenWritesSettle()
        return { before, expected, prior, current, panned: start !== window.canvas.labelLayout().camera,
          selection: editor.selection, edges: editor.result.flowchart?.edges.map(edge => edge.entityId).filter(id => id.endsWith('->A#0')) }
      }, { age, code, center, scenario, id })
      const where = scenario + ' at ' + age + ' ms'
      expect(result.prior, where).toBe(scenario === 'edge' ? edgeTarget : scenario === 'toolbar' ? 'Delete' : scenario === 'pan' ? null : 'node:D')
      expect(result.current, where).toBe('node:C')
      if (scenario === 'pan') expect(result.panned, where).toBe(old)
      else if (scenario === 'connect') expect(result.edges, where).toEqual([old ? 'edge:D->A#0' : 'edge:C->A#0'])
      else if (scenario === 'edit') {
        await expect(page.locator('[contenteditable=true]'), where).toHaveText(old ? 'Skip' : 'Do it')
        await page.keyboard.insertText('Revised')
        await page.keyboard.press('Enter')
        expect(await settledCode(page), where).toBe(result.before.replace(old ? 'Skip' : 'Do it', 'Revised'))
      } else if (scenario === 'toolbar' && old) {
        expect(await settledCode(page), where).toBe(result.expected)
      } else {
        expect(result.selection, where).toEqual(id ? [id] : [])
        await page.locator('main').focus()
        await page.keyboard.press('Backspace')
        expect(await settledCode(page), where).toBe(result.expected)
      }
      await page.evaluate(() => window.canvas.settleLayout())
    }
  })
}

for (const stationary of [true, false]) {
  test('Duplicate the ' + (stationary ? 'stationary' : 'moving') + ' survivor after Delete', async ({ page }, { project }) => {
    const code = stationary ? 'flowchart TD\n E[Stationary store] --> B[Check]\n B --> A[Start]' : edgeRace
    await mountDiagram(page, project.name, code, true)
    const store = page.locator('[data-mw-entity="node:E"]').first()
    const center = () => store.evaluate(el => {
      const r = el.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    })
    for (const hold of [0, 100]) {
      for (const age of [0, 10, 30, 60, 100, 119, 121, 200]) {
        await page.evaluate(async code => {
          const { editor, view } = window.canvas
          editor.setCode(code, 'external')
          editor.clearSelection()
          await view.render()
          view.fitView()
          await window.canvas.settlePresses()
        }, code)
        const old = await center()
        await page.locator('[data-mw-entity="node:A"]').click()
        await page.keyboard.press('Delete')
        const deleted = await settledCode(page)
        expect(deleted).not.toContain('A[Start]')
        await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, deleted)
        const next = await center()
        const distance = Math.hypot(old.x - next.x, old.y - next.y)
        if (stationary) expect(distance).toBeLessThan(1)
        else expect(distance).toBeGreaterThan(20)
        const point = age < 120 ? old : next
        await page.evaluate(args => window.canvas.pressAfterPaint(args), { ...point, age, hold })
        const where = age + ' ms after paint, held ' + hold + ' ms'
        expect(await page.evaluate(() => window.canvas.editor.selection), where).toEqual(['node:E'])
        const expected = await page.evaluate(() => window.canvas.editor.preview({ type: 'duplicateNode', id: 'E' }))
        expect(expected).not.toBe(deleted)
        await page.getByTitle('Duplicate', { exact: true }).click()
        expect(await settledCode(page), where).toBe(expected)
      }
    }
  })
}

test('a fresh Colors press works on a recreated toolbar for the same node', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, edgeRace, true)
  const node = page.locator('[data-mw-entity="node:C"]')
  await node.click()
  const colors = page.getByTitle('Colors', { exact: true })
  const point = await colors.evaluate(el => {
    const rect = el.getBoundingClientRect()
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
  })
  await redrawDuringPress(page, recolor)
  await page.keyboard.press('Enter')
  await expect(page.locator('[contenteditable=true]')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(colors).toBeVisible()
  await page.evaluate(args => window.canvas.pressAfterPaint(args), { ...point, age: 10, hold: 0 })
  const fill = page.getByTitle('Fill: #22c55e', { exact: true })
  expect(await fill.isVisible()).toBe(true)
  const expected = await page.evaluate(() => window.canvas.editor.preview({ type: 'setNodeColor', id: 'C', prop: 'fill', value: '#22c55e' }))
  await fill.click()
  expect(await settledCode(page)).toBe(expected)
})

test('a stale edge press cannot arm Delete on the previous selection', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, edgeRace, true)
  const p = await page.locator('path[data-mw-entity="' + edgeTarget + '"]:not([data-mw-hit-overlay])').evaluate(pathPoint)
  await page.evaluate(id => {
    const { editor } = window.canvas
    editor.setSelection(['node:C'])
    window.canvas.pauseRendering()
    editor.deleteEntities([id])
  }, edgeTarget)
  await page.mouse.click(p.x, p.y)
  await page.keyboard.press('Delete')
  const before = await page.evaluate(() => {
    window.canvas.releaseRender()
    return window.canvas.editor.code
  })
  expect(await settledCode(page)).toBe(before)
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([])
})

test('queued Delete follows only the renumbered parallel edge', async ({ page }, { project }) => {
  const code = 'flowchart LR\n A -->|first| B\n A -.->|second| B\n A ==>|third| B'
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'second')
  await page.mouse.click(p.x, p.y)
  await page.evaluate(() => {
    window.canvas.pauseRendering()
    window.canvas.editor.dispatch({ type: 'setNodeShape', id: 'A', shape: 'hexagon' })
  })
  await page.keyboard.press('Delete')
  const expected = await page.evaluate(() => {
    const { editor } = window.canvas
    editor.deleteEntities(['edge:A->B#0'])
    const expected = editor.previewDelete(['edge:A->B#0'])
    while (window.canvas.renderHeld()) window.canvas.releaseRender()
    return expected
  })
  expect(await settledCode(page)).toBe(expected)
  expect(expected).toContain('third')
  expect(expected).not.toContain('second')
  await expect(page.getByRole('status')).toBeEmpty()
})

test('queued multi-delete refuses the whole command if one picked target disappears', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, edgeRace, true)
  await page.evaluate(() => {
    const { editor } = window.canvas
    editor.setSelection(['node:A', 'edge:C->E#0'])
    window.canvas.pauseRendering()
    editor.dispatch({ type: 'setNodeShape', id: 'C', shape: 'hexagon' })
  })
  await page.locator('main').focus()
  await page.keyboard.press('Delete')
  const host = await page.evaluate(() => {
    const { editor } = window.canvas
    editor.deleteEntities(['node:A'])
    while (window.canvas.renderHeld()) window.canvas.releaseRender()
    return editor.code
  })
  expect(await settledCode(page)).toBe(host)
  expect(await page.evaluate(id => window.canvas.editor.entityExists(id), edgeTarget)).toBe(true)
  await expect(page.getByRole('status')).toContainText('Cannot delete')
})

test('Compare restores both toolbars after queued Redo and canceled Enter', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, edgeRace, true)
  await page.evaluate(() => window.canvas.share())
  await page.locator('main [data-mw-entity="node:C"]').click()
  await page.evaluate(async () => {
    const { editor, view } = window.canvas
    editor.dispatch({ type: 'setNodeShape', id: 'C', shape: 'hexagon' })
    await view.render()
    window.canvas.pauseRendering()
  })
  await page.keyboard.press('ControlOrMeta+z')
  expect(await page.evaluate(() => window.canvas.renderHeld())).toBe(true)
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await page.evaluate(() => window.canvas.releaseRender())
  expect(await settledCode(page)).toContain('C{{Do it}}')
  await page.waitForFunction(() => window.canvas.renders.at(-1)?.code === window.canvas.editor.code)
  const tools = page.getByTitle('Node shape', { exact: true })
  await expect(tools).toHaveCount(2, { timeout: 1000 })
  await page.evaluate(() => {
    window.canvas.pauseRendering()
    window.canvas.editor.undo()
  })
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.canvas.releaseRender())
  expect(await settledCode(page)).toBe(edgeRace)
  await expect(tools).toHaveCount(2, { timeout: 1000 })
  await expect(page.locator('[contenteditable=true], textarea')).toHaveCount(0)
})

test('a stationary neighbor receives the keys after a submitted rename', async ({ page }, { project }) => {
  const code = 'flowchart TD\n D[Skip] --> C[A]'
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  await page.evaluate(() => window.canvas.share())
  const before = await point(page, 'Skip')
  await page.locator('main [data-mw-entity="node:C"]').dblclick()
  await page.keyboard.insertText('B')
  await page.evaluate(() => window.canvas.settleLayout())
  const pre = await point(page, 'Skip')
  expect(Math.hypot(pre.x - before.x, pre.y - before.y)).toBeLessThan(1)
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.press('Enter')
  await page.mouse.click(pre.x, pre.y)
  await page.keyboard.press('Enter')
  await page.keyboard.press('End')
  await page.keyboard.type(' Y', { delay: 10 })
  await page.keyboard.press('Enter')
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
  await page.evaluate(() => window.canvas.resumeValidation())
  expect(await settledCode(page)).toBe('flowchart TD\n D[Skip Y] --> C[B]')
  await expect(page.locator('[contenteditable=true], main textarea')).toHaveCount(0)
  await expect(page.locator('main [role=status]')).toBeEmpty()
})

async function labelPoint(page: Page, index: number) {
  return page.locator('main [contenteditable=true]').evaluate((el, i) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!(node instanceof Text)) continue
      if (i >= node.length) {
        i -= node.length
        continue
      }
      const range = new Range()
      range.setStart(node, i)
      range.setEnd(node, i + 1)
      const box = range.getBoundingClientRect()
      if (!box.width) throw Error('Character has no visible width')
      return { x: box.left + 1, right: box.right - 0.5, y: box.top + box.height / 2, outside: el.getBoundingClientRect().right + 25 }
    }
    throw Error('Missing editor character')
  }, index)
}

test('drag from padding while reopening never arms a whole label replacement', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, edgeRace, true)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  const p = await point(page, 'Do it')
  await page.mouse.dblclick(p.x, p.y)
  await page.keyboard.insertText('Renamed')
  await page.evaluate(() => window.canvas.settleLayout())
  await page.evaluate(() => window.canvas.settlePresses(true))
  const end = await labelPoint(page, 5)
  const start = await page.locator('[data-mw-entity="node:C"]').first().evaluate(el => el.getBoundingClientRect().left + 3)
  await page.evaluate(() => window.canvas.holdValidation())
  const notices = await recordNotices(page)
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await page.mouse.move(start, end.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 5 })
  await page.mouse.up()
  await page.keyboard.type('Q')
  await page.keyboard.press('Enter')
  await page.evaluate(() => window.canvas.resumeValidation())
  expect(await settledCode(page)).toBe(edgeRace.replace('Do it', 'Renamed'))
  expect(await notices()).toContain('start on the text')
})

test('a drag that starts inside the open label keeps selecting past its box', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, edgeRace, true)
  const p = await point(page, 'Do it')
  await page.mouse.dblclick(p.x, p.y)
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeFocused()
  await page.evaluate(() => window.canvas.settleLayout())
  await page.evaluate(() => window.canvas.settlePresses(true))
  const from = await labelPoint(page, 1)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.outside, from.y, { steps: 5 })
  await page.mouse.up()
  expect(await page.evaluate(() => String(document.getSelection()))).toBe('o it')
  await page.keyboard.type('Q')
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(edgeRace.replace('Do it', 'DQ'))
})

test('a drag from padding after a live write never replaces the whole label', async ({ page }, { project }) => {
  test.skip(project.name === 'pele', 'Pele labels write on Enter only')
  const renamed = edgeRace.replace('Do it', 'Renamed')
  await mountDiagram(page, project.name, edgeRace, true)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  const p = await point(page, 'Do it')
  await page.mouse.dblclick(p.x, p.y)
  await page.keyboard.insertText('Renamed')
  await page.evaluate(() => window.canvas.settleLayout())
  await page.evaluate(() => window.canvas.settlePresses(true))
  await page.evaluate(() => window.canvas.releaseLiveWrites())
  expect(await page.evaluate(() => window.canvas.editor.code), 'live write before Enter').toBe(renamed)
  const end = await labelPoint(page, 5)
  const start = await page.locator('[data-mw-entity="node:C"]').first().evaluate(el => el.getBoundingClientRect().left + 3)
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await page.mouse.move(start, end.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 5 })
  await page.mouse.up()
  await page.keyboard.type('Q')
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(renamed)
  expect(await page.evaluate(() => window.canvas.changes)).toEqual([renamed])
})

type ModifiedPress = 'shift' | 'reverse' | 'extend twice' | 'shift drag' | 'shift word' | 'alt' | 'meta'
type ReopenPhase = 'settled' | 'fast' | 'held' | 'across' | 'redrawing'

async function modifiedReopen(page: Page, modifier: ModifiedPress, phase: ReopenPhase, gap = 0) {
  const held = phase === 'held' || phase === 'across'
  const main = page.locator('main')
  await page.evaluate(async code => {
    const { editor, view } = window.canvas
    await window.canvas.settleLayout()
    editor.setCode(code, 'external')
    editor.clearSelection()
    await view.render()
    view.fitView()
    await window.canvas.settlePresses()
  }, edgeRace)
  const p = await point(page, 'Do it')
  await page.mouse.dblclick(p.x, p.y)
  await expect(main.locator('[contenteditable=true]')).toBeFocused()
  if (held) await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.type('Renamed label here')
  await page.evaluate(() => window.canvas.settleLayout())
  await page.evaluate(() => window.canvas.settlePresses(true))
  const left = await labelPoint(page, 8)
  const lastGlyph = await labelPoint(page, 12)
  const right = { x: lastGlyph.right, y: lastGlyph.y }
  const middle = await labelPoint(page, 10)
  await page.keyboard.press('Enter')
  if (phase === 'settled' || phase === 'redrawing') {
    await settledCode(page)
    await page.evaluate(() => window.canvas.settleLayout())
    await page.evaluate(() => window.canvas.settlePresses())
    if (phase === 'redrawing') {
      await page.evaluate(op => {
        window.canvas.pauseRendering()
        window.canvas.editor.dispatch(op)
      }, recolor)
      await page.waitForFunction(() => window.canvas.renderHeld())
    }
  }
  if (modifier === 'shift word' && gap) await gestureGap(gap)
  await page.keyboard.press('Enter')
  if (held || phase === 'redrawing') await expect(main.locator('textarea')).toBeFocused()
  if (phase === 'settled') await expect(main.locator('[contenteditable=true]')).toBeFocused()
  const reverse = modifier === 'reverse' || modifier === 'extend twice'
  const first = reverse ? right : left
  const last = reverse ? left : right
  await page.mouse.click(first.x, first.y)
  if (modifier !== 'shift word' && gap) await gestureGap(gap)
  const key = modifier === 'alt' ? 'Alt' : modifier === 'meta' ? 'Meta' : 'Shift'
  await page.keyboard.down(key)
  if (modifier === 'extend twice') await page.mouse.click(middle.x, middle.y)
  if (modifier === 'shift word') await page.mouse.dblclick(middle.x, middle.y)
  else if (phase !== 'across' && modifier !== 'shift drag') await page.mouse.click(last.x, last.y)
  else {
    const start = modifier === 'shift drag' ? middle : last
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    if (phase === 'across') {
      await page.evaluate(() => window.canvas.resumeValidation())
      await settledCode(page)
      await expect(main.locator('[contenteditable=true]')).toBeFocused()
    }
    if (modifier === 'shift drag') await page.mouse.move(last.x, last.y, { steps: 4 })
    await page.mouse.up()
  }
  await page.keyboard.up(key)
  const { selected, external } = await page.evaluate(() => {
    const el = document.activeElement
    if (el instanceof HTMLTextAreaElement) return { selected: el.value.slice(el.selectionStart, el.selectionEnd), external: false }
    const selection = document.getSelection()
    return { selected: selection?.toString(), external: !el?.contains(selection?.anchorNode ?? null) }
  })
  await page.keyboard.type('X')
  await page.keyboard.press('Enter')
  if (phase === 'held') await page.evaluate(() => window.canvas.resumeValidation())
  if (phase === 'redrawing') await page.evaluate(() => window.canvas.releaseRender())
  const code = await settledCode(page)
  await expect(page.locator('[contenteditable=true], main textarea')).toHaveCount(0)
  const notice = await main.getByRole('status').textContent()
  return { code, selected, external, notice }
}

for (const shared of [false, true]) {
  async function mountReopen(page: Page, project: string) {
    if (shared) {
      await page.setViewportSize({ width: 1600, height: 1000 })
      await page.addStyleTag({ content: 'body{display:flex;margin:0}main,aside{width:780px!important;height:900px!important}' })
    }
    await mountDiagram(page, project, edgeRace, true)
    if (shared) await page.evaluate(() => window.canvas.share())
  }

  test('Shift-double-click while reopening' + (shared ? ' in Compare' : ''), async ({ page }, { project }) => {
    await mountReopen(page, project.name)
    const control = await modifiedReopen(page, 'shift word', 'settled')
    if (control.selected !== 'la' && control.selected !== 'label') throw Error('Unexpected selection: ' + control.selected)
    const label = 'Renamed label here'.replace(control.selected, 'X')
    expect(control.code).toBe(edgeRace.replace('Do it', label))
    for (const gap of [0, 10, 15, 20, 25, 40]) {
      expect.soft(await modifiedReopen(page, 'shift word', 'fast', gap), gap + ' ms').toEqual(control)
    }
    const colored = await page.evaluate(op => window.canvas.expected(op), recolor)
    expect(await modifiedReopen(page, 'shift word', 'redrawing')).toEqual({ ...control, code: colored.replace('Do it', label) })
  })

  test('Shift-click while reopening' + (shared ? ' in Compare' : ''), async ({ page }, { project }) => {
    await mountReopen(page, project.name)
    const expected = { code: edgeRace.replace('Do it', 'Renamed X here'), selected: 'label', external: false, notice: '' }
    const control = await modifiedReopen(page, 'shift', 'settled')
    expect(control).toEqual(expected)
    for (const gap of [0, 10, 20, 40]) {
      expect.soft(await modifiedReopen(page, 'shift', 'fast', gap), gap + ' ms').toEqual(control)
    }
    for (const phase of ['held', 'across'] as const) {
      expect.soft(await modifiedReopen(page, 'shift', phase), phase).toEqual(control)
    }
  })
}

for (const modifier of ['reverse', 'extend twice', 'shift drag', 'shift word', 'alt', 'meta'] as const) {
  test('modified presses follow the settled label editor: ' + modifier, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, edgeRace, true)
    const control = await modifiedReopen(page, modifier, 'settled')
    if (modifier === 'reverse' || modifier === 'extend twice' || modifier === 'shift drag') {
      expect.soft(control, modifier).toEqual({ code: edgeRace.replace('Do it', 'Renamed X here'), selected: 'label', external: false, notice: '' })
    }
    const queued = await modifiedReopen(page, modifier, 'held')
    if (modifier === 'meta' && control.external) {
      expect(control.code).toBe(edgeRace.replace('Do it', 'Renamed label here'))
      expect(queued.code).toBe(control.code)
      expect(queued.notice).toContain('outside the label')
    } else expect.soft(queued, modifier).toEqual(control)
  })
}

const formula = '$$x^2$$'
const icon = 'fa:fa-car'
const mixed = 'Mixed ' + formula + ' text'
const flowMath = 'flowchart TD\n A["$$x^2$$"] -->|"$$\\alpha$$"| B["Mixed $$x^2$$ text"]\n B --> C[Plain]\n subgraph S["$$\\beta$$ group"]\n C\n end'
const inlineCases = [
  ['formula', flowMath, 'node:A', formula],
  ['mixed', flowMath, 'node:B', mixed],
  ['math and icon', 'flowchart TD\n A["fa:fa-car cost $$x^2$$"] --> B', 'node:A', 'fa:fa-car cost $$x^2$$'],
  ['multiple', 'flowchart TD\n A["$$x$$ plus $$y$$"] --> B', 'node:A', '$$x$$ plus $$y$$'],
  ['edge', flowMath, 'edge:A->B#0', '$$\\alpha$$'],
  ['group', 'flowchart TD\n subgraph S["$$\\beta$$ group"]\n A\n end', 'subgraph:S', '$$\\beta$$ group'],
  ['icon', 'flowchart LR\n A[fa:fa-car Car] --> B[Bike]', 'node:A', icon + ' Car'],
  ['icon alone', 'flowchart LR\n A[fa:fa-car] --> B[Bike]', 'node:A', icon],
  ['icon edge', 'flowchart LR\n A -->|fa:fa-car Ring| B', 'edge:A->B#0', icon + ' Ring'],
  ['icon group', 'flowchart TD\n subgraph S[fa:fa-car Cars]\n A\n end', 'subgraph:S', icon + ' Cars'],
  ['state', 'stateDiagram-v2\n Idle: Mixed $$x^2$$ text\n Idle --> Busy', 'state:Idle', mixed],
  ['transition', 'stateDiagram-v2\n Idle --> Busy : Mixed $$x^2$$ text', 'trans:Idle->Busy#0', mixed],
  ['class', 'classDiagram\n class A["Mixed $$x^2$$ text"]\n A --> B', 'class:A', mixed],
  ['relation', 'classDiagram\n A --> B : Mixed $$x^2$$ text', 'rel:A->B#0', mixed],
  ['entity', 'erDiagram\n A["Mixed $$x^2$$ text"]\n A ||--o{ B : has', 'entity:A', mixed],
  ['relationship', 'erDiagram\n A ||--o{ B : "Mixed $$x^2$$ text"', 'erel:A->B#0', mixed],
  ['sequence', 'sequenceDiagram\n A->>B: Mixed $$x^2$$ text', 'event:1', mixed],
  ['mindmap', 'mindmap\n root((Root))\n  A["Mixed $$x^2$$ text"]', 'item:2', mixed],
  ['block', 'block-beta\n a["Mixed $$x^2$$ text"]', 'item:1', mixed],
  ['journey', 'journey\n section Start\n Mixed $$x^2$$ text: 4: Me', 'item:2', mixed],
  ['timeline', 'timeline\n 2020 : Mixed $$x^2$$ text', 'item:1', mixed],
] as const

async function openInline(page: Page, id: string) {
  const target = page.locator('[data-mw-entity="' + id + '"]')
  const center = await target.evaluateAll(els => {
    const owner = els.find(e => !e.matches('path, line') && e.getBoundingClientRect().width) ??
      els.find(e => e.matches('line.messageLine0') && e.getBoundingClientRect().width)
    if (!owner) return null
    const el = owner.querySelector('.cluster-label, .pele-cluster-label, .label-group, .name, .title, .messageText, div.label, .task-label, .pele-task text') ?? owner
    const box = el.getBoundingClientRect()
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
  })
  if (!center) throw Error('Missing label ' + id)
  await page.mouse.dblclick(center.x, center.y)
  return page.locator('main [contenteditable=true]')
}

test('source label: the editor covers its own drawing and grows at zoom', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, flowMath, true)
  for (const [kind, code, id] of inlineCases) {
    if (!['formula', 'mixed', 'edge', 'group', 'icon', 'icon edge', 'icon group', 'sequence'].includes(kind)) continue
    await page.evaluate(async source => {
      const { editor, view } = window.canvas
      editor.setCode(source, 'external')
      await view.render()
      view.fitView()
      await window.canvas.settlePresses()
    }, code)
    const label = page.locator('main [data-mw-entity="' + id + '"]')
    const snapshot = () => label.evaluateAll(els => els.flatMap(el =>
      [el, ...el.querySelectorAll('*')].map(part => [part.localName, part.textContent, getComputedStyle(part).visibility])))
    const drawing = await snapshot()
    const input = await openInline(page, id)
    for (const zoom of [1, 2.5]) {
      await page.evaluate(zoom => {
        const svg = document.querySelector('main .mw-svg-host > svg')
        if (!svg) throw Error('Missing drawing')
        window.canvas.zoom(zoom / new DOMMatrix(getComputedStyle(svg).transform).a)
      }, zoom)
      const check = await label.evaluateAll((owners, id) => {
        const owner = owners.find(el => !el.matches('path, line'))
        if (!owner) return null
        const root = id.startsWith('event:') ? owner.closest('g.message') ?? owner : owner
        const parts = [...root.querySelectorAll('foreignObject, text, g[role=math], g[transform^="scale("]')]
        if (root.matches('foreignObject, text')) parts.push(root)
        const visible = parts.filter(el => el.getBoundingClientRect().width && getComputedStyle(el).visibility !== 'hidden')
        const box = owner.getBoundingClientRect()
        const editor = document.activeElement?.getBoundingClientRect()
        if (!editor) throw Error('Missing active element')
        return { visible: visible.map(el => el.localName), dx: editor.x + editor.width / 2 - box.x - box.width / 2,
          dy: editor.y + editor.height / 2 - box.y - box.height / 2 }
      }, id)
      expect.soft(check?.visible, kind).toEqual([])
      if (id.startsWith('node:')) {
        expect.soft(Math.abs(check?.dx ?? Infinity), kind).toBeLessThanOrEqual(1)
        expect.soft(Math.abs(check?.dy ?? Infinity), kind).toBeLessThanOrEqual(1)
      }
      await page.keyboard.press('End')
      await page.keyboard.type(' plus many more words to wrap')
      const inside = await input.evaluate(el => {
        const box = el.getBoundingClientRect()
        const range = document.createRange()
        range.selectNodeContents(el)
        const caret = document.getSelection()?.getRangeAt(0).getBoundingClientRect()
        const rects = [...range.getClientRects(), caret]
        const outside = rects.filter(r => !r || r.left < box.left - 1 || r.top < box.top - 1 ||
          r.right > box.right + 1 || r.bottom > box.bottom + 1)
        return el.scrollHeight <= el.clientHeight + 1 && !outside.length ? null :
          { box: box.toJSON(), scroll: el.scrollHeight, height: el.clientHeight, outside: outside[0]?.toJSON(), caret: caret?.toJSON() }
      })
      expect.soft(inside, kind + ' at ' + zoom).toBeNull()
    }
    await page.keyboard.press('Escape')
    expect(await settledCode(page)).toBe(code)
    await expect(input).toHaveCount(0)
    expect(await snapshot(), kind).toEqual(drawing)
  }
})

for (const [kind, code, id, text] of inlineCases) {
  test('source label: ' + kind, async ({ page }, { project }) => {
    if (kind === 'multiple' && project.name === '11.13.0') {
      await mountDiagram(page, project.name, flowMath, true)
      const draft = await openInline(page, 'node:A')
      await page.keyboard.insertText(text)
      await page.keyboard.press('Enter')
      await expect(page.getByRole('status')).toContainText('Cannot apply')
      await expect(draft).toHaveText(text)
      expect(await settledCode(page)).toBe(flowMath)
      return
    }
    await mountDiagram(page, project.name, code, true)
    const input = await openInline(page, id)
    if (project.name === '13.0.0' && process.env.MERMAID_MATH_PATH && kind === 'mixed') {
      await expect(page.locator('main [role=math][aria-label="x^2"]').first()).toBeAttached()
    }
    expect(await input.allTextContents()).toEqual([text])
    await page.keyboard.press('End')
    await page.keyboard.type(' Z')
    await page.keyboard.press('Enter')
    const expected = code.replace(text, () => text + ' Z')
    expect(await settledCode(page)).toBe(expected)
    await expect(input).toHaveCount(0)
    await expect(page.getByRole('status')).toBeEmpty()
  })
}

const sequenceMath = 'sequenceDiagram\n participant A\n participant C\n participant B\n A->>B: $$x^2$$\n B->>A: Reply $$\\sqrt{y}$$ now'
const sequenceIcons = 'sequenceDiagram\n participant A\n participant C\n participant B\n A->>B: fa:fa-car\n B->>A: Ride fa:fa-car now'
function drawnProbe(page: Page, id: string, tex?: string) {
  return page.locator('main .mw-svg-host > svg').evaluate((svg, { id, tex }) => {
    const parts = [...svg.querySelectorAll(`[data-mw-entity="${id}"] ${tex ? '[role=math]' : 'g.messageText > g[transform^="scale("]'}`)]
    const drawn = tex ? parts.find(el => el.getAttribute('aria-label') === tex) : parts[0]
    if (!drawn) throw Error('Missing drawing in ' + id)
    const box = drawn.getBoundingClientRect()
    const owners = []
    for (const fx of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      for (const fy of [0.1, 0.5, 0.9]) {
        const hit = document.elementFromPoint(box.left + box.width * fx, box.top + box.height * fy)
        owners.push(hit?.closest('[data-mw-entity]')?.getAttribute('data-mw-entity') ?? hit?.localName ?? null)
      }
    }
    return { x: box.left + box.width / 2, y: box.top + box.height / 2, owners }
  }, { id, tex })
}

for (const [drawing, kind, plugin, code, id, tex, text] of [
  ['formula', 'formula', 'MERMAID_MATH_PATH', sequenceMath, 'event:4', 'x^2', '$$x^2$$'],
  ['formula', 'mixed', 'MERMAID_MATH_PATH', sequenceMath, 'event:5', '\\sqrt{y}', 'Reply $$\\sqrt{y}$$ now'],
  ['icon', 'bare icon', 'MERMAID_ICONS_PATH', sequenceIcons, 'event:4', undefined, 'fa:fa-car'],
  ['icon', 'mixed', 'MERMAID_ICONS_PATH', sequenceIcons, 'event:5', undefined, 'Ride fa:fa-car now'],
] as const) {
  if (!process.env[plugin]) continue
  test('sequence message: the drawn ' + drawing + ' of a ' + kind + ' label takes the gestures', async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    const probe = await drawnProbe(page, id, tex)
    expect.soft(probe.owners).toEqual(Array(15).fill(id))
    await page.mouse.click(probe.x, probe.y)
    expect.soft(await page.evaluate(() => window.canvas.editor.selection)).toEqual([id])
    await page.mouse.dblclick(probe.x, probe.y)
    const input = page.locator('main [contenteditable=true]')
    await expect(input).toBeFocused()
    expect(await input.allTextContents()).toEqual([text])
    await page.keyboard.press('End')
    await page.keyboard.type(' Z')
    await page.keyboard.press('Enter')
    expect(await settledCode(page)).toBe(code.replace(text, () => text + ' Z'))
    await expect(input).toHaveCount(0)
  })
}

if (process.env.MERMAID_MATH_PATH) {
  test('sequence message: a formula drawn while hidden takes the gestures once shown', async ({ page }, { project }) => {
    await page.evaluate(() => document.querySelector('main')?.style.setProperty('display', 'none'))
    await mountDiagram(page, project.name, sequenceMath, true)
    await page.evaluate(() => document.querySelector('main')?.style.removeProperty('display'))
    await page.evaluate(() => window.canvas.settleLayout())
    await expect.poll(async () => (await drawnProbe(page, 'event:4', 'x^2')).owners).toEqual(Array(15).fill('event:4'))
    const probe = await drawnProbe(page, 'event:4', 'x^2')
    await page.mouse.dblclick(probe.x, probe.y)
    const input = page.locator('main [contenteditable=true]')
    await expect(input).toBeFocused()
    expect(await input.allTextContents()).toEqual(['$$x^2$$'])
  })

  const tail = ' and some more words here and more'
  const editorFit = async (page: Page, id: string) => {
    await page.evaluate(() => window.canvas.settleLayout())
    return page.locator('main [contenteditable=true]').evaluate((el, id) => {
      const box = el.getBoundingClientRect()
      const range = document.createRange()
      range.selectNodeContents(el)
      const lines = new Set([...range.getClientRects()].filter(rect => rect.width).map(rect => Math.round(rect.top))).size
      const arrow = document.querySelector(`main .messageLine0[data-mw-entity="${id}"], main .messageLine1[data-mw-entity="${id}"]`)?.getBoundingClientRect()
      const svg = document.querySelector('main .mw-svg-host > svg')
      if (!svg) throw Error('Missing drawing')
      const scale = new DOMMatrix(getComputedStyle(svg).transform).a
      return { width: box.width, lines, overArrow: arrow ? box.bottom - arrow.top : null, scale }
    }, id)
  }

  for (const [kind, id, tex, text] of [['pure', 'event:4', 'x^2', '$$x^2$$'], ['mixed', 'event:5', '\\sqrt{y}', 'Reply $$\\sqrt{y}$$ now']] as const) {
    test('sequence message: the source editor of a ' + kind + ' formula stays on one line above the arrow', async ({ page }, { project }) => {
      await mountDiagram(page, project.name, sequenceMath, true)
      const probe = await drawnProbe(page, id, tex)
      await page.mouse.dblclick(probe.x, probe.y)
      const input = page.locator('main [contenteditable=true]')
      await expect(input).toBeFocused()
      expect(await input.allTextContents()).toEqual([text])
      const open = await editorFit(page, id)
      expect.soft(open.lines, 'lines on open').toBe(1)
      expect.soft(open.overArrow ?? Infinity, 'covers the arrow on open').toBeLessThanOrEqual(0)
      await page.keyboard.press('End')
      await page.keyboard.type(tail)
      const typed = await editorFit(page, id)
      expect.soft(typed.lines, 'lines after typing').toBe(1)
      expect.soft(typed.width, 'grows sideways').toBeGreaterThan(open.width + 100)
      expect.soft(typed.overArrow ?? Infinity, 'covers the arrow after typing').toBeLessThanOrEqual(0)
      for (const zoom of [0.75, 1.5]) {
        await page.evaluate(zoom => {
          const svg = document.querySelector('main .mw-svg-host > svg')
          if (!svg) throw Error('Missing drawing')
          window.canvas.zoom(zoom / new DOMMatrix(getComputedStyle(svg).transform).a)
        }, zoom)
        const zoomed = await editorFit(page, id)
        expect.soft(zoomed.lines, 'lines at zoom ' + zoom).toBe(1)
        expect.soft(zoomed.overArrow ?? Infinity, 'covers the arrow at zoom ' + zoom).toBeLessThanOrEqual(0)
      }
      await page.keyboard.press('Enter')
      expect(await settledCode(page)).toBe(sequenceMath.replace(text, () => text + tail))
    })
  }

  for (const [kind, code, id] of [
    ['flowchart node', 'flowchart TD\n B["Mixed $$x^2$$ text"]', 'node:B'],
    ['mindmap item', 'mindmap\n root((Root))\n  A["Mixed $$x^2$$ text"]', 'item:2'],
  ] as const) {
    test('source label: a ' + kind + ' formula editor wraps where its plain editor wraps', async ({ page }, { project }) => {
      const fits = []
      for (const source of [code.replace('$$x^2$$', 'xx'), code]) {
        await mountDiagram(page, project.name, source, true)
        const input = await openInline(page, id)
        await expect(input).toBeFocused()
        await page.keyboard.press('End')
        await page.keyboard.type(tail)
        fits.push(await editorFit(page, id))
        await page.keyboard.press('Escape')
        await expect(input).toHaveCount(0)
        expect(await settledCode(page)).toBe(source)
        await page.goto(origin)
        await page.waitForFunction(() => typeof window.mount === 'function')
      }
      const [plain, math] = fits
      expect(plain.lines, 'plain editor wraps').toBeGreaterThan(1)
      expect(math.lines, 'source editor wraps').toBeGreaterThan(1)
      expect(Math.abs((math.width - 8) / math.scale - plain.width / plain.scale), 'same wrap width').toBeLessThanOrEqual(20)
    })
  }
}

const formulaAdditions = [
  ...inlineCases.filter(([kind]) => ['sequence', 'state', 'transition', 'class', 'relation', 'entity'].includes(kind)),
  ['formula-only sequence', 'sequenceDiagram\n A->>B: $$x^2$$', 'event:1', formula],
] as const
for (const [kind, code, id, text] of formulaAdditions) {
  test('source label: a formula added to a ' + kind + ' label saves exactly', async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    const input = await openInline(page, id)
    await expect(input).toBeFocused()
    expect(await input.allTextContents()).toEqual([text])
    await page.keyboard.press('End')
    await page.keyboard.type(' and $$z$$')
    await page.keyboard.press('Enter')
    if (project.name === '11.13.0') {
      await expect(page.getByRole('status')).toContainText('Cannot apply')
      expect(await settledCode(page)).toBe(code)
      return
    }
    expect(await settledCode(page)).toBe(code.replace(text, () => text + ' and $$z$$'))
    await expect(input).toHaveCount(0)
    await expect(page.getByRole('status')).toBeEmpty()
  })
}

const reservedFormulaLabels = [
  ...inlineCases.filter(([kind]) => kind !== 'multiple'),
  ['icon sequence', 'sequenceDiagram\n A->>B: fa:fa-car Drive', 'event:1', 'fa:fa-car Drive'],
  ['icon note', 'sequenceDiagram\n A->>B: hi\n Note over A: fa:fa-car Drive', 'event:2', 'fa:fa-car Drive'],
  ['icon state', 'stateDiagram-v2\n Idle: fa:fa-car Drive\n Idle --> Busy', 'state:Idle', 'fa:fa-car Drive'],
  ['icon transition', 'stateDiagram-v2\n Idle --> Busy : fa:fa-car Drive', 'trans:Idle->Busy#0', 'fa:fa-car Drive'],
  ['icon relation', 'classDiagram\n A --> B : fa#58;fa-car Drive', 'rel:A->B#0', 'fa:fa-car Drive'],
  ['icon relationship', 'erDiagram\n CUSTOMER ||--o{ ORDER : "fa:fa-car places"', 'erel:CUSTOMER->ORDER#0', 'fa:fa-car places'],
  ['formula relationship', 'erDiagram\n CUSTOMER ||--o{ ORDER : "places $$x^2$$ now"', 'erel:CUSTOMER->ORDER#0', 'places $$x^2$$ now'],
  ['icon participant', 'sequenceDiagram\n participant A as fa:fa-car Alice\n A->>B: hi', 'participant:A', 'fa:fa-car Alice'],
] as const
for (const [kind, code, id, text] of reservedFormulaLabels) {
  test('source label: a formula with a reserved character added to a ' + kind + ' label is written raw or refused', async ({ page }, { project }) => {
    for (const reserved of ['>', '&', ';', '#', '"']) {
      const tail = ' $$a' + reserved + 'b$$'
      await page.goto(origin)
      await page.waitForFunction(() => typeof window.mount === 'function')
      await mountDiagram(page, project.name, code, true)
      if (project.name === 'pele' && ['icon sequence', 'icon note', 'icon relation'].includes(kind)) {
        await expect(page.locator(`main [data-mw-entity="${id}"]:not(path, line)`)).toHaveCount(0)
        return
      }
      const input = await openInline(page, id)
      await expect(input).toBeFocused()
      await page.keyboard.press('End')
      await page.keyboard.type(tail)
      await page.keyboard.press('Enter')
      const after = await settledCode(page)
      const status = await page.getByRole('status').textContent()
      if (after === code) {
        expect(status, reserved + ' refused with a notice').toContain('Cannot apply')
        continue
      }
      expect(after, reserved + ' formula written raw').toContain(tail.trim())
      expect(after, reserved + ' no literal dollars').not.toContain('#36;')
      expect(after, reserved + ' no entity inside a formula').not.toMatch(/\$\$[^\n$]*(#\w+;|&#?\w+;)[^\n$]*\$\$/)
      expect(status, reserved + ' saved without a notice').toBeFalsy()
    }
  })
}

for (const [kind, id, fixture] of [
  ['node', 'node:A', 'flowchart TD\n A["Caption"] --> B'],
  ['edge', 'edge:A->B#0', 'flowchart TD\n A -->|"Caption"| B'],
  ['subgraph', 'subgraph:S', 'flowchart TD\n subgraph S["Caption"]\n A\n end'],
] as const) {
  test('source label: add, change and remove tokens in a ' + kind, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, fixture, true)
    await page.evaluate(() => window.canvas.holdLiveWrites())
    let previous = 'Caption'
    for (const next of [formula, 'Before $$y^{3}$$ after', 'Plain', icon + ' Car', 'fas:fa-bell Bell', 'Done']) {
      const input = await openInline(page, id)
      expect(await input.allTextContents(), previous).toEqual([previous])
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.insertText(next)
      await page.keyboard.press('Enter')
      expect(await settledCode(page), next).toBe(fixture.replace('Caption', () => next))
      await page.evaluate(() => window.canvas.settleLayout())
      await page.evaluate(() => window.canvas.settlePresses())
      previous = next
    }
  })
}

test('source label: reopening during a formula commit keeps both edits', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, flowMath, true)
  await openInline(page, 'node:B')
  await page.keyboard.press('End')
  await page.keyboard.type(' Z')
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(page.locator('main textarea')).toBeFocused()
  await page.keyboard.press('End')
  await page.keyboard.type('!')
  await page.keyboard.press('Enter')
  await page.evaluate(() => window.canvas.resumeValidation())
  expect(await settledCode(page)).toBe(flowMath.replace(mixed, () => mixed + ' Z!'))
})

for (const reason of ['NUL', 'required', 'peer'] as const) {
  test('typing after a repeated refusal: ' + reason, async ({ page, browserName }, { project }) => {
    const code = 'flowchart TD\n A[Start] --> C[Plain]\n C --> E[End]'
    await mountDiagram(page, project.name, code, true)
    await page.evaluate(() => window.canvas.holdLiveWrites())
    if (reason === 'peer') await page.evaluate(() => window.canvas.share('Rejected'))
    const input = page.locator('main [contenteditable=true]')
    const status = page.locator('main [role=status]')
    for (const settled of [true, false]) {
      const p = await point(page, 'Plain')
      await page.mouse.dblclick(p.x, p.y)
      await expect(input).toBeFocused()
      if (reason === 'required') await page.keyboard.press('Backspace')
      else {
        await page.keyboard.press('End')
        await page.keyboard.type(' F')
        if (reason === 'NUL' && browserName === 'firefox') {
          await input.evaluate(el => {
            el.append(' \u0000')
            el.dispatchEvent(new InputEvent('input', { bubbles: true }))
          })
        } else await page.keyboard.insertText(reason === 'NUL' ? ' \u0000' : ' Rejected')
      }
      if (!settled) await page.evaluate(() => window.canvas.holdValidation())
      await page.keyboard.press('Enter')
      if (settled) {
        await expect(status).toHaveText(reason === 'required' ? EMPTY_LABEL : /Cannot/)
        await expect(input).toBeFocused()
        await page.evaluate(() => window.canvas.holdValidation())
      }
      await page.keyboard.press('Enter')
      await page.keyboard.press('End')
      await page.keyboard.type(reason === 'required' ? 'G' : ' G')
      await page.keyboard.press('Enter')
      await page.evaluate(() => window.canvas.resumeValidation())
      const saved = await settledCode(page)
      if (reason === 'required') {
        expect(saved).toBe(code.replace('Plain', 'G'))
        await expect(input).toHaveCount(0)
        await page.evaluate(async code => {
          window.canvas.editor.setCode(code, 'external')
          await window.canvas.view.render()
          await window.canvas.settlePresses()
        }, code)
        continue
      }
      expect(saved).toBe(code)
      await expect(status).toContainText('Cannot')
      await expect(input).toBeFocused()
      expect(await input.textContent()).toBe(reason === 'NUL' ? 'Plain F \u0000 G' : 'Plain F Rejected G')
      if (settled) {
        await page.keyboard.press('Escape')
        await page.keyboard.press('Escape')
        await page.evaluate(() => window.canvas.settlePresses(true))
      } else {
        await page.evaluate(() => window.canvas.editor.setCode('flowchart TD\n X[Next]', 'external'))
        await expect(status).toContainText('Discarded the edit to Plain')
      }
      await expect(page.locator('main [contenteditable=true], main textarea')).toHaveCount(0)
    }
  })
}

test('source label: refused math edit keeps its draft', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, flowMath, true)
  const input = await openInline(page, 'node:A')
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Enter')
  await expect(input).toBeFocused()
  await expect(input).toHaveText('')
  await expect(page.getByRole('status')).toHaveText(EMPTY_LABEL)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(flowMath)
})

async function mountEditablePage(page: Page, project: string) {
  await page.locator('main').evaluate(canvas => {
    const host = document.createElement('article')
    host.contentEditable = 'true'
    const before = document.createElement('p')
    const after = document.createElement('p')
    before.textContent = 'Page text'
    after.textContent = 'More text'
    canvas.before(host)
    canvas.setAttribute('contenteditable', 'false')
    host.append(before, canvas, after)
  })
  await mountDiagram(page, project, 'flowchart TD\n A[Start] --> C[Ship it]', true)
  await page.locator('[data-mw-entity="node:C"]').dblclick()
  await expect(page.locator('main [contenteditable=true]')).toBeFocused()
}

for (const queued of [false, true]) {
  test('select all in an editable page: ' + (queued ? 'queued' : 'open'), async ({ page }, { project }) => {
    await mountEditablePage(page, project.name)
    await page.evaluate(() => window.canvas.holdLiveWrites())
    if (queued) {
      await page.keyboard.insertText('In progress')
      await page.evaluate(() => window.canvas.holdValidation())
      await page.keyboard.press('Enter')
      await page.keyboard.press('Enter')
    }
    const input = page.locator(queued ? 'main textarea' : 'main [contenteditable=true]')
    await expect(input).toBeFocused()
    await page.keyboard.press('End')
    await page.keyboard.press('ControlOrMeta+a')
    const state = await input.evaluate(el => {
      const s = document.getSelection()
      const selected = el instanceof HTMLTextAreaElement ? el.value.slice(el.selectionStart, el.selectionEnd) : s?.toString()
      return { focused: document.activeElement === el, selected }
    })
    expect(state).toEqual({ focused: true, selected: queued ? 'In progress' : 'Ship it' })
    await page.keyboard.type('Z')
    await page.keyboard.press('Enter')
    if (queued) await page.evaluate(() => window.canvas.resumeValidation())
    expect(await settledCode(page)).toBe('flowchart TD\n A[Start] --> C[Z]')
    await expect(page.locator('article > p')).toHaveText(['Page text', 'More text'])
  })
}

test('selection boundaries in an editable page', async ({ page }, { project }) => {
  await mountEditablePage(page, project.name)
  const input = page.locator('main [contenteditable=true]')
  const p = await labelPoint(page, 2)
  for (const gesture of ['Meta+ArrowUp', 'Meta+ArrowDown', 'Shift+Meta+ArrowUp', 'Shift+Meta+ArrowDown',
    'Control+Home', 'Control+End', 'Control+Shift+Home', 'Control+Shift+End', 'triple', 'quadruple']) {
    await page.mouse.click(p.x, p.y)
    if (gesture === 'triple' || gesture === 'quadruple') {
      await page.mouse.click(p.x, p.y, { clickCount: gesture === 'triple' ? 3 : 4 })
    } else await page.keyboard.press(gesture)
    const state = await page.evaluate(() => {
      const el = document.querySelector('main [contenteditable=true]')
      const s = document.getSelection()
      return { focused: !!el && document.activeElement === el, inside: el?.contains(s?.anchorNode ?? null) && el.contains(s?.focusNode ?? null), text: s?.toString() }
    })
    const text = gesture === 'triple' || gesture === 'quadruple' ? 'Ship it'
      : !gesture.includes('Shift') ? '' : gesture.endsWith('Home') || gesture.endsWith('Up') ? 'Sh' : 'ip it'
    expect(state, gesture).toEqual({ focused: true, inside: true, text })
  }
  await page.keyboard.press('Escape')
  await expect(page.locator('article > p')).toHaveText(['Page text', 'More text'])
})

const selections = [
  ['drag', 'Renamed', 'enam', 'RQed'],
  ['drag backward', 'Renamed', 'enam', 'RQed'],
  ['drag outside', 'Renamed', 'enamed', 'RQ'],
  ['shift click', 'Renamed', 'Rena', 'Qmed'],
  ['word', 'Renamed label', 'label', 'Renamed Q'],
  ['triple', 'Renamed label', 'Renamed label', 'Q'],
  ['shift arrows', 'Renamed', 'Rena', 'Qmed'],
  ['select all', 'Renamed', 'Renamed', 'Q'],
] as const

for (const stage of ['settled', 'submitted', 'across redraw'] as const) {
  for (const shared of [false, true]) {
    test('select label text: ' + stage + (shared ? ' in Compare' : ''), async ({ page }, { project }) => {
      const input = page.locator('main [contenteditable=true]')
      await mountDiagram(page, project.name, edgeRace, true)
      await page.evaluate(() => window.canvas.holdLiveWrites())
      if (shared) await page.evaluate(() => window.canvas.share())
      await page.evaluate(watchLabelEditors)
      for (const [gesture, label, selected, replacement] of selections) {
        if (stage !== 'settled' && !gesture.startsWith('drag') && gesture !== 'word') continue
        await page.evaluate(async code => {
          const { editor, view } = window.canvas
          editor.setCode(code, 'external')
          editor.clearSelection()
          await view.render()
          view.fitView()
          await window.canvas.settlePresses()
        }, edgeRace)
        const p = await point(page, 'Do it')
        await page.mouse.dblclick(p.x, p.y)
        await page.keyboard.insertText(label)
        await page.evaluate(() => window.canvas.settleLayout())
        if (stage !== 'settled') await page.evaluate(() => window.canvas.holdValidation())
        const aim = async () => ({
          start: await labelPoint(page, gesture === 'word' || gesture === 'triple' ? 10 : gesture === 'drag backward' ? 5 : 1),
          end: await labelPoint(page, gesture === 'shift click' ? 4 : gesture === 'drag backward' ? 1 : 5),
        })
        const pre = await aim()
        await page.keyboard.press('Enter')
        const renamed = edgeRace.replace('Do it', label)
        if (stage === 'settled') {
          expect(await settledCode(page)).toBe(renamed)
          await page.evaluate(() => window.canvas.settleLayout())
          await page.evaluate(() => window.canvas.settlePresses())
        }
        if (stage === 'settled' && !shared) {
          const next = await point(page, label)
          await page.mouse.dblclick(next.x, next.y)
        } else await page.keyboard.press('Enter')
        if (stage === 'settled') await expect(input).toBeFocused()
        else await expect(page.locator('main textarea')).toBeFocused()
        const { start, end } = stage === 'settled' ? await aim() : pre
        const release = async () => {
          await page.evaluate(() => window.canvas.resumeValidation())
          expect(await settledCode(page)).toBe(renamed)
          await expect(input).toBeFocused()
        }
        if (gesture.startsWith('drag')) {
          const x = gesture === 'drag outside' ? end.outside : end.x
          await page.mouse.move(start.x, start.y)
          await page.mouse.down()
          if (stage === 'across redraw') await release()
          for (let i = 1; i <= 10; i++) {
            await page.mouse.move(start.x + (x - start.x) * i / 10, end.y)
            if (stage === 'settled') await gestureGap(20)
          }
          await page.mouse.up()
        } else if (gesture === 'word' || gesture === 'triple') {
          if (stage === 'across redraw') {
            await page.mouse.click(start.x, start.y)
            await release()
            await page.mouse.down({ clickCount: 2 })
            await page.mouse.up({ clickCount: 2 })
          } else await page.mouse.click(start.x, start.y, { clickCount: gesture === 'word' ? 2 : 3 })
        } else {
          await page.keyboard.press('Home')
          if (gesture === 'shift click') {
            await page.keyboard.down('Shift')
            await page.mouse.click(end.x, end.y)
            await page.keyboard.up('Shift')
          } else if (gesture === 'select all') await page.keyboard.press('ControlOrMeta+a')
          else for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowRight')
        }
        const range = await page.evaluate(() => {
          const el = document.activeElement
          return el instanceof HTMLTextAreaElement
            ? el.value.slice(el.selectionStart, el.selectionEnd) : document.getSelection()?.toString()
        })
        expect.soft(range, gesture).toBe(selected)
        await page.keyboard.type('Q')
        await page.keyboard.press('Enter')
        if (stage === 'submitted') await page.evaluate(() => window.canvas.resumeValidation())
        expect.soft(await settledCode(page), gesture).toBe(edgeRace.replace('Do it', replacement))
        await expect(input).toHaveCount(0)
        await expect(page.locator('main [role=status]')).toBeEmpty()
      }
    })
  }
}

test('a submitted editor still accepts a final pick after queued edge edits', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, edgeRace, true)
  const c = await point(page, 'Do it')
  const edge = (id: string) => page.locator('path[data-mw-entity="' + id + '"]:not([data-mw-hit-overlay])').evaluate(pathPoint)
  const first = await edge('edge:A->B#0')
  const second = await edge('edge:B->C#0')
  await page.mouse.dblclick(c.x, c.y)
  await page.evaluate(() => {
    window.canvas.pauseRendering()
    window.canvas.holdValidation()
  })
  await page.keyboard.insertText('Renamed')
  await page.keyboard.press('Enter')
  await page.mouse.click(first.x, first.y)
  await page.keyboard.press('Enter')
  await page.mouse.click(second.x, second.y)
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await page.mouse.click(c.x, c.y)
  expect(await page.evaluate(() => window.canvas.editor.code)).toBe(edgeRace)
  await page.evaluate(() => {
    window.canvas.releaseRender()
    window.canvas.resumeValidation()
  })
  expect(await settledCode(page)).toBe(edgeRace.replace('Do it', 'Renamed'))
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['node:C'])
  await expect(page.locator('[contenteditable=true], main textarea')).toHaveCount(0)
  await expect(page.getByRole('status')).toBeEmpty()
})

for (const { kind, id } of [{ kind: 'node', id: 'node:B' }, { kind: 'edge', id: 'edge:A->B#0' }]) {
  test(`a double-click selects the pressed word of a wrapped ${kind} label while an earlier edit is checked`, async ({ page }, { project }) => {
    const label = 'Hello there with several words that wrap onto a line'
    const code = kind === 'node' ? `flowchart LR\n A[Start] --> B[${label}]\n` : `flowchart LR\n A[Start] -->|${label}| B[Two]\n`
    await mountDiagram(page, project.name, code, true)
    const drawn = (index: number) => page.evaluate(({ id, index }) => {
      const text = [...document.querySelectorAll(`main [data-mw-entity="${id}"]`)]
        .flatMap(el => el.matches('text, p, .html-label') ? [el] : [...el.querySelectorAll('text, p, .html-label')])
        .find(el => el.textContent?.startsWith('Hello'))
      if (!text) throw Error('Missing label')
      const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT)
      let offset = index
      for (let run = walker.nextNode() as Text | null; run; run = walker.nextNode() as Text | null) {
        if (offset >= run.length) {
          offset -= run.length
          continue
        }
        const range = document.createRange()
        range.selectNodeContents(run)
        const rects = [...range.getClientRects()]
        range.setStart(run, offset)
        range.setEnd(run, offset + 1)
        const glyph = range.getBoundingClientRect()
        const line = rects.length === 1 ? rects[0] : glyph
        return { x: glyph.left + glyph.width / 2, y: line.top + line.height / 2 }
      }
      throw Error('Missing character')
    }, { id, index })
    await page.evaluate(() => window.canvas.holdValidation())
    const start = await point(page, 'Start')
    await page.mouse.dblclick(start.x, start.y)
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('Go')
    await page.evaluate(() => window.canvas.settleLayout())
    await page.keyboard.press('Enter')
    const first = await drawn(label.indexOf('wrap') + 1)
    await page.mouse.click(first.x, first.y)
    await page.keyboard.press('Enter')
    await expect(page.locator('main textarea')).toBeFocused()
    await page.evaluate(() => window.canvas.settlePresses())
    const word = await drawn(label.indexOf('wrap') + 1)
    await page.mouse.dblclick(word.x, word.y)
    await page.keyboard.type('X')
    await page.keyboard.press('Enter')
    await page.evaluate(() => window.canvas.resumeValidation())
    expect(await settledCode(page)).toBe(code.replace('Start', 'Go').replace('wrap', 'X'))
  })
}

for (const age of [20, 80]) {
  test(`a click on the submitted label ${age} ms after it grew keeps the next letter`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, edgeRace, true)
    await page.evaluate(() => window.canvas.holdLiveWrites())
    const p = await point(page, 'Do it')
    await page.mouse.dblclick(p.x, p.y)
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('R')
    await page.evaluate(() => window.canvas.settleLayout())
    await page.keyboard.type('enamed')
    await page.evaluate(() => window.canvas.settleLayout())
    await page.evaluate(() => window.canvas.settlePresses(true))
    await page.evaluate(() => window.canvas.pauseRendering())
    const aim = await page.locator('main [contenteditable=true]').evaluate(label => {
      const text = document.createTreeWalker(label, NodeFilter.SHOW_TEXT).nextNode()
      if (!text) throw Error('Missing label text')
      const range = new Range()
      range.setStart(text, 4)
      range.setEnd(text, 5)
      const box = range.getBoundingClientRect()
      return { x: box.left + box.width / 4, y: box.top + box.height / 2 }
    })
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    const queued = page.locator('main textarea')
    await expect(queued).toBeFocused()
    await page.waitForFunction(() => window.canvas.renderHeld())
    await page.evaluate(() => window.canvas.releaseRender(true))
    await page.waitForFunction(() => window.canvas.editor.code.includes('Renamed') && window.canvas.renderHeld())
    await page.evaluate(press => { void window.canvas.pressAfterPaint(press) }, { ...aim, age, hold: 0 })
    await expect(queued).toBeFocused()
    await page.keyboard.type('X')
    await page.keyboard.press('Enter')
    await page.evaluate(() => window.canvas.releaseRender())
    expect(await settledCode(page)).toBe(edgeRace.replace('Do it', 'RenaXmed'))
  })
}

test('a click inside the submitted label places the caret for the next Enter', async ({ page }, { project }) => {
  const run = async (canvas: 'standalone' | 'Compare Mermaid' | 'Compare Pele') => {
    await mountDiagram(page, canvas === 'Compare Pele' ? 'pele' : project.name, edgeRace, true)
    await page.evaluate(() => window.canvas.holdLiveWrites())
    if (canvas !== 'standalone') await page.evaluate(() => window.canvas.share())
    await page.evaluate(watchLabelEditors)
    const main = page.locator('main')
    for (const gap of [null, 0, 10, 20, 40]) {
      await page.evaluate(async code => {
        const { editor, view } = window.canvas
        editor.setCode(code, 'external')
        editor.clearSelection()
        await view.render()
        view.fitView()
        await window.canvas.settlePresses()
      }, edgeRace)
      const p = await point(page, 'Do it')
      await page.mouse.dblclick(p.x, p.y)
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.type('Renamed')
      await page.evaluate(() => window.canvas.settleLayout())
      if (gap === null) await page.evaluate(() => window.canvas.holdValidation())
      await page.keyboard.press('Enter')
      if (gap) await gestureGap(gap)
      const aim = await main.evaluate(host => {
        const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const el = node.parentElement
          if (!el || node.textContent !== 'Renamed' ||
            !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
          const range = new Range()
          range.setStart(node, 4)
          range.setEnd(node, 5)
          const box = range.getBoundingClientRect()
          if (box.width) return { x: box.left + box.width / 4, y: box.top + box.height / 2 }
        }
        throw Error('Missing visible m in Renamed')
      })
      await page.keyboard.press('Enter')
      if (gap === null) await expect(main.locator('textarea')).toBeFocused()
      await page.mouse.click(aim.x, aim.y)
      await page.keyboard.type('X')
      await page.keyboard.press('Enter')
      if (gap === null) {
        expect(await page.evaluate(() => window.canvas.editor.code)).toBe(edgeRace)
        await page.evaluate(() => window.canvas.resumeValidation())
      }
      const expected = edgeRace.replace('Do it', 'RenaXmed')
      expect(await settledCode(page), canvas + ' ' + (gap ?? 'held')).toBe(expected)
      await page.evaluate(() => window.canvas.settleLayout())
      await expect(page.locator('[contenteditable=true], main textarea')).toHaveCount(0)
      await expect(main.getByRole('status')).toBeEmpty()
    }
  }
  await run('standalone')
  if (project.name === '12.4.1') {
    for (const canvas of ['Compare Mermaid', 'Compare Pele'] as const) {
      await page.goto(origin)
      await page.waitForFunction(() => typeof window.mount === 'function')
      await run(canvas)
    }
  }
})

for (const undo of [false, true]) {
  for (const padding of [true, false]) {
    const steps = (undo ? 'Fill, Undo, ' : '') + 'Enter, press ' + (padding ? 'padding, Fill' : 'text, type')
    test('queued press order: ' + steps, async ({ page }, { project }) => {
      await mountDiagram(page, project.name, edgeRace, true)
      const main = page.locator('main')
      const input = main.locator('[contenteditable=true]')
      const colors = main.getByTitle('Colors', { exact: true })
      const fill = async () => {
        await colors.click()
        await main.getByTitle('Fill: #22c55e', { exact: true }).click()
      }
      const run = async (gap: number | null, held = false) => {
        await page.evaluate(async code => {
          const { editor, view } = window.canvas
          editor.setCode(code, 'external')
          editor.setSelection(['node:C'])
          await view.render()
          view.fitView()
          await window.canvas.settlePresses()
        }, edgeRace)
        const wait = async () => {
          if (gap === null) {
            await settledCode(page)
            await page.evaluate(() => window.canvas.settleLayout())
            await page.evaluate(() => window.canvas.settlePresses())
          } else if (gap) await gestureGap(gap)
        }
        const p = await point(page, 'Do it')
        await page.mouse.dblclick(p.x, p.y)
        await page.keyboard.insertText('Renamed')
        await page.keyboard.press('Enter')
        await expect(colors).toBeVisible()
        await settledCode(page)
        await page.evaluate(() => window.canvas.settleLayout())
        await page.evaluate(() => window.canvas.settlePresses())
        const aim = await main.locator('[data-mw-entity="node:C"]').first().evaluate((node, padding) => {
          const box = node.getBoundingClientRect()
          const x = padding ? box.left + 5 : box.left + box.width / 2
          const y = box.top + box.height / 2
          const target = document.elementFromPoint(x, y)
          if (target?.closest('[data-mw-entity]') !== node || !!target.closest('text, foreignObject') === padding) {
            throw Error('Missed the intended part of C')
          }
          return { x, y }
        }, padding)
        if (undo) {
          await fill()
          await wait()
          if (held) {
            await settledCode(page)
            await page.evaluate(() => window.canvas.settleLayout())
          }
        }
        if (held) await page.evaluate(() => window.canvas.pauseRendering())
        if (undo) await page.keyboard.press('ControlOrMeta+z')
        else await page.evaluate(op => window.canvas.editor.dispatch(op), recolor)
        await wait()
        await main.focus()
        await page.keyboard.press('Enter')
        await wait()
        if (held) {
          expect(await page.evaluate(() => window.canvas.renderHeld())).toBe(true)
          await expect(main.locator('textarea')).toBeFocused()
        }
        await page.mouse.click(aim.x, aim.y)
        if (!padding) await page.keyboard.insertText('X')
        if (held) await page.evaluate(() => window.canvas.releaseRender())
        await settledCode(page)
        await wait()
        if (padding) {
          await expect(input).toHaveCount(0)
          await fill()
        } else {
          await expect(input).toBeFocused()
          await expect(colors).toHaveCount(0)
        }
        const state = await page.evaluate(() => ({
          editor: document.querySelector('main [contenteditable=true]')?.textContent ?? null,
          selection: window.canvas.editor.selection,
          notices: [...document.querySelectorAll('[role=status]')].map(el => el.textContent),
        }))
        if (!padding) await page.keyboard.press('Escape')
        const code = await settledCode(page)
        return { code, ...state }
      }
      const control = await run(null)
      expect(control.selection).toEqual(['node:C'])
      expect(control.notices.every(text => !text)).toBe(true)
      if (padding) {
        expect(control.editor).toBeNull()
        expect(control.code).toContain('style C fill:#22c55e')
      } else {
        expect(control.editor?.replace('X', '')).toBe('Renamed')
        expect(control.editor).toContain('X')
      }
      const burst = async (expected: typeof control) => {
        expect(await run(0, true), 'press before Enter opens').toEqual(expected)
        for (const gap of [0, 20, 40, 150]) expect(await run(gap), gap + ' ms').toEqual(expected)
      }
      await burst(control)
      if (project.name === '12.4.1') {
        await page.evaluate(() => window.canvas.share())
        const shared = { ...control, notices: ['', ''] }
        expect(await run(null)).toEqual(shared)
        await burst(shared)
      }
    })
  }
}

for (const gap of [100, 110]) {
  test('pre-aimed press ' + gap + ' ms after the Delete key', async ({ page }, { project }) => {
    await mountDiagram(page, project.name, edgeRace, true)
    await page.locator('[data-mw-entity="node:A"]').click()
    const point = await page.locator('[data-mw-entity="node:E"]').first().evaluate(el => {
      const r = el.getBoundingClientRect()
      const stamps = document.body.dataset
      document.addEventListener('keydown', e => { stamps.key = String(e.timeStamp) }, { capture: true, once: true })
      document.addEventListener('pointerdown', e => {
        stamps.press = String(e.timeStamp)
        if (e.target instanceof Element) stamps.native = e.target.closest('[data-mw-entity]')?.getAttribute('data-mw-entity') ?? ''
      }, { capture: true, once: true })
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    })
    await page.keyboard.press('Delete')
    await gestureGap(gap)
    await page.mouse.click(point.x, point.y)
    await settledCode(page)
    const data = await page.evaluate(async () => {
      await window.canvas.settleLayout()
      const paint = await window.canvas.paintTime()
      const { key, press, native } = document.body.dataset
      if (!key || !press || paint === undefined || native === undefined) throw Error('Missing event timing')
      return { key, press, native, paint, age: Number(press) - paint, selection: window.canvas.editor.selection }
    })
    console.log('Delete timing', project.name, gap, JSON.stringify(data))
    const target = data.age < 120 ? 'node:E' : data.native
    expect(data.selection).toEqual(target ? [target] : [])
  })
}

test('pending Enter retires the old toolbar before another click on its label', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, edgeRace, true)
  const p = await point(page, 'Do it')
  await page.mouse.click(p.x, p.y)
  const color = page.getByTitle('Colors', { exact: true })
  await expect(color).toBeVisible()
  const source = await page.evaluate(() => {
    const { editor } = window.canvas
    window.canvas.pauseRendering()
    editor.dispatch({ type: 'renameNode', id: 'A', label: 'Starting' })
    return editor.code
  })
  await page.keyboard.press('Enter')
  const hidden = await color.count() === 0
  await page.mouse.click(p.x, p.y)
  await page.evaluate(() => window.canvas.releaseRender())
  await settledCode(page)
  if (await color.isVisible()) {
    await color.click()
    await page.getByTitle('Fill: #22c55e', { exact: true }).click()
  }
  expect(await settledCode(page)).toBe(source)
  expect(hidden).toBe(true)
  await expect(page.locator('main [contenteditable=true]')).toHaveText('Do it')
  await expect(page.locator('main [contenteditable=true]')).toBeFocused()
})

test('a queued Delete cannot follow a host selection onto a different node', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A[Start] --> B[End]'
  await mountDiagram(page, project.name, code, true)
  await page.locator('[data-mw-entity="node:A"]').click()
  await page.evaluate(() => {
    window.canvas.pauseRendering()
    window.canvas.editor.dispatch({ type: 'renameNode', id: 'B', label: 'Finish' })
  })
  await page.keyboard.press('Delete')
  await page.evaluate(() => {
    window.canvas.editor.setSelection(['node:B'], 'api')
    window.canvas.releaseRender()
  })
  const actual = await settledCode(page)
  expect(actual).toContain('B[Finish]')
  expect(actual).not.toContain('A[Start]')
})

test('all parts of a class self relation select and edit one label', async ({ page }, { project }) => {
  const code = 'classDiagram\n class A\n A --> A : self'
  const relId = 'rel:A->A#0'
  await mountDiagram(page, project.name, code, true)
  const paths = page.locator('main path[data-mw-entity="' + relId + '"]:not([data-mw-hit-overlay])')
  const count = project.name === '11.13.0' ? 3 : 1
  await expect(paths).toHaveCount(count)
  for (const path of await paths.all()) {
    const p = await path.evaluate(pathPoint)
    await page.mouse.click(p.x, p.y)
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([relId])
    await page.keyboard.press('Escape')
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([])
  }
  const caption = await point(page, 'self')
  await page.mouse.dblclick(caption.x, caption.y)
  await expect(page.locator('main [contenteditable=true]')).toHaveText('self')
  await page.keyboard.insertText('recursive')
  await page.keyboard.press('Enter')
  await checkEdit(page, { type: 'cl.setRelationLabel', relId, label: 'recursive' })
  expect(await settledCode(page)).toBe(code.replace('self', 'recursive'))
  await expect(paths).toHaveCount(count)
})

test('focused canvas consumes Backspace and Delete without a selection', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A[Start] --> B[Done]'
  await mountDiagram(page, project.name, code)
  await page.evaluate(() => history.pushState(null, '', '#canvas'))
  const canvas = page.locator('main')
  await canvas.focus()
  for (const state of ['empty', 'after deletion', 'read only']) {
    if (state === 'after deletion') {
      await page.locator('main [data-mw-entity="node:A"]').click()
      await page.keyboard.press('Delete')
      await checkEdit(page, { type: 'deleteNode', id: 'A' })
    }
    if (state === 'read only') await page.evaluate(() => window.canvas.view.setReadOnly(true))
    const before = await settledCode(page)
    await expect(canvas).toBeFocused()
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([])
    for (const key of ['Backspace', 'Delete']) {
      await page.keyboard.press(key)
      expect(await settledCode(page)).toBe(before)
      await expect(page).toHaveURL(origin + '/#canvas')
      await expect(canvas).toBeFocused()
      await expect(page.getByRole('status')).toBeEmpty()
    }
  }
  await page.evaluate(() => document.body.prepend(document.createElement('input')))
  const host = page.locator('body > input')
  await host.fill('host')
  await host.press('Backspace')
  await expect(host).toHaveValue('hos')
})

test('different ER endpoints keep their entity names in cardinality panels', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, 'erDiagram\n CUSTOMER ||--o{ ORDER : places', true)
  await page.evaluate(() => window.canvas.editor.setSelection(['erel:CUSTOMER->ORDER#0']))
  for (const [side, name] of [['Source', 'CUSTOMER'], ['Target', 'ORDER']]) {
    await page.getByTitle(side + ' cardinality', { exact: true }).click()
    await expect(page.locator('.mw-popover-panel-title')).toHaveText(name + ' cardinality')
  }
})

for (const preAimed of [false, true]) {
  test('the target cardinality of a self relation stays on the target after redraw' + (preAimed ? ' with a pre-aimed press' : ''),
    async ({ page }, { project }) => {
      const code = 'erDiagram\n EMPLOYEE ||--o{ EMPLOYEE : manages'
      const relId = 'erel:EMPLOYEE->EMPLOYEE#0'
      await mountDiagram(page, project.name, code, true)
      await page.evaluate(id => window.canvas.editor.setSelection([id]), relId)
      const heading = page.locator('.mw-popover-panel-title')
      await page.getByTitle('Source cardinality', { exact: true }).click()
      await expect(heading).toHaveText('Source cardinality')
      await page.getByTitle('Target cardinality', { exact: true }).click()
      await expect(heading).toHaveText('Target cardinality')
      const cell = page.getByTitle('one-or-more', { exact: true })
      const aim = await cell.evaluate(el => {
        const r = el.getBoundingClientRect()
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
      })
      await redrawDuringPress(page, { type: 'er.setRelationLabel', relId, label: 'employs' })
      if (preAimed) await page.evaluate(p => window.canvas.pressAfterPaint({ ...p, age: 10, hold: 0 }), aim)
      else {
        await page.evaluate(() => window.canvas.settlePresses())
        await cell.click()
      }
      const source = await settledCode(page)
      expect(source).toContain('EMPLOYEE ||--|{ EMPLOYEE')
    })
}

test('a click during label validation selects the next node after commit', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A[Start] --> B{Check}\n B -->|yes| C[Do it]\n C --> E[(Store)]'
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  await page.locator('[data-mw-entity="node:C"]').dblclick()
  await page.keyboard.insertText('Renamed')
  await page.evaluate(() => window.canvas.settleLayout())
  const p = await point(page, 'Start')
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.press('Enter')
  await page.mouse.click(p.x, p.y)
  expect(await page.evaluate(() => window.canvas.changes)).toEqual([])
  await page.evaluate(() => window.canvas.resumeValidation())
  await checkEdit(page, { type: 'renameNode', id: 'C', label: 'Renamed' })
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['node:A'])
  await expect(page.locator('.mw-popover')).toBeVisible()
  await page.keyboard.press('Delete')
  expect(await settledCode(page)).toContain('Renamed')
  expect(await page.evaluate(() => window.canvas.editor.entityExists('node:A'))).toBe(false)
})

for (const refused of [false, true]) {
  test('click then Delete during a ' + (refused ? 'refused' : 'successful') + ' rename', async ({ page }, { project }) => {
    const code = 'flowchart TD\n A[Start] --> B --> C[Do it]'
    await mountDiagram(page, project.name, code, true)
    if (refused) await page.evaluate(() => window.canvas.share('Renamed'))
    await page.locator('main [data-mw-entity="node:C"]').dblclick()
    await page.keyboard.insertText('Renamed')
    await page.evaluate(() => window.canvas.settleLayout())
    await page.evaluate(() => window.canvas.holdValidation())
    await page.keyboard.press('Enter')
    await page.locator('main [data-mw-entity="node:A"]').click()
    await page.keyboard.press('Delete')
    await page.evaluate(() => window.canvas.resumeValidation())
    const result = await settledCode(page)
    expect(result).toContain(refused ? 'C[Do it]' : 'C[Renamed]')
    expect(await page.evaluate(() => window.canvas.editor.entityExists('node:A'))).toBe(false)
    await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
    if (refused) await expect(page.locator('main [role=status]')).toContainText('Discarded the edit to Do it')
  })
}

test('rapid history and Delete wait for a pending label validation in order', async ({ page }, { project }) => {
  const code = 'flowchart TD\n  A[Start] --> B{Check}\n  B -->|yes| C[Do it]\n  C --> E[(Store)]\n'
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  await page.locator('[data-mw-entity="node:C"]').dblclick()
  await page.keyboard.type('Renamed')
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.press('Enter')
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await page.keyboard.press('Delete')
  expect(await page.evaluate(() => window.canvas.changes)).toEqual([])
  await page.evaluate(() => window.canvas.resumeValidation())
  const actual = await settledCode(page)
  const renamed = code.replace('Do it', 'Renamed')
  expect(await page.evaluate(() => window.canvas.changes)).toEqual([renamed, code, renamed, actual])
  expect(await page.evaluate(() => window.canvas.editor.entityExists('node:C'))).toBe(false)
  await page.keyboard.press('ControlOrMeta+z')
  expect(await settledCode(page)).toBe(renamed)
})

for (const [type, code, id] of [
  ['flow', 'flowchart LR\n A --> B\n A -.-> B\n B --> C\n', 'edge:A->B#0'],
  ['class', 'classDiagram\n Animal <|-- Duck\n Animal --> Duck : eats\n', 'rel:Animal->Duck#0'],
  ['state', 'stateDiagram-v2\n Idle --> Busy : go\n Idle --> Busy : again\n Busy --> Idle\n', 'trans:Idle->Busy#0'],
]) {
  test('parallel delete never transfers selection: ' + type, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    const path = page.locator(`path[data-mw-entity="${id}"]:not([data-mw-hit-overlay])`)
    const p = await path.evaluate(pathPoint)
    await page.mouse.click(p.x, p.y)
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([id])
    await page.keyboard.press('Delete')
    const first = await settledCode(page)
    expect(first).not.toBe(code)
    await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, first)
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([])
    await expect(page.locator('.mw-popover')).toHaveCount(0)
    await page.keyboard.press('Delete')
    expect(await settledCode(page)).toBe(first)
    await page.keyboard.press('ControlOrMeta+z')
    expect(await settledCode(page)).toBe(code)
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([id])
    await page.keyboard.press('ControlOrMeta+Shift+z')
    expect(await settledCode(page)).toBe(first)
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([])
  })
}

test('a surviving parallel connection keeps its own label and toolbar', async ({ page }, { project }) => {
  const code = 'flowchart LR\n A -->|first| B\n A -.->|second| B\n B --> C'
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'second')
  await page.mouse.click(p.x, p.y)
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['edge:A->B#1'])
  await page.evaluate(() => window.canvas.editor.deleteEntities(['edge:A->B#0']))
  await page.waitForFunction(() => window.canvas.renders.length > 1)
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['edge:A->B#0'])
  await page.getByTitle('Edit text', { exact: true }).click()
  await expect(page.locator('[contenteditable=true]')).toHaveText('second')
  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+z')
  expect(await settledCode(page)).toBe(code)
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['edge:A->B#1'])
})

test('queued parallel deletes cannot target the successor', async ({ page }, { project }) => {
  const code = 'flowchart LR\n A -->|first| B\n A -.->|second| B\n B --> C'
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'first')
  await page.mouse.click(p.x, p.y)
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.press('Delete')
  await page.keyboard.press('Delete')
  await page.evaluate(() => window.canvas.resumeValidation())
  expect(await settledCode(page)).toContain('second')
  expect(await page.evaluate(() => window.canvas.changes)).toHaveLength(1)
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([])
  await expect(page.getByRole('status')).toContainText('Cannot')
})

test('an editor never follows a recycled parallel edge ID', async ({ page }, { project }) => {
  const code = 'flowchart LR\n A -->|first| B\n A -.->|second| B\n B --> C'
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  const p = await point(page, 'first')
  await page.mouse.dblclick(p.x, p.y)
  await expect(page.locator('[contenteditable=true]')).toBeFocused()
  await page.keyboard.insertText('Pending')
  await page.evaluate(() => window.canvas.editor.deleteEntities(['edge:A->B#0']))
  await expect(page.locator('[contenteditable=true]')).toHaveCount(0)
  await expect(page.locator('.mw-popover')).toHaveCount(0)
  expect(await settledCode(page)).toContain('second')
  expect(await page.evaluate(() => window.canvas.changes)).toHaveLength(1)
})

async function expectDiagramsInsideCanvas(page: Page, selector = '.mw-svg-host > svg') {
  const boxes = await page.locator(selector).evaluateAll(roots => roots.map(root => {
    const host = root.closest('.mw-canvas')!.getBoundingClientRect()
    const r = root.getBoundingClientRect()
    return [r.width, r.height, r.left - host.left, r.top - host.top, host.right - r.right, host.bottom - r.bottom]
  }))
  expect(boxes.length).toBeGreaterThan(0)
  for (const [width, height, ...margins] of boxes) {
    expect(Math.min(width, height)).toBeGreaterThan(0)
    expect(Math.min(...margins), JSON.stringify(margins)).toBeGreaterThanOrEqual(0)
  }
}

const orderFlow = 'flowchart TD\n  A[Start] --> B{Check}\n  B -->|yes| C[Do it]\n  B -->|no| D[Skip]\n  C --> E[(Store)]\n  D --> E\n  E --> F([End])\n'

for (const [name, ids] of [
  ['flowchart', ['node:A', 'node:C', 'node:F', 'edge:A->B#0', 'edge:B->C#0', 'edge:E->F#0']],
  ['state', ['state:Still', 'state:Moving', 'state:Crash']],
  ['class', ['class:Animal', 'class:Duck', 'rel:Animal->Duck#0']],
  ['er', ['erel:CUSTOMER->ORDER#0', 'erel:ORDER->LINE-ITEM#0']],
  ['sequence', ['participant:Alice', 'event:3', 'event:9']],
] as const) {
  test('all panels stay reachable on small canvases: ' + name, async ({ page }, { project }) => {
    const code = cases.find(row => row.name === name)?.code
    if (!code) throw Error('Missing ' + name)
    await page.setViewportSize({ width: 800, height: 600 })
    await page.addStyleTag({ content: 'main{border:3px solid transparent}' })
    await mountDiagram(page, project.name, code, true)
    for (const [width, height] of [[400, 344], [174, 148]]) {
      const failures = await page.locator('main').evaluate((canvas, { width, height, ids }) => {
        canvas.style.width = width + 'px'
        canvas.style.height = height + 'px'
        window.canvas.view.fitView()
        const host = canvas.getBoundingClientRect()
        const left = host.left + canvas.clientLeft
        const top = host.top + canvas.clientTop
        const problems: string[] = []
        for (const id of ids) {
          window.canvas.editor.setSelection([id])
          if (window.canvas.underToolbar()?.includes(id)) problems.push(id + ' covers own target')
          const buttons = canvas.querySelectorAll<HTMLButtonElement>('.mw-popover-btn.has-panel')
          if (!buttons.length) throw Error('No panels for ' + id)
          for (const button of buttons) {
            const trigger = button.getBoundingClientRect()
            if (!button.contains(document.elementFromPoint(trigger.x + trigger.width / 2, trigger.y + trigger.height / 2))) {
              problems.push(id + ' unreachable button: ' + button.title)
            }
            button.click()
            const panel = canvas.querySelector<HTMLElement>('.mw-popover-panel')
            if (!panel) throw Error('Missing ' + button.title)
            const box = panel.getBoundingClientRect()
            const label = id + ' ' + button.title
            if (box.left < left || box.top < top || box.right > left + canvas.clientWidth || box.bottom > top + canvas.clientHeight) {
              problems.push(label + ' clipped')
            }
            const cells = panel.querySelectorAll('button')
            if (!cells.length) throw Error('Empty ' + label)
            for (const cell of cells) {
              const r = cell.getBoundingClientRect()
              panel.scrollBy({ left: r.x + r.width / 2 - box.x - box.width / 2,
                top: r.y + r.height / 2 - box.y - box.height / 2, behavior: 'instant' })
              const c = cell.getBoundingClientRect()
              if (!cell.contains(document.elementFromPoint(c.x + c.width / 2, c.y + c.height / 2))) {
                problems.push(label + ' unreachable: ' + cell.title)
              }
            }
            button.click()
          }
        }
        return problems
      }, { width, height, ids })
      expect.soft(failures, width + '×' + height).toEqual([])
    }
  })
}

test('lifeline menus and participant panels never intercept each other', async ({ page }, { project }) => {
  const code = 'sequenceDiagram\n  participant A as Alice\n  participant B as Bob\n  A->>B: Hello\n  B-->>A: Hi\n'
  await page.setViewportSize({ width: 800, height: 600 })
  await page.addStyleTag({ content: 'main{width:420px!important;height:344px!important}' })
  await mountDiagram(page, project.name, code, true)
  const alice = await point(page, 'Alice')
  const line = await page.locator('.mw-svg-host :is(line.actor-line, path.pele-lifeline)').evaluateAll((lines, x) => {
    const box = lines.map(el => el.getBoundingClientRect()).find(rect => Math.abs(rect.x - x) < 16)
    if (!box) throw Error('Missing lifeline')
    return { x: box.x, y: box.y + 10 }
  }, alice.x)
  const menu = page.locator('.mw-plus-menu')
  const panel = page.locator('.mw-popover-panel')
  const open = async (bottom = false) => {
    await page.mouse.move(line.x, line.y)
    const plus = page.locator('.mw-lifeline-plus')
    await (bottom ? plus.last() : plus.first()).click()
    await expect(menu).toBeVisible()
    const clear = await menu.evaluate(el => {
      const host = el.closest('main')!
      const canvas = host.getBoundingClientRect()
      const b = el.getBoundingClientRect()
      const bar = host.querySelector('.mw-popover')?.getBoundingClientRect()
      return b.left >= canvas.left && b.right <= canvas.right && b.top >= canvas.top && b.bottom <= canvas.bottom &&
        (!bar || b.right <= bar.left || b.left >= bar.right || b.bottom <= bar.top || b.top >= bar.bottom)
    })
    expect(clear).toBe(true)
  }
  await open(true)
  await page.keyboard.press('Escape')
  expect(await menu.count()).toBe(0)
  await open()
  await page.mouse.click(12, 12)
  expect(await menu.count()).toBe(0)
  await page.mouse.click(alice.x, alice.y)
  await open()
  const type = page.getByTitle('Participant type', { exact: true })
  await type.click()
  expect(await menu.count()).toBe(0)
  await expect(panel).toBeVisible()
  await page.keyboard.press('Escape')
  expect(await panel.count()).toBe(0)
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['participant:A'])
  await type.click()
  const database = await panel.getByTitle('database', { exact: true }).boundingBox()
  if (!database) throw Error('Missing database button')
  await page.mouse.click(database.x + database.width / 2, database.y + database.height / 2)
  await checkEdit(page, { type: 'seq.setParticipantType', id: 'A', ptype: 'database' })
})

test('an open Colors panel fits after resize and scrolls to the last swatch', async ({ page }, { project }) => {
  await page.setViewportSize({ width: 800, height: 600 })
  await page.addStyleTag({ content: 'main{width:400px!important;height:344px!important}' })
  await mountDiagram(page, project.name, orderFlow, true)
  await page.locator('[data-mw-entity="node:C"]').click()
  await page.getByTitle('Colors', { exact: true }).click()
  const panel = page.locator('.mw-popover-panel')
  expect(await panel.locator('button').count()).toBe(27)
  expect(await panel.evaluate(el => el.scrollHeight <= el.clientHeight)).toBe(true)
  await page.locator('main').evaluate(el => el.style.setProperty('height', '145px', 'important'))
  await expect.poll(() => panel.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true)
  await panel.getByTitle('Text: #64748b').click()
  await checkEdit(page, { type: 'setNodeColor', id: 'C', prop: 'color', value: '#64748b' })
})

test('manual zoom resize preserves an open panel and does not reopen a dismissed one', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, orderFlow, true)
  await page.getByTitle('Zoom in').click()
  const moved = await camera(page)
  await page.locator('[data-mw-entity="node:C"]').click()
  await page.getByTitle('Colors', { exact: true }).click()
  const panel = page.locator('.mw-popover-panel')
  await expect(panel).toBeVisible()
  await resizeCanvas(page, 700, 600)
  expect(await camera(page)).toBe(moved)
  await expect(panel).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await resizeCanvas(page, 680, 580)
  expect(await camera(page)).toBe(moved)
  await expect(panel).toHaveCount(0)
})

test('external changes keep each view in its own fit or manual camera mode', async ({ page }, { project }) => {
  const small = 'flowchart TD\n  A[One] --> B[Two]\n  B --> C[Three]\n  C --> D[Four]\n'
  await page.addStyleTag({ content: 'body{display:flex;margin:0}main,aside{width:571px!important;height:830px!important}' })
  await mountDiagram(page, project.name, small, true)
  await page.evaluate(() => window.canvas.share())
  const cameras = () => page.locator('.mw-svg-host > svg').evaluateAll(roots => roots.map(svg => getComputedStyle(svg).transform))
  const change = async (code: string, origin: 'code' | 'api' | 'external') => {
    await page.evaluate(args => window.canvas.editor.setCode(args.code, args.origin), { code, origin })
    await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code && window.canvas.peerCode === code, code)
  }
  await change(orderFlow, 'code')
  await expectDiagramsInsideCanvas(page)
  await page.evaluate(() => window.canvas.zoom(1.5))
  const manual = await cameras()
  await change(small, 'external')
  expect((await cameras())[0]).toBe(manual[0])
  await expectDiagramsInsideCanvas(page, 'aside .mw-svg-host > svg')
  await page.locator('main').getByTitle('Fit diagram').click()
  await change(orderFlow, 'api')
  await expectDiagramsInsideCanvas(page)
  const fitted = await cameras()
  await page.mouse.move(20, 20)
  await page.mouse.down()
  await page.mouse.move(48, 30)
  await page.mouse.up()
  const panned = await cameras()
  expect(panned[0]).not.toBe(fitted[0])
  await change(small, 'code')
  expect((await cameras())[0]).toBe(panned[0])
  expect((await cameras())[1]).not.toBe(panned[1])
})

test('a fitted canvas follows successive large replacements', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, orderFlow, true)
  for (const count of [60, 150, 200]) {
    const rows = Array.from({ length: count }, (_, i) => ' n' + i + '[Node ' + i + ']')
    for (let i = 1; i < count; i++) rows.push(' n' + Math.floor((i - 1) / 3) + ' --> n' + i)
    const code = 'flowchart LR\n' + rows.join('\n') + '\n'
    await page.evaluate(code => window.canvas.editor.setCode(code, 'api'), code)
    await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, code)
    await expectDiagramsInsideCanvas(page)
  }
})

test('the toolbar clears neighboring edges and follows the clicked path point', async ({ page }, { project }) => {
  await page.addStyleTag({ content: 'body{margin:0}main{width:577px!important;height:946px!important}' })
  await mountDiagram(page, project.name, orderFlow, true)
  const path = (id: string) => page.locator('path[data-mw-entity="' + id + '"]:not([data-mw-hit-overlay])')
  for (const id of ['node:E', 'node:F', 'node:A', 'edge:B->C#0', 'edge:D->E#0', 'edge:C->E#0']) {
    await page.keyboard.press('Escape')
    const edge = id.startsWith('edge:')
    if (!edge) await page.locator('[data-mw-entity="' + id + '"]').click()
    const p = edge ? await path(id).evaluate(pathPoint) : null
    if (p) await page.mouse.click(p.x, p.y)
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([id])
    const bar = page.locator('.mw-popover')
    const b = await bar.evaluate(el => el.getBoundingClientRect().toJSON())
    if (p) {
      const distance = Math.hypot(Math.max(b.left - p.x, p.x - b.right, 0), Math.max(b.top - p.y, p.y - b.bottom, 0))
      expect.soft(distance, id).toBeLessThanOrEqual(80)
    }
    const blocked = await page.locator('path[data-mw-hit-overlay]').evaluateAll((paths, b) => {
      const hits = new Set<string>()
      for (const path of paths) {
        const key = path.getAttribute('data-mw-entity')
        if (!(path instanceof SVGPathElement) || !key) continue
        const length = path.getTotalLength()
        for (let i = 1; i < 40; i++) {
          const p = DOMPoint.fromPoint(path.getPointAtLength(length * i / 40)).matrixTransform(path.getScreenCTM()!)
          if (p.x > b.left && p.x < b.right && p.y > b.top && p.y < b.bottom) hits.add(key)
        }
      }
      return [...hits]
    }, b)
    expect.soft(blocked, id).toEqual([])
    const other = id === 'node:F' ? 'edge:E->F#0' : id === 'edge:C->E#0' ? 'edge:D->E#0' : 'edge:C->E#0'
    const next = await path(other).evaluate(pathPoint)
    await page.mouse.click(next.x, next.y)
    expect(await settledCode(page)).toBe(orderFlow)
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([other])
  }
})

test('replacement fits the new source while local patches keep the camera', async ({ page }, { project }) => {
  const small = 'flowchart TD\n A --> B\n'
  await mountDiagram(page, project.name, small, true)
  for (const [origin, count] of [['api', 60], ['code', 200]] as const) {
    const rows = ['flowchart LR']
    for (let i = 0; i < count; i++) rows.push(` n${i}[Node ${i}]`)
    for (let i = 1; i < count; i++) rows.push(` n${Math.floor((i - 1) / 3)} --> n${i}`)
    const big = rows.join('\n') + '\n'
    await page.evaluate(({ big, origin }) => window.canvas.editor.setCode(big, origin), { big, origin })
    await page.waitForFunction(big => window.canvas.renders.at(-1)?.code === big, big)
    await expectDiagramsInsideCanvas(page)
    await page.evaluate(() => window.canvas.zoom(2))
    const zoomed = await page.evaluate(() => window.canvas.labelLayout().scale)
    const patch = big.replace('Node 0', 'Root')
    await page.evaluate(({ patch, origin }) => window.canvas.editor.setCode(patch, origin), { patch, origin })
    await page.waitForFunction(patch => window.canvas.renders.at(-1)?.code === patch, patch)
    expect(await page.evaluate(() => window.canvas.labelLayout().scale)).toBe(zoomed)
    await page.evaluate(small => window.canvas.editor.setCode(small, 'api'), small)
    await page.waitForFunction(small => window.canvas.renders.at(-1)?.code === small, small)
    expect(await page.evaluate(() => window.canvas.labelLayout().scale)).toBeGreaterThan(zoomed)
  }
})

test('a visible Hexagon stays put when a pan cannot fit the diagram', async ({ page }, { project }) => {
  await page.addStyleTag({ content: 'body{display:flex;margin:0}main,aside{width:543px!important;height:847px!important}' })
  await mountDiagram(page, project.name, orderFlow, true)
  await page.evaluate(() => window.canvas.share())
  const measure = () => page.locator('.mw-svg-host > svg').evaluateAll(roots => roots.map(svg => {
    const canvas = svg.closest('.mw-canvas')!.getBoundingClientRect()
    const box = svg.getBoundingClientRect()
    const node = svg.querySelector('[data-mw-entity="node:C"]')!.getBoundingClientRect()
    const camera = new DOMMatrix(getComputedStyle(svg).transform)
    return { x: camera.e, y: camera.f, scale: camera.a, roomX: canvas.width - box.width, roomY: canvas.height - box.height,
      visible: node.left >= canvas.left && node.right <= canvas.right && node.top >= canvas.top && node.bottom <= canvas.bottom }
  }))
  const before = await measure()
  await page.locator('main [data-mw-entity="node:C"]').click()
  await page.locator('main').getByTitle('Node shape', { exact: true }).click()
  await page.locator('main').getByTitle('Hexagon', { exact: true }).click()
  await page.waitForFunction(() => window.canvas.renders.length > 1 && window.canvas.peerCode === window.canvas.editor.code)
  const after = await measure()
  expect(after).toHaveLength(2)
  for (const [i, end] of after.entries()) {
    const start = before[i]
    const fits = end.roomX >= 0 && end.roomY >= 0
    expect(end.visible).toBe(true)
    expect(end.scale).toBe(start.scale)
    expect(end.x).toBeCloseTo(fits ? Math.min(start.x, end.roomX) : start.x, 1)
    expect(end.y).toBeCloseTo(fits ? Math.min(start.y, end.roomY) : start.y, 1)
  }
})

test('a discrete edit preserves fit with the smallest translation in each view', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A[' + 'W'.repeat(17) + '] --> B[Done]'
  await page.addStyleTag({ content: 'body{display:flex}main,aside{width:577px!important;height:946px!important}' })
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => window.canvas.share())
  const measure = () => page.locator('.mw-svg-host > svg').evaluateAll(roots => roots.map(el => {
    const host = el.closest('.mw-canvas')!.getBoundingClientRect()
    const box = el.getBoundingClientRect()
    return {x: box.x - host.x, y: box.y - host.y, availableX: host.width - box.width,
      availableY: host.height - box.height, scale: new DOMMatrix(getComputedStyle(el).transform).a}
  }))
  const initial = await measure()
  await page.locator('main [data-mw-entity="node:A"]').click()
  await page.locator('main').getByTitle('Node shape', { exact: true }).click()
  await page.evaluate(() => window.canvas.startLayouts())
  await page.locator('main').getByTitle('Diamond', { exact: true }).click()
  await page.waitForFunction(() => window.canvas.renders.length > 1 && window.canvas.peerCode === window.canvas.editor.code)
  const frames = await page.evaluate(() => window.canvas.endLayouts())
  const final = await measure()
  expect(final).toHaveLength(2)
  for (const [i, end] of final.entries()) {
    const start = initial[i]
    expect(end.scale).toBe(start.scale)
    expect(end.availableY).toBeLessThan(start.availableY)
    if (end.availableX >= 0) expect(end.x).toBeCloseTo(Math.min(end.availableX, start.x), 1)
    if (end.availableY >= 0) expect(end.y).toBeCloseTo(Math.min(end.availableY, start.y), 1)
  }
  for (const frame of frames) {
    expect(frame.scale).toBe(initial[0].scale)
    expect([initial[0].x, final[0].x].some(x => Math.abs(x - frame.tx) < 0.1)).toBe(true)
  }
})

test('participant type changes keep both fitted cameras steady after replacement', async ({ page }, { project }) => {
  const small = cases.find(row => row.name === 'sequence')?.code
  if (!small) throw Error('Missing sequence')
  const code = `sequenceDiagram
  autonumber
  participant A as Alice
  participant B as Bob
  actor C as Carol
  A->>B: Hello Bob
  alt is sick
    B-->>A: Not so good
  else is well
    B-->>A: Feeling fresh
  end
  Note over A,B: shared note
  A->>+C: activate Carol
  C-->>-A: done
  B->>C: See you
`
  await page.addStyleTag({ content: 'body{display:flex}main,aside{width:600px!important;height:480px!important}' })
  await mountDiagram(page, project.name, small, true)
  await page.evaluate(() => window.canvas.share())
  await page.evaluate(code => window.canvas.editor.setCode(code, 'api'), code)
  await page.waitForFunction(() => ['main', 'aside'].every(tag =>
    document.querySelector(tag + ' [data-mw-entity="participant:A"]')))
  const cameras = () => page.locator('.mw-svg-host > svg').evaluateAll(roots => roots.map(root => getComputedStyle(root).transform))
  const opening = await cameras()
  await page.locator('main [data-mw-entity="participant:A"]').filter({ hasText: 'Alice' }).first().click()
  await page.locator('main').getByTitle('Participant type', { exact: true }).click()
  await page.evaluate(() => window.canvas.startLayouts())
  await page.locator('main').getByTitle('actor', { exact: true }).click()
  await page.waitForFunction(() => window.canvas.renders.length >= 3 && window.canvas.peerCode === window.canvas.editor.code)
  const frames = await page.evaluate(() => window.canvas.endLayouts())
  expect(await settledCode(page)).toContain('actor A as Alice')
  expect(new Set(frames.map(frame => frame.camera)).size).toBe(1)
  expect(await cameras()).toEqual(opening)
  await expectDiagramsInsideCanvas(page)
})

test('a toolbar can use a full-canvas subgraph interior without covering its title or children', async ({ page }, { project }) => {
  const code = 'flowchart LR\n subgraph team [Workspace]\n A[One] --> B[Two] --> C[Three]\n end'
  await page.addStyleTag({ content: 'body{margin:0}main{width:520px!important;height:230px!important}' })
  await mountDiagram(page, project.name, code, true)
  const area = page.locator('g[data-mw-entity="subgraph:team"] > rect').first()
  const scale = await area.evaluate(el => {
    const r = el.getBoundingClientRect()
    return Math.max(530 / r.width, 210 / r.height)
  })
  await page.evaluate(scale => window.canvas.zoom(scale), scale)
  const p = await point(page, 'Two')
  await page.mouse.click(p.x, p.y)
  const toolbar = page.locator('.mw-popover')
  const box = await toolbar.evaluate(el => el.getBoundingClientRect().toJSON())
  const title = await point(page, 'Workspace')
  const bounds = await area.evaluate(el => el.getBoundingClientRect().toJSON())
  expect(bounds.left).toBeLessThan(0)
  expect(bounds.right).toBeGreaterThan(520)
  expect(bounds.top).toBeLessThan(box.height)
  expect(230 - bounds.bottom).toBeLessThan(box.height)
  expect(box.left).toBeGreaterThanOrEqual(0)
  expect(box.right).toBeLessThanOrEqual(520)
  expect(box.top).toBeGreaterThanOrEqual(0)
  expect(box.bottom).toBeLessThanOrEqual(230)
  expect(Math.max(box.left - title.x, title.x - box.right, box.top - title.y, title.y - box.bottom)).toBeGreaterThan(10)
  expect(await page.evaluate(() => window.canvas.underToolbar())).toEqual(['subgraph:team'])
  await toolbar.getByTitle('Duplicate').click()
  await checkEdit(page, { type: 'duplicateNode', id: 'B' })
})

test('the popover leaves neighboring node centers clickable', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A[First] --> B[Second]\n B --> C[Third]\n C --> D[Fourth]'
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => window.canvas.zoom(0.23))
  const second = await point(page, 'Second')
  const third = await point(page, 'Third')
  await page.mouse.click(third.x, third.y)
  await expect(page.locator('.mw-popover')).toBeVisible()
  await page.mouse.click(second.x, second.y)
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['node:B'])
  expect(await settledCode(page)).toBe(code)
})

test('delete and undo keep the current camera while both diagrams fit', async ({ page }, { project }) => {
  const code = `flowchart TD
  A[Start] --> B{Check}
  B -->|yes| C[Do it]
  B -->|no| D[Skip]
  C --> E[(Store)]
`
  await page.addStyleTag({ content: 'body{display:flex} main,aside{width:577px!important;height:900px!important}' })
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => window.canvas.share())
  const transforms = () => page.locator('.mw-svg-host > svg').evaluateAll(roots =>
    roots.map(el => getComputedStyle(el).transform))
  const initial = await transforms()
  expect(initial).toHaveLength(2)
  const targets = page.locator('[data-mw-entity="node:D"]')
  await targets.first().click()
  await page.keyboard.press('Delete')
  await expect(targets).toHaveCount(0)
  expect(await settledCode(page)).not.toContain('D[Skip]')
  expect.soft(await transforms()).toEqual(initial)
  await page.keyboard.press('ControlOrMeta+z')
  await expect(targets).toHaveCount(2)
  expect(await settledCode(page)).toBe(code)
  expect(await transforms()).toEqual(initial)
})

test('Escape restores the opening camera even after a manual zoom and reveal', async ({ page }, { project }) => {
  const code = 'flowchart TD\n B[Start] --> A[Ship]'
  await page.addStyleTag({ content: 'main{width:430px!important;height:440px!important}' })
  await mountDiagram(page, project.name, code, true)
  const before = await page.evaluate(() => window.canvas.frame().transform)
  await page.locator('[data-mw-entity="node:A"]').dblclick()
  await page.getByTitle('Zoom in', { exact: true }).click()
  await page.keyboard.insertText('Ship the order after receiving a response from the customer')
  await page.evaluate(() => window.canvas.endFrames())
  expect(await page.evaluate(() => window.canvas.frame().transform)).not.toBe(before)
  await page.keyboard.press('Escape')
  expect(await page.evaluate(() => window.canvas.frame().transform)).toBe(before)
  await page.evaluate(() => window.canvas.endFrames())
  expect(await page.evaluate(() => window.canvas.frame().transform)).toBe(before)
  expect(await settledCode(page)).toBe(code)
})

test('a redraw pans an unreachable selection back without zooming', async ({ page }, { project }) => {
  const code = 'flowchart TD\n B[Start] --> A[Ship]'
  await mountDiagram(page, project.name, code, true)
  const scale = await page.evaluate(() => window.canvas.labelLayout().scale)
  await page.mouse.move(50, 100)
  await page.mouse.down()
  await page.mouse.move(990, 100)
  await page.mouse.up()
  await page.evaluate(() => {
    const { editor } = window.canvas
    editor.setSelection(['node:A'])
    editor.dispatch({ type: 'setNodeShape', id: 'A', shape: 'diamond' }, 'canvas')
  })
  await page.waitForFunction(() => window.canvas.renders.length >= 2)
  expect(await page.evaluate(() => window.canvas.labelLayout().scale)).toBe(scale)
  const target = page.locator('[data-mw-entity="node:A"]')
  const geometry = await target.evaluate(el => {
    const box = el.getBoundingClientRect()
    const host = el.closest('main')!.getBoundingClientRect()
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    return { inside: box.left >= host.left && box.top >= host.top && box.right <= host.right && box.bottom <= host.bottom,
      hit: hit?.closest('[data-mw-entity]')?.getAttribute('data-mw-entity') }
  })
  expect(geometry).toEqual({ inside: true, hit: 'node:A' })
  await page.evaluate(() => window.canvas.settlePresses())
  await target.dblclick()
  await expect(page.locator('[contenteditable=true]')).toBeFocused()
})

test('an offscreen code reset refits but a reachable code update keeps the camera', async ({ page }, { project }) => {
  const code = 'flowchart TD\n B[Start] --> A[Ship]'
  await mountDiagram(page, project.name, code, true)
  const camera = () => page.evaluate(() => window.canvas.frame().transform)
  const original = await camera()
  const setCode = async (code: string) => {
    await page.evaluate(code => window.canvas.editor.setCode(code, 'code'), code)
    await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, code)
  }
  await page.mouse.move(50, 100)
  await page.mouse.down()
  await page.mouse.move(120, 110)
  await page.mouse.up()
  const reachable = await camera()
  expect(reachable).not.toBe(original)
  await setCode(code.replace('Ship', 'Pack'))
  expect(await camera()).toBe(reachable)
  await page.mouse.move(50, 100)
  await page.mouse.down()
  await page.mouse.move(990, 100)
  await page.mouse.up()
  await setCode(code)
  expect(await camera()).toBe(original)
  await page.evaluate(() => window.canvas.settlePresses())
  await page.locator('[data-mw-entity="node:A"]').dblclick()
  await expect(page.locator('[contenteditable=true]')).toBeFocused()
})

for (const mode of ['keyboard', 'header']) {
  test('canvas history preserves deliberate zoom and pan: ' + mode, async ({ page }, { project }) => {
    const code = 'flowchart TD\n A[Start] --> B[Middle] --> C[End]'
    await page.addStyleTag({ content: 'main{width:500px!important;height:500px!important}' })
    await mountDiagram(page, project.name, code, true)
    await page.evaluate(() => window.canvas.zoom(4))
    await page.mouse.move(25, 25)
    await page.mouse.down()
    await page.mouse.move(57, 42)
    await page.mouse.up()
    const initial = await page.evaluate(() => window.canvas.labelLayout())
    expect(initial.scale).toBe(4)
    await page.locator('[data-mw-entity="node:B"]').click()
    await page.getByTitle('Node shape', { exact: true }).click()
    await page.evaluate(() => window.canvas.startLayouts())
    await page.getByTitle('Stadium', { exact: true }).click()
    await checkEdit(page, { type: 'setNodeShape', id: 'B', shape: 'stadium' })
    const edited = await settledCode(page)
    for (const redo of [false, true]) {
      if (mode === 'keyboard') await page.keyboard.press(redo ? 'ControlOrMeta+Shift+z' : 'ControlOrMeta+z')
      else await page.evaluate(redo => redo ? window.canvas.editor.redo() : window.canvas.editor.undo(), redo)
      await page.waitForFunction(expected => window.canvas.renders.at(-1)?.code === expected, redo ? edited : code)
      expect(await settledCode(page)).toBe(redo ? edited : code)
    }
    const frames = await page.evaluate(() => window.canvas.endLayouts())
    expect([...new Set(frames.map(f => f.camera))]).toEqual([initial.camera])
  })
}

test('partial visibility never resets a user camera on source changes', async ({ page }, { project }) => {
  const code = 'flowchart LR\n A[Start] --> B[Middle] --> C[End]'
  await page.addStyleTag({ content: 'main{width:500px!important;height:450px!important}' })
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => window.canvas.zoom(4))
  const initial = await page.evaluate(() => window.canvas.labelLayout())
  await page.evaluate(() => window.canvas.startLayouts())
  for (const origin of ['code', 'api', 'external'] as const) {
    const next = code.replace('Start', origin)
    await page.evaluate(({ next, origin }) => window.canvas.editor.setCode(next, origin), { next, origin })
    await page.waitForFunction(next => window.canvas.renders.at(-1)?.code === next, next)
  }
  const frames = await page.evaluate(() => window.canvas.endLayouts())
  expect([...new Set(frames.map(f => f.camera))]).toEqual([initial.camera])
})

test('linked caption previews retain row identity after a source reset', async ({ page }, { project }) => {
  const source = cases.find(row => row.name === 'requirement')?.code
  if (!source) throw Error('Missing requirement fixture')
  const code = source.trimEnd() + '\n  test_entity - satisfies -> test_req\n'
  await page.addStyleTag({ content: 'main{width:577px!important;height:940px!important;margin-left:400px}' })
  await mountDiagram(page, project.name, code, true)
  const rename = async (label: string) => {
    const p = await point(page, label)
    await page.mouse.click(p.x, p.y)
    await page.getByTitle('Edit text', { exact: true }).click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('Renamed item', { delay: 20 })
    await page.evaluate(() => window.canvas.settleLayout())
    await page.keyboard.press('Enter')
    const changed = await settledCode(page)
    expect(changed).toBe(code.replaceAll(label, '"Renamed item"'))
    await page.waitForFunction(text => window.canvas.renders.at(-1)?.code === text, changed)
  }
  await rename('test_req')
  await page.keyboard.press('Escape')
  await page.evaluate(code => window.canvas.editor.setCode(code, 'api'), code)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, code)
  const id = await page.evaluate(() => window.canvas.editor.result.lineItems?.items.find(item => item.label === 'test_entity')?.entityId)
  if (!id) throw Error('Missing element')
  expect(id).not.toBe('item:7')
  const initial = await page.evaluate(() => window.canvas.labelLayout())
  await page.evaluate(() => window.canvas.startLayouts())
  await rename('test_entity')
  const frames = await page.evaluate(() => window.canvas.endLayouts())
  expect([...new Set(frames.map(f => f.camera))]).toEqual([initial.camera])
  await expect(page.locator('[data-mw-entity="' + id + '"]').first()).toBeInViewport()
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([id])
})

for (const [width, label] of [[577, 'Renamed item with more text'], [1155, 'Renamed item'], [1155, 'Ava']] as const) {
  test('a radar caption pans only by its overflow: ' + label, async ({ page }, { project }) => {
    const code = cases.find(row => row.name === 'radar')?.code
    if (!code) throw Error('Missing radar fixture')
    await page.addStyleTag({ content: `main{width:${width}px!important;height:946px!important}` })
    await mountDiagram(page, project.name, code, true)
    const p = await point(page, 'Alice')
    await page.mouse.dblclick(p.x, p.y)
    const measure = () => page.evaluate(() => {
      const host = document.querySelector('main')!
      const camera = new DOMMatrix(getComputedStyle(host.querySelector('.mw-svg-host > svg')!).transform)
      const target = host.querySelector('[data-mw-entity="item:4"]')!
      const text = target.querySelector('text, .html-label, p') ?? target
      const box = text.getBoundingClientRect()
      return { x: camera.e, y: camera.f, scale: camera.a, right: box.right - host.getBoundingClientRect().right }
    })
    const before = await measure()
    await page.evaluate(() => window.canvas.startLayouts())
    await page.keyboard.insertText(label)
    await page.evaluate(() => window.canvas.settleLayout())
    const live = await measure()
    const needed = Math.max(0, live.right + before.x - live.x)
    expect(before.x - live.x).toBeCloseTo(needed, 0)
    expect(live.y).toBeCloseTo(before.y, 0)
    await page.keyboard.press('Enter')
    await checkEdit(page, { type: 'li.setLabel', itemId: 'item:4', label })
    const frames = await page.evaluate(() => window.canvas.endLayouts())
    for (const frame of frames) {
      expect(frame.scale).toBe(before.scale)
      expect([before.x, live.x].some(x => Math.abs(x - frame.tx) < 0.1)).toBe(true)
    }
    expect((await measure()).x).toBeCloseTo(live.x, 0)
  })
}

test('encoded Git branch previews stay on the same canvas target', async ({ page }, { project }) => {
  const code = cases.find(row => row.name === 'gitgraph')?.code
  if (!code) throw Error('Missing Git graph')
  await page.addStyleTag({ content: 'main{width:680px!important;margin-left:350px}' })
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'develop')
  await page.mouse.click(p.x, p.y)
  await page.getByTitle('Edit text', { exact: true }).click()
  const initial = await page.evaluate(() => window.canvas.labelLayout())
  await page.evaluate(() => window.canvas.startLayouts())
  const label = 'a: b; "c" [d] {e}'
  await page.keyboard.type(label, { delay: 15 })
  await page.evaluate(() => window.canvas.settleLayout())
  await page.keyboard.press('Enter')
  await checkEdit(page, { type: 'li.setLabel', itemId: 'item:3', label })
  const frames = await page.evaluate(() => window.canvas.endLayouts())
  expect([...new Set(frames.map(f => f.camera))]).toEqual([initial.camera])
  await expect(page.locator('[data-mw-entity="item:3"]').first()).toBeInViewport()
})

test('the last class cannot be deleted from the keyboard or toolbar', async ({ page }, { project }) => {
  const code = 'classDiagram\n class Only'
  await mountDiagram(page, project.name, code)
  const p = await point(page, 'Only')
  await page.mouse.click(p.x, p.y)
  const button = page.getByRole('button', { name: 'Delete', exact: true })
  await expect(button).toBeDisabled()
  await expect(button).toHaveAccessibleDescription(/Cannot delete/)
  await page.keyboard.press('Delete')
  expect(await settledCode(page)).toBe(code)
  expect(await page.evaluate(() => window.canvas.changes)).toEqual([])
  await expect(page.getByRole('status')).toContainText('Cannot delete')
})

test('switching diagram types fits the new diagram', async ({ page }, { project }) => {
  const small = 'flowchart TD\n A --> B'
  await mountDiagram(page, project.name, small, true)
  const svg = page.locator('.mw-svg-host > svg')
  const camera = () => svg.evaluate(el => getComputedStyle(el).transform)
  const initial = await camera()
  const larger = 'stateDiagram-v2\n' + Array.from({ length: 15 }, (_, i) => ' Step' + i + ' --> Step' + (i + 1)).join('\n')
  await page.evaluate(code => window.canvas.editor.setCode(code, 'api'), larger)
  await page.waitForFunction(code => window.canvas.renders.some(r => r.code === code), larger)
  expect(await camera()).not.toBe(initial)
  const target = '[data-mw-entity="state:Step14"]'
  await expect(page.locator(target)).toBeVisible()
  await expectDiagramsInsideCanvas(page, target)
  await expectDiagramsInsideCanvas(page)
})

test('keyboard deletion explains why a composite must be edited in source', async ({ page }, { project }) => {
  const code = 'stateDiagram-v2\n state Processing {\n [*] --> Pending\n Pending --> Ready\n }\n Processing --> Finished\n'
  await mountDiagram(page, project.name, code)
  const { x, y } = await point(page, 'Processing')
  await page.mouse.click(x, y)
  await page.keyboard.press('Delete')
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['state:Processing'])
  expect(await settledChanges(page)).toEqual([])
  await expect(page.getByRole('status')).toContainText('Cannot delete')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('status')).not.toBeVisible()
})

test('refusing an unsafe sequence action preserves the diagram and explains the refusal', async ({ page }, { project }) => {
  const code = 'sequenceDiagram\n A->>+B: Start work\n B-->>-A: Complete'
  await mountDiagram(page, project.name, code)
  const start = await point(page, 'Start work')
  const end = await point(page, 'Complete')
  await page.mouse.move(end.x, end.y)
  await page.mouse.down()
  await page.mouse.move(start.x, start.y - 30, { steps: 5 })
  await expect(page.locator('.mw-drop-indicator')).toBeVisible()
  await page.mouse.up()
  expect(await settledChanges(page)).toEqual([])
  await expect(page.getByRole('status')).toContainText('Cannot move')
  await page.mouse.click(start.x, start.y)
  await page.getByTitle('Reverse direction').click()
  expect(await settledChanges(page)).toEqual([])
  await expect(page.getByRole('status')).toContainText('Cannot reverse')
  await page.getByTitle('Delete', { exact: true }).click()
  const changed = 'sequenceDiagram\n B-->>A: Complete'
  expect(await settledChanges(page)).toEqual([changed])
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([])
  await page.waitForFunction(code => window.canvas.renders.some(r => r.ok && r.code === code), changed)
  await page.locator('main').focus()
  await page.keyboard.press('ControlOrMeta+z')
  expect(await settledCode(page)).toBe(code)
  expect(await page.evaluate(() => window.canvas.changes)).toEqual([changed, code])
})

test('one Undo restores a mixed canvas deletion', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A[Apple]\n B[Berry]\n X[Start] -->|route| Y[End]\n Z[Stay]'
  await mountDiagram(page, project.name, code)
  const ids = ['node:A', 'node:B', 'edge:X->Y#0']
  for (const [index, label] of ['Apple', 'Berry', 'route'].entries()) {
    const { x, y } = await point(page, label)
    if (index) await page.keyboard.down('Shift')
    await page.mouse.click(x, y)
    await page.keyboard.up('Shift')
  }
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(ids)
  await page.keyboard.press('Delete')
  const changed = await settledCode(page)
  expect(changed).not.toMatch(/Apple|Berry|route/)
  expect(changed).toContain('Z[Stay]')
  await page.keyboard.press('ControlOrMeta+z')
  expect(await settledCode(page)).toBe(code)
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(ids)
  expect(await page.evaluate(() => window.canvas.changes)).toEqual([changed, code])
})

test('ambiguous cardinalities never drop the last field', async ({ page }, { project }) => {
  const code = 'classDiagram\n Alpha --> Beta : owns'
  await mountDiagram(page, project.name, code)
  const p = await point(page, 'owns')
  await page.mouse.click(p.x, p.y)
  await page.getByTitle('Cardinality', { exact: false }).click()
  await page.keyboard.insertText('1:*:0')
  await page.keyboard.press('Enter')
  await expect(page.locator('[contenteditable=true]')).toHaveText('1:*:0')
  expect(await settledCode(page)).toBe(code)
  expect(await page.evaluate(() => window.canvas.changes)).toEqual([])
  await expect(page.getByRole('status')).toContainText('Cannot')
})

test('one Undo restores both class cardinalities', async ({ page }, { project }) => {
  const code = 'classDiagram\n Alpha --> Beta : owns'
  await mountDiagram(page, project.name, code)
  const { x, y } = await point(page, 'owns')
  await page.mouse.click(x, y)
  await page.getByTitle('Cardinality', { exact: false }).click()
  await expect(page.locator('[contenteditable=true]')).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('1:*')
  await page.keyboard.press('Enter')
  const changed = 'classDiagram\n Alpha "1" --> "*" Beta : owns'
  expect(await settledCode(page)).toBe(changed)
  await page.locator('main').focus()
  await page.keyboard.press('ControlOrMeta+z')
  expect(await settledCode(page)).toBe(code)
  expect(await page.evaluate(() => window.canvas.changes)).toEqual([changed, code])
})

for (const [type, code, prefix] of [
  ['message', 'sequenceDiagram\n A->>B: First\n B->>A: Second\n A->>B: Third', 'event'],
  ['note', 'sequenceDiagram\n Note over A: First\n A->>B: Second\n B->>A: Third', 'event'],
  ['task', 'gantt\n First :a, 2026-01-01, 4d\n Second :b, 2026-01-02, 4d\n Third :c, 2026-01-03, 4d', 'task'],
]) {
  test(`deleting an earlier ${type} keeps the selected row`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code)
    const { x, y } = await point(page, 'Second')
    await page.mouse.click(x, y)
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([prefix + ':2'])
    await page.evaluate(prefix => window.canvas.editor.deleteEntities([prefix + ':1']), prefix)
    await page.waitForFunction(() => window.canvas.renders.length > 1)
    expect(await page.evaluate(() => window.canvas.renders.at(-1)?.ok)).toBe(true)
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([prefix + ':2'])
    await expect(page.locator('.mw-selected').filter({ hasText: 'Second' }).first()).toBeVisible()
    await page.evaluate(() => window.canvas.settlePresses())
    await page.getByTitle('Delete', { exact: true }).click()
    expect(await settledCode(page)).toBe(code.split('\n').filter(line => !/First|Second/.test(line)).join('\n'))
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([])
    await page.locator('main').focus()
    await page.keyboard.press('Delete')
    expect(await page.evaluate(() => window.canvas.changes)).toHaveLength(2)
  })
}

for (const [kind, code, prefix] of [
  ['flowchart', 'flowchart TD\n A -->|route| B', 'edge'],
  ['class', 'classDiagram\n A --> B : route', 'rel'],
  ['state', 'stateDiagram-v2\n A --> B : route', 'trans'],
]) {
  test(`reverse keeps the ${kind} connection selected`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code)
    const { x, y } = await point(page, 'route')
    await page.mouse.click(x, y)
    const id = prefix + ':A->B#0'
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([id])
    await page.getByTitle('Reverse direction').click()
    await checkEdit(page, kind === 'class' ? { type: 'cl.reverseRelation', relId: id }
      : kind === 'state' ? { type: 'st.reverseTransition', transId: id } : { type: 'reverseEdge', edgeId: id })
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([prefix + ':B->A#0'])
    await expect(page.getByTitle('Reverse direction')).toBeVisible()
  })
}

for (const kind of ['class', 'state']) {
  test(`adding a ${kind} note keeps links and their labels selectable`, async ({ page }, { project }) => {
    const state = kind === 'state'
    const code = (state ? 'stateDiagram-v2' : 'classDiagram') + '\n Alpha --> Beta : first\n Beta --> Charlie : second'
    await mountDiagram(page, project.name, code)
    const { x, y } = await point(page, 'Beta')
    await page.mouse.click(x, y)
    await page.getByTitle('Add note', { exact: true }).click()
    if (state) await page.getByTitle('Note right').click()
    await checkEdit(page, state ? { type: 'st.addStateNote', id: 'Beta', side: 'right' } : { type: 'cl.addNoteFor', id: 'Beta' })
    await page.keyboard.press('Escape')
    await page.evaluate(() => window.canvas.settlePresses())
    for (const [link, label] of [['Alpha->Beta', 'first'], ['Beta->Charlie', 'second']]) {
      const id = (state ? 'trans:' : 'rel:') + link + '#0'
      const path = page.locator(`path[data-mw-entity="${id}"]:not([data-mw-hit-overlay])`)
      expect(await path.count(), id).toBe(1)
      const pt = await path.evaluate(pathPoint)
      await page.mouse.click(pt.x, pt.y)
      expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([id])
      await page.keyboard.press('Escape')
      const text = await point(page, label)
      await page.mouse.click(text.x, text.y)
      expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([id])
      await page.keyboard.press('Escape')
    }
    await expect(page.locator('.note-edge[data-mw-entity], [data-id^="edgeNote"][data-mw-entity]')).toHaveCount(0)
  })
}

test('the first node click after a background pan selects it', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, 'flowchart TD\n A[Start] --> B[End]', true)
  const before = await point(page, 'Start')
  await page.mouse.move(20, 800)
  await page.mouse.down()
  await page.mouse.move(80, 760, { steps: 6 })
  await page.mouse.up()
  const after = await point(page, 'Start')
  expect(after.x - before.x).toBeCloseTo(60, 0)
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([])
  await page.mouse.click(after.x, after.y)
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['node:A'])
  await expect(page.getByTitle('Duplicate')).toBeVisible()
  expect(await page.evaluate(() => window.canvas.changes)).toEqual([])
})

test('shared canvases keep popover actions active and dismiss outside', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A[Order] --> B[Reserve items]\n B --> C[Ship]'
  await page.addStyleTag({ content: 'body {display:flex} main, aside {width:540px!important; height:700px!important}' })
  await page.evaluate(args => window.mount(args), { code, plugin: false, usePele: project.name === 'pele', panZoom: true })
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  test.info().annotations.push({ type: 'canvas-render' })
  await page.evaluate(() => window.canvas.share())
  const primary = page.locator('main')
  const peer = page.locator('aside')
  const node = primary.locator('[data-mw-entity="node:B"]')
  const selection = () => page.evaluate(() => window.canvas.editor.selection)
  await node.click()
  expect(await selection()).toEqual(['node:B'])
  await peer.click({ position: { x: 4, y: 4 } })
  expect(await selection()).toEqual([])
  await node.click()
  expect(await selection()).toEqual(['node:B'])
  await page.mouse.click(1, 1)
  expect(await selection()).toEqual([])
  await node.click()
  await primary.getByTitle('Duplicate', { exact: true }).click()
  await checkEdit(page, { type: 'duplicateNode', id: 'B' })
  for (const canvas of [primary, peer]) {
    await expect(canvas.locator('[data-mw-entity^="node:"]')).toHaveCount(4)
  }
})

test('navigation inside a scrolled label never scrolls the page', async ({ page }, { project }) => {
  await page.setViewportSize({ width: 800, height: 600 })
  await page.addStyleTag({ content: 'body{height:1800px}main{margin-top:500px;width:700px!important;height:420px!important}' })
  await mountDiagram(page, project.name, 'flowchart TD\n A[Customer order] --> B[Next]', true)
  await page.locator('main').evaluate(el => el.scrollIntoView({ block: 'center' }))
  await page.locator('[data-mw-entity="node:A"]').dblclick()
  const start = await page.evaluate(() => scrollY)
  expect(start).toBeGreaterThan(0)
  for (const key of ['End', 'Home', 'PageDown', 'PageUp', 'End']) {
    await page.keyboard.press(key)
    const result = await page.evaluate(async () => {
      const positions = []
      for (let i = 0; i < 4; i++) {
        await new Promise(resolve => requestAnimationFrame(resolve))
        positions.push(scrollY)
      }
      return { positions, collapsed: getSelection()?.isCollapsed }
    })
    expect(result, key).toEqual({ positions: Array(4).fill(start), collapsed: true })
  }
  await page.keyboard.press('X')
  await page.keyboard.press('Enter')
  await checkEdit(page, { type: 'renameNode', id: 'A', label: 'Customer orderX' })
})

for (const pause of [false, true]) {
  test(`a second double-click selects the next label ${pause ? 'after a live commit' : 'immediately'}`, async ({ page }, { project }) => {
    await page.clock.install()
    await mountDiagram(page, project.name, 'flowchart TD\n A[Order] --> D[Backorder]', true)
    await page.locator('[data-mw-entity="node:A"]').dblclick()
    await page.keyboard.insertText('First')
    if (pause) await page.clock.fastForward(500)
    const { x, y } = await point(page, 'Backorder')
    await page.mouse.dblclick(x, y)
    await page.evaluate(() => window.canvas.endFrames())
    await expect(page.locator('[contenteditable=true]')).toBeFocused()
    expect(await page.evaluate(() => getSelection()?.toString())).toBe('Backorder')
    await page.keyboard.press('X')
    await page.keyboard.press('Enter')
    const expected = 'flowchart TD\n A[First] --> D[X]'
    expect(await settledCode(page)).toBe(expected)
    await page.waitForFunction(code => window.canvas.renders.some(render => render.code === code), expected)
  })
}

for (const [kind, title] of [['mindmap', 'Lossless CST'], ['timeline', 'Facebook'], ['block', 'A wide one in the middle'], ['kanban', 'Create Documentation']]) {
  test('live chart layout: ' + kind, async ({ page }, { project }) => {
    const code = cases.find(row => row.name === kind)?.code
    if (!code) throw Error('Missing sample: ' + kind)
    await mountDiagram(page, project.name, code, true)
    const p = await point(page, title)
    await page.mouse.dblclick(p.x, p.y)
    const input = page.locator('[contenteditable=true]')
    await expect(input).toBeFocused()
    const id = await page.evaluate(() => window.canvas.editor.selection[0])
    await page.keyboard.press('End')
    await page.evaluate(() => window.canvas.startLayouts())
    const extra = ' plus several more words'
    await page.keyboard.insertText(extra)
    const frames = await page.evaluate(() => window.canvas.endLayouts())
    await expect(input).toBeFocused()
    await page.keyboard.press('Enter')
    await checkEdit(page, { type: 'li.setLabel', itemId: id, label: title + extra })
    const final = await page.evaluate(() => window.canvas.labelLayout())
    const same = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 0.25)
    expect(frames.length).toBeGreaterThan(1)
    let settled = false
    for (const frame of frames) {
      expect(frame.scale).toBe(final.scale)
      if (same(frame.shapes, final.shapes)) settled = true
      else expect(!settled && same(frame.shapes, frames[0].shapes)).toBe(true)
    }
    expect(settled, kind + ' jumps on commit').toBe(true)
    expect(frames.at(-1)?.text).toBe(final.text)
  })
}

test('a refused chart draft remains visible and can be corrected', async ({ page }, { project }) => {
  const code = cases.find(row => row.name === 'c4')?.code
  if (!code) throw Error('Missing C4')
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'Banking Customer A')
  await page.mouse.dblclick(p.x, p.y)
  const input = page.locator('[contenteditable=true]')
  await page.keyboard.insertText('Customer')
  await page.evaluate(() => window.canvas.endFrames())
  await page.keyboard.insertText('"')
  await page.evaluate(() => window.canvas.endFrames())
  expect(await input.evaluate(el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
    getComputedStyle(el).color !== 'rgba(0, 0, 0, 0)')).toBe(true)
  expect(await input.textContent()).toBe('Customer"')
  expect(await page.evaluate(() => window.canvas.changes)).toEqual([])
  await page.keyboard.press('Backspace')
  await page.evaluate(() => window.canvas.endFrames())
  await page.keyboard.press('Enter')
  await checkEdit(page, { type: 'li.setLabel', itemId: 'item:2', label: 'Customer' })
})

for (const [kind, id, caption] of [
  ['kanban', 'item:2', 'Create Documentation'], ['packet', 'item:1', 'Source Port'],
  ['treemap', 'item:3', 'Phones'], ['radar', 'item:4', 'Alice'], ['mindmap', 'item:3', 'Lossless CST'],
  ['timeline', 'item:3', 'Facebook'], ['journey', 'item:3', 'Make tea'], ['requirement', 'item:7', 'test_entity'],
  ['gitgraph', 'item:3', 'develop'],
]) {
  test('repeat editing literal captions: ' + kind, async ({ page }, { project }) => {
    const code = cases.find(row => row.name === kind)?.code
    if (!code) throw Error('Missing ' + kind)
    await mountDiagram(page, project.name, code, true)
    const p = await point(page, caption)
    await page.mouse.dblclick(p.x, p.y)
    const label = caption + ' <b>bold</b> &amp; #quot;'
    await page.keyboard.insertText(label)
    await page.evaluate(() => window.canvas.settleLayout())
    await page.keyboard.press('Enter')
    await checkEdit(page, { type: 'li.setLabel', itemId: id, label })
    await page.evaluate(() => window.canvas.settlePresses())
    const next = await page.locator('main .mw-svg-host > svg').evaluate(svg => {
      const text = [...svg.querySelectorAll('p, text, tspan, .html-label, div.label')].find(el =>
        !el.childElementCount && el.textContent?.includes('bold') && el.getBoundingClientRect().width)
      if (!text) throw Error('Missing edited line')
      if (text.matches('.task > div.label') && text instanceof HTMLElement && text.style.lineHeight) {
        throw Error('The editor changed the renderer’s line spacing')
      }
      const b = text.getBoundingClientRect()
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 }
    })
    await page.mouse.dblclick(next.x, next.y)
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([id])
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe(label)
  })
}

test('Escape restores the exact opening Git graph without remeasuring it', async ({ page }, { project }) => {
  const code = cases.find(row => row.name === 'gitgraph')?.code
  if (!code) throw Error('Missing Git graph')
  await mountDiagram(page, project.name, code, true)
  const svg = page.locator('main .mw-svg-host > svg')
  const vb = await svg.getAttribute('viewBox')
  for (const text of ['First branch', 'Second branch']) {
    const p = await point(page, 'develop')
    await page.mouse.dblclick(p.x, p.y)
    await page.keyboard.insertText(text)
    await page.evaluate(() => window.canvas.settleLayout())
    await page.keyboard.press('Escape')
    await page.evaluate(() => window.canvas.settleLayout())
    expect(await svg.getAttribute('viewBox')).toBe(vb)
    expect(await settledCode(page)).toBe(code)
  }
})

for (const [name, id] of [['class', 'rel:Animal->Fish#0'], ['state', 'trans:Still->Moving#0']]) {
  test('first label preview matches commit: ' + name, async ({ page }, { project }) => {
    const code = cases.find(row => row.name === name)?.code
    if (!code) throw Error('Missing ' + name)
    await mountDiagram(page, project.name, code, true)
    const label = 'A fairly long pasted label to force growth'
    await page.evaluate(id => window.canvas.view.editEntityLabel(id), id)
    await page.evaluate(() => window.canvas.startLayouts())
    await page.keyboard.insertText(label)
    const frames = await page.evaluate(() => window.canvas.endLayouts())
    await page.keyboard.press('Enter')
    await checkEdit(page, name === 'class' ? { type: 'cl.setRelationLabel', relId: id, label }
      : { type: 'st.setTransitionLabel', transId: id, label })
    const rest = await page.evaluate(() => window.canvas.labelLayout())
    expectSameShapes(frames.at(-1)?.shapes, rest.shapes)
  })
}

function expectSameShapes(actual: number[] | undefined, expected: number[]) {
  expect(actual?.length).toBe(expected.length)
  const apart = expected.map((value, i) => Math.abs(value - actual![i]))
  expect(Math.max(...apart), 'largest shape coordinate difference').toBeLessThanOrEqual(0.01)
}

test('the first class relation caption stays clear of the toolbar and reopens', async ({ page }, { project }) => {
  const code = cases.find(sample => sample.name === 'class')?.code
  if (!code) throw Error('Missing class sample')
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.addStyleTag({ content: 'main {width:1100px!important;height:848px!important}' })
  await mountDiagram(page, project.name, code, true)
  const relId = 'rel:Animal->Duck#0'
  const path = page.locator('path[data-mw-entity="' + relId + '"]:not([data-mw-hit-overlay])')
  const p = await path.evaluate(pathPoint)
  await page.mouse.dblclick(p.x, p.y)
  const label = 'inherits now'
  await page.keyboard.insertText(label)
  await page.evaluate(() => window.canvas.settleLayout())
  await page.keyboard.press('Enter')
  await checkEdit(page, { type: 'cl.setRelationLabel', relId, label })
  await page.evaluate(() => window.canvas.settlePresses())
  const q = await point(page, label)
  expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('.mw-popover') === null, q)).toBe(true)
  await page.mouse.dblclick(q.x, q.y)
  expect(await page.locator('[contenteditable=true]').textContent()).toBe(label)
})

test('the Kanban editor starts at the first drawn glyph', async ({ page }, { project }) => {
  const code = cases.find(row => row.name === 'kanban')?.code
  if (!code) throw Error('Missing Kanban')
  await page.addStyleTag({ content: 'main {width:1100px!important;height:848px!important}' })
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'Create Documentation')
  const x = await page.evaluate(p => {
    const text = document.elementFromPoint(p.x, p.y)?.closest('text, p, .html-label')
    if (!text) throw Error('No card text')
    const range = new Range()
    range.selectNodeContents(text)
    return range.getBoundingClientRect().left
  }, p)
  await page.mouse.dblclick(p.x, p.y)
  const editorX = await page.locator('[contenteditable=true]').evaluate(el => {
    const range = new Range()
    range.selectNodeContents(el)
    return range.getBoundingClientRect().left
  })
  expect(Math.abs(editorX - x)).toBeLessThanOrEqual(0.5)
})

type CaptionEdit = [sample: string, title: string, operation: (label: string) => EditorOp, source?: string]

const unicodeCaptions: CaptionEdit[] = [
  ['flowchart', 'Customer order', label => ({ type: 'renameNode', id: 'A', label })],
  ['flowchart', 'dashed text', label => ({ type: 'setEdgeLabel', edgeId: 'edge:A->B#0', label }), 'flowchart LR\n A -- dashed text --> B'],
  ['subgraphs', 'Client', title => ({ type: 'renameSubgraph', id: 'client', title })],
  ['sequence', 'Alice Smith', name => ({ type: 'seq.renameParticipant', id: 'Alice', name })],
  ['sequence', 'Feeling fresh!', text => ({ type: 'seq.setEventText', eventId: 'event:7', text })],
  ['sequence', 'Shared note', text => ({ type: 'seq.setEventText', eventId: 'event:2', text }),
    'sequenceDiagram\n A->>B: Hello\n Note over A,B: Shared note'],
  ['class', 'Duck', name => ({ type: 'cl.renameClass', id: 'Duck', name })],
  ['class', '+swim() : bool', text => ({ type: 'cl.setMemberText', id: 'Duck', memberLine: 2, text }),
    'classDiagram\n class Duck {\n +swim() bool\n }'],
  ['class', '+String beakColor', text => ({ type: 'cl.setMemberText', id: 'Duck', memberLine: 7, text })],
  ['class', 'records', label => ({ type: 'cl.setRelationLabel', relId: 'rel:A->B#0', label }), 'classDiagram\n A --> B : records'],
  ['state', 'Still', label => ({ type: 'st.setStateLabel', id: 'Still', label })],
  ['state', 'waits here', text => ({ type: 'st.setNoteText', noteId: 'note:Idle:right:0', text }),
    'stateDiagram-v2\n Idle --> Running\n note right of Idle : waits here'],
  ['state', 'start job', label => ({ type: 'st.setTransitionLabel', transId: 'trans:Idle->Running#0', label }),
    'stateDiagram-v2\n Idle --> Running : start job'],
  ['er', 'CUSTOMER', name => ({ type: 'er.renameEntity', id: 'CUSTOMER', name })],
  ['er', 'places many', label => ({ type: 'er.setRelationLabel', relId: 'erel:CUSTOMER->ORDER#0', label }),
    'erDiagram\n CUSTOMER ||--o{ ORDER : "places many"'],
  ['er', 'Full name', value => ({ type: 'er.setAttributeCell', id: 'CUSTOMER', attrLine: 2, cell: 'comment', value }),
    'erDiagram\n CUSTOMER {\n string name PK "Full name"\n }'],
  ['gantt', 'A task', name => ({ type: 'gantt.setTaskName', taskId: 'task:4', name })],
  ['pie', 'Calcium', label => ({ type: 'pie.setLabel', sliceId: 'slice:2', label })],
  ['mindmap', 'Semantic ops', label => ({ type: 'li.setLabel', itemId: 'item:6', label })],
  ['timeline', 'Facebook', label => ({ type: 'li.setLabel', itemId: 'item:3', label })],
  ['timeline', 'Google', label => ({ type: 'li.setLabel', itemId: 'item:4', label })],
  ['journey', 'Go upstairs', label => ({ type: 'li.setLabel', itemId: 'item:4', label })],
  ['kanban', 'In progress', label => ({ type: 'li.setLabel', itemId: 'item:4', label })],
]
for (const { name, edit } of cases) {
  const op = edit?.op
  if (op?.type === 'li.setLabel' && edit) unicodeCaptions.push([name, edit.label, label => ({ ...op, label })])
}

for (const [name, title, operation, custom] of unicodeCaptions) {
  test('typed spaces survive: ' + name + ' ' + title, async ({ page }, { project }) => {
    const code = custom ?? cases.find(sample => sample.name === name)?.code
    if (!code) throw Error('Missing ' + name)
    await mountDiagram(page, project.name, code, true)
    await page.evaluate(() => window.canvas.holdLiveWrites())
    const p = await point(page, title)
    if (name === 'pie') {
      await page.mouse.click(p.x, p.y)
      await page.getByTitle('Edit label', { exact: true }).click()
    } else await page.mouse.dblclick(p.x, p.y)
    const editor = page.locator('[contenteditable=true]')
    expect(await editor.textContent()).toBe(title)
    const suffix = ' plus several more words'
    await page.keyboard.press('End')
    await page.keyboard.type(suffix, { delay: 40 })
    const label = title + suffix
    expect(await editor.evaluate(el => el.textContent?.replaceAll('\u00a0', ' '))).toBe(label)
    await page.keyboard.press('Enter')
    await checkEdit(page, operation(label))
  })

  test('Unicode caption reopens: ' + name + ' ' + title, async ({ page }, { project }) => {
    const code = custom ?? cases.find(sample => sample.name === name)?.code
    if (!code) throw Error('Missing ' + name)
    await mountDiagram(page, project.name, code, true)
    const open = async ({ x, y }: { x: number; y: number }) => {
      if (name === 'pie') {
        await page.mouse.click(x, y)
        await page.getByTitle('Edit label', { exact: true }).click()
      } else await page.mouse.dblclick(x, y)
    }
    await open(await point(page, title))
    const editor = page.locator('[contenteditable=true]')
    expect(await editor.textContent()).toBe(title)
    const suffix = ['architecture', 'state', 'flowchart', 'c4'].includes(name) ? ' 👩🏽‍💻 漢字✈️中文無空格' : ' 🚀 日本語のラベル'
    const label = title + suffix
    await page.keyboard.press('End')
    await page.keyboard.insertText(suffix)
    await page.keyboard.press('Enter')
    if (name === 'sankey') {
      expect(await settledCode(page)).toBe(code)
      await expect(page.getByRole('status')).toContainText('Cannot')
      return
    }
    await checkEdit(page, operation(label))
    const next = await page.locator('.mw-svg-host > svg').evaluate((svg, suffix) => {
      const run = [...svg.querySelectorAll('text, tspan, p, .html-label, div.label')].find(el =>
        !el.children.length && el.textContent?.includes(suffix) && el.getBoundingClientRect().width > 0)
      if (!run) throw Error('Final glyph is missing: ' + suffix)
      const box = run.getBoundingClientRect()
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
    }, suffix.endsWith('ル') ? 'ル' : '格')
    await page.evaluate(() => window.canvas.settlePresses())
    await open(next)
    expect(await editor.textContent()).toBe(label)
    if (title === 'In progress' || title === 'Go upstairs') {
      await page.keyboard.press('Escape')
      const first = await point(page, title)
      await open(first)
      expect(await editor.textContent()).toBe(label)
    }
  })
}

test('a default branch label with repeated checkouts renames and reopens as one branch', async ({ page }, { project }) => {
  const code = 'gitGraph\n commit id: "Root"\n branch develop\n commit id: "Work"\n checkout main\n commit id: "Patch"\n merge develop id: "Join"\n commit id: "Final"\n switch develop\n merge main id: "Bridge"\n checkout "main"\n commit id: "Last"'
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'main')
  await page.mouse.dblclick(p.x, p.y)
  const editor = page.locator('[contenteditable=true]')
  expect(await editor.count()).toBe(1)
  expect(await editor.textContent()).toBe('main')
  const label = "It's release 2"
  await page.keyboard.insertText(label)
  await page.keyboard.press('Enter')
  await checkEdit(page, { type: 'li.setLabel', itemId: 'item:4', label })
  const source = await settledCode(page)
  expect(source).toContain('mainBranchName: ' + JSON.stringify(label))
  expect(source.split(JSON.stringify(label))).toHaveLength(5)
  await page.evaluate(() => window.canvas.settlePresses())
  const q = await point(page, label)
  await page.mouse.dblclick(q.x, q.y)
  expect(await editor.textContent()).toBe(label)
  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+z')
  expect(await settledCode(page)).toBe(code)
})

test('a branch rename adopts the validated preview including all references', async ({ page }, { project }) => {
  const code = cases.find(row => row.name === 'gitgraph')?.code
  if (!code) throw Error('Missing git graph')
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'develop')
  await page.mouse.dblclick(p.x, p.y)
  expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('develop')
  await page.keyboard.insertText('feature branch')
  await page.evaluate(() => window.canvas.endFrames())
  const svg = page.locator('main .mw-svg-host > svg')
  const preview = await svg.getAttribute('viewBox')
  await page.keyboard.press('Enter')
  await checkEdit(page, { type: 'li.setLabel', itemId: 'item:3', label: 'feature branch' })
  expect(await settledCode(page)).toBe(code.replaceAll('develop', '"feature branch"'))
  expect(await svg.getAttribute('viewBox')).toBe(preview)
  await page.evaluate(() => window.canvas.settlePresses())
  const q = await point(page, 'feature branch')
  await page.mouse.dblclick(q.x, q.y)
  expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('feature branch')
})

for (const [name, title, text, op] of [
  ['c4', 'Banking Customer A', 'Banking Customer A 漢字日本語', { type: 'li.setLabel', itemId: 'item:2', label: 'Banking Customer A 漢字日本語' }],
  ['journey', 'Go upstairs', 'Go upstairs two words', { type: 'li.setLabel', itemId: 'item:4', label: 'Go upstairs two words' }],
  ['kanban', 'Design grammar', 'Design grammar 🚀 日本語', { type: 'li.setLabel', itemId: 'item:7', label: 'Design grammar 🚀 日本語' }],
  ['kanban', 'In progress', 'In progress 🚀 日本語', { type: 'li.setLabel', itemId: 'item:4', label: 'In progress 🚀 日本語' }],
  ['kanban', 'Design grammar', 'Design grammar two words', { type: 'li.setLabel', itemId: 'item:7', label: 'Design grammar two words' }],
  ['state', 'Still', 'Still colon;semi, comma', { type: 'st.setStateLabel', id: 'Still', label: 'Still colon;semi, comma' }],
  ['state', 'Moving', 'Moving <b>bold</b> &amp; #quot;', { type: 'st.setStateLabel', id: 'Moving', label: 'Moving <b>bold</b> &amp; #quot;' }],
  ['sequence', 'Feeling fresh!', 'Feeling: colon;semi', { type: 'seq.setEventText', eventId: 'event:7', text: 'Feeling: colon;semi' }],
  ['gantt', 'A task', 'A task: colon;semi', { type: 'gantt.setTaskName', taskId: 'task:4', name: 'A task: colon;semi' }],
  ['er', 'places', 'places x"y]z{w}', { type: 'er.setRelationLabel', relId: 'erel:CUSTOMER->ORDER#0', label: 'places x"y]z{w}' }],
] as const) {
  test('literal text reopens on the same entity: ' + text, async ({ page }, { project }) => {
    const code = cases.find(row => row.name === name)?.code
    if (!code) throw Error('Missing sample: ' + name)
    await mountDiagram(page, project.name, code, true)
    const p = await point(page, title)
    await page.mouse.dblclick(p.x, p.y)
    const id = await page.evaluate(() => window.canvas.editor.selection[0])
    await page.keyboard.insertText(text)
    await page.keyboard.press('Enter')
    await checkEdit(page, op)
    await page.evaluate(() => window.canvas.settlePresses())
    const label = (await page.evaluate(labelCenters)).find(row => row.id === id)
    if (!label) throw Error('Missing ' + id)
    await page.mouse.dblclick(label.x, label.y)
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([id])
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe(text)
  })
}

test('state edits keep spaces across wrapping keys', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, 'stateDiagram-v2\n Still --> Moving\n Moving --> Crash', true)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  const p = await point(page, 'Moving')
  await page.mouse.dblclick(p.x, p.y)
  await page.keyboard.press('End')
  await page.keyboard.type(' plus several more words', { delay: 25 })
  const label = 'Moving plus several more words'
  expect(await page.evaluate(() => document.activeElement?.textContent)).toBe(label)
  await page.keyboard.press('Enter')
  await checkEdit(page, { type: 'st.setStateLabel', id: 'Moving', label })
})

const directedPairs: { kind: string; code: string; labels: Record<string, string> }[] = [
  {
    kind: 'nested',
    code: `stateDiagram-v2
  [*] --> Idle
  Idle --> Running : start job
  Running --> Idle : stop
  state Running {
    [*] --> Busy
    Busy --> Waiting : pause
  }
  state "Long named state" as LNS
  Idle --> LNS
  note right of Idle : waits here`,
    labels: { 'start job': 'trans:Idle->Running#0', 'stop': 'trans:Running->Idle#0', 'pause': 'trans:Busy->Waiting#0' },
  },
  {
    kind: 'parallel composite transitions',
    code: `stateDiagram-v2
 A --> B : forward
 state B {
 X --> Y : inside
 Y --> X : reverse
 }
 B --> A : backward
 A --> B : other`,
    labels: { 'backward': 'trans:B->A#0', 'forward': 'trans:A->B#0', 'other': 'trans:A->B#1', 'inside': 'trans:X->Y#0', 'reverse': 'trans:Y->X#0' },
  },
  {
    kind: 'split self transition',
    code: 'stateDiagram-v2\n A --> A : again',
    labels: { 'again': 'trans:A->A#0' },
  },
  {
    kind: 'state with a note between transitions',
    code: `stateDiagram-v2
 A --> B : forward
 note right of B: sticky
 B --> A : backward
 A --> B : other`,
    labels: { 'backward': 'trans:B->A#0', 'forward': 'trans:A->B#0', 'other': 'trans:A->B#1' },
  },
  {
    kind: 'state',
    code: `stateDiagram-v2
 A --> B : forward
 B --> A : backward
 A --> B : other`,
    labels: { 'other': 'trans:A->B#1', 'forward': 'trans:A->B#0', 'backward': 'trans:B->A#0' },
  },
  {
    kind: 'flow',
    code: `flowchart TB
 A -->|forward| B
 B -->|backward| A
 A -->|other| B`,
    labels: { 'other': 'edge:A->B#1', 'forward': 'edge:A->B#0', 'backward': 'edge:B->A#0' },
  },
  {
    kind: 'subgraph',
    code: `flowchart TB
 A -->|forward| B
 subgraph Box
 X -->|inside| Y
 end
 B -->|backward| A
 A -->|other| B
 A -->|enter| Box
 Box -->|leave| A`,
    labels: { 'backward': 'edge:B->A#0', 'enter': 'edge:A->Box#0', 'leave': 'edge:Box->A#0', 'inside': 'edge:X->Y#0', 'other': 'edge:A->B#1', 'forward': 'edge:A->B#0' },
  },
  {
    kind: 'class namespace',
    code: `classDiagram
 namespace Group {
 class A
 class B
 }
 A --> B : forward
 note for A "memo"
 B --> A : backward
 A --> B : other`,
    labels: { 'backward': 'rel:B->A#0', 'forward': 'rel:A->B#0', 'other': 'rel:A->B#1' },
  },
  {
    kind: 'er',
    code: `erDiagram
 A ||--o{ B : forward
 B ||--o{ A : backward
 A ||--o{ B : other`,
    labels: { 'forward': 'erel:A->B#0', 'backward': 'erel:B->A#0', 'other': 'erel:A->B#1' },
  },
  {
    kind: 'sequence loop',
    code: `sequenceDiagram
 A->>B: forward
 loop Again
 B->>A: backward
 end
 A->>B: other`,
    labels: { 'backward': 'event:3', 'forward': 'event:1', 'other': 'event:5' },
  },
  {
    kind: 'C4 boundary',
    code: `C4Context
 Person(A, "Alpha", "person")
 System_Boundary(group, "Outer") {
 System(B, "Bravo", "system")
 }
 Rel(A, B, "forward")
 Rel(B, A, "backward")`,
    labels: { 'backward': 'item:6', 'forward': 'item:5' },
  },
  {
    kind: 'parallel C4 relations',
    code: `C4Context
 Person(A, "Alpha", "person")
 System(B, "Bravo", "system")
 Rel(A, B, "forward")
 Rel(B, A, "backward")
 Rel(A, B, "other")`,
    labels: { 'backward': 'item:4', 'other': 'item:5' },
  },
  {
    kind: 'block',
    code: `block-beta
 columns 1
 space
 A["Alpha"]
 space
 B["Bravo"]
 A -- "forward" --> B
 B -- "backward" --> A`,
    labels: { 'Alpha': 'item:3', 'Bravo': 'item:5' },
  },
  {
    kind: 'architecture',
    code: `architecture-beta
 service web(server)[Alpha]
 service db(database)[Bravo]
 web:R -[forward]-> L:db
 db:R -[backward]-> L:web`,
    labels: { 'Alpha': 'item:1', 'Bravo': 'item:2', 'forward': 'item:3', 'backward': 'item:4' },
  },
  {
    kind: 'requirement',
    code: `requirementDiagram
 requirement Alpha {
 id: 1
 text: First
 risk: high
 verifymethod: test
 }
 requirement Bravo {
 id: 2
 text: Other
 risk: low
 verifymethod: test
 }
 Alpha - satisfies -> Bravo
 Bravo - traces -> Alpha`,
    labels: { 'Alpha': 'item:1', 'Bravo': 'item:7' },
  },
]

for (const { kind, code, labels } of directedPairs) {
  test('directed pair: ' + kind, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    for (const [caption, id] of Object.entries(labels)) {
      const owner = await page.locator('main svg').first().evaluate((svg, caption) => {
        const text = [...svg.querySelectorAll('text, p, tspan, span, .html-label')].find(
          el => el.textContent?.trim() === caption && el.getBoundingClientRect().width,
        )
        return text?.closest('[data-mw-entity]')?.getAttribute('data-mw-entity')
      }, caption)
      expect(owner, caption).toBe(id)
    }
    if (kind === 'block') {
      for (const text of ['forward', 'backward']) {
        const arrow = await point(page, text)
        await page.mouse.dblclick(arrow.x, arrow.y)
        await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
      }
    }
    const [caption, id] = Object.entries(labels)[0]
    const label = caption + 'X'
    const p = await point(page, caption)
    await page.mouse.dblclick(p.x, p.y)
    const input = page.locator('main [contenteditable=true]')
    await expect(input).toHaveText(caption)
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.insertText(label)
    await page.keyboard.press('Enter')
    const op: EditorOp = id.startsWith('item:') ? { type: 'li.setLabel', itemId: id, label }
      : id.startsWith('event:') ? { type: 'seq.setEventText', eventId: id, text: label }
      : id.startsWith('edge:') ? { type: 'setEdgeLabel', edgeId: id, label }
      : id.startsWith('trans:') ? { type: 'st.setTransitionLabel', transId: id, label }
      : id.startsWith('erel:') ? { type: 'er.setRelationLabel', relId: id, label }
      : { type: 'cl.setRelationLabel', relId: id, label }
    await checkEdit(page, op)
    await expect(input).toHaveCount(0)
    const updated = await settledCode(page)
    expect(updated).toContain(label)
    if (kind === 'requirement') {
      expect(updated).toContain('"AlphaX" - satisfies -> Bravo')
      expect(updated).toContain('Bravo - traces -> "AlphaX"')
    } else if (kind === 'architecture' || kind === 'block') {
      expect(updated).toBe(code.replace('Alpha', 'AlphaX'))
    }
    for (const sibling of Object.keys(labels).slice(1)) expect(updated).toContain(sibling)
  })
}

test('directed pair: the painted path opens its own caption, never the empty group', async ({ page }, { project }) => {
  const code = directedPairs[0].code
  await mountDiagram(page, project.name, code, true)
  const id = 'trans:Idle->Running#0'
  const path = page.locator('path[data-mw-entity="' + id + '"]:not([data-mw-hit-overlay])')
  const p = await path.evaluate(pathPoint)
  await page.mouse.dblclick(p.x, p.y)
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toHaveText('start job')
  await page.keyboard.insertText('start work')
  await page.keyboard.press('Enter')
  await checkEdit(page, { type: 'st.setTransitionLabel', transId: id, label: 'start work' })
  expect(await settledCode(page)).toBe(code.replace('start job', 'start work'))
  expect(await page.locator('g.edgeLabel[data-mw-entity]').evaluateAll(groups =>
    groups.filter(group => !group.textContent?.trim() || !group.getBoundingClientRect().width).length)).toBe(0)
})

for (const destination of ['created', 'name', 'CUSTOMER']) {
  test('refused ER draft to ' + destination, async ({ page }, { project }) => {
    const code = `erDiagram
  CUSTOMER ||--o{ ORDER : places
  CUSTOMER {
    string name "Full name"
    string email PK
  }
  ORDER {
    int id PK
    date created
  }
`
    await mountDiagram(page, project.name, code, true)
    const draft = page.locator('main [contenteditable=true]')
    const p = await point(page, 'email')
    await page.mouse.dblclick(p.x, p.y)
    await page.keyboard.press('End')
    await page.keyboard.insertText(' with spaces')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('status')).toContainText('Cannot')
    await expect(draft).toBeFocused()
    await page.locator('main').click({ position: { x: 12, y: 12 } })
    await expect(draft).toHaveText('email with spaces')
    await expect(draft).toBeFocused()
    expect(await settledCode(page)).toBe(code)
    const q = await point(page, destination)
    await page.mouse.dblclick(q.x, q.y)
    await expect(draft).toHaveText(destination)
    await expect(draft).toBeFocused()
    await expect(page.getByRole('status')).toContainText('Discarded the edit to email')
    await page.keyboard.type(' Q')
    await page.keyboard.press('Enter')
    const expected = destination === 'CUSTOMER' ? code.replaceAll(destination, 'Q') : code.replace(destination, 'Q')
    expect(await settledCode(page)).toBe(expected)
    await expect(draft).toHaveCount(0)
    await expect(page.locator('main')).toBeFocused()
  })
}

for (const move of ['select', 'toolbar', 'Undo', 'Redo', 'peer']) {
  const history = move === 'Undo' || move === 'Redo'
  test(history ? 'a refused draft stays open through a host ' + move : 'leave a refused draft by ' + move, async ({ page }, { project }) => {
    const code = 'flowchart TD\n A[Allowed] --> B[End]'
    const next = code.replace('End', 'Done')
    await mountDiagram(page, project.name, code, true)
    await page.evaluate(() => window.canvas.share('Rejected'))
    if (move === 'Undo' || move === 'Redo') {
      await page.evaluate(next => window.canvas.editor.setCode(next, 'code'), next)
      await page.waitForFunction(() => window.canvas.renders.length === 2)
      if (move === 'Redo') {
        await page.evaluate(() => window.canvas.editor.undo())
        await page.waitForFunction(() => window.canvas.renders.length === 3)
      }
    }
    const draft = page.locator('.mw-canvas [contenteditable=true]')
    await page.locator('main [data-mw-entity="node:A"]').dblclick()
    await page.keyboard.insertText('Rejected')
    await page.keyboard.press('Enter')
    const notice = page.locator('main [role=status]')
    await expect(notice).toContainText('Cannot')
    await expect(draft).toBeFocused()
    const notices = await recordNotices(page)
    if (move === 'Undo' || move === 'Redo') {
      await page.evaluate(move => move === 'Undo' ? window.canvas.editor.undo() : window.canvas.editor.redo(), move)
      expect(await settledCode(page)).toBe(move === 'Undo' ? code : next)
      await expect(draft).toHaveText('Rejected')
      await expect(draft).toBeFocused()
      await expect(notice).toContainText('Cannot')
      return
    } else {
      const second = page.locator((move === 'peer' ? 'aside' : 'main') + ' [data-mw-entity="node:B"]')
      if (move === 'peer') await second.dblclick()
      else {
        await second.click()
        await expect(draft).toHaveCount(0)
        await expect(page.locator('main')).toBeFocused()
        if (move === 'toolbar') await page.locator('main').getByTitle('Edit text', { exact: true }).click()
        else await page.keyboard.press('Enter')
      }
      await expect(draft).toHaveText('End')
      await expect(draft).toBeFocused()
      await page.keyboard.type('Done')
      await page.keyboard.press('Enter')
      expect(await settledCode(page)).toBe(next)
    }
    expect(await notices()).toContain('Discarded the edit to Allowed')
  })
}

test('directed pair: a refused draft cannot move to the opposite transition', async ({ page }, { project }) => {
  const code = directedPairs[0].code
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => window.canvas.share('Rejected'))
  const input = page.locator('main [contenteditable=true]')
  const p = await point(page, 'start job')
  await page.mouse.dblclick(p.x, p.y)
  await page.keyboard.insertText('Rejected')
  await page.keyboard.press('Enter')
  await expect(page.locator('main [role=status]')).toContainText('Cannot')
  await expect(input).toHaveText('Rejected')
  const other = await point(page, 'stop')
  await page.mouse.dblclick(other.x, other.y)
  await expect(input).toHaveText('stop')
  await expect(input).toBeFocused()
  await expect(page.locator('main [role=status]')).toContainText('Discarded the edit to start job')
  expect(await settledCode(page)).toBe(code)
  await page.keyboard.insertText('finish')
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(code.replace(': stop', ': finish'))
})

for (const [kind, code, first, second] of [
  ['class members', 'classDiagram\n class User {\n +String name\n +int age\n }', '+String name', '+int age'],
  ['sequence events', 'sequenceDiagram\n A->>B: Hello\n Note over A,B: Shared', 'Hello', 'Shared'],
  ['Kanban cards', 'kanban\n Todo\n  a[First]\n  b[Second]', 'First', 'Second'],
]) {
  test('refused draft between ' + kind, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    await page.evaluate(() => window.canvas.share('Rejected'))
    const input = page.locator('.mw-canvas [contenteditable=true]')
    const p = await point(page, first)
    await page.mouse.dblclick(p.x, p.y)
    await expect(input).toHaveText(first)
    await page.keyboard.insertText('Rejected')
    await page.keyboard.press('Enter')
    await expect(page.locator('main [role=status]')).toContainText('Cannot')
    await expect(input).toBeFocused()
    const q = await point(page, second)
    await page.mouse.dblclick(q.x, q.y)
    await expect(input).toHaveText(second)
    await expect(input).toBeFocused()
    await page.keyboard.type('Updated')
    await page.keyboard.press('Enter')
    expect(await settledCode(page)).toBe(code.replace(second, 'Updated'))
  })
}

test('typing immediately after leaving a rejected preview edits the next node', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A[Original] --> B[Next]'
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => window.canvas.share('Rejected'))
  await page.locator('main [data-mw-entity="node:A"]').dblclick()
  await page.keyboard.insertText('Rejected')
  await page.evaluate(() => window.canvas.settleLayout())
  await page.keyboard.press('Enter')
  await expect(page.locator('main [role=status]')).toContainText('Cannot')
  const p = await point(page, 'Next')
  await page.evaluate(() => window.canvas.pauseRendering())
  await page.mouse.dblclick(p.x, p.y)
  await page.keyboard.type('Updated')
  await page.keyboard.press('Enter')
  await page.evaluate(() => window.canvas.releaseRender())
  expect(await settledCode(page)).toBe(code.replace('Next', 'Updated'))
  await expect(page.locator('.mw-canvas [contenteditable=true]')).toHaveCount(0)
})

test('a new refusal replaces a discard notice and clears on correction', async ({ page }, { project }) => {
  const code = 'flowchart LR\n A[First] --> B[Second]'
  await mountDiagram(page, project.name, code, true)
  const status = page.getByRole('status')
  for (const caption of ['First', 'Second']) {
    const p = await point(page, caption)
    await page.mouse.dblclick(p.x, p.y)
    await expect(page.locator('[contenteditable=true]')).toHaveText(caption)
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Enter')
    await expect(status).toHaveText(EMPTY_LABEL)
  }
  await page.keyboard.type('Corrected')
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(code.replace('Second', 'Corrected'))
  await expect(status).toBeEmpty()
})

test('a refused Sankey caption releases the next visible source label', async ({ page }, { project }) => {
  const code = cases.find(sample => sample.name === 'sankey')?.code
  if (!code) throw Error('Missing Sankey sample')
  await mountDiagram(page, project.name, code, true)
  const first = await point(page, "Agricultural 'waste'")
  await page.mouse.dblclick(first.x, first.y)
  const editor = page.locator('main [contenteditable=true]')
  await expect(editor).toHaveText("Agricultural 'waste'")
  await page.keyboard.insertText('日本語')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('status')).toContainText('Cannot')
  const second = await point(page, 'Bio-conversion')
  await page.mouse.dblclick(second.x, second.y)
  await expect(editor).toBeFocused()
  await expect(editor).toHaveText('Bio-conversion')
  await page.keyboard.type('Bio')
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(code.replaceAll('Bio-conversion', 'Bio'))
})

test('host Undo after a refusal returns keyboard focus to the canvas', async ({ page }, { project }) => {
  const code = 'flowchart LR\n A[First] --> B[Second]'
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => {
    const { editor } = window.canvas
    const button = document.createElement('button')
    button.textContent = 'Undo'
    button.onclick = () => editor.undo()
    document.body.prepend(button)
    editor.setCode(editor.code.replace('First', 'Edited'), 'code')
  })
  await page.waitForFunction(() => window.canvas.renders.length === 2)
  await page.locator('main [data-mw-entity="node:A"]').dblclick()
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('status')).toHaveText(EMPTY_LABEL)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('Discarded the edit to Edited')
  await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
  await expect(page.locator('main')).toBeFocused()
  expect(await settledCode(page)).toBe(code)
  await page.keyboard.press('ControlOrMeta+Shift+z')
  expect(await settledCode(page)).toBe(code.replace('First', 'Edited'))
})

test('a changed value cannot silently commit the same source', async ({ page }, { project }) => {
  const code = 'pie\n "Apples" : 3\n "Pears" : 4'
  await mountDiagram(page, project.name, code)
  const p = await point(page, 'Apples')
  await page.mouse.dblclick(p.x, p.y)
  await page.keyboard.insertText('03')
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(code)
  await expect(page.locator('main [role=status]')).toContainText('Cannot')
  await expect(page.locator('main [contenteditable=true]')).toHaveText('03')
})

test('a refused draft survives an outside change elsewhere and goes with its node', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A[Allowed] --> B[End]'
  await mountDiagram(page, project.name, code)
  await page.evaluate(() => window.canvas.share('Unsupported'))
  const input = page.locator('main [contenteditable=true]')
  const status = page.locator('main [role=status]')
  await page.locator('main [data-mw-entity="node:A"]').dblclick()
  await expect(input).toHaveText('Allowed')
  await page.keyboard.insertText('Unsupported')
  await page.keyboard.press('Enter')
  await expect(status).toContainText('Cannot')
  await expect(input).toHaveText('Unsupported')
  const elsewhere = code.replace('End', 'Finish')
  await page.evaluate(code => window.canvas.editor.setCode(code, 'external'), elsewhere)
  await expect(input).toHaveText('Unsupported')
  await expect(status).toContainText('Cannot')
  expect(await settledCode(page)).toBe(elsewhere)
  const removed = 'flowchart TD\n C --> D'
  await page.evaluate(code => window.canvas.editor.setCode(code, 'external'), removed)
  await expect(input).toHaveCount(0)
  await expect(status).toContainText('Discarded the edit to Allowed')
  await expect(page.locator('main')).toBeFocused()
  await page.waitForFunction(next => window.canvas.renders.some(render => render.code === next), removed)
})

test('a nonnumeric pie value is refused visibly', async ({ page }, { project }) => {
  const code = 'pie\n "Apples" : 3\n "Pears" : 4'
  await mountDiagram(page, project.name, code)
  const p = await point(page, 'Apples')
  await page.mouse.dblclick(p.x, p.y)
  await page.keyboard.insertText('3oops')
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(code)
  expect(await page.locator('[role=status]').textContent()).toContain('Cannot')
  expect(await page.evaluate(() => window.canvas.changes)).toEqual([])
})

for (const [kind, id, original, label] of [
  ['c4', 'item:5', 'Uses', 'Uses plus several more words'],
  ['c4', 'item:6', 'Uses', 'Uses the other service'],
  ['class', 'rel:BankAccount->Ledger#0', 'records', "records Bob's 3rd payment"],
  ['class', 'rel:BankAccount->Ledger#1', 'owns many', 'owns 42 items'],
]) {
  test('shared relation label: ' + id, async ({ page }, { project }) => {
    const code = kind === 'c4' ? cases.find(row => row.name === 'c4')?.code
      : 'classDiagram\n BankAccount --> Ledger : records\n BankAccount "1" --> "*" Ledger : owns many'
    if (!code) throw Error('Missing C4 sample')
    await page.addStyleTag({ content: 'body{display:flex;margin:0}main,aside{width:600px!important;height:700px!important}' })
    await mountDiagram(page, project.name, code, true)
    await page.evaluate(() => window.canvas.share())
    const open = async (view: string, text: string) => {
      const p = await page.locator(view + ' .mw-svg-host > svg').evaluate((svg, { id, text }) => {
        const owner = svg.querySelector('[data-mw-entity="' + CSS.escape(id) + '"]')
        if (id.startsWith('item:') && owner?.querySelector('[data-mw-entity]:not([data-mw-entity="' + CSS.escape(id) + '"])')) {
          throw Error('Relationship owns another caption')
        }
        const word = text.split(' ')[0]
        const runs = [...svg.querySelectorAll('text, tspan, p, .html-label')].filter(el =>
          el.closest('[data-mw-entity]')?.getAttribute('data-mw-entity') === id && el.textContent?.includes(word))
        const run = runs.at(-1)
        if (!run) throw Error('Missing ' + id + ' ' + text)
        const box = run.getBoundingClientRect()
        return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
      }, { id, text })
      await page.mouse.dblclick(p.x, p.y)
    }
    await open('main', original)
    const input = page.locator('[contenteditable=true]')
    expect(await input.count()).toBe(1)
    expect(await input.textContent()).toBe(original)
    await page.keyboard.insertText(label)
    await page.keyboard.press('Enter')
    await checkEdit(page, kind === 'c4' ? { type: 'li.setLabel', itemId: id, label } : { type: 'cl.setRelationLabel', relId: id, label })
    await page.waitForFunction(() => window.canvas.peerCode === window.canvas.editor.code)
    await page.evaluate(() => window.canvas.settlePresses())
    await open('aside', label)
    expect(await input.count()).toBe(1)
    expect(await input.textContent()).toBe(label)
    await page.keyboard.press('Escape')
    await page.keyboard.press('ControlOrMeta+z')
    expect(await settledCode(page)).toBe(code)
  })
}

for (const exit of ['Enter', 'blur']) {
  test('a parse refusal keeps the draft for correction after ' + exit, async ({ page }, { project }) => {
    const code = 'flowchart TD\n A[Allowed] --> B'
    await mountDiagram(page, project.name, code)
    await page.evaluate(() => window.canvas.share('Unsupported'))
    await page.evaluate(() => document.body.prepend(document.createElement('input')))
    await page.locator('main [data-mw-entity="node:A"]').dblclick()
    const input = page.locator('main [contenteditable=true]')
    const draft = 'Unsupported draft'
    await page.keyboard.insertText(draft)
    if (exit === 'Enter') await page.keyboard.press('Enter')
    else await page.locator('body > input').click()
    await expect(page.locator('main [role=status]')).toContainText('Cannot')
    expect(await settledCode(page)).toBe(code)
    expect(await input.count()).toBe(1)
    expect(await input.textContent()).toBe(draft)
    if (exit === 'Enter') await expect(input).toBeFocused()
    else {
      await expect(page.locator('body > input')).toBeFocused()
      expect(await page.evaluate(() => window.canvas.changes.splice(0))).toEqual([code.replace('Allowed', draft), code])
      await input.click()
    }
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.insertText('Corrected')
    await page.keyboard.press('Enter')
    await checkEdit(page, { type: 'renameNode', id: 'A', label: 'Corrected' })
    await expect(input).toHaveCount(0)
    await expect(page.locator('main [role=status]')).toBeEmpty()
  })
}

test('a rejecting peer prevents a label write before publication', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A[Allowed] --> B'
  await mountDiagram(page, project.name, code)
  await page.evaluate(() => window.canvas.share('Unsupported'))
  await page.locator('main [data-mw-entity="node:A"]').dblclick()
  await page.keyboard.insertText('Unsupported')
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(code)
  await expect(page.locator('main [role=status]')).toContainText('Cannot')
  expect(await page.evaluate(() => window.canvas.changes)).toEqual([])
  expect(await page.evaluate(() => window.canvas.editor.canUndo)).toBe(false)
  const draft = page.locator('main [contenteditable=true]')
  await expect(draft).toBeFocused()
  expect(await draft.textContent()).toBe('Unsupported')
  await page.keyboard.press('Escape')
  await expect(draft).toHaveCount(0)
  await expect(page.locator('main [data-mw-entity="node:A"]')).toContainText('Allowed')
})

test('a refused commit does not transfer queued Delete to the original node', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A[Allowed] --> B'
  await mountDiagram(page, project.name, code)
  await page.evaluate(() => window.canvas.share('Rejected'))
  await page.locator('main [data-mw-entity="node:A"]').dblclick()
  await page.keyboard.insertText('Rejected')
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.press('Enter')
  await page.keyboard.press('Delete')
  await page.evaluate(() => window.canvas.resumeValidation())
  expect(await settledCode(page)).toBe(code)
  expect(await page.evaluate(() => window.canvas.changes)).toEqual([])
  expect(await page.locator('main [contenteditable=true]').textContent()).toBe('Rejected')
})

test('a pending refusal cannot replace a correction', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A[Allowed] --> B'
  await mountDiagram(page, project.name, code)
  await page.evaluate(() => window.canvas.share('Rejected'))
  await page.locator('main [data-mw-entity="node:A"]').dblclick()
  await page.keyboard.insertText('Rejected')
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.press('Enter')
  const input = page.locator('main [contenteditable=true]')
  await input.focus()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('Accepted')
  await page.keyboard.press('Enter')
  await page.evaluate(() => window.canvas.resumeValidation())
  await checkEdit(page, { type: 'renameNode', id: 'A', label: 'Accepted' })
  await expect(page.locator('main [role=status]')).toBeEmpty()
})

test('Escape after a refusal also cancels earlier live edits', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A[Allowed] --> B'
  await page.clock.install()
  await mountDiagram(page, project.name, code)
  await page.evaluate(() => window.canvas.share('Rejected'))
  await page.locator('main [data-mw-entity="node:A"]').dblclick()
  const draft = page.locator('main [contenteditable=true]')
  await page.keyboard.insertText('Accepted')
  await page.clock.fastForward(500)
  expect(await settledCode(page)).toBe(project.name === 'pele' ? code : code.replace('Allowed', 'Accepted'))
  await page.keyboard.insertText(' Rejected')
  await page.keyboard.press('Enter')
  await settledCode(page)
  expect(await draft.textContent()).toBe('Accepted Rejected')
  await expect(draft).toBeFocused()
  await expect(page.locator('main [role=status]')).toContainText('Cannot')
  await page.keyboard.press('Escape')
  await page.clock.fastForward(500)
  expect(await settledCode(page)).toBe(code)
  await expect(draft).toHaveCount(0)
  expect(await page.evaluate(() => window.canvas.editor.canUndo)).toBe(false)
  await expect(page.locator('main [role=status]')).toBeEmpty()
})

for (const exit of ['Enter', 'blur']) {
  test('a rejected chart draft survives ' + exit + ' and Escape', async ({ page }, { project }) => {
    const code = cases.find(sample => sample.name === 'c4')?.code
    if (!code) throw Error('Missing C4 sample')
    await mountDiagram(page, project.name, code, true)
    const p = await point(page, 'Banking Customer A')
    await page.mouse.dblclick(p.x, p.y)
    const draft = page.locator('[contenteditable=true]')
    await page.keyboard.insertText('Customer "draft"')
    if (exit === 'blur') await page.mouse.click(3, 3)
    else await page.keyboard.press('Enter')
    expect(await settledCode(page)).toBe(code)
    await expect(page.getByRole('status')).toContainText('Cannot')
    await expect(draft).toBeFocused()
    expect(await draft.textContent()).toBe('Customer "draft"')
    await page.keyboard.press('Escape')
    expect(await settledCode(page)).toBe(code)
    await expect(draft).toHaveCount(0)
    await expect(page.getByRole('status')).toBeEmpty()
  })
}

test('switching the canvas preserves a pending label edit', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, 'flowchart TD\n A[Old] --> B')
  await page.locator('[data-mw-entity="node:A"]').dblclick()
  await page.keyboard.insertText('Retained')
  await page.evaluate(async () => {
    await window.canvas.view.commitEdit()
    window.canvas.view.destroy()
  })
  expect(await settledCode(page)).toBe('flowchart TD\n A[Retained] --> B')
})

for (const exit of ['Escape', 'Enter']) {
  test('one history entry per label session: ' + exit, async ({ page }, { project }) => {
    const code = 'flowchart TD\n A[Initial] --> B'
    await page.clock.install()
    await mountDiagram(page, project.name, code)
    await page.locator('[data-mw-entity="node:A"]').dblclick()
    await page.keyboard.insertText('First')
    await page.clock.fastForward(500)
    await page.keyboard.insertText(' draft')
    await page.clock.fastForward(500)
    await page.keyboard.insertText(' done')
    await page.keyboard.press(exit)
    const saved = code.replace('Initial', 'First draft done')
    expect(await settledCode(page)).toBe(exit === 'Escape' ? code : saved)
    expect(await page.evaluate(() => window.canvas.editor.undo())).toBe(exit === 'Enter')
    expect(await settledCode(page)).toBe(code)
    expect(await page.evaluate(() => window.canvas.editor.canUndo)).toBe(false)
    expect(await page.evaluate(() => window.canvas.editor.redo())).toBe(exit === 'Enter')
    expect(await settledCode(page)).toBe(exit === 'Escape' ? code : saved)
  })
}

for (const [source, visible, edited] of [
  ['He said #quot;hi#quot; & left', 'He said "hi" & left', 'He said #quot;hi#quot; & left!'],
  ['Fish &amp; chips #9829;', 'Fish & chips ♥', 'Fish &amp; chips #9829;!'],
  ['<b>Bold</b> and <i>it</i>', 'Bold and it', '<b>Bold</b> and <i>it</i>!'],
  ['  padded  label  ', 'padded label', '  padded  label!  '],
]) {
  test('edit displayed flow text without rewriting ' + JSON.stringify(source), async ({ page }, { project }) => {
    const code = 'flowchart TD\n A["' + source + '"] --> B'
    await mountDiagram(page, project.name, code)
    const node = page.locator('[data-mw-entity="node:A"]')
    await node.dblclick()
    const input = page.locator('[contenteditable=true]')
    expect(await input.innerText()).toBe(visible)
    if (source.startsWith('<b>')) {
      await expect(input.locator('b, strong')).toHaveText('Bold')
      await expect(input.locator('i, em')).toHaveText('it')
    }
    await page.keyboard.press('Enter')
    expect(await settledChanges(page)).toEqual([])
    await node.dblclick()
    await page.keyboard.press('End')
    await page.keyboard.insertText('!')
    await page.keyboard.press('Enter')
    expect(await settledCode(page)).toBe(code.replace(source, edited))
    await checkEdit(page, { type: 'renameNode', id: 'A', label: edited })
  })
}

test('paste and Escape adopt complete layouts without a provisional resize', async ({ page }, { project }) => {
  const code = cases.find(sample => sample.name === 'flowchart')?.code
  if (!code) throw Error('Missing order flow')
  await page.addStyleTag({ content: 'main{width:540px!important;height:850px!important}' })
  await mountDiagram(page, project.name, code, true)
  const initial = await page.evaluate(() => window.canvas.frame())
  const text = 'Customer order pasted chunk of considerably longer text that should wrap a couple of times'
  const expected = await page.evaluate(label => window.canvas.reference(label), text)
  await page.locator('[data-mw-entity="node:A"]').dblclick()
  await page.evaluate(() => window.canvas.startFrames())
  await page.keyboard.insertText(text)
  const frames = await page.evaluate(() => window.canvas.endFrames())
  const same = (frame: typeof initial, target: typeof initial) =>
    (['geometry', 'htmlBox'] as const).every(key => frame[key].length === target[key].length &&
      frame[key].every((value, i) => Math.abs(value - target[key][i]) < 0.25))
  expect(frames.length).toBeGreaterThan(0)
  let arrived = false
  for (const frame of frames) {
    expect(frame.overlap).toBe(false)
    expect(frame.glyphHeight).toBeCloseTo(initial.glyphHeight, 0)
    expect(frame.painted).toBe(same(frame, initial) ? initial.text : text)
    expect(frame.transform).toBe(initial.transform)
    if (same(frame, expected)) arrived = true
    else expect(!arrived && same(frame, initial)).toBe(true)
  }
  expect(arrived).toBe(true)
  await page.evaluate(() => window.canvas.startFrames())
  await page.keyboard.press('Escape')
  const restored = (await page.evaluate(() => window.canvas.endFrames())).filter(frame => !frame.focused)
  expect(restored.length).toBeGreaterThan(0)
  for (const frame of restored) {
    expect(frame.text).toBe(initial.text)
    expect(same(frame, initial)).toBe(true)
    expect(frame.transform).toBe(initial.transform)
  }
})

test('trailing spaces and arrow edits keep the rendered line count', async ({ page }, { project }) => {
  const code = cases.find(s => s.name === 'flowchart')?.code
  if (!code) throw Error('Missing order flow')
  await page.addStyleTag({ content: 'main{width:540px!important;height:850px!important}' })
  await mountDiagram(page, project.name, code, true)
  for (const id of ['A', 'C']) {
    const node = page.locator('[data-mw-entity="node:' + id + '"]')
    await node.dblclick()
    const input = page.locator('[contenteditable=true]')
    await expect(input).toBeFocused()
    if (id === 'A') {
      await page.keyboard.press('End')
      await page.keyboard.type('    ', { delay: 60 })
      await page.keyboard.type('x  ', { delay: 60 })
    } else {
      await page.keyboard.press('Home')
      await page.keyboard.type('Pre ')
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('ArrowRight')
      await page.keyboard.type('MID')
      await page.keyboard.press('End')
      await page.keyboard.type(' end')
      await page.keyboard.press('Home')
      await page.keyboard.press('Shift+End')
      await page.keyboard.type('Replaced all')
    }
    const measure = (el: Element) => {
      const range = new Range()
      const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      const runs: DOMRect[] = []
      for (let node = text.nextNode(); node; node = text.nextNode()) {
        range.selectNodeContents(node)
        for (const rect of range.getClientRects()) if (rect.width > 0) runs.push(rect)
      }
      if (!runs.length) throw Error('Missing label text')
      const svg = document.querySelector<SVGSVGElement>('main .mw-svg-host > svg')
      const matrix = svg?.getScreenCTM()
      if (!matrix) throw Error('Missing canvas matrix')
      return {
        lines: new Set(runs.map(run => Math.round(run.y))).size,
        left: (runs[0].left - matrix.e) / matrix.a,
      }
    }
    await page.evaluate(() => window.canvas.endFrames())
    const { left, lines } = await input.evaluate(measure)
    const count = await page.evaluate(() => window.canvas.renders.length)
    await page.keyboard.press('Enter')
    await page.waitForFunction(n => window.canvas.renders.length > n, count)
    const rendered = node.locator('p, .html-label, text').first()
    const actual = await rendered.evaluate(measure)
    expect(lines, id).toBe(actual.lines)
    if (id === 'A') expect(Math.abs(left - actual.left)).toBeLessThanOrEqual(1)
    if (id === 'A') expect(await settledCode(page)).toBe(code.replace('Customer order', 'Customer order    x'))
  }
})

for (const [kind, code, title, op] of [
  ['class relation', 'classDiagram\n Animal --> Duck : feeds\n Animal --> Fish', 'feeds',
    { type: 'cl.setRelationLabel', relId: 'rel:Animal->Duck#0', label: 'feeds plus several more words' }],
  ['state transition', 'stateDiagram-v2\n Still --> Moving : start\n Moving --> Crash', 'start',
    { type: 'st.setTransitionLabel', transId: 'trans:Still->Moving#0', label: 'start plus several more words' }],
  ['class', 'classDiagram\n Animal <|-- Duck\n Animal <|-- Fish\n class Duck{\n +String beakColor\n }', 'Duck',
    { type: 'cl.renameClass', id: 'Duck', name: 'Duck plus several more words' }],
  ['entity', 'erDiagram\n CUSTOMER ||--o{ ORDER : places', 'CUSTOMER',
    { type: 'er.renameEntity', id: 'CUSTOMER', name: 'CUSTOMER plus several more words' }],
  ['participant', 'sequenceDiagram\n participant Alice\n participant B as Bob\n Alice->>B: Hello', 'Bob',
    { type: 'seq.renameParticipant', id: 'B', name: 'Bob plus several more words' }],
  ['subgraph', 'flowchart LR\n subgraph client [Client]\n UI[Web app]\n end\n UI --> GW[Gateway]', 'Client',
    { type: 'renameSubgraph', id: 'client', title: 'Client plus several more words' }],
  ['edge', 'flowchart TD\n A -->|yes| B\n A --> C', 'yes',
    { type: 'setEdgeLabel', edgeId: 'edge:A->B#0', label: 'yes plus several more words' }],
] as const) {
  test('live label layout: ' + kind, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    const { x, y } = await point(page, title)
    await page.mouse.dblclick(x, y)
    const input = page.locator('[contenteditable=true]')
    await expect(input).toBeFocused()
    await page.keyboard.press('End')
    await page.evaluate(() => window.canvas.startLayouts())
    await page.keyboard.insertText(' plus several more words')
    const frames = await page.evaluate(() => window.canvas.endLayouts())
    const live = frames.at(-1)
    if (!live) throw Error('No live frames')
    await expect(input).toBeFocused()
    const alignment = await input.evaluate(el => {
      if (!el.classList.contains('mw-inplace-editor')) return null
      const target = document.querySelector<HTMLElement>('main .mw-svg-host [style*="visibility: hidden"]')
      if (!target) throw Error('Overlay did not hide its target')
      const box = target.getBoundingClientRect()
      const range = new Range()
      range.selectNodeContents(el)
      const runs = [...range.getClientRects()].filter(r => r.width > 0)
      return {
        offset: Math.max(...runs.map(r => Math.abs(r.x + r.width / 2 - (box.x + box.width / 2)))),
        overhang: Math.max(...runs.map(r => Math.max(box.left - r.left, r.right - box.right))),
      }
    })
    if (alignment) {
      expect(alignment.offset, kind).toBeLessThanOrEqual(1)
      expect(alignment.overhang, kind).toBeLessThanOrEqual(1)
    }
    await page.keyboard.press('Enter')
    await checkEdit(page, op)
    const final = await page.evaluate(() => window.canvas.labelLayout())
    const same = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < Math.max(0.25, final.glyphs[i] + 0.01))
    expect(same(live.shapes, final.shapes), kind + ' did not grow before commit').toBe(true)
    if (kind === 'participant') expect(live.text?.split('Bobplusseveralmorewords').length).toBe(3)
    let arrived = false
    for (const frame of frames) {
      expect(frame.scale).toBe(frames[0].scale)
      if (same(frame.shapes, final.shapes)) arrived = true
      else expect(!arrived && same(frame.shapes, frames[0].shapes)).toBe(true)
    }
    if (kind === 'class' || kind === 'entity') {
      await page.evaluate(() => window.canvas.settlePresses())
      const target = await point(page, title)
      await page.mouse.dblclick(target.x, target.y)
      await expect(input).toHaveText(title + ' plus several more words')
    }
  })
}

for (const exit of ['Enter', 'blur']) {
  test('clearing a required label keeps the draft until Escape after ' + exit, async ({ page }, { project }) => {
    const code = 'flowchart TD\n A[Initial] --> B'
    await page.clock.install()
    await mountDiagram(page, project.name, code)
    const node = page.locator('[data-mw-entity="node:A"]')
    for (const intermediate of [false, true]) {
      await node.dblclick()
      if (intermediate) {
        await page.keyboard.insertText('Longer intermediate draft')
        await page.clock.fastForward(500)
      }
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.press('Backspace')
      if (exit === 'Enter') await page.keyboard.press('Enter')
      else await page.mouse.click(1, 1)
      await page.clock.fastForward(300)
      const draft = page.locator('[contenteditable=true]')
      await expect(draft).toHaveText('')
      await expect(page.locator('[role=status]')).toHaveText(EMPTY_LABEL)
      await draft.press('Escape')
      await expect(draft).toHaveCount(0)
      expect(await settledCode(page)).toBe(code)
      expect(await page.evaluate(() => window.canvas.editor.canUndo)).toBe(false)
      await expect(node).toHaveText('Initial')
      expect(await page.evaluate(() => window.canvas.renders.every(r => r.ok))).toBe(true)
    }
  })
}


test('Escape cancels a connection while navigating before release can write it', async ({ page }, { project }) => {
  const code = 'flowchart LR\n A[Start] --> B[Middle] --> C[End]'
  await mountDiagram(page, project.name, code, true)
  await page.getByRole('button', { name: 'Pan & zoom' }).click()
  const from = await point(page, 'Start')
  const to = await point(page, 'End')
  await page.keyboard.down('Alt')
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 4 })
  await page.keyboard.up('Alt')
  await expect(page.locator('.mw-connect-source')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page.locator('.mw-connect-source')).toHaveCount(0)
  await page.mouse.up()
  expect(await settledCode(page)).toBe(code)
})

test('scrolling over an idle diagram moves the document, not the diagram', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, refitCode, true)
  const before = await camera(page)
  await page.evaluate(() => { document.body.style.height = '2100px' })
  await page.mouse.move(200, 190)
  await page.mouse.wheel(0, 90)
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0)
  expect(await camera(page)).toBe(before)
})

test('navigation takes scroll only while exploring the diagram', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, 'flowchart LR\n A[Start] --> B[Review] --> C[Done]', true)
  const svg = page.locator('main .mw-svg-host > svg')
  const before = await camera(page)
  await page.evaluate(() => { document.body.style.height = '2100px' })
  await page.getByRole('button', { name: 'Pan & zoom' }).click()
  const start = await page.evaluate(() => scrollY)
  const origin = () => svg.evaluate(el => {
    const transform = new DOMMatrix(getComputedStyle(el).transform)
    return { x: transform.e, y: transform.f }
  })
  const { x, y } = await origin()
  await page.mouse.move(200, 190)
  const wheel = await page.evaluateHandle(() => ({ prevented: new Promise<boolean>(resolve => {
    document.addEventListener('wheel', e => resolve(e.defaultPrevented), { once: true })
  }) }))
  await page.mouse.wheel(63, 45)
  expect(await wheel.evaluate(event => event.prevented)).toBe(true)
  await wheel.dispose()
  await expect.poll(origin).toEqual({ x: expect.closeTo(x - 63, 1), y: expect.closeTo(y - 45, 1) })
  expect(await page.evaluate(() => scrollY)).toBe(start)
  await page.keyboard.press('+')
  const overview = page.getByRole('button', { name: 'Diagram overview' })
  const zoomed = await origin()
  await overview.click({ position: { x: 10, y: 10 } })
  const jumped = await origin()
  expect(jumped.x).toBeGreaterThan(zoomed.x)
  expect(jumped.y).toBeGreaterThan(zoomed.y)
  await page.getByRole('button', { name: 'Fit diagram' }).click()
  expect(await svg.evaluate(el => el.style.transform)).toBe(before)
  await page.keyboard.press('ArrowLeft')
  const moved = await camera(page)
  expect(moved).not.toBe(before)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Pan & zoom' })).toBeVisible()
  expect(await camera(page)).toBe(moved)
  expect(await page.evaluate(() => scrollY)).toBe(start)
  await page.mouse.wheel(0, 91)
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(start)
})

test('navigation releases scroll when the reader leaves the diagram', async ({ page }, { project }) => {
  await resizeCanvas(page, 600, 400)
  await mountDiagram(page, project.name, refitCode, true)
  await page.evaluate(() => {
    document.body.style.height = '2100px'
    document.body.append(document.createElement('input'))
  })
  const enter = page.getByTitle('Pan & zoom')
  await enter.click()
  await page.mouse.click(800, 200)
  await enter.click()
  await page.locator('input').focus()
  await enter.click()
  await page.keyboard.press('+')
  await page.getByRole('button', { name: 'Diagram overview' }).focus()
  await page.mouse.move(800, 200)
  await page.mouse.wheel(0, 60)
  await expect(enter).toBeVisible()
  await expect(page.locator('main')).toBeFocused()
})

test('keyboard Fit waits for the new drawing during navigation', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, 'flowchart LR\n A[Start] --> B[End]', true)
  await page.getByTitle('Pan & zoom').click()
  await page.keyboard.press('+')
  const before = await camera(page)
  await page.evaluate(() => {
    const { editor, view } = window.canvas
    window.canvas.pauseRendering()
    editor.setCode(editor.code.replace('End', 'Much longer label than the original'), 'external')
    void view.render()
  })
  await page.keyboard.press('0')
  await page.keyboard.press('+')
  await page.keyboard.press('ArrowLeft')
  expect(await camera(page)).toBe(before)
  await page.evaluate(() => window.canvas.releaseRender())
  await settledCode(page)
  const result = await camera(page)
  await page.getByTitle('Fit diagram').click()
  const fitted = await camera(page)
  expect(fitted).not.toBe(before)
  await page.getByTitle('Zoom in').click()
  await page.keyboard.press('ArrowLeft')
  expect(await camera(page)).toBe(result)
  expect(result).not.toBe(fitted)
})

test('navigation lets a clipped toolbar scroll without panning the diagram', async ({ page }, { project }) => {
  await resizeCanvas(page, 400, 344)
  await mountDiagram(page, project.name, orderFlow, true)
  await page.getByTitle('Pan & zoom').click()
  await page.locator('[data-mw-entity="node:C"]').click()
  await page.getByTitle('Colors', { exact: true }).click()
  await resizeCanvas(page, 400, 145)
  const panel = page.locator('.mw-popover-panel')
  await expect.poll(() => panel.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true)
  const view = await camera(page)
  await panel.hover()
  await page.mouse.wheel(0, 60)
  await expect.poll(() => panel.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
  expect(await camera(page)).toBe(view)
})

test('the overview follows redraws and resizes and hands keyboard focus back on Fit', async ({ page }, { project }) => {
  await resizeCanvas(page, 480, 400)
  await mountDiagram(page, project.name, refitCode, true)
  await page.getByTitle('Pan & zoom').click()
  await page.keyboard.press('+')
  const overview = page.getByRole('button', { name: 'Diagram overview' })
  await expect(overview.locator('span').first()).toBeVisible()
  const code = refitCode.replace('Pack it', 'Ship it')
  await page.evaluate(value => window.canvas.editor.setCode(value, 'code'), code)
  await drawnAfter(page, code)
  await expect(overview.locator('span').first()).toBeVisible()
  const markerWidth = () => overview.locator('i').evaluate(el => parseFloat(el.style.width))
  const wide = await markerWidth()
  await resizeCanvas(page, 360, 400)
  await expect.poll(markerWidth).toBeCloseTo(wide * .75)
  await overview.focus()
  await page.keyboard.press('0')
  await expect(overview).toBeHidden()
  await expect(page.locator('main')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByTitle('Pan & zoom')).toBeVisible()
})

test.describe('touch navigation', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 760 } })
  test('tapping a label or overview keeps editing; Escape cancels only the edit', async ({ page }, { project }) => {
    await resizeCanvas(page, 360, 300)
    await mountDiagram(page, project.name, refitCode, true)
    await page.touchscreen.tap(180, 150)
    const dialog = page.getByRole('dialog')
    await dialog.getByTitle('Fit diagram').tap()
    const label = await point(page, 'Pack it')
    await page.mouse.dblclick(label.x, label.y)
    const input = dialog.locator('[contenteditable=true]')
    await input.tap()
    await expect(input).toBeFocused()
    await dialog.getByTitle('Zoom in').tap()
    await dialog.getByRole('button', { name: 'Diagram overview' }).tap()
    await expect(input).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(input).toHaveCount(0)
    await expect(dialog).toBeVisible()
    await dialog.getByTitle('Done').tap()
    await expect(page.locator('.mw-popover')).toBeHidden()
    expect(await settledCode(page)).toBe(refitCode)
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([])
  })

  test('native dialog close restores the phone preview and focus in landscape', async ({ page }, { project }) => {
    await resizeCanvas(page, 360, 300)
    await mountDiagram(page, project.name, refitCode, true)
    await page.touchscreen.tap(180, 150)
    const dialog = page.getByRole('dialog')
    await dialog.evaluate(el => { if (el instanceof HTMLDialogElement) el.close() })
    await expect(page.getByTitle('Pan & zoom')).toBeFocused()
    await expect(page.locator('main > .mw-svg-host > svg')).toBeVisible()
    await page.setViewportSize({ width: 760, height: 390 })
    await page.touchscreen.tap(180, 150)
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTitle('Pan & zoom')).toBeFocused()
  })

  test('two Done requests while a write is pending leave the phone preview closed', async ({ page }, { project }) => {
    await resizeCanvas(page, 360, 300)
    const code = 'flowchart TD\n A[Start] --> B[End]'
    await mountDiagram(page, project.name, code, true)
    await page.touchscreen.tap(180, 150)
    await page.evaluate(() => window.canvas.holdLiveWrites())
    await submittedEdit(page, 'label', true)
    const done = page.getByTitle('Done')
    await done.tap()
    await done.tap()
    await page.evaluate(() => window.canvas.resumeValidation())
    expect(await settledCode(page)).toBe(code.replace('Start', 'Renamed'))
    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(page.getByTitle('Pan & zoom')).toBeFocused()
  })

  test('Done fits the phone preview to the checked drawing, not the previous label', async ({ page }, { project }) => {
    await resizeCanvas(page, 340, 240)
    const code = 'flowchart LR\n A[fa:fa-car Car] --> B[Bike]'
    await mountDiagram(page, project.name, code, true)
    await page.touchscreen.tap(180, 150)
    const dialog = page.getByRole('dialog')
    await dialog.getByTitle('Fit diagram').tap()
    await dialog.locator('[data-mw-entity="node:A"]').dblclick()
    const input = dialog.locator('[contenteditable=true]')
    await expect(input).toBeFocused()
    await page.keyboard.press('ControlOrMeta+a')
    const label = 'Car and motorcycle delivery service'
    await page.keyboard.insertText(label)
    await page.evaluate(() => window.canvas.settleLayout())
    await page.evaluate(() => window.canvas.pauseRendering())
    await dialog.getByTitle('Done').tap()
    await page.waitForFunction(() => window.canvas.renderHeld())
    await page.evaluate(() => window.canvas.releaseRender(true))
    await page.waitForFunction(() => window.canvas.editor.code.includes('motorcycle') && window.canvas.renderHeld())
    await expect(dialog).toBeVisible()
    await page.evaluate(() => window.canvas.releaseRender())
    await expect(dialog).toBeHidden()
    expect(await settledCode(page)).toBe(code.replace('fa:fa-car Car', label))
    const preview = await camera(page)
    await page.evaluate(() => window.canvas.view.fitView())
    expect(await camera(page)).toBe(preview)
  })

  test('Done keeps a refused label open and Escape cancels a pending exit', async ({ page }, { project }) => {
    await resizeCanvas(page, 360, 300)
    const code = 'flowchart LR\n A[Start] --> B[End]'
    await mountDiagram(page, project.name, code, true)
    await page.touchscreen.tap(180, 150)
    const dialog = page.getByRole('dialog')
    await page.evaluate(() => window.canvas.holdLiveWrites())
    await dialog.locator('[data-mw-entity="node:A"]').dblclick()
    const input = dialog.locator('[contenteditable=true]')
    await expect(input).toBeFocused()
    const cancelled = await dialog.evaluate(el => !el.dispatchEvent(new Event('cancel', { cancelable: true })))
    expect(cancelled).toBe(true)
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.press('Backspace')
    await dialog.getByTitle('Done').tap()
    await expect(dialog.getByRole('status')).toHaveText(EMPTY_LABEL)
    await expect(input).toBeFocused()
    await page.keyboard.insertText('Shipping')
    await page.evaluate(() => window.canvas.holdValidation())
    await dialog.getByTitle('Done').tap()
    await page.waitForFunction(() => window.canvas.checkedSources.some(code => code.includes('Shipping')))
    await page.keyboard.press('Escape')
    await page.evaluate(() => window.canvas.resumeValidation())
    expect(await settledCode(page)).toBe(code)
    await expect(input).toHaveCount(0)
    await expect(dialog).toBeVisible()
  })

  test('Done checks a queued label before returning to the phone preview', async ({ page }, { project }) => {
    await resizeCanvas(page, 360, 300)
    const code = 'flowchart LR\n A[Start] --> B[End]'
    await mountDiagram(page, project.name, code, true)
    await page.touchscreen.tap(180, 150)
    const dialog = page.getByRole('dialog')
    await page.evaluate(() => window.canvas.holdLiveWrites())
    await submittedEdit(page, 'label', true)
    await page.keyboard.press('Enter')
    const queued = dialog.locator('textarea[aria-label="Edit label"]')
    await expect(queued).toBeFocused()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.press('Backspace')
    await expect(queued).toHaveValue('')
    await dialog.getByTitle('Done').tap()
    await page.evaluate(() => window.canvas.resumeValidation())
    expect(await settledCode(page)).toBe(code.replace('Start', 'Renamed'))
    await expect(dialog.getByRole('status')).toHaveText(EMPTY_LABEL)
    await expect(dialog.locator('[contenteditable=true]')).toBeFocused()
    await page.keyboard.insertText('Finished')
    await dialog.getByTitle('Done').tap()
    await expect(dialog).toBeHidden()
    expect(await settledCode(page)).toBe(code.replace('Start', 'Finished'))
  })

  test('rotating the expanded diagram refits it after the label closes', async ({ page }, { project }) => {
    await resizeCanvas(page, 360, 300)
    await mountDiagram(page, project.name, refitCode, true)
    await page.touchscreen.tap(180, 150)
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Fit diagram' }).tap()
    const label = await point(page, 'Pack it')
    await page.mouse.dblclick(label.x, label.y)
    const input = dialog.locator('[contenteditable=true]')
    await expect(input).toBeFocused()
    await page.setViewportSize({ width: 760, height: 390 })
    await expect(dialog).toHaveCSS('width', '760px')
    await page.evaluate(() => window.canvas.settleLayout())
    await expect(input).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(input).toHaveCount(0)
    await page.evaluate(() => window.canvas.settleLayout())
    await expectFitted(page)
    expect(await settledCode(page)).toBe(refitCode)
  })

  test('a phone swipe scrolls the page and a drag over a message pans without reordering it', async ({ page, browserName }, { project }) => {
    test.skip(browserName !== 'chromium', 'Continuous touch input needs Chromium CDP')
    const code = 'sequenceDiagram\n Alice->>Bob: First\n Bob->>Alice: Second\n Alice->>Bob: Third'
    await page.evaluate(() => {
      document.querySelector('main')!.style.cssText = 'width:360px; height:300px; margin:180px auto 380px;'
    })
    await mountDiagram(page, project.name, code, true)
    const client = await page.context().newCDPSession(page)
    const drag = async (x: number, y: number, dy: number) => {
      await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
      await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + dy }] })
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    }
    const scrollFinished = await page.evaluateHandle(() => ({ done: new Promise<void>(resolve => {
      document.addEventListener('scrollend', () => resolve(), { once: true })
    }) }))
    await drag(180, 380, -160)
    await scrollFinished.evaluate(scroll => scroll.done)
    await scrollFinished.dispose()
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0)
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeHidden()
    await page.touchscreen.tap(180, 250)
    await expect(dialog).toBeVisible()
    const first = await point(page, 'First')
    await drag(first.x, first.y, 140)
    expect((await point(page, 'First')).y).toBeCloseTo(first.y + 140, 0)
    await client.detach()
    await dialog.getByRole('button', { name: 'Done' }).tap()
    expect(await settledCode(page)).toBe(code)
  })

  test('the expanded diagram owns the caret while a preview is pending', async ({ page }, { project }) => {
    const code = 'flowchart TD\n X[Start] --> A((Reserve items))\n X --> B[Backorder]'
    await page.evaluate(() => {
      document.querySelector('main')!.style.cssText = 'width:360px; height:280px; margin-top:160px;'
    })
    await mountDiagram(page, project.name, code, true)
    await page.touchscreen.tap(180, 240)
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await page.evaluate(() => window.canvas.holdLiveWrites())
    const label = await point(page, 'Reserve items')
    await page.mouse.dblclick(label.x, label.y)
    await expect(dialog.locator('[contenteditable=true]').first()).toBeFocused()
    await page.keyboard.press('End')
    await page.evaluate(() => window.canvas.pauseRendering())
    await page.keyboard.press('W')
    await page.keyboard.press('i')
    await page.evaluate(() => window.canvas.releaseRender(true))
    await page.waitForFunction(() => window.canvas.renderHeld())
    await expect(dialog.locator('[data-mw-held-caret]')).toBeVisible()
    await expectHeldCaretAtEnd(page)
    await page.evaluate(() => window.canvas.releaseRender())
    await page.evaluate(() => window.canvas.settleLayout())
    await page.keyboard.press('Enter')
    expect(await settledCode(page)).toBe(code.replace('items', 'itemsWi'))
    await dialog.getByRole('button', { name: 'Done' }).tap()
    await expect(dialog).toBeHidden()
  })

  test('a tap anywhere expands the diagram and Done returns to the same block', async ({ page, browserName }, { project }) => {
    await page.evaluate(() => {
      document.querySelector('main')!.style.cssText = 'width: 360px; height: 300px; margin: 200px auto 1200px;'
      window.scrollTo(0, 100)
    })
    const code = 'flowchart LR\n A[Draft] --> B[Review] --> C[Publish]'
    await mountDiagram(page, project.name, code, true)
    const before = await page.evaluate(() => scrollY)
    const drawing = page.locator('main .mw-svg-host > svg')
    await expect(drawing).toHaveCSS('touch-action', 'auto')
    await page.touchscreen.tap(180, 240)
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    if (browserName === 'chromium') {
      const client = await page.context().newCDPSession(page)
      const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...touchPoints: { x: number; y: number }[]) =>
        client.send('Input.dispatchTouchEvent', { type, touchPoints })
      const rect = () => drawing.evaluate(el => {
        const { left, top, width, height } = el.getBoundingClientRect()
        return { left, top, width, height }
      })
      const initial = await rect()
      await touch('touchStart', { x: 130, y: 360 }, { x: 250, y: 360 })
      await touch('touchMove', { x: 100, y: 390 }, { x: 280, y: 390 })
      await touch('touchEnd')
      const zoomed = await rect()
      expect(zoomed.width / initial.width).toBeCloseTo(1.5)
      expect((390 - zoomed.top) / zoomed.height).toBeCloseTo((360 - initial.top) / initial.height)
      await touch('touchStart', { x: 240, y: 370 })
      await touch('touchMove', { x: 165, y: 405 })
      await touch('touchEnd')
      expect((await rect()).left).toBeCloseTo(zoomed.left - 75)
      await client.detach()
    }
    await dialog.getByRole('button', { name: 'Zoom in' }).tap()
    await dialog.getByRole('button', { name: 'Done' }).tap()
    await expect(dialog).toBeHidden()
    expect(await page.evaluate(() => scrollY)).toBe(before)
    expect(await page.evaluate(() => window.canvas.editor.code)).toBe(code)
    await expect(drawing).toBeVisible()
  })
})

for (const gesture of ['wheel', 'buttons', 'pan']) {
  test('editing follows camera changes: ' + gesture, async ({ page }, { project }) => {
    const code = 'flowchart TD\n A[Customer order] --> B[Done]'
    await mountDiagram(page, project.name, code, true)
    await page.locator('[data-mw-entity="node:A"]').dblclick()
    const input = page.locator('[contenteditable=true]')
    await expect(input).toBeFocused()
    const initial = await page.evaluate(() => window.canvas.frame())
    await page.evaluate(() => window.canvas.startFrames())
    if (gesture === 'pan') {
      await page.mouse.move(35, 780)
      await page.mouse.down()
      await page.mouse.move(155, 680, { steps: 8 })
      await page.mouse.up()
    } else if (gesture === 'buttons') {
      await page.getByTitle('Zoom in', { exact: true }).click()
    } else {
      await page.mouse.move(340, 370)
      await page.keyboard.down('Control')
      await page.mouse.wheel(0, -120)
      await page.keyboard.up('Control')
    }
    const frames = await page.evaluate(() => window.canvas.endFrames())
    expect(frames.length).toBeGreaterThan(0)
    for (const frame of frames) {
      expect(frame).toMatchObject({ focused: true, centered: true, contained: true })
    }
    const final = await page.evaluate(() => window.canvas.frame())
    if (gesture === 'pan') {
      expect(final.geometry[0] - initial.geometry[0]).toBeCloseTo(120, 0)
      expect(final.geometry[1] - initial.geometry[1]).toBeCloseTo(-100, 0)
    } else expect(final.geometry[2]).toBeGreaterThan(initial.geometry[2])
    await page.getByTitle('Fit diagram').click()
    await expect(input).toBeFocused()
    expect(await page.evaluate(() => window.canvas.frame().transform)).toBe(initial.transform)
    await page.keyboard.insertText('Paid')
    await page.keyboard.press('Enter')
    await checkEdit(page, { type: 'renameNode', id: 'A', label: 'Paid' })
  })
}

test('growing a label pans the edited node into view without refitting on Enter', async ({ page }, { project }) => {
  const code = 'flowchart TD\n B[Start] --> A[Ship]'
  await page.addStyleTag({ content: 'main{width:430px!important;height:440px!important}' })
  await mountDiagram(page, project.name, code, true)
  const node = page.locator('[data-mw-entity="node:A"]')
  await node.dblclick()
  const initial = await page.evaluate(() => window.canvas.labelLayout().scale)
  const label = 'Ship the order to a different city after receiving a response from the customer'
  await page.evaluate(() => window.canvas.startLayouts())
  await page.keyboard.insertText(label)
  const frames = await page.evaluate(() => window.canvas.endLayouts())
  for (const frame of frames) expect(frame.scale).toBe(initial)
  const preview = await node.locator('rect').first().evaluate(el => el.getBoundingClientRect().toJSON())
  await page.keyboard.press('Enter')
  await checkEdit(page, { type: 'renameNode', id: 'A', label })
  expect(await page.evaluate(() => window.canvas.labelLayout().scale)).toBe(initial)
  const committed = await node.locator('rect').first().evaluate(el => el.getBoundingClientRect().toJSON())
  const host = await page.locator('main').evaluate(el => el.getBoundingClientRect().toJSON())
  expect(committed.x).toBeCloseTo(preview.x, 0)
  expect(committed.y).toBeCloseTo(preview.y, 0)
  expect(committed.bottom).toBeLessThanOrEqual(host.bottom + 1)
  expect(committed.top).toBeGreaterThanOrEqual(host.top - 1)
})

test('class title weight follows the rendered title throughout typing', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, 'classDiagram\n class BankAccount {\n +String owner\n }', true)
  const target = page.locator('[data-mw-entity="class:BankAccount"] :is(tspan, p, .html-label)').filter({ hasText: 'BankAccount' })
  const weight = await target.first().evaluate(el => getComputedStyle(el).fontWeight)
  const { x, y } = await point(page, 'BankAccount')
  await page.mouse.dblclick(x, y)
  const input = page.locator('[contenteditable=true]')
  await expect(input).toHaveCSS('font-weight', weight)
  await page.keyboard.press('End')
  await page.keyboard.type('s')
  await page.evaluate(() => window.canvas.endFrames())
  await expect(input).toHaveCSS('font-weight', weight)
})

for (const kind of ['inline', 'block']) {
  test('delete one ' + kind + ' state note and undo without refocusing', async ({ page }, { project }) => {
    const base = 'stateDiagram-v2\n[*] --> Idle\nIdle --> Busy'
    const inline = '\nnote right of Idle: waiting'
    const block = '\nnote left of Busy\n  working\n  on task\nend note'
    const code = base + inline + block
    await mountDiagram(page, project.name, code, true)
    const label = kind === 'inline' ? 'waiting' : 'working'
    const target = page.locator('.mw-svg-host :is(.statediagram-note, .pele-note)').filter({ hasText: label })
    const { x, y } = await target.evaluate((el, text) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const start = node.textContent?.indexOf(text) ?? -1
        if (start < 0) continue
        const range = new Range()
        range.setStart(node, start)
        range.setEnd(node, start + text.length)
        const box = range.getBoundingClientRect()
        if (box.width) return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
      }
      throw Error('Missing note text')
    }, label)
    await page.mouse.click(x, y)
    const id = kind === 'inline' ? 'note:Idle:right:0' : 'note:Busy:left:0'
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([id])
    if (kind === 'inline') {
      const remove = page.getByTitle('Delete', { exact: true })
      expect(await remove.count()).toBe(1)
      await remove.click()
    } else await page.keyboard.press('Delete')
    const expected = base + (kind === 'inline' ? block : inline)
    expect(await settledCode(page)).toBe(expected)
    await checkEdit(page, { type: 'st.deleteNote', noteId: id })
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([])
    await expect(target).toHaveCount(0)
    await page.keyboard.press('ControlOrMeta+z')
    expect(await settledCode(page)).toBe(code)
    await expect(target).toHaveClass(/mw-selected/)
    await expect(page.getByTitle('Delete', { exact: true })).toBeEnabled()
  })
}

test('a state note edits only the chosen owner', async ({ page }, { project }) => {
  const code = 'stateDiagram-v2\n [*] --> Idle\n Idle --> Busy\n note right of Idle : waits here\n note left of Busy : waits here'
  await mountDiagram(page, project.name, code, true)
  const labels = page.locator('.mw-svg-host :is(.statediagram-note, .pele-note)').filter({ hasText: 'waits here' })
  await expect(labels).toHaveCount(2)
  const busy = labels.evaluateAll(els => els.findIndex(el =>
    el.getAttribute('data-ast') === 'note:2' || (el.getAttribute('data-id') || el.id).includes('Busy----note')))
  const target = await busy
  expect(target).toBeGreaterThanOrEqual(0)
  await labels.nth(target).dblclick()
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['note:Busy:left:0'])
  const input = page.locator('[contenteditable=true]')
  await expect(input).toHaveText('waits here')
  await page.keyboard.insertText('working hard')
  await page.keyboard.press('Enter')
  await checkEdit(page, { type: 'st.setNoteText', noteId: 'note:Busy:left:0', text: 'working hard' })
  expect(await settledCode(page)).toBe(code.replace('Busy : waits here', 'Busy : working hard'))
})

test('journey captions open at the visible label and leave scores and participants alone', async ({ page }, { project }) => {
  const code = cases.find(sample => sample.name === 'journey')?.code
  if (!code) throw Error('Missing journey')
  await mountDiagram(page, project.name, code, true)
  for (const name of ['Go to work', 'Make tea', 'Go upstairs', 'Do work', 'Go home', 'Go downstairs', 'Sit down']) {
    const { x, y } = await point(page, name)
    await page.mouse.dblclick(x, y)
    const input = page.locator('[contenteditable=true]')
    await expect(input).toBeFocused()
    expect(await input.innerText()).toBe(name)
    const rect = await input.boundingBox()
    if (!rect) throw Error('No caption editor')
    expect(Math.abs(rect.x + rect.width / 2 - x)).toBeLessThan(2)
    await page.keyboard.press('Escape')
  }
  const tea = await point(page, 'Make tea')
  await page.mouse.dblclick(tea.x, tea.y)
  await page.keyboard.insertText('Brew tea')
  await page.keyboard.press('Enter')
  await checkEdit(page, { type: 'li.setLabel', itemId: 'item:3', label: 'Brew tea' })
  expect(await settledCode(page)).toBe(code.replace('Make tea', 'Brew tea'))
})

for (const [label, target] of [['places', 'ORDER'], ['uses', 'DELIVERY-ADDRESS']]) {
  test('double-click the ER relation label ' + label, async ({ page }, { project }) => {
    const code = 'erDiagram\n CUSTOMER ||--o{ ORDER : places\n ORDER ||--|{ LINE-ITEM : contains\n CUSTOMER }|..|{ DELIVERY-ADDRESS : uses'
    await mountDiagram(page, project.name, code, true)
    const { x, y } = await point(page, label)
    await page.mouse.dblclick(x, y)
    const input = page.locator('[contenteditable=true]')
    await expect(input).toBeFocused()
    expect(await input.innerText()).toBe(label)
    await page.keyboard.insertText('new label')
    await page.keyboard.press('Enter')
    await checkEdit(page, { type: 'er.setRelationLabel', relId: 'erel:CUSTOMER->' + target + '#0', label: 'new label' })
    expect(await page.evaluate(() => window.canvas.editor.result.er?.entities.length)).toBe(4)
  })
}

for (const [cell, displayed, value, expected] of [
  ['type', 'string', 'int', 'int email PK "Full name"'],
  ['name', 'email', 'address', 'string address PK "Full name"'],
  ['key', 'PK', '', 'string email "Full name"'],
  ['key', 'PK', 'UK', 'string email UK "Full name"'],
  ['key', 'PK', 'FK', 'string email FK "Full name"'],
  ['key', 'PK', 'PK, FK', 'string email PK, FK "Full name"'],
  ['comment', 'Full name', 'Work email', 'string email PK "Work email"'],
] as const) {
  test('edit only the ER attribute ' + cell + ' to ' + JSON.stringify(value), async ({ page }, { project }) => {
    const code = 'erDiagram\n CUSTOMER {\n string email PK "Full name"\n }'
    await mountDiagram(page, project.name, code, true)
    const { x, y } = await point(page, displayed)
    await page.mouse.dblclick(x, y)
    const input = page.locator('[contenteditable=true]')
    expect(await input.innerText()).toBe(displayed)
    if (cell === 'name') {
      const key = await point(page, 'PK')
      const box = await input.boundingBox()
      if (!box) throw Error('Missing name editor')
      expect(box.x + box.width).toBeLessThan(key.x)
    }
    await page.keyboard.press('ControlOrMeta+a')
    if (value) await page.keyboard.insertText(value)
    else await page.keyboard.press('Backspace')
    await page.keyboard.press('Enter')
    expect(await settledCode(page)).toBe(code.replace('string email PK "Full name"', expected))
    await checkEdit(page, { type: 'er.setAttributeCell', id: 'CUSTOMER', attrLine: 2, cell, value })
    if (value) {
      await page.evaluate(() => window.canvas.settlePresses())
      const p = await point(page, cell === 'key' ? value.split(',')[0] : value)
      await page.mouse.dblclick(p.x, p.y)
      expect(await input.innerText()).toBe(value)
    }
  })
}

test('a multiword ER name cannot create more attributes', async ({ page }, { project }) => {
  const code = 'erDiagram\n CUSTOMER {\n string email PK\n }'
  await mountDiagram(page, project.name, code, true)
  const { x, y } = await point(page, 'email')
  await page.mouse.dblclick(x, y)
  await page.keyboard.press('End')
  await page.keyboard.insertText(' with spaces')
  await page.keyboard.press('Enter')
  expect(await settledChanges(page)).toEqual([])
  await expect(page.getByRole('status')).toContainText('Cannot')
  await expect(page.locator('[contenteditable=true]')).toHaveText('email with spaces')
  await page.keyboard.press('Escape')
  await expect(page.locator('main .mw-svg-host')).not.toContainText('with spaces')
})

for (const [text, display] of [
  ['+dive(int depth) bool', '+dive(int depth) : bool'],
  ['#m(List~int~ x) List~int~$', '#m(List<int> x) : List<int>'],
]) {
  test('method syntax stays a method: ' + text, async ({ page }, { project }) => {
    const code = 'classDiagram\n class Duck {\n +swim(int depth) bool\n +String name\n }'
    await mountDiagram(page, project.name, code, true)
    const p = await point(page, '+swim')
    await page.mouse.dblclick(p.x, p.y)
    await page.keyboard.insertText(text)
    await page.keyboard.press('Enter')
    expect(await settledCode(page)).toBe(code.replace('+swim(int depth) bool', text))
    await checkEdit(page, { type: 'cl.setMemberText', id: 'Duck', memberLine: 2, text })
    const row = page.locator('[data-mw-member-line="2"]')
    await expect(row).toHaveText(display)
    await page.evaluate(() => window.canvas.settlePresses())
    const q = await point(page, display)
    await page.mouse.dblclick(q.x, q.y)
    expect(await page.locator('[contenteditable=true]').textContent()).toBe(display)
  })
}

test('edit a method as drawn without copying its return colon into source', async ({ page }, { project }) => {
  const code = 'classDiagram\n class BankAccount {\n +deposit(amount) bool\n }'
  await mountDiagram(page, project.name, code, true)
  const { x, y } = await point(page, '+deposit')
  await page.mouse.dblclick(x, y)
  const input = page.locator('[contenteditable=true]')
  expect(await input.innerText()).toBe('+deposit(amount) : bool')
  await page.keyboard.press('End')
  await page.keyboard.insertText(' with spaces')
  await page.evaluate(() => window.canvas.endFrames())
  const box = await page.locator('[data-mw-entity="class:BankAccount"] :is(rect, .outer-path, .label-container)').first().boundingBox()
  const text = await input.evaluate(el => {
    const r = new Range()
    r.selectNodeContents(el)
    return r.getBoundingClientRect().toJSON()
  })
  if (!box) throw Error('Missing class box')
  expect(text.right).toBeLessThanOrEqual(box.x + box.width + 1)
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(code.replace('bool', 'bool with spaces'))
  await checkEdit(page, { type: 'cl.setMemberText', id: 'BankAccount', memberLine: 2, text: '+deposit(amount) : bool with spaces' })
})

const handDrawn = '---\nconfig:\n  look: handDrawn\n  handDrawnSeed: 1\n---\n'

for (const { kind, code, text, id, name, renamed, deleted, below = 0.85 } of [
  { kind: 'flowchart node', code: 'flowchart LR\n  A[Start] --> B[Box]\n', text: 'Start', id: 'node:A', name: 'Begin', renamed: 'flowchart LR\n  A[Begin] --> B[Box]\n', deleted: 'flowchart LR\n  B[Box]\n' },
  { kind: 'class', code: 'classDiagram\n  class Animal {\n    +int age\n  }\n  Animal <|-- Duck\n', text: 'Duck', id: 'class:Duck', name: 'Goose', renamed: 'classDiagram\n  class Animal {\n    +int age\n  }\n  Animal <|-- Goose\n', deleted: 'classDiagram\n  class Animal {\n    +int age\n  }\n' },
  { kind: 'state', code: 'stateDiagram-v2\n  [*] --> Idle\n  Idle --> Busy : go\n', text: 'Busy', id: 'state:Busy', name: 'Done', renamed: 'stateDiagram-v2\n  [*] --> Idle\n  Idle --> Busy : go\n  Busy: Done\n', deleted: 'stateDiagram-v2\n  [*] --> Idle\n' },
  { kind: 'ER entity', code: 'erDiagram\n  CUSTOMER ||--o{ ORDER : places\n', text: 'ORDER', id: 'entity:ORDER', name: 'SALE', renamed: 'erDiagram\n  CUSTOMER ||--o{ SALE : places\n', deleted: 'erDiagram\n  CUSTOMER\n' },
  { kind: 'requirement', code: 'requirementDiagram\n  requirement dog {\n    id: 1\n    text: bark\n  }\n  element cat {\n    type: pet\n  }\n  cat - satisfies -> dog\n', text: 'dog', id: 'item:6', below: 0.06, name: 'hound', renamed: 'requirementDiagram\n  requirement "hound" {\n    id: 1\n    text: bark\n  }\n  element cat {\n    type: pet\n  }\n  cat - satisfies -> "hound"\n', deleted: 'requirementDiagram\n  element cat {\n    type: pet\n  }\n' },
]) {
  test(`in the hand-drawn look a press selects a ${kind} and Delete removes it`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, handDrawn + code, true)
    const inside = await page.locator(`main .mw-svg-host > svg [data-mw-entity="${id}"]`).first().evaluate((group, below) => {
      const shape = (group.querySelector('.label-container') ?? group.querySelector('rect, path, polygon')) as SVGGraphicsElement
      const { x, y, width, height } = shape.getBBox()
      const at = new DOMPoint(x + width * 0.1, y + height * below).matrixTransform(shape.getScreenCTM()!)
      return { x: at.x, y: at.y }
    }, below)
    await page.mouse.click(inside.x, inside.y)
    await expect.poll(() => page.evaluate(() => window.canvas.editor.selection)).toEqual([id])
    await page.keyboard.press('Escape')
    await expect.poll(() => page.evaluate(() => window.canvas.editor.selection)).toEqual([])
    const p = await textPoint(page, text)
    await page.mouse.click(p.x, p.y)
    await expect.poll(() => page.evaluate(() => window.canvas.editor.selection)).toEqual([id])
    await expect(page.locator('.mw-popover')).toBeVisible()
    await page.keyboard.press('Delete')
    expect(await settledCode(page)).toBe(handDrawn + deleted)
  })

  test(`in the hand-drawn look a double-click renames a ${kind}`, async ({ page }, { project }) => {
    expect(await renameDrawn(page, project.name, handDrawn + code, text, name, textPoint)).toEqual({ opened: text, saved: handDrawn + renamed, status: '' })
  })
}

test('a hand-drawn shape takes a press between its hatching strokes', async ({ page }, { project }) => {
  test.skip(!/^1[12]\./.test(project.name), 'Mermaid 13 needs the hand-drawn plugin, and Pele has no such look')
  await mountDiagram(page, project.name, handDrawn + 'flowchart LR\n  subgraph S\n    A{Decide}\n  end\n  A --> B{Again}\n', true)
  const missed = await page.evaluate(() => ['node:A', 'node:B'].map(id => {
    const { x, y, width, height } = document.querySelector(`main .mw-svg-host > svg [data-mw-entity="${id}"]`)!.getBoundingClientRect()
    let count = 0
    for (let across = -0.4; across <= 0.4; across += 0.02) {
      const reach = 0.4 - Math.abs(across)
      for (let down = -reach; down <= reach; down += 0.02) {
        const hit = document.elementFromPoint(x + width * (0.5 + across), y + height * (0.5 + down))
        if (hit?.closest('[data-mw-entity]')?.getAttribute('data-mw-entity') !== id) count++
      }
    }
    return count
  }))
  expect(missed).toEqual([0, 0])
})

test('selecting a hand-drawn shape lights its outline, not the hatching behind the text', async ({ page }, { project }) => {
  test.skip(!/^1[12]\./.test(project.name), 'Mermaid 13 needs the hand-drawn plugin, and Pele has no such look')
  await mountDiagram(page, project.name, handDrawn + 'flowchart LR\n  A[Start] --> B[End]\n', true)
  const p = await point(page, 'Start')
  await page.mouse.click(p.x, p.y)
  const glow = await page.locator('main .mw-svg-host > svg g.mw-selected').evaluate(node => ({
    shape: getComputedStyle(node).filter, paths: [...node.querySelectorAll('path')].map(path => getComputedStyle(path).filter.includes('drop-shadow')),
  }))
  expect(glow).toEqual({ shape: 'none', paths: [false, true] })
})

for (const [delay, look] of [[10, ''], [30, ''], [60, ''], ['paste', ''], ['CJK', ''], [30, handDrawn], ['paste', handDrawn]] as const) {
  test('painted text stays inside the node: ' + delay + (look ? ' in the hand-drawn look' : ''), async ({ page }, { project }) => {
    const flow = cases.find(sample => sample.name === 'flowchart')?.code
    if (!flow) throw Error('Missing order flow')
    const code = look + flow
    await page.addStyleTag({ content: 'main{width:540px!important;height:850px!important}' })
    await mountDiagram(page, project.name, code, true)
    await page.evaluate(() => window.canvas.holdLiveWrites())
    await page.locator('[data-mw-entity="node:A"]').dblclick()
    await page.keyboard.press('End')
    const extra = delay === 'paste' ? ' pasted chunk of considerably longer text that should wrap a couple of times'
      : delay === 'CJK' ? ' 支払いの承認を受けてから顧客の注文を発送する' : ' quick brown fox jumps'
    await page.evaluate(() => window.canvas.startFrames())
    if (typeof delay === 'number') await page.keyboard.type(extra, { delay })
    else await page.keyboard.insertText(extra)
    const frames = await page.evaluate(() => window.canvas.endFrames())
    const final = frames.at(-1)
    if (!final) throw Error('No editing frames')
    for (const frame of frames) {
      expect(frame, frame.text).toMatchObject({ focused: true, contained: true, centered: true, overlap: false })
      expect(frame.caretInShape, frame.text).toBe(true)
      expect(frame.transform).toBe(final.transform)
    }
    expect(final.text).toBe('Customer order' + extra)
    expect(final.painted).toBe(final.text)
    for (const frame of frames) expect(frame.glyphHeight).toBeCloseTo(final.glyphHeight, 0)
    if (delay === 'paste' || delay === 'CJK') {
      for (const frame of frames.filter(f => f.painted === final.text)) expect(frame.lines).toBe(final.lines)
    }
    await page.keyboard.press('Enter')
    await checkEdit(page, { type: 'renameNode', id: 'A', label: 'Customer order' + extra })
  })
}

test('a wrapped card keeps its editor and visible caret inside throughout typing', async ({ page }, { project }) => {
  const code = cases.find(row => row.name === 'kanban')?.code
  if (!code) throw Error('Missing Kanban')
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'Create renderer')
  await page.mouse.dblclick(p.x, p.y)
  await page.keyboard.press('End')
  await page.evaluate(() => window.canvas.startCaptions('item:5'))
  await page.keyboard.type(' and a few more words here', { delay: 30 })
  const frames = await page.evaluate(() => window.canvas.endCaptions())
  expect(frames.length).toBeGreaterThan(2)
  expect(frames.filter(Boolean)).toEqual([])
  await page.keyboard.press('Enter')
  await checkEdit(page, { type: 'li.setLabel', itemId: 'item:5', label: 'Create renderer so that it works in all cases and a few more words here' })
})

test('widening a label never sends its first glyph past both settled positions', async ({ page }, { project }) => {
  const code = cases.find(row => row.name === 'flowchart')?.code
  if (!code) throw Error('Missing order flow')
  const order = code.replace('A[Customer', 'Order[Customer').replace('C[Reserve', 'A[Reserve').replace('C --> E', 'A --> E')
  await mountDiagram(page, project.name, order, true)
  await page.locator('[data-mw-entity="node:A"]').dblclick()
  await page.keyboard.press('End')
  const input = page.locator('[contenteditable=true]')
  let previous = await page.evaluate(() => window.canvas.frame().firstGlyph)
  for (const key of ' and more words to wrap it') {
    await input.evaluate(el => el.addEventListener('input', () => window.canvas.startFrames(), { once: true }))
    await page.keyboard.press(key)
    const frames = await page.evaluate(() => window.canvas.endFrames())
    const next = frames.at(-1)?.firstGlyph
    if (previous === undefined || next === undefined) throw Error('Missing glyph')
    for (const { firstGlyph: x, text, caretVisible } of frames) {
      expect(caretVisible, text).toBe(true)
      if (x === undefined) throw Error('Blank label')
      expect(Math.min(Math.abs(x - previous), Math.abs(x - next)), text).toBeLessThanOrEqual(1)
    }
    previous = next
  }
})

test('wrapped runs stay inside the Reserve items box through each keystroke', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A[Reserve items] --> B[Charge payment]'
  await mountDiagram(page, project.name, code, true)
  await page.locator('[data-mw-entity="node:A"]').dblclick()
  await page.keyboard.press('End')
  await page.evaluate(() => window.canvas.startFrames())
  await page.keyboard.type(' and more words to wrap it', { delay: 60 })
  const frames = await page.evaluate(() => window.canvas.endFrames())
  expect(frames.at(-1)?.text).toBe('Reserve items and more words to wrap it')
  for (const frame of frames) {
    expect(frame, frame.text).toMatchObject({ contained: true, centered: true, caretInShape: true, overlap: false })
  }
})

test('an immediate Enter after a paste keeps the whole edited node visible', async ({ page }, { project }) => {
  const code = 'flowchart TD\n B[Start] --> A[Ship]'
  await page.addStyleTag({ content: 'main{width:580px!important;height:440px!important}' })
  await mountDiagram(page, project.name, code, true)
  const node = page.locator('[data-mw-entity="node:A"]')
  await node.dblclick()
  const scale = await page.evaluate(() => window.canvas.labelLayout().scale)
  const label = 'Ship the order to a different city after receiving a response from the customer'
  await page.evaluate(value => {
    document.execCommand('insertText', false, value)
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  }, label)
  await checkEdit(page, { type: 'renameNode', id: 'A', label })
  expect(await page.evaluate(() => window.canvas.labelLayout().scale)).toBe(scale)
  await expect(node.locator('rect').first()).toBeInViewport({ ratio: 1 })
})

test('Enter keeps a manual pan made after the last preview', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A[Customer order] --> B[Done]'
  await mountDiagram(page, project.name, code, true)
  await page.locator('[data-mw-entity="node:A"]').dblclick()
  await page.keyboard.insertText('Renamed')
  await page.evaluate(() => window.canvas.endFrames())
  await page.mouse.move(20, 800)
  await page.mouse.down()
  await page.mouse.move(500, 800, { steps: 8 })
  await page.mouse.up()
  await expect(page.locator('[contenteditable=true]')).toBeFocused()
  const camera = await page.evaluate(() => window.canvas.frame().transform)
  await page.keyboard.press('Enter')
  await checkEdit(page, { type: 'renameNode', id: 'A', label: 'Renamed' })
  expect(await page.evaluate(() => window.canvas.frame().transform)).toBe(camera)
})

for (const [shape, { open, close }] of Object.entries(SHAPE_DELIMS)) {
  test('coherent typing frames: ' + shape, async ({ page }, { project }) => {
    test.skip(shape === 'ellipse' && /^1[12]\./.test(project.name), 'Mermaid 11 and 12 cannot draw an ellipse')
    const code = 'flowchart TD\n X[Start] --> A' + open + 'Order ab' + close + '\n A --> D[Done]'
    await mountDiagram(page, project.name, code, true)
    await page.evaluate(() => window.canvas.holdLiveWrites())
    const p = await point(page, 'Order ab')
    await page.mouse.dblclick(p.x, p.y)
    await page.keyboard.press('End')
    for (const [key, text] of [['W', 'Order abW'], ['Backspace', 'Order ab']]) {
      const previous = await page.evaluate(() => {
        window.canvas.pauseRendering()
        window.canvas.startLayouts()
        return window.canvas.labelLayout()
      })
      await page.keyboard.press(key)
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
        window.canvas.releaseRender()
        resolve()
      }))))
      const frames = await page.evaluate(() => window.canvas.endLayouts())
      const settled = frames.at(-1)
      if (!previous.paint || !settled?.paint) throw Error('No painted node')
      expect(settled.paint.value).toBe(text)
      const closeTo = (a: number[], b: number[], glyph = (i: number) => settled.glyphs[i]) =>
        a.length === b.length && a.every((n, i) => Math.abs(n - b[i]) <= Math.max(0.5, glyph(i)))
      const pixel = await page.evaluate(() => 1 / devicePixelRatio)
      let arrived = false
      for (const frame of frames) {
        if (!frame.paint) throw Error('Label disappeared')
        expect(frame.camera).toBe(previous.camera)
        expect(frame.paint.caret).toBe(true)
        const next = frame.paint.value === text
        const ink = next ? settled.paint.ink : previous.paint.ink
        expect(closeTo(frame.paint.ink, ink, i => i % 2 ? pixel : 0), JSON.stringify([shape, key, frame.paint, ink])).toBe(true)
        if (next && closeTo(frame.shapes, settled.shapes)) arrived = true
        else {
          expect(arrived).toBe(false)
          expect(closeTo(frame.shapes, previous.shapes)).toBe(true)
          if (!next) expect(frame.paint.value).toBe(previous.paint.value)
        }
      }
      expect(arrived).toBe(true)
    }
    await page.keyboard.press('Enter')
    expect(await settledCode(page)).toBe(code)
  })
}

test('a trailing space reuses the pending label layout and survives the next key', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A[Order] --> B[Done]'
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  await page.locator('[data-mw-entity="node:A"]').dblclick()
  await page.keyboard.press('End')
  const before = await page.evaluate(() => {
    window.canvas.pauseRendering()
    return window.canvas.renderCount()
  })
  await page.keyboard.press('X')
  await page.keyboard.press('Space')
  await page.evaluate(() => window.canvas.releaseRender())
  await page.evaluate(() => window.canvas.settleLayout())
  expect(await page.evaluate(() => window.canvas.renderCount())).toBe(before + 1)
  await page.keyboard.press('Y')
  await page.keyboard.press('Enter')
  await checkEdit(page, { type: 'renameNode', id: 'A', label: 'OrderX Y' })
})

test('a trailing space stays centred while a wrapped preview catches up', async ({ page }, { project }) => {
  const code = cases.find(sample => sample.name === 'flowchart')?.code
  if (!code) throw Error('Missing order flow')
  await page.addStyleTag({ content: 'main{width:540px!important;height:850px!important}' })
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  await page.locator('[data-mw-entity="node:A"]').dblclick()
  await page.keyboard.press('End')
  await page.evaluate(() => window.canvas.pauseRendering())
  await page.keyboard.insertText(' quick')
  await page.keyboard.insertText(' brown')
  await page.keyboard.press('Space')
  await page.evaluate(() => window.canvas.releaseRender(true))
  await page.waitForFunction(() => window.canvas.renderHeld())
  const pending = await page.evaluate(() => window.canvas.frame())
  expect(pending.text).toBe('Customer order quick brown ')
  expect(pending).toMatchObject({ centered: true, contained: true, caretVisible: true, caretInShape: true })
  await page.evaluate(() => window.canvas.releaseRender())
  await page.evaluate(() => window.canvas.settleLayout())
  expect(await page.evaluate(() => window.canvas.frame())).toMatchObject({ centered: true, contained: true, caretInShape: true })
})

async function expectHeldCaretAtEnd(page: Page) {
  const frame = await page.evaluate(() => window.canvas.labelLayout().paint)
  if (!frame) throw Error('Missing label')
  expect(frame.caret).toBe(true)
  if (!frame.proxy) throw Error('Missing proxy caret')
  const [x, y, height] = frame.proxy
  const [left, top, width, line] = frame.ink
  expect(Math.abs(x - left - width)).toBeLessThan(2)
  expect(Math.abs(y + height / 2 - top - line / 2)).toBeLessThan(2)
}

test('a held caret follows the last completed label while typing ahead', async ({ page }, { project }) => {
  const code = 'flowchart TD\n X[Start] --> A((Reserve items))\n X --> B[Backorder]'
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  const p = await point(page, 'Reserve items')
  await page.mouse.dblclick(p.x, p.y)
  await page.keyboard.press('End')
  await page.evaluate(() => window.canvas.pauseRendering())
  await page.keyboard.press('W')
  await page.keyboard.press('i')
  await page.evaluate(() => window.canvas.releaseRender(true))
  await page.waitForFunction(() => window.canvas.renderHeld())
  await expectHeldCaretAtEnd(page)
  await page.evaluate(() => window.canvas.releaseRender())
  await page.evaluate(() => window.canvas.settleLayout())
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(code.replace('items', 'itemsWi'))
})

for (const look of ['', handDrawn]) {
  test('overflow typing never paints an intermediate neighbor layout' + (look ? ' in the hand-drawn look' : ''), async ({ page }, { project }) => {
    test.skip(!!look && !/^1[12]\./.test(project.name), 'Mermaid 13 needs the hand-drawn plugin, and Pele has no such look')
    const sample = cases.find(sample => sample.name === 'flowchart')?.code
    if (!sample) throw Error('Missing order flow')
    const code = look + sample
    await page.evaluate(args => window.mount(args), { code, usePele: project.name === 'pele', plugin: false, panZoom: true })
    await page.waitForFunction(() => window.canvas.renders.length > 0)
    test.info().annotations.push({ type: 'canvas-render' })
    await page.locator('[data-mw-entity="node:A"]').dblclick()
    const input = page.locator('[contenteditable=true]')
    await expect(input).toBeFocused()
    await page.keyboard.press('ControlOrMeta+a')
    let text = ''
    let previous = await page.evaluate(() => window.canvas.frame())
    expect(previous.neighbors).toHaveLength(40)
    const transform = previous.transform
    expect(transform).toContain('scale(')
    for (const key of 'Go ' + 'W'.repeat(21) + ' then wrap') {
      text += key
      const reference = await page.evaluate(value => window.canvas.reference(value), text.trimEnd())
      await input.evaluate(el => {
        el.addEventListener('input', () => window.canvas.startFrames(), { once: true })
      })
      await page.keyboard.press(key)
      const frames = await page.evaluate(() => window.canvas.endFrames())
      const settled = frames.at(-1)
      if (!settled) throw Error('No frames for ' + text)
      const next = { ...reference, htmlBox: settled.htmlBox }
      let arrived = false
      for (const frame of frames) {
        expect(frame, text).toMatchObject({ text, focused: true, transform, overlap: false })
        const sameParagraph = (expected: typeof frame) => frame.htmlBox.length === expected.htmlBox.length &&
          frame.htmlBox.every((value, i) => Math.abs(value - expected.htmlBox[i]) < 0.25)
        const same = (expected: typeof frame) => frame.viewBox === expected.viewBox &&
          (['geometry', 'neighbors', 'edges'] as const).every(key => frame[key].length === expected[key].length &&
            frame[key].every((value, i) => Math.abs(value - expected[key][i]) < 0.25))
        if (!sameParagraph(previous)) {
          expect(sameParagraph(next), JSON.stringify([text, frame.htmlBox, next.htmlBox])).toBe(true)
          expect(frame.painted).toBe(text)
          expect(frame, text + ' ' + JSON.stringify(frame.caretBoxes)).toMatchObject({ contained: true, caretInside: true })
        }
        if (same(next)) {
          arrived = true
          expect(sameParagraph(next), text).toBe(true)
          expect(frame, text + ' ' + JSON.stringify(frame.caretBoxes)).toMatchObject({ contained: true, caretInside: true })
        } else expect(!arrived && same(previous), 'transient layout at ' + text).toBe(true)
      }
      expect(settled.painted).toBe(text)
      expect(arrived, 'layout did not settle at ' + text).toBe(true)
      previous = next
    }
    await page.keyboard.press('Enter')
    expect(await settledCode(page)).toBe(code.replace('Customer order', text))
  })
}

test('typing in a zoomed subgraph keeps the caret visible without scrolling the SVG layer', async ({ page }, { project }) => {
  const code = 'flowchart TD\n subgraph pack [Queue]\n A[Start] --> B[Pack]\n end\n B --> C[End]'
  await page.locator('main').evaluate(host => {
    host.style.width = '475px'
    host.style.height = '647px'
  })
  await page.evaluate(args => window.mount(args), { code, usePele: project.name === 'pele', plugin: false, panZoom: true })
  await page.waitForFunction(() => window.canvas.renders.length > 0)
  test.info().annotations.push({ type: 'canvas-render' })
  await page.evaluate(() => window.canvas.zoom(1.2))
  await page.locator('[data-mw-entity="node:B"]').dblclick()
  await expect(page.locator('[contenteditable=true]')).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('Wide' + 'W'.repeat(12))
  for (const key of 'WWW now') {
    await page.keyboard.press(key)
    const result = await page.locator('main').evaluate(async host => {
      await window.canvas.endFrames()
      const box = host.getBoundingClientRect()
      const caret = getSelection()?.getRangeAt(0).getBoundingClientRect()
      return {
        scroll: host.scrollLeft + (host.querySelector('.mw-svg-host')?.scrollLeft ?? 0),
        visible: !!caret && caret.left >= box.left && caret.right <= box.right,
      }
    })
    expect(result).toEqual({ scroll: 0, visible: true })
  }
  await page.keyboard.press('Escape')
  expect(await settledCode(page)).toBe(code)
})

test('Escape cancels mid-word typing after a live update', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A[Customer order] --> B'
  await page.clock.install()
  await mountDiagram(page, project.name, code)
  await page.locator('[data-mw-entity="node:A"]').dblclick()
  const input = page.locator('[contenteditable=true]')
  await expect(input).toBeFocused()
  await page.keyboard.press('End')
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('O')
  await page.clock.fastForward(500)
  await page.clock.fastForward(250)
  await expect(input).toHaveText('Customer Order')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('X')
  await expect(input).toHaveText('Customer OXrder')
  await page.keyboard.press('Escape')
  await expect(input).toHaveCount(0)
  expect(await settledCode(page)).toBe(code)
  await expect(page.locator('[data-mw-entity="node:A"]')).toHaveText('Customer order')
})

for (const pause of [false, true]) {
  test(`node typing ${pause ? 'across a live commit' : 'without a pause'}`, async ({ page }, { project }) => {
    const code = cases.find(sample => sample.name === 'flowchart')?.code
    if (!code) throw Error('Missing order flow')
    await page.clock.install()
    await page.evaluate(args => window.mount(args), { code, usePele: project.name === 'pele', plugin: false, panZoom: true })
    await page.waitForFunction(() => window.canvas.renders.length > 0)
    test.info().annotations.push({ type: 'canvas-render' })
    const node = page.locator('[data-mw-entity="node:A"]')
    await node.dblclick()
    const input = page.locator('[contenteditable=true]')
    await expect(input).toBeFocused()
    await page.keyboard.press('ControlOrMeta+a')
    const compare = async (text: string) => {
      const reference = await page.evaluate(text => window.canvas.reference(text), text)
      const frame = await page.evaluate(() => window.canvas.frame())
      expect(frame.lines, text).toBe(reference.lines)
      expect(frame.geometry).toHaveLength(reference.geometry.length)
      expect(Math.max(...frame.geometry.map((v, i) => Math.abs(v - reference.geometry[i]))), text).toBeLessThanOrEqual(1)
    }
    const check = async (text: string) => {
      const frame = await page.evaluate(async () => {
        await window.canvas.endFrames()
        return window.canvas.frame()
      })
      expect(frame, text).toMatchObject({ text, focused: true, contained: true, centered: true, caretInside: true, overlap: false })
      if (text) expect(frame.atEnd, text).toBe(true)
      if (text) await compare(text.trimEnd())
    }
    await page.keyboard.press('Backspace')
    await check('')
    let text = ''
    for (const char of 'Customer Order XYZ') {
      await page.keyboard.press(char)
      text += char
      await check(text)
      if (pause && text === 'Customer') {
        await page.clock.fastForward(500)
        await page.clock.fastForward(250)
        expect(await settledCode(page)).toBe(project.name === 'pele' ? code : code.replace('Customer order', text))
        await check(text)
      }
    }
    if (pause) {
      for (let i = 0; i < 5; i++) {
        await page.keyboard.press('Backspace')
        text = text.slice(0, -1)
        await check(text)
      }
      await page.mouse.click(1, 1)
      await page.clock.fastForward(100)
    } else {
      await page.keyboard.press('Enter')
    }
    const expected = code.replace('Customer order', text)
    expect(await settledCode(page)).toBe(expected)
    await page.waitForFunction(code => window.canvas.renders.some(r => r.code === code), expected)
    await compare(text)
  })
}

for (const action of ['Rename', 'Enter', 'Edit label', 'Edit value']) {
  test(`edit the picked instance with ${action}`, async ({ page }, { project }) => {
    const pie = action.startsWith('Edit')
    const code = pie
      ? 'pie showData\n title Demand\n "Calcium" : 42.96\n "Iron" : 57.04\n'
      : 'sequenceDiagram\n participant Alice as Alice Smith\n Alice->>Bob: Request approval\n'
    await mountDiagram(page, project.name, code)
    const label = pie ? 'Calcium' : 'Alice Smith'
    const target = await page.locator('.mw-svg-host :is(text, foreignObject)').evaluateAll((els, label) => {
      const boxes = els.filter(el => el.textContent?.startsWith(label)).map(el => el.getBoundingClientRect())
      return boxes.sort((a, b) => b.top - a.top)[0].toJSON()
    }, label)
    await page.mouse.click(target.x + target.width / 2, target.y + target.height / 2)
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([pie ? 'slice:2' : 'participant:Alice'])
    if (action === 'Enter') await page.keyboard.press('Enter')
    else await page.getByTitle(action, { exact: true }).click()
    const input = page.locator('[contenteditable=true]')
    await expect(input).toBeFocused()
    const center = await input.evaluate(el => {
      const box = el.getBoundingClientRect()
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    })
    expect(center.x).toBeGreaterThan(target.left)
    expect(center.x).toBeLessThan(target.right)
    expect(center.y).toBeGreaterThan(target.top)
    expect(center.y).toBeLessThan(target.bottom)
    const op: EditorOp = action === 'Edit value' ? { type: 'pie.setValue', sliceId: 'slice:2', value: 30 }
      : pie ? { type: 'pie.setLabel', sliceId: 'slice:2', label: 'Z' }
      : { type: 'seq.renameParticipant', id: 'Alice', name: 'Z' }
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.insertText(action === 'Edit value' ? '30' : 'Z')
    await page.keyboard.press('Enter')
    await checkEdit(page, op)
  })
}

test('a split message edits both lines, not the following message', async ({ page }, { project }) => {
  const code = 'sequenceDiagram\n Alice->>Bob: Review order<br/>before paying\n Bob-->>Alice: Confirm'
  await mountDiagram(page, project.name, code)
  const line = page.locator('.mw-svg-host :is(text:not(:has(tspan)), tspan, .html-label)').filter({ hasText: 'before paying' })
  await line.dblclick()
  const input = page.locator('[contenteditable=true]')
  await expect(input).toBeFocused()
  expect(await input.innerText()).toBe('Review order\nbefore paying')
  await expect(page.locator('.mw-svg-host :is(text, .html-label)').filter({ hasText: 'Review order' })).toBeHidden()
  await expect(line).toBeHidden()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('Paid')
  await page.keyboard.press('Enter')
  await checkEdit(page, { type: 'seq.setEventText', eventId: 'event:1', text: 'Paid' })
})

const toolbarDrawing = 'flowchart TD\n  A[Rect] --> B(Round)\n  B --> C{Diamond}\n  C -->|yes| D((Circle))\n  C --> E([Stadium])\n  subgraph S[Group]\n    F[Inside]\n  end\n  E --> F\n'

async function edgeAim(page: Page) {
  return page.locator('path[data-mw-entity="edge:A->B#0"]:not([data-mw-hit-overlay])').evaluate(el => {
    if (!(el instanceof SVGPathElement)) throw Error('Missing edge')
    const p = DOMPoint.fromPoint(el.getPointAtLength(el.getTotalLength() * 0.3)).matrixTransform(el.getScreenCTM()!)
    return { x: Math.floor(p.x), y: Math.floor(p.y) }
  })
}

test('mouse toolbar clears its own edge in the narrow sample', async ({ page }, { project }) => {
  await page.setViewportSize({ width: 1000, height: 1000 })
  await page.addStyleTag({ content: 'body{margin:0}main{margin:108px 0 0 321px;width:679px!important;height:846px!important}' })
  await mountDiagram(page, project.name, toolbarDrawing, true)
  const p = await edgeAim(page)
  await page.mouse.click(p.x, p.y)
  const box = await page.locator('.mw-popover').evaluate(el => el.getBoundingClientRect().toJSON())
  expect(box.left).toBeGreaterThanOrEqual(321)
  expect(box.right).toBeLessThanOrEqual(1000)
  expect(box.top).toBeGreaterThanOrEqual(108)
  expect(box.bottom).toBeLessThanOrEqual(954)
  expect(Math.hypot(Math.max(box.left - p.x, p.x - box.right, 0), Math.max(box.top - p.y, p.y - box.bottom, 0))).toBeLessThanOrEqual(80)
  expect(await page.evaluate(() => window.canvas.underToolbar())).not.toContain('edge:A->B#0')
  await page.keyboard.press('Escape')
  await page.mouse.dblclick(p.x, p.y)
  await expect(page.locator('main [contenteditable=true]')).toBeFocused()
  expect(await settledCode(page)).toBe(toolbarDrawing)
})

test.describe('touch input', () => {
  test.use({ hasTouch: true })

  const drawing = toolbarDrawing

  test('coarse toolbar clears the selected stroke', async ({ page }, { project }) => {
    await page.setViewportSize({ width: 1600, height: 1000 })
    await page.addStyleTag({ content: 'body{margin:0}main{margin:100px 0 0 804px;width:796px!important;height:842px!important}' })
    await mountDiagram(page, project.name, drawing, true)
    const p = await edgeAim(page)
    await page.mouse.click(p.x, p.y)
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['edge:A->B#0'])
    await expect(page.locator('.mw-popover')).toBeVisible()
    const covered = await page.evaluate(() => window.canvas.underToolbar())
    expect(covered).not.toContain('edge:A->B#0')
    expect(await page.evaluate(p => document.elementFromPoint(p.x, p.y)?.closest('.mw-popover') === null, p)).toBe(true)
    await page.keyboard.press('Escape')
    await page.mouse.dblclick(p.x, p.y)
    expect(await settledCode(page)).toBe(drawing)
    await expect(page.locator('main [contenteditable=true]')).toBeFocused()
  })

  test('a deliberate later press on Delete still works', async ({ page }, { project }) => {
    await mountDiagram(page, project.name, drawing, true)
    const p = await edgeAim(page)
    await page.mouse.click(p.x, p.y)
    const button = page.getByTitle('Delete', { exact: true })
    await button.evaluate((el, p) => {
      const box = el.getBoundingClientRect()
      el.style.translate = (p.x - box.left - box.width / 2) + 'px ' + (p.y - box.top - box.height / 2) + 'px'
    }, p)
    const expected = await page.evaluate(() => window.canvas.editor.previewDelete(['edge:A->B#0']))
    await gestureGap(450)
    await page.mouse.click(p.x, p.y)
    expect(await settledCode(page)).toBe(expected)
  })

  for (const pointer of ['mouse', 'touch']) {
    for (const entity of ['node:A', 'edge:A->B#0']) {
      test('second press belongs to ' + entity + ' not Delete: ' + pointer, async ({ page }, { project }) => {
        await mountDiagram(page, project.name, drawing, true)
        const p = entity === 'node:A' ? await point(page, 'Rect') : await edgeAim(page)
        const press = () => pointer === 'touch' ? page.touchscreen.tap(p.x, p.y) : page.mouse.click(p.x, p.y)
        await stopClock(page)
        await press()
        expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([entity])
        const moved = await page.getByTitle('Delete', { exact: true }).evaluate((button, p) => {
          const toolbar = button.closest<HTMLElement>('.mw-popover')
          if (!toolbar) throw Error('Missing toolbar')
          const r = button.getBoundingClientRect()
          toolbar.style.translate = (p.x - r.left - r.width / 2) + 'px ' + (p.y - r.top - r.height / 2) + 'px'
          return document.elementFromPoint(p.x, p.y)?.closest('button') === button
        }, p)
        expect(moved).toBe(true)
        await press()
        await page.clock.resume()
        expect(await settledCode(page)).toBe(drawing)
        const input = page.locator('main [contenteditable=true]')
        await expect(input).toBeFocused()
        expect(await input.textContent()).toBe(entity === 'node:A' ? 'Rect' : '')
        await page.keyboard.insertText('Edited')
        await page.keyboard.press('Enter')
        expect(await settledCode(page)).toBe(entity === 'node:A'
          ? drawing.replace('[Rect]', '[Edited]') : drawing.replace('A[Rect] -->', 'A[Rect] -->|Edited|'))
      })
    }
  }

  test('touch double-tap on the line edits the existing edge label', async ({ page, browserName }, { project }) => {
    await mountDiagram(page, project.name, edgeRace, true)
    const path = page.locator('path[data-mw-entity="edge:B->C#0"]:not([data-mw-hit-overlay])')
    const { x, y } = await path.evaluate(pathPoint)
    const client = browserName === 'chromium' ? await page.context().newCDPSession(page) : null
    const tap = async () => {
      if (!client) return page.touchscreen.tap(x, y)
      await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] })
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    }
    await stopClock(page)
    await tap()
    expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['edge:B->C#0'])
    await page.clock.runFor(100)
    await tap()
    await page.clock.resume()
    const editor = page.locator('main [contenteditable=true]')
    await expect(editor).toBeFocused()
    await expect(editor).toHaveText('yes')
    await page.keyboard.insertText('agreed')
    await page.keyboard.press('Enter')
    expect(await settledCode(page)).toBe(edgeRace.replace('|yes|', '|agreed|'))
  })
})

async function omitCameraTransform(page: Page) {
  await page.evaluate(() => {
    const span = SVGTSpanElement.prototype
    span.getBoundingClientRect = function () { return this.closest('text')!.getBoundingClientRect() }
    span.getClientRects = function () { return this.closest('text')!.getClientRects() }
    span.getBBox = function () { return this.closest('text')!.getBBox() }
    const sample = SVGGeometryElement.prototype.getPointAtLength
    SVGGeometryElement.prototype.getPointAtLength = function (length) {
      const point = sample.call(this, length)
      const transform = point.matrixTransform.bind(point)
      point.matrixTransform = matrix => {
        if (!(matrix instanceof SVGMatrix)) throw new TypeError('Expected an SVGMatrix')
        return transform(matrix)
      }
      return point
    }
    const native = SVGGraphicsElement.prototype.getScreenCTM
    SVGGraphicsElement.prototype.getScreenCTM = function () {
      const matrix = native.call(this)
      const root = this.closest('.mw-svg-host > svg')
      if (!matrix || !(root instanceof SVGSVGElement)) return matrix
      const host = root.closest('.mw-svg-host')?.getBoundingClientRect()
      if (!host) throw Error('Missing canvas viewport')
      const camera = new DOMMatrix(getComputedStyle(root).transform)
      const client = new DOMMatrix().translate(host.left, host.top)
      return client.multiply(camera.inverse()).multiply(client.inverse()).multiply(matrix)
    }
  })
}

test('camera transforms preserve wrapped lines at open', async ({ page }, { project }) => {
  await omitCameraTransform(page)
  const label = 'Renamed label here with several more words that wrap'
  await mountDiagram(page, project.name, edgeRace.replace('Do it', label), true)
  const node = page.locator('[data-mw-entity="node:C"]').first()
  const lines = await node.evaluate(el => {
    const caption = el.querySelector('text, p, .html-label')
    if (!caption) throw Error('Missing drawn caption')
    const parts = [...caption.querySelectorAll('tspan[x]')]
    return (parts.length ? parts : [caption]).flatMap(line => {
      const range = new Range()
      range.selectNodeContents(line)
      return [...range.getClientRects()].filter(r => r.width).map(r => r.toJSON())
    })
  })
  if (project.name === '13.0.0' && !process.env.MERMAID_HTML_LABELS_PATH) expect(lines.length).toBeGreaterThan(1)
  await node.dblclick()
  const editing = await page.locator('main [contenteditable=true]').evaluate(el => {
    const range = new Range()
    range.selectNodeContents(el)
    return [...range.getClientRects()].filter(r => r.width).map(r => r.toJSON())
  })
  expect(editing).toHaveLength(lines.length)
  for (const [i, line] of lines.entries()) {
    for (const key of ['left', 'top', 'width']) {
      expect(Math.abs(line[key] - editing[i][key]), key + ' ' + i).toBeLessThanOrEqual(1)
    }
  }
})

test('camera transforms keep the caret inside a growing label', async ({ page }, { project }) => {
  await omitCameraTransform(page)
  await mountDiagram(page, project.name, 'flowchart TD\n A[Do it] --> B[Ready]', true)
  await page.locator('[data-mw-entity="node:A"]').dblclick()
  await page.keyboard.press('End')
  for (const part of [' extraordinarily ', 'wide ', 'x']) {
    await page.keyboard.type(part)
    await page.evaluate(() => window.canvas.settleLayout())
    expect(await page.evaluate(() => window.canvas.frame()), part).toMatchObject({ contained: true, caretInShape: true })
  }
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe('flowchart TD\n A[Do it extraordinarily wide x] --> B[Ready]')
})

test('live edge dashes follow the new path length', async ({ page }, { project }) => {
  const code = edgeRace.replace('Do it', 'Renamed label here').replace('Skip', 'Do it')
  await mountDiagram(page, project.name, code, true)
  const read = () => page.locator('path[data-mw-entity^="edge:"]:not([data-mw-hit-overlay])').evaluateAll(list =>
    list.flatMap(path => {
      if (!(path instanceof SVGPathElement)) return []
      const dash = path.style.strokeDasharray ? path.style.strokeDasharray.split(/[ ,]+/).map(value => parseFloat(value)) : []
      return [{ id: path.getAttribute('data-mw-entity'), length: path.getTotalLength(), dash }]
    }))
  const before = await read()
  await page.locator('[data-mw-entity="node:D"]').dblclick()
  await page.keyboard.press('End')
  await page.keyboard.type(' extraordinarily wide label that wraps')
  await page.evaluate(() => window.canvas.settleLayout())
  const live = await read()
  expect(live).not.toEqual(before)
  const ends = live.filter(p => p.dash.length === 4 && p.dash[0] === 0 && p.dash[3] > 0)
  if (project.name === '12.4.1') expect(ends.length).toBeGreaterThan(0)
  for (const edge of ends) {
    expect.soft(Math.abs(edge.dash.reduce((a, b) => a + b) - edge.length), edge.id ?? '').toBeLessThan(0.1)
  }
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(code.replace('Do it', 'Do it extraordinarily wide label that wraps'))
  await page.evaluate(() => window.canvas.settleLayout())
  expect(await read()).toEqual(live)
})

test('camera transforms preserve selection tools', async ({ page }, { project }) => {
  await omitCameraTransform(page)
  await mountDiagram(page, project.name, edgeRace, true)
  await page.locator('[data-mw-entity="node:C"]').click()
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['node:C'])
  await expect(page.getByTitle('Node shape', { exact: true })).toBeVisible()
})

test('camera transforms preserve a new edge label', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, edgeRace, true)
  const p = await page.locator('path[data-mw-entity="edge:A->B#0"]:not([data-mw-hit-overlay])').evaluate(pathPoint)
  await omitCameraTransform(page)
  await page.mouse.dblclick(p.x, p.y)
  await expect(page.locator('[contenteditable=true]')).toBeFocused()
  await page.keyboard.type('new')
  await page.evaluate(() => window.canvas.settleLayout())
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(edgeRace.replace('A[Start] -->', 'A[Start] -->|new|'))
  await page.evaluate(() => window.canvas.settlePresses())
  await page.locator('[data-mw-entity="node:C"]').dblclick()
  await expect(page.locator('[contenteditable=true]')).toHaveText('Do it')
})

test('a toolbar geometry failure reports the error without breaking selection', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, edgeRace, true)
  await page.evaluate(() => {
    SVGGeometryElement.prototype.getPointAtLength = () => { throw new TypeError('No path geometry') }
  })
  await page.locator('[data-mw-entity="node:C"]').click()
  await expect(page.getByRole('status')).toContainText('Cannot position')
  await page.keyboard.press('Enter')
  await expect(page.locator('[contenteditable=true]')).toBeFocused()
  await page.keyboard.insertText('Done')
  await page.evaluate(() => window.canvas.settleLayout())
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(edgeRace.replace('Do it', 'Done'))
})

for (const scaledHost of [false, true]) {
  test('camera transforms keep editor geometry' + (scaledHost ? ' in a scaled host' : ''), async ({ page }, { project }) => {
    await omitCameraTransform(page)
    if (scaledHost) await page.addStyleTag({ content: 'body{transform:translate(5px,7px) scale(.7);transform-origin:0 0;zoom:1.25}' })
    await mountDiagram(page, project.name, 'flowchart TD\n A[Order] --> B[Ready]', true)
    const label = page.locator('main [data-mw-entity="node:A"] :is(text,foreignObject)').filter({ hasText: 'Order' }).first()
    const before = await label.evaluate(el => {
      const range = new Range()
      range.selectNodeContents(el.querySelector('p, .html-label') ?? el)
      return range.getBoundingClientRect().toJSON()
    })
    await page.mouse.dblclick(before.x + before.width / 2, before.y + before.height / 2)
    const input = page.locator('main [contenteditable=true]')
    await expect(input).toBeFocused()
    const after = await input.evaluate(el => {
      const range = new Range()
      range.selectNodeContents(el)
      return range.getBoundingClientRect().toJSON()
    })
    for (const key of ['width', 'height', 'left', 'top']) {
      expect.soft(Math.abs(after[key] - before[key]), key).toBeLessThanOrEqual(1)
    }
    await page.keyboard.press('End')
    await page.keyboard.type(' details ')
    await page.evaluate(() => window.canvas.settleLayout())
    expect(await page.evaluate(() => window.canvas.frame())).toMatchObject({ focused: true, centered: true, contained: true })
  })
}

for (const scaledHost of [false, true]) {
  test('a trailing space typed after the live layout keeps the text centred' + (scaledHost ? ' in a scaled host' : ''), async ({ page }, { project }) => {
    await omitCameraTransform(page)
    if (scaledHost) await page.addStyleTag({ content: 'body{transform:translate(5px,7px) scale(.7);transform-origin:0 0;zoom:1.25}' })
    await mountDiagram(page, project.name, 'flowchart TD\n A[Order] --> B[Ready]', true)
    await page.evaluate(() => window.canvas.holdLiveWrites())
    await page.locator('main [data-mw-entity="node:A"]').dblclick()
    await expect(page.locator('main [contenteditable=true]')).toBeFocused()
    await page.keyboard.press('End')
    await page.keyboard.type(' details')
    await page.evaluate(() => window.canvas.settleLayout())
    expect(await page.evaluate(() => window.canvas.frame())).toMatchObject({ text: 'Order details', centered: true })
    await page.keyboard.type(' ')
    await page.evaluate(() => window.canvas.settleLayout())
    expect(await page.evaluate(() => window.canvas.frame())).toMatchObject({ text: 'Order details ', focused: true, centered: true, contained: true })
    await page.keyboard.type(' x')
    await page.evaluate(() => window.canvas.settleLayout())
    expect(await page.evaluate(() => window.canvas.frame())).toMatchObject({ text: 'Order details  x', focused: true, centered: true, contained: true })
  })
}

test('a trailing space on the last line of a label with a line break keeps it centred', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, 'flowchart TD\n A[Alpha line<br>beta] --> B[Ready]', true)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  const p = await point(page, 'Alpha')
  await page.mouse.dblclick(p.x, p.y)
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeFocused()
  await caretIn(input, [14, 14])
  for (const key of [' ', 'g', 'Backspace']) {
    await page.keyboard.press(key)
    await page.evaluate(() => window.canvas.settleLayout())
    expect(await page.evaluate(() => window.canvas.frame()), key).toMatchObject({ focused: true, centered: true, contained: true })
  }
})

for (const { kind, code } of [
  { kind: 'node', code: 'flowchart LR\n A[Start] --> B[Hello there with several words that wrap]' },
  { kind: 'edge', code: 'flowchart LR\n A[Start] -->|Hello there with several words that wrap| B[Two]' },
]) {
  test(`a trailing space leaves every line of a wrapped ${kind} label where it is drawn`, async ({ page }, { project }) => {
    test.skip(project.name === '13.0.0' || project.name === 'pele', 'These draw wrapped labels as separate SVG lines, covered by the overlay line tests')
    await mountDiagram(page, project.name, code, true)
    await page.evaluate(() => window.canvas.holdLiveWrites())
    const watch = () => page.evaluate(() => {
      const lines = () => {
        const label = [...document.querySelectorAll('main .mw-svg-host p')].find(el => el.textContent?.startsWith('Hello') &&
          el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
        const text = label && document.createTreeWalker(label, NodeFilter.SHOW_TEXT).nextNode()
        if (!label || !(text instanceof Text)) throw Error('Missing label')
        const starts = ['Hello', label.textContent?.includes('wrap') ? 'wrap' : 'that'].map(word => {
          const range = document.createRange()
          range.setStart(text, text.data.indexOf(word))
          range.setEnd(text, text.data.indexOf(word) + 1)
          return range.getBoundingClientRect()
        })
        return starts.flatMap(box => [box.left, box.top])
      }
      const frames = [lines()]
      const record = () => {
        frames.push(lines())
        frame = requestAnimationFrame(record)
      }
      let frame = requestAnimationFrame(record)
      Object.assign(window, { lineFrames: () => {
        cancelAnimationFrame(frame)
        return [...frames, lines()]
      } })
    })
    const p = await point(page, 'Hello there')
    await page.mouse.dblclick(p.x, p.y)
    await expect(page.locator('main [contenteditable=true]')).toBeFocused()
    await page.evaluate(() => {
      const selection = document.getSelection()!
      selection.selectAllChildren(document.activeElement!)
      selection.collapseToEnd()
    })
    await watch()
    await page.keyboard.type('  ')
    await page.evaluate(() => window.canvas.settleLayout())
    await page.keyboard.press('Backspace')
    await page.evaluate(() => window.canvas.settleLayout())
    await page.keyboard.press('Enter')
    expect(await settledCode(page)).toBe(code)
    await page.evaluate(() => window.canvas.settleLayout())
    const frames = await page.evaluate(() => (window as unknown as { lineFrames(): number[][] }).lineFrames())
    for (const frame of frames) for (const [i, value] of frame.entries()) expect(Math.abs(value - frames[0][i])).toBeLessThanOrEqual(1)
  })
}

test('camera transforms keep a connection under the pointer', async ({ page }, { project }) => {
  await omitCameraTransform(page)
  await page.addStyleTag({ content: 'body{transform:translate(5px,7px) scale(.7);transform-origin:0 0;zoom:1.25}' })
  await mountDiagram(page, project.name, 'flowchart TD\n A[Start] --> B[Middle] --> C[End]', true)
  const start = await point(page, 'Start')
  const end = await point(page, 'End')
  const from = { x: Math.round(start.x), y: Math.round(start.y) }
  const to = { x: Math.round(end.x + 12), y: Math.round(end.y) }
  await page.keyboard.down('Alt')
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 3 })
  const ghost = await page.locator('.mw-ghost-edge').evaluate(el => {
    const path = el as SVGPathElement
    const svg = path.ownerSVGElement!
    const box = path.getBoundingClientRect()
    const geometry = path.getBBox()
    const scale = svg.getBoundingClientRect().width / svg.viewBox.baseVal.width
    const length = path.getTotalLength()
    const tip = path.getPointAtLength(length)
    const back = path.getPointAtLength(Math.max(0, length - 1))
    const run = Math.hypot(tip.x - back.x, tip.y - back.y) || 1
    const half = parseFloat(getComputedStyle(path).strokeWidth) * scale / 2
    const stroked = box.width - geometry.width * scale > 0.5 || box.height - geometry.height * scale > 0.5
    return {
      right: box.right - (stroked ? half * Math.abs(tip.y - back.y) / run : 0),
      bottom: box.bottom - (stroked ? half * Math.abs(tip.x - back.x) / run : 0),
    }
  })
  expect.soft(Math.abs(ghost.bottom - to.y)).toBeLessThanOrEqual(1)
  expect.soft(Math.abs(ghost.right - to.x)).toBeLessThanOrEqual(1)
  await page.mouse.up()
  await page.keyboard.up('Alt')
  await settledCode(page)
  expect(await page.evaluate(() => window.canvas.editor.result.flowchart?.edges.map(edge => edge.entityId)))
    .toEqual(['edge:A->B#0', 'edge:B->C#0', 'edge:A->C#0'])
})

for (const scenario of ['wrapped', 'scaled', 'border and spacing']) {
  test(`overlay lines stay aligned: ${scenario}`, async ({ page }, { project }) => {
    const text = scenario === 'wrapped'
      ? 'Review every outstanding invoice before authorizing payment to the original supplier'
      : scenario === 'scaled' ? 'Review' + 'ABCDE'.repeat(13) : 'Review order'
    const message = scenario === 'border and spacing'
    if (message) await page.addStyleTag({ content: 'main{border:5px solid} main svg text{letter-spacing:2px}' })
    if (scenario === 'scaled') await page.addStyleTag({ content: 'main{width:400px!important}' })
    await mountDiagram(page, project.name, message ? 'sequenceDiagram\n Alice->>Bob: ' + text : 'flowchart TD\n A["' + text + '"]')
    const target = page.locator('.mw-svg-host :is(text, foreignObject)').filter({ hasText: 'Review' })
    const lines = await target.evaluate(el => {
      const spans = [...el.querySelectorAll('tspan[x]')]
      if (el.localName === 'text') return (spans.length ? spans : [el]).map(line => {
        const range = new Range()
        range.selectNodeContents(line)
        return range.getBoundingClientRect().toJSON()
      })
      const range = document.createRange()
      range.selectNodeContents(el.querySelector('p, .html-label') ?? el)
      return [...range.getClientRects()].filter(r => r.width).map(r => r.toJSON())
    })
    expect(lines.length).toBeGreaterThan(0)
    await page.mouse.dblclick(lines[0].x + lines[0].width / 2, lines[0].y + lines[0].height / 2)
    const input = page.locator('[contenteditable=true]')
    await expect(input).toBeFocused()
    const editing = await input.evaluate(el => {
      const range = document.createRange()
      range.selectNodeContents(el)
      return [...range.getClientRects()].filter(r => r.width).map(r => r.toJSON())
    })
    expect(editing).toHaveLength(lines.length)
    const tolerance = scenario === 'wrapped' ? 0.5 : 1
    for (const [i, line] of lines.entries()) {
      expect(Math.abs(editing[i].x - line.x)).toBeLessThanOrEqual(tolerance)
      expect(Math.abs(editing[i].y - line.y)).toBeLessThanOrEqual(tolerance)
    }
    await page.keyboard.press('Enter')
    expect(await settledChanges(page)).toEqual([])
  })
}

test('rename a composite state title', async ({ page }, { project }) => {
  const code = 'stateDiagram-v2\n state Processing {\n [*] --> Pending\n Pending --> Ready\n }\n Processing --> Finished\n'
  await mountDiagram(page, project.name, code)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  await rename(page, {
    label: 'Processing', entity: 'state:Processing', text: 'Working',
    op: { type: 'st.setStateLabel', id: 'Processing', label: 'Working' },
  })
  await expect(page.locator('[data-mw-entity="state:Processing"]').getByText('Working', { exact: true })).toBeVisible()
})

async function openLabel(page: Page, project: string, source: string) {
  const code = 'flowchart TD\n  A["' + source + '"] --> B\n'
  await mountDiagram(page, project, code)
  const { x, y } = await point(page, 'Review')
  await page.mouse.dblclick(x, y)
  const input = page.locator('[contenteditable=true]')
  await expect(input).toBeFocused()
  if (process.env.MERMAID_HTML_LABELS_PATH) await expect(input).toHaveClass(/html-label/)
  return { code, input }
}

const markdown = '`**Review** *order*`'
const breaks = 'Review order<br/>before paying'

if (process.env.MERMAID_HTML_LABELS_PATH) {
  test('HTML plugin keeps an unbroken word on one line', async ({ page }, { project }) => {
    const { input } = await openLabel(page, project.name, 'Review' + 'ABCDE'.repeat(13))
    const lines = await input.evaluate(el => {
      const range = document.createRange()
      range.selectNodeContents(el)
      return range.getClientRects().length
    })
    expect(lines).toBe(1)
  })

  test('HTML plugin edits the edge in place', async ({ page }, { project }) => {
    await mountDiagram(page, project.name, 'flowchart TD\n A -->|Review every outstanding invoice before paying| B')
    const { x, y } = await point(page, 'Review')
    await page.mouse.dblclick(x, y)
    await expect(page.locator('foreignObject .edgeLabel')).toBeFocused()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.insertText('Paid')
    await page.keyboard.press('Enter')
    await checkEdit(page, { type: 'setEdgeLabel', edgeId: 'edge:A->B#0', label: 'Paid' })
  })

  test('HTML plugin grows the shape around a live edit', async ({ page }, { project }) => {
    await page.clock.install()
    const { input } = await openLabel(page, project.name, 'Review order')
    const label = 'Review order with additional information and a much longer label'
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.insertText(label)
    await page.clock.fastForward(500)
    const op: EditorOp = { type: 'renameNode', id: 'A', label }
    expect(await settledCode(page)).toBe(await page.evaluate(op => window.canvas.expected(op), op))
    await page.clock.fastForward(250)
    await expect(input).toBeFocused()
    expect(await input.evaluate(el => {
      const shape = el.closest('g.node')?.querySelector('rect')?.getBoundingClientRect()
      const box = el.getBoundingClientRect()
      return shape && box.top >= shape.top && box.bottom <= shape.bottom
    })).toBe(true)
    await page.keyboard.press('Enter')
    await checkEdit(page, op)
  })

  for (const [name, text] of [['timeline', 'Facebook'], ['sankey', 'Agricultural']] as const) {
    test('HTML plugin label keeps its hits while hovered and selected: ' + name, async ({ page }, { project }) => {
      const sample = cases.find(sample => sample.name === name)?.code
      if (!sample) throw Error('Missing ' + name)
      await mountDiagram(page, project.name, sample.replace('Facebook', 'Facebook 🚀 日本語のラベル'), true)
      const probe = () => page.locator('main .mw-svg-host > svg').evaluate((svg, text) => {
        const label = [...svg.querySelectorAll('.html-label')].find(el => el.textContent?.startsWith(text))
        const entity = label?.closest('[data-mw-entity]')?.getAttribute('data-mw-entity')
        if (!label || !entity) throw Error('Missing label ' + text)
        const box = label.getBoundingClientRect()
        const owners = []
        for (const fx of [0.1, 0.5, 0.9]) {
          for (const fy of [0.2, 0.5, 0.8]) {
            const hit = document.elementFromPoint(box.left + box.width * fx, box.top + box.height * fy)
            owners.push(hit?.closest('[data-mw-entity]')?.getAttribute('data-mw-entity') ?? hit?.localName ?? null)
          }
        }
        return { entity, owners, x: box.left + box.width / 2, y: box.top + box.height * 0.8 }
      }, text)
      const rest = await probe()
      expect(rest.owners).toEqual(Array(9).fill(rest.entity))
      await page.mouse.move(rest.x, rest.y)
      expect((await probe()).owners, 'hovered').toEqual(Array(9).fill(rest.entity))
      await page.mouse.click(rest.x, rest.y)
      expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([rest.entity])
      expect((await probe()).owners, 'selected').toEqual(Array(9).fill(rest.entity))
    })
  }
}

for (const [name, source, visible] of [
  ['Markdown', markdown, 'Review order'],
  ['explicit breaks', breaks, 'Review order\nbefore paying'],
]) {
  for (const action of ['Enter', 'identical retype']) {
    test(`formatted label: ${name} survives ${action}`, async ({ page }, { project }) => {
      await page.clock.install()
      const { code, input } = await openLabel(page, project.name, source)
      expect.soft(await input.innerText()).toBe(visible)
      if (action === 'identical retype') {
        await page.keyboard.press('ControlOrMeta+a')
        await page.keyboard.insertText(visible)
        await page.clock.fastForward(500)
        expect.soft(await page.evaluate(() => window.canvas.changes)).toEqual([])
      }
      await page.keyboard.press('Enter')
      await expect(input).toHaveCount(0)
      expect(await settledCode(page)).toBe(code)
      expect(await page.evaluate(() => window.canvas.changes)).toEqual([])
    })
  }
}

for (const [name, source, label] of [
  ['Markdown', markdown, '`**Review** *orders*`'],
  ['explicit breaks', breaks, 'Review orders<br/>before paying'],
]) {
  test(`formatted label: edit a word with ${name}`, async ({ page }, { project }) => {
    const { input } = await openLabel(page, project.name, source)
    await page.evaluate(() => window.canvas.holdLiveWrites())
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.press('ArrowLeft')
    for (const char of 'Review orde') await page.keyboard.press('ArrowRight')
    await page.keyboard.insertText('rs')
    await page.keyboard.press('Delete')
    expect(await input.innerText()).toBe(source === markdown ? 'Review orders' : 'Review orders\nbefore paying')
    await page.keyboard.press('Enter')
    await checkEdit(page, { type: 'renameNode', id: 'A', label })
  })
}

for (const [name, source, typed, label] of [
  ['bold Markdown that wraps', '`**Review** *order* now`', ' pasted with a few more words', '`**Review** *order* now pasted with a few more words`'],
  ['Markdown with a line break', '`**Review** order<br>two`', ' more', '`**Review** order<br>two more`'],
]) {
  test(`formatted label: ${name} saves after typing at the end`, async ({ page }, { project }) => {
    const { input } = await openLabel(page, project.name, source)
    await page.evaluate(() => window.canvas.holdLiveWrites())
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.insertText(typed)
    await page.keyboard.press('Enter')
    await checkEdit(page, { type: 'renameNode', id: 'A', label })
    await expect(input).toHaveCount(0)
    const drawn = await page.locator('main [data-mw-entity="node:A"] text').evaluateAll(texts =>
      texts.map(text => text.querySelectorAll(':scope > tspan[x]').length))
    if (drawn.length) expect(Math.max(...drawn)).toBeGreaterThan(1)
  })
}

const nestedMarkdown: [string, string, string][] = [
  ['Zed *it **both** it* end', 'both', 'Zed *it **both** it* end x'],
  ['Zed *all **of** it*', 'of', 'Zed *all **of** it x*'],
  ['Zed **all *of* it**', 'of', 'Zed **all *of* it x**'],
  ['Zed ***odd*** one', 'odd', 'Zed ***odd*** one x'],
  ['Zed __bold__ and _it_ word', 'bold', 'Zed __bold__ and _it_ word x'],
]

const markdownHosts = {
  node: (label: string) => `flowchart LR\n  A["\`${label}\`"] --> B[Next]\n`,
  edge: (label: string) => `flowchart LR\n  A[Start] -->|"\`${label}\`"| B[Next]\n`,
  subgraph: (label: string) => `flowchart TD\n  subgraph G["\`${label}\`"]\n    A[In]\n  end\n`,
}

for (const [kind, host] of Object.entries(markdownHosts)) {
  for (const [label, word, typedAtEnd] of nestedMarkdown) {
    test(`Markdown ${kind} ${label} keeps its markers when edited before, inside and after`, async ({ page }, { project }) => {
      const code = host(label)
      await mountDiagram(page, project.name, code, true)
      const input = page.locator('main [contenteditable=true]')
      const edits: [string, () => Promise<void>][] = [
        ['New ' + label, async () => {
          await page.keyboard.press('ControlOrMeta+Home')
          await page.keyboard.insertText('New ')
        }],
        [label.replace(word, word.slice(0, 1) + 'zz' + word.slice(1)), async () => {
          await input.evaluate((root, word) => {
            const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
              const at = (node as Text).data.indexOf(word)
              if (at < 0 || !node.parentElement?.closest('strong, em, b, i')) continue
              document.getSelection()!.collapse(node, at + 1)
              return
            }
            throw Error('No formatted ' + word)
          }, word)
          await page.keyboard.insertText('zz')
        }],
        [typedAtEnd, async () => {
          await page.keyboard.press('ControlOrMeta+End')
          await page.keyboard.insertText(' x')
        }],
      ]
      for (const [expected, edit] of edits) {
        const p = await point(page, 'Zed')
        await page.mouse.dblclick(p.x, p.y)
        await expect(input).toBeFocused()
        await page.evaluate(() => window.canvas.holdLiveWrites())
        await edit()
        await page.keyboard.press('Enter')
        await expect(input).toHaveCount(0)
        expect(await settledCode(page)).toBe(code.replace(label, () => expected))
        await page.evaluate(() => window.canvas.releaseLiveWrites())
        await page.keyboard.press('ControlOrMeta+z')
        expect(await settledCode(page)).toBe(code)
        await page.evaluate(() => window.canvas.settlePresses(true))
      }
    })
  }
}

for (const label of ['~~gone~~ x', 'see [1] now', 'x < 5 now', 'C:\\dir now', '**bold** [x] y', 'a &amp; b', 'a #35; b', 'say #quot;hi#quot; now']) {
  test(`a Markdown label with ${label} saves text typed at the end in its own spelling`, async ({ page }, { project }) => {
    const code = markdownHosts.node(label)
    await mountDiagram(page, project.name, code, true)
    const box = (await page.locator('main [data-mw-entity="node:A"]').first().boundingBox())!
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2)
    const input = page.locator('main [contenteditable=true]')
    await expect(input).toBeFocused()
    await page.evaluate(() => window.canvas.holdLiveWrites())
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.insertText(' z')
    await page.keyboard.press('Enter')
    await expect(input).toHaveCount(0)
    expect(await settledCode(page)).toBe(markdownHosts.node(label + ' z'))
  })
}

for (const [label, typed] of [
  ['Zed **b**<br>two', 'Zed **b**<br>two z'],
  ['Zed #quot;q#quot; **b**', 'Zed #quot;q#quot; **b z**'],
  ['Zed a &amp; b', 'Zed a &amp; b z'],
]) {
  test(`a Markdown subgraph title ${label} saves text typed at the end in its own spelling`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, markdownHosts.subgraph(label), true)
    const p = await point(page, 'Zed')
    await page.mouse.dblclick(p.x, p.y)
    const input = page.locator('main [contenteditable=true]')
    await expect(input).toBeFocused()
    await page.evaluate(() => window.canvas.holdLiveWrites())
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.insertText(' z')
    await page.keyboard.press('Enter')
    await expect(input).toHaveCount(0)
    expect(await settledCode(page)).toBe(markdownHosts.subgraph(typed))
  })
}

test('a Markdown save that Mermaid would draw with other formatting is refused', async ({ page }, { project }) => {
  const label = 'One **two** *three* __four__ _five_ six'
  const code = markdownHosts.node(label)
  await mountDiagram(page, project.name, code, true)
  const box = (await page.locator('main [data-mw-entity="node:A"]').first().boundingBox())!
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2)
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeFocused()
  await page.evaluate(() => window.canvas.holdLiveWrites())
  await input.evaluate(root => {
    const bold = [...root.querySelectorAll('strong, b')].find(el => el.textContent === 'four')!
    document.getSelection()!.collapse(bold.parentNode!, [...bold.parentNode!.childNodes].indexOf(bold))
  })
  await page.keyboard.insertText('_')
  await page.keyboard.press('Enter')
  if (project.name.startsWith('13.')) {
    await expect(page.getByRole('status')).toContainText('Cannot apply this edit safely')
    expect(await settledCode(page)).toBe(code)
  } else {
    await expect(input).toHaveCount(0)
    expect(await settledCode(page)).toBe(markdownHosts.node('One **two** *three* ___four__ _five_ six'))
  }
})

for (const [label, typed] of [
  ['Zed plain <b>html</b> tag', 'Zed plain <b>html</b> tag z'],
  ['1. **first** item', '1. **first** item z'],
  ['# **Head** line', '# **Head** line z'],
  ['- **dash** item', '- **dash** item z'],
  ['Zed *it new**both** it* z', 'Zed *it new**both** it* z z'],
]) {
  test(`a Markdown subgraph title ${label} saves text typed at the end exactly or refuses it`, async ({ page }, { project }) => {
    const code = markdownHosts.subgraph(label)
    await mountDiagram(page, project.name, code, true)
    const title = page.locator('main [data-mw-entity="subgraph:G"]').first().locator('.cluster-label, .pele-cluster-label, text').first()
    const box = (await title.boundingBox())!
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2)
    const input = page.locator('main [contenteditable=true]')
    if (await refusedAtOpen(page, input)) return expect(await settledCode(page)).toBe(code)
    await expect(input).toBeFocused()
    await page.evaluate(() => window.canvas.holdLiveWrites())
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.insertText(' z')
    await page.keyboard.press('Enter')
    const saved = await settledCode(page)
    if (saved === code) await expect(page.getByRole('status')).toContainText('Cannot apply this edit safely')
    else expect(saved).toBe(markdownHosts.subgraph(typed))
  })
}

async function refusedAtOpen(page: Page, input: Locator) {
  const refusal = page.getByRole('status').filter({ hasText: 'This label is drawn differently from its source' })
  await expect(input.or(refusal)).toHaveCount(1)
  return await refusal.count() > 0
}

const markdownCompat: [string, string][] = [
  ['Zed [x](http://e.f) **b**', 'z Zed [x](http://e.f) **b**'],
  ['a **b', 'z a **b'],
  ['a *b', 'z a *b'],
  ['a _b and __c', 'z a _b and __c'],
  ['**a *b** c*', '**z a *b** c*'],
  ['2 * 3 * 4', 'z 2 * 3 * 4'],
  ['Go **👍🏽 team** 👨‍👩‍👧 *now*', 'z Go **👍🏽 team** 👨‍👩‍👧 *now*'],
  ['a_b_c **d** __e__f', 'z a_b_c **d** __e__f'],
  ['Star \\* and **b\\_c** end', 'z Star \\* and **b\\_c** end'],
  ['a*b*c d*', 'z a*b*c d*'],
  ['a **** b', 'z a **** b'],
  ['a ****b**** c', 'z a ****b**** c'],
  ['plain <b>html</b> tag', 'z plain <b>html</b> tag'],
  ['1. **first** item', '1. **first** item z'],
  ['# **Head** line', '# **Head** line z'],
  ['- **dash** item', '- **dash** item z'],
  ['a #x; **c**', 'z a #x; **c**'],
]

for (const [label, typed] of markdownCompat) {
  test(`a Markdown label ${label} saves an edit exactly or refuses it, and saves it exactly on Mermaid 11 and 12`, async ({ page }, { project }) => {
    const code = markdownHosts.node(label)
    await mountDiagram(page, project.name, code, true)
    const box = (await page.locator('main [data-mw-entity="node:A"]').first().boundingBox())!
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2)
    const input = page.locator('main [contenteditable=true]')
    if (await refusedAtOpen(page, input)) return expect(await settledCode(page)).toBe(code)
    await expect(input).toBeFocused()
    await page.evaluate(() => window.canvas.holdLiveWrites())
    const shown = (await input.textContent())!.replace(/\s+/g, ' ').trim()
    const atEnd = typed.endsWith(' z')
    await page.keyboard.press(atEnd ? 'ControlOrMeta+End' : 'ControlOrMeta+Home')
    await page.keyboard.insertText(atEnd ? ' z' : 'z ')
    await page.keyboard.press('Enter')
    const legacy = project.name.startsWith('11.') || project.name.startsWith('12.')
    const saved = await settledCode(page)
    if (legacy || saved === markdownHosts.node(typed)) {
      expect(saved).toBe(markdownHosts.node(typed))
      await expect(input).toHaveCount(0)
    } else if (saved === code) {
      await expect(page.getByRole('status')).toContainText('Cannot apply this edit safely')
    } else {
      await expect(input).toHaveCount(0)
      const drawn = await page.locator('main [data-mw-entity="node:A"]').first().textContent()
      expect(drawn?.replace(/\s+/g, ' ').trim()).toBe(atEnd ? shown + ' z' : 'z ' + shown)
    }
  })
}

test('the toolbar stays off the border of a neighbouring class', async ({ page }, { project }) => {
  const code = cases.find(sample => sample.name === 'class')?.code
  if (!code) throw Error('Missing class sample')
  await page.addStyleTag({ content: 'body{margin:0} main{width:1155px!important;height:946.5px!important}' })
  await mountDiagram(page, project.name, code, true)
  const collisions = await page.evaluate(() => {
    const { editor } = window.canvas
    const svg = document.querySelector('main .mw-svg-host > svg')!
    const shapes = [...svg.querySelectorAll<SVGGraphicsElement>('[data-mw-entity^="class:"] :is(rect, polygon)')].flatMap(shape => {
      const box = shape.getBoundingClientRect()
      const matrix = shape.getScreenCTM()
      if (!box.width || !box.height || !matrix) return []
      const pad = parseFloat(getComputedStyle(shape).strokeWidth) * Math.hypot(matrix.a, matrix.b) / 2
      return [{ id: shape.closest('[data-mw-entity]')!.getAttribute('data-mw-entity')!, left: box.left - pad, top: box.top - pad, right: box.right + pad, bottom: box.bottom + pad }]
    })
    const found: string[] = []
    for (const id of new Set([...svg.querySelectorAll('[data-mw-entity]')].map(el => el.getAttribute('data-mw-entity')!))) {
      editor.setSelection([id])
      const bar = document.querySelector('.mw-popover:not([data-mw-obstructed])')?.getBoundingClientRect()
      if (!bar) continue
      for (const shape of shapes) {
        if (shape.id !== id && shape.left < bar.right && shape.right > bar.left && shape.top < bar.bottom && shape.bottom > bar.top) found.push(id + ' covers the border of ' + shape.id)
      }
    }
    return [...new Set(found)]
  })
  expect(collisions).toEqual([])
})

for (const sample of cases) {
  const { name, code, typeId, edit, edge, connect } = sample
  if (edit) test('toolbar leaves other hit areas clear: ' + name, async ({ page }, { project }) => {
    await page.addStyleTag({ content: 'body{margin:0} main{width:1155px!important;height:946.5px!important}' })
    await mountDiagram(page, project.name, code, true)
    const result = await page.evaluate(() => {
      const { editor } = window.canvas
      const svg = document.querySelector('main .mw-svg-host > svg')!
      const ids = new Set([...svg.querySelectorAll('[data-mw-entity]')].map(el => el.getAttribute('data-mw-entity')!))
      const collisions: string[] = []
      let checked = 0
      for (const id of ids) {
        editor.setSelection([id])
        const covered = window.canvas.underToolbar()
        if (!covered) continue
        checked++
        for (const other of covered) if (other !== id) collisions.push(id + ' covers ' + other)
      }
      return { checked, collisions }
    })
    expect(result.checked).toBeGreaterThan(0)
    expect(result.collisions).toEqual([])
    if (name === 'subgraphs' || name === 'journey') {
      await page.keyboard.press('Escape')
      await page.evaluate(() => window.canvas.editor.clearSelection())
      const journey = name === 'journey'
      const p = await point(page, journey ? 'Go upstairs' : 'Web app')
      await page.mouse.click(p.x, p.y)
      await expect(page.locator('.mw-popover')).toBeVisible()
      const q = await point(page, journey ? 'Go to work' : 'Client')
      await page.mouse.click(q.x, q.y)
      expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([journey ? 'item:2' : 'subgraph:client'])
    }
    expect(await settledCode(page)).toBe(code)
  })

  test.describe(name, () => {
    test.beforeEach(async ({ page }, { project }) => {
      const plugin = typeId === 'zenuml' && /^1[12]\./.test(project.name)
      await page.evaluate((args) => window.mount(args), { code, plugin, usePele: project.name === 'pele' })
      await page.waitForFunction(() => window.canvas.renders.length > 0)
      test.info().annotations.push({ type: 'canvas-render' })
      expect(await page.evaluate(() => window.canvas.editor.result.typeInfo?.id)).toBe(typeId)
      const result = await page.evaluate(() => window.canvas.renders[0])
      if (typeId === 'zenuml' && project.name === 'pele') {
        expect(result, 'Pele does not implement ZenUML').toEqual({
          ok: false, error: 'No diagram type detected for the given text.',
        })
        return
      }
      expect(result).toEqual({ code, ok: true })
      await expect(page.locator('.mw-svg-host > svg')).toBeVisible()
    })

    if (edit) test('double-click every visible caption', async ({ page }) => {
      const labels = await page.evaluate(labelCenters)
      for (const label of labels) {
        await page.mouse.dblclick(label.x, label.y)
        await page.keyboard.press('End')
        const info = await page.evaluate(bounds => {
          window.canvas.startCaptions(bounds)
          const el = document.activeElement
          return { value: el instanceof HTMLElement && el.isContentEditable ? el.textContent : null, selection: window.canvas.editor.selection }
        }, label.bounds)
        await page.keyboard.press('Home')
        await page.keyboard.press('ArrowRight')
        await page.keyboard.press('End')
        const frames = await page.evaluate(() => window.canvas.endCaptions())
        expect.soft(info, JSON.stringify(label)).toEqual({ value: label.value, selection: [label.id] })
        expect.soft(frames.filter(Boolean), JSON.stringify(label)).toEqual([])
        await page.keyboard.press('Escape')
        await page.keyboard.press('Escape')
      }
      expect(await settledCode(page)).toBe(code)
      console.log('clicked', name, labels.length)
    })

    test(edit ? 'correlate, select and edit' : 'view only', async ({ page }, { project }) => {
      const found = await page.locator('.mw-svg-host [data-mw-entity]').evaluateAll(correlations)
      const tags = [...new Set(found.map((el) => el.entity))]
      expect.soft(found.filter((el) => !el.exists)).toEqual([])
      const legacy = project.name.startsWith('11.') || project.name.startsWith('12.')
      const pele = project.name === 'pele'
      const expected = pele ? peleCoverage[name] ?? sample : sample
      if (!legacy && !pele) {
        const wrong = found.filter(el => {
          const id = expectedIdentity(typeId, el.entity)
          return el.identity && (firstOnRow[el.identity] ?? el.identity) !== (el.source ? id.replace(/^link:/, 'node:').split('->')[0] : el.sink ? 'node:' + id.split('->')[1] : id)
        })
        expect.soft(wrong, 'incorrect Mermaid identities').toEqual([])
      }
      console.log(name, tags.length, expected.gap ?? '')
      expect.soft(tags, expected.gap).toHaveLength(expected.count)
      if (expected.partial) expect.soft(tags.sort(), expected.gap).toEqual([...expected.partial].sort())
      if (!legacy && typeId === 'sankey') {
        for (const id of ['item:2', 'item:3', 'item:4', 'item:5']) {
          const ribbon = page.locator(pele
            ? `path.pele-sankey-link[data-mw-entity="${id}"]`
            : `g.link[data-mw-entity="${id}"] > path:not([data-mw-hit-overlay])`)
          if (id === 'item:2') {
            const p = await ribbon.evaluate(pathPoint)
            await page.mouse.click(p.x, p.y - 2)
          } else if (pele) await ribbon.click()
          else {
            const p = await ribbon.evaluate(pathPoint)
            await page.mouse.click(p.x, p.y)
          }
          expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([id])
          await expect(page.getByTitle('Edit text', { exact: true })).toBeEnabled()
          await page.keyboard.press('Escape')
        }
      }
      if (edit) {
        const ribbon = !legacy && typeId === 'sankey'
          ? pele ? `.mw-svg-host path.pele-sankey-link[data-id="Agricultural 'waste'->Bio-conversion"]`
            : `.mw-svg-host [data-ast="${expectedIdentity(typeId, edit.entity)}"] > path`
          : undefined
        await rename(page, edit, ribbon)
      } else expect(await page.evaluate(() => window.canvas.changes)).toEqual([])
    })

    if (rows[name]) test('edit row', async ({ page }) => rename(page, rows[name]))

    if (name === 'sequence')
      test('set participant type', async ({ page }) => {
        const { x, y } = await point(page, 'Alice Smith')
        await page.mouse.click(x, y)
        expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['participant:Alice'])
        await page.getByTitle('Participant type', { exact: true }).click()
        expect(await page.evaluate(() => window.canvas.changes)).toEqual([])
        await page.getByTitle('database', { exact: true }).click()
        await checkEdit(page, { type: 'seq.setParticipantType', id: 'Alice', ptype: 'database' })
        await expect(page.locator('.mw-svg-host').getByText('Alice Smith', { exact: true }).first()).toBeVisible()
      })

    if (edge)
      test('select edge line', async ({ page }) => {
        const path = page
          .locator(
            '.mw-svg-host svg :is(path.flowchart-link, path.transition, path.relation, path.relationshipLine, g[data-ast^="e:"] > path, g.pele-edge > path:not(.pele-marker)):not([data-mw-hit-overlay])',
          )
          .first()
        const { x, y } = await path.evaluate(pathPoint)
        await page.mouse.click(x, y)
        expect(await page.evaluate(() => window.canvas.changes)).toEqual([])
        expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([edge])
      })

    if (connect)
      test('drag to connect', async ({ page }) => {
        const to = await point(page, connect.to)
        let from = await point(page, connect.from)
        if (typeId === 'sequence') {
          const start = await page.locator('.mw-svg-host :is(line.actor-line, path.pele-lifeline)').evaluateAll((lines, x) => {
            const line = lines.map((el) => el.getBoundingClientRect()).find((rect) => Math.abs(rect.x - x) < 16)
            if (!line) throw new Error('Missing source lifeline')
            return { x: line.x, y: line.y + 10 }
          }, from.x)
          await page.mouse.move(start.x, start.y)
          const button = page.getByTitle('Click to insert here · drag to another participant to connect').first()
          await expect(button).toBeVisible()
          from = await button.evaluate((el) => {
            const r = el.getBoundingClientRect()
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
          })
        } else {
          await page.keyboard.down('Alt')
        }
        await page.mouse.move(from.x, from.y)
        await page.mouse.down()
        await page.mouse.move(to.x, to.y, { steps: 5 })
        await page.mouse.up()
        if (typeId !== 'sequence') await page.keyboard.up('Alt')
        await checkEdit(page, connect.op)
        if (typeId === 'flowchart') {
          const [id] = await page.evaluate(() => window.canvas.editor.selection)
          expect(id).toBe('edge:A->D#0')
          const edge = page.locator(`path[data-mw-hit-overlay="${id}"]`)
          const box = await edge.evaluate(el => {
            if (!(el instanceof SVGPathElement)) throw Error('Missing hit band')
            const { x, y, width, height } = el.getBBox()
            const { a, b, c, d, e, f } = el.getScreenCTM()!
            const corners = [[x, y], [x + width, y], [x, y + height], [x + width, y + height]].map(([px, py]) => [a * px + c * py + e, b * px + d * py + f])
            const xs = corners.map(([px]) => px)
            const ys = corners.map(([, py]) => py)
            const radius = parseFloat(getComputedStyle(el).strokeWidth) * Math.hypot(a, b) / 2
            const left = Math.min(...xs) - radius
            const top = Math.min(...ys) - radius
            return new DOMRect(left, top, Math.max(...xs) + radius - left, Math.max(...ys) + radius - top).toJSON()
          })
          const toolbar = await page.locator('.mw-popover').evaluate(el => el.getBoundingClientRect().toJSON())
          const gap = (a: DOMRect, b: DOMRect) =>
            Math.max(a.left - b.right, b.left - a.right, a.top - b.bottom, b.top - a.bottom)
          expect(gap(toolbar, box)).toBeCloseTo(8, 0)
          if (toolbar.left >= box.right || toolbar.right <= box.left) {
            expect(toolbar.y + toolbar.height / 2).toBeCloseTo(box.y + box.height / 2, 0)
          } else expect(toolbar.x + toolbar.width / 2).toBeCloseTo(box.x + box.width / 2, 0)
          const nodes = await page.locator('[data-mw-entity^="node:"]').evaluateAll(elements =>
            elements.map(el => el.getBoundingClientRect().toJSON()))
          for (const node of nodes) expect(gap(toolbar, node)).toBeGreaterThanOrEqual(0)
        }
        if (typeId === 'sequence') await page.keyboard.press('Enter')
        await page.keyboard.press('ControlOrMeta+z')
        expect(await settledCode(page)).toBe(code)
      })
  })
}

const liveLabels = [
  { kind: 'flowchart node', code: 'flowchart TD\n A[Customer order] --> B[Done]', label: 'Customer order' },
  { kind: 'flowchart edge', code: 'flowchart TD\n A[Start] -->|ship it| B[Done]', label: 'ship it' },
  { kind: 'state', code: 'stateDiagram-v2\n state "Waiting room" as Idle\n Idle --> Busy', label: 'Waiting room' },
  { kind: 'state transition', code: 'stateDiagram-v2\n Idle --> Busy : start job', label: 'start job' },
]

for (const { kind, code, label } of liveLabels) {
  test('typing writes live before Enter: ' + kind, async ({ page }, { project }) => {
    test.skip(project.name === 'pele', 'Pele labels commit on Enter only')
    await mountDiagram(page, project.name, code)
    await page.evaluate(() => {
      const timing = { typed: 0, changed: 0 }
      Object.assign(window, { liveTiming: timing })
      document.addEventListener('input', () => {
        timing.typed = performance.now()
        timing.changed = 0
      }, true)
      window.canvas.editor.on('change', () => { timing.changed ||= performance.now() })
    })
    const input = page.locator('main [contenteditable=true]')
    const open = async (text: string) => {
      const { x, y } = await point(page, text)
      await page.mouse.dblclick(x, y)
      await expect(input).toBeFocused()
      await page.keyboard.press('ControlOrMeta+a')
    }
    const typeLive = async (text: string) => {
      await page.keyboard.type(text)
      const delay = await page.evaluate(async () => {
        const { liveTiming } = window as unknown as { liveTiming: { typed: number; changed: number } }
        while (!liveTiming.changed) await new Promise(resolve => setTimeout(resolve, 20))
        return Math.round(liveTiming.changed - liveTiming.typed)
      })
      await expect(input).toBeFocused()
      return delay
    }
    const written = (text: string) => page.evaluate(() => window.canvas.editor.code).then(source => source.includes(text))

    await open(label)
    const delay = await typeLive('Live edit')
    expect(await written('Live edit'), 'source before Enter').toBe(true)
    test.info().annotations.push({ type: 'live-commit-ms', description: `${project.name} ${kind}: ${delay}` })
    console.log(`live commit ${project.name} ${kind}: +${delay}ms after the last keystroke`)
    const rendered = await page.evaluate(() => window.canvas.renders.length)
    await page.keyboard.press('Escape')
    await expect(input).toHaveCount(0)
    expect(await settledCode(page)).toBe(code)

    await page.waitForFunction(([code, rendered]) =>
      window.canvas.renders.slice(rendered).some(render => render.ok && render.code === code), [code, rendered] as const)
    await page.evaluate(() => window.canvas.settlePresses())
    await expect.poll(() => point(page, label).then(() => true, () => false)).toBe(true)
    await open(label)
    await typeLive('Live')
    await typeLive(' edi')
    await page.keyboard.type('t')
    await page.keyboard.press('Enter')
    await expect(input).toHaveCount(0)
    const edited = await settledCode(page)
    expect(edited).toContain('Live edit')
    await page.evaluate(() => window.canvas.editor.undo())
    expect(await settledCode(page)).toBe(code)
    await page.evaluate(() => window.canvas.editor.redo())
    expect(await settledCode(page)).toBe(edited)
  })
}

const pausedLabels = [
  { kind: 'flowchart node', code: 'flowchart TD\n A[Customer order] --> B[Done]', first: 'Done', second: 'Customer order', state: false },
  { kind: 'flowchart edge', code: 'flowchart TD\n A[Start] -->|ship it| B[Done]', first: 'Done', second: 'ship it', state: false },
  { kind: 'state', code: 'stateDiagram-v2\n state "Waiting room" as Idle\n state "Busy now" as Busy\n Idle --> Busy', first: 'Busy now', second: 'Waiting room', state: true },
  { kind: 'state transition', code: 'stateDiagram-v2\n Idle --> Busy : start job\n Busy --> Idle : stop job', first: 'stop job', second: 'start job', state: true },
]

function skipUnrefused(projectName: string, state: boolean) {
  test.skip(projectName === 'pele', 'Pele labels write on Enter only')
  test.skip(state && /^1[12]\./.test(projectName), 'Mermaid 11 and 12 accept a typed \\n in state text, so that pause is not refused')
}

async function pauseRefused(page: Page, projectName: string, code: string, first: string, second: string) {
  await mountDiagram(page, projectName, code, true)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  const input = page.locator('main [contenteditable=true]')
  const open = async (text: string) => {
    const { x, y } = await point(page, text)
    await page.mouse.dblclick(x, y)
    await expect(input).toBeFocused()
    await page.keyboard.press('End')
  }
  await open(first)
  await page.keyboard.insertText(' one')
  await page.keyboard.press('Enter')
  await expect(input).toHaveCount(0)
  const renamed = await settledCode(page)
  expect(renamed).toContain(first + ' one')
  await page.evaluate(() => window.canvas.settlePresses())
  await expect.poll(() => point(page, second).then(() => true, () => false)).toBe(true)
  await open(second)
  await page.keyboard.type(' good')
  await page.evaluate(() => window.canvas.releaseLiveWrites())
  const good = await settledCode(page)
  expect(good, 'the pause writes live').toContain(second + ' good')
  await page.evaluate(() => window.canvas.holdLiveWrites())
  await page.keyboard.type('\\n')
  await page.evaluate(() => window.canvas.releaseLiveWrites())
  expect(await settledCode(page), 'the refused pause keeps the last accepted text').toBe(good)
  await expect(page.locator('main [role=status]')).toBeEmpty()
  await expect(input).toBeFocused()
  await expect(input).toContainText(second + ' good\\n')
  await page.evaluate(() => window.canvas.holdLiveWrites())
  return { input, renamed, good }
}

for (const { kind, code, first, second, state } of pausedLabels) {
  test('a refused pause is not a submission and undo keys stay in the text: ' + kind, async ({ page }, { project }) => {
    skipUnrefused(project.name, state)
    const { input, renamed, good } = await pauseRefused(page, project.name, code, first, second)
    await page.keyboard.press('ControlOrMeta+z')
    await expect(input).toBeFocused()
    await expect(input).not.toContainText('\\n')
    expect(await settledCode(page)).toBe(good)
    expect(good).toContain(first + ' one')
    await page.keyboard.press('ControlOrMeta+Shift+z')
    await expect(input).toBeFocused()
    await expect(input).toContainText('\\n')
    await page.keyboard.press('Enter')
    await expect(page.locator('main [role=status]')).toContainText('Cannot')
    await page.keyboard.press('ControlOrMeta+z')
    await expect(input).toBeFocused()
    await expect(input).not.toContainText('\\n')
    expect(await settledCode(page)).toContain(first + ' one')
    expect(renamed).toContain(first + ' one')
  })

  test('a corrected refused pause commits as one undo step: ' + kind, async ({ page }, { project }) => {
    skipUnrefused(project.name, state)
    const { input, renamed } = await pauseRefused(page, project.name, code, first, second)
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Backspace')
    await page.keyboard.type(' fine')
    await page.keyboard.press('Enter')
    await expect(input).toHaveCount(0)
    expect(await settledCode(page)).toContain(second + ' good fine')
    await page.evaluate(() => window.canvas.editor.undo())
    expect(await settledCode(page)).toBe(renamed)
  })

  test('Escape after a refused pause restores the source quietly: ' + kind, async ({ page }, { project }) => {
    skipUnrefused(project.name, state)
    const { input, renamed } = await pauseRefused(page, project.name, code, first, second)
    await page.keyboard.press('Escape')
    await expect(input).toHaveCount(0)
    expect(await settledCode(page)).toBe(renamed)
    await expect(page.locator('main [role=status]')).toBeEmpty()
  })
}

test('a held composition never writes live until it ends', async ({ page, browserName }, { project }) => {
  test.skip(browserName !== 'chromium', 'Chromium drives the composition through CDP')
  test.skip(project.name === 'pele', 'Pele labels write on Enter only')
  const code = 'flowchart TD\n A[Order] --> B[Done]'
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  const input = page.locator('main [contenteditable=true]')
  const { x, y } = await point(page, 'Order')
  await page.mouse.dblclick(x, y)
  await expect(input).toBeFocused()
  await page.keyboard.press('End')
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.imeSetComposition', { text: 'か', selectionStart: 1, selectionEnd: 1 })
  await cdp.send('Input.imeSetComposition', { text: 'かな', selectionStart: 2, selectionEnd: 2 })
  await page.evaluate(() => window.canvas.releaseLiveWrites())
  expect(await settledCode(page), 'no live write while composing').toBe(code)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  await cdp.send('Input.insertText', { text: '仮名' })
  await page.evaluate(() => window.canvas.releaseLiveWrites())
  expect(await settledCode(page), 'the pause after the composition writes').toBe(code.replace('Order', 'Order仮名'))
  await expect(input).toBeFocused()
})

for (const { kind, code, press, options } of [
  { kind: 'a node', code: 'flowchart TD\n A[Order] --> B[Done]', press: 'Order', options: true },
  { kind: 'an edge', code: 'flowchart TD\n A[Start] -->|Order| B[Done]', press: 'Order', options: true },
  { kind: 'a message', code: 'sequenceDiagram\n A->>B: Order', press: 'Order', options: false },
]) {
  const open = async (page: Page, project: string) => {
    await mountDiagram(page, project, code, options)
    await page.evaluate(() => window.canvas.holdLiveWrites())
    const { x, y } = await point(page, press)
    await page.mouse.dblclick(x, y)
    const input = page.locator('main [contenteditable=true]')
    await expect(input).toBeFocused()
    await page.keyboard.press('End')
    await page.keyboard.type(' ')
    return input
  }

  test(`typing goes on behind text inserted after a space in ${kind}`, async ({ page }, { project }) => {
    const input = await open(page, project.name)
    await page.keyboard.insertText('from the ')
    await page.keyboard.type('dock')
    await expect(input).toHaveText('Order from the dock')
    await page.keyboard.press('Enter')
    expect(await settledCode(page)).toBe(code.replace('Order', 'Order from the dock'))
  })

  test(`redoing text inserted after a space puts the caret behind it in ${kind}`, async ({ page }, { project }) => {
    const input = await open(page, project.name)
    for (const letter of 'É é') await page.keyboard.insertText(letter)
    await expect(input).toHaveText('Order É é')
    for (let i = 0; i < 4; i++) await page.keyboard.press('ControlOrMeta+z')
    await expect(input).toHaveText('Order')
    for (let i = 0; i < 4; i++) await page.keyboard.press('ControlOrMeta+Shift+z')
    await page.keyboard.type('clairs')
    await expect(input).toHaveText('Order É éclairs')
  })
}

test('a label being typed waits for its own pause when someone else changes the diagram', async ({ page }, { project }) => {
  test.skip(project.name === 'pele', 'Pele labels write on Enter only')
  const code = 'flowchart TD\n A[Order] --> B[Done]'
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  const { x, y } = await point(page, 'Order')
  await page.mouse.dblclick(x, y)
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeFocused()
  await page.keyboard.press('End')
  await page.keyboard.type('Zq')
  for (const word of ['Next', 'Last']) {
    await page.evaluate(word => window.canvas.editor.setCode(window.canvas.editor.code.replace(/B\[\w+\]/, `B[${word}]`), 'external'), word)
    expect(await settledCode(page)).toBe(code.replace('Done', word))
  }
  await page.evaluate(() => window.canvas.releaseLiveWrites())
  expect(await settledCode(page)).toBe(code.replace('Order', 'OrderZq').replace('Done', 'Last'))
  await expect(input).toBeFocused()
})

test('a word being composed is not written when someone else changes the diagram', async ({ page, browserName }, { project }) => {
  test.skip(browserName !== 'chromium', 'Chromium drives the composition through CDP')
  const code = 'flowchart TD\n A[Order] --> B[Done]'
  const outside = code.replace('Done', 'Next')
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  const { x, y } = await point(page, 'Order')
  await page.mouse.dblclick(x, y)
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeFocused()
  await page.keyboard.press('End')
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.imeSetComposition', { text: 'かな', selectionStart: 2, selectionEnd: 2 })
  await page.evaluate(code => window.canvas.editor.setCode(code, 'external'), outside)
  expect(await settledCode(page)).toBe(outside)
  await expect(input).toHaveText('Orderかな')
  await cdp.send('Input.insertText', { text: '仮名' })
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(outside.replace('Order', 'Order仮名'))
})

test('a label opened again after Enter is written when someone else changes the diagram', async ({ page }, { project }) => {
  test.skip(project.name === 'pele', 'Pele labels write on Enter only')
  const code = 'flowchart TD\n A[Order] --> B[Done]'
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  const { x, y } = await point(page, 'Order')
  await page.mouse.dblclick(x, y)
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeFocused()
  await page.keyboard.press('End')
  await page.keyboard.type('Zq')
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.press('Enter')
  await input.focus()
  await page.keyboard.press('End')
  await page.keyboard.type(' ')
  const outside = code.replace('Done', 'Next')
  await page.evaluate(code => window.canvas.editor.setCode(code, 'external'), outside)
  await page.evaluate(() => window.canvas.resumeValidation())
  await page.evaluate(() => window.canvas.releaseLiveWrites())
  expect(await settledCode(page)).toBe(outside.replace('Order', 'OrderZq'))
})

const imeEditors = [
  { kind: 'node', code: 'flowchart TD\n A[Order] --> B[Done]', label: 'Order', word: 'Order' },
  { kind: 'edge', code: 'flowchart TD\n A[Start] -->|ship it| B[Done]', label: 'ship it', word: 'it' },
  { kind: 'source editor', code: 'flowchart TD\n A[fa:fa-car Drive] --> B[Done]', label: null, word: 'Drive' },
  { kind: 'class member', code: 'classDiagram\n class Ledger {\n +int age\n }', label: '+int age', word: 'age' },
  { kind: 'ER cell', code: erHandoff, label: 'email', word: 'email' },
  { kind: 'sequence message', code: 'sequenceDiagram\n A->>B: Hello', label: 'Hello', word: 'Hello' },
]

async function composingKey(page: Page, key: string, legacy: boolean) {
  await page.evaluate(({ key, legacy }) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, isComposing: !legacy })
    if (legacy) Object.defineProperty(event, 'keyCode', { value: 229 })
    document.activeElement?.dispatchEvent(event)
  }, { key, legacy })
}

for (const { kind, code, label, word } of imeEditors) {
  for (const key of ['Enter', 'Escape']) {
    test(`an IME ${key} stays in the composition: ${kind}`, async ({ page }, { project }) => {
      await mountDiagram(page, project.name, code, true)
      await page.evaluate(() => window.canvas.holdLiveWrites())
      const input = page.locator('main [contenteditable=true]')
      if (label) {
        const { x, y } = await point(page, label)
        await page.mouse.dblclick(x, y)
      } else await page.locator('main [data-mw-entity="node:A"]').first().dblclick()
      await expect(input).toBeFocused()
      await page.keyboard.press('End')
      await page.keyboard.insertText('X')
      await composingKey(page, key, false)
      if (key === 'Enter') await composingKey(page, key, true)
      await expect(input).toBeFocused()
      await expect(input).toContainText(word + 'X')
      expect(await settledCode(page)).toBe(code)
      await expect(page.locator('main [role=status]')).toBeEmpty()
      await page.keyboard.press('Enter')
      await expect(input).toHaveCount(0)
      expect(await settledCode(page)).toContain(word + 'X')
    })
  }
}

test('an IME Enter in a queued label waits for the composition', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A[Start] --> B[End]'
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  const input = page.locator('main [contenteditable=true]')
  const p = await point(page, 'Start')
  const q = await point(page, 'End')
  await page.mouse.dblclick(p.x, p.y)
  await expect(input).toBeFocused()
  await page.keyboard.press('End')
  await page.keyboard.insertText('Rn')
  await page.evaluate(() => window.canvas.holdValidation())
  await page.keyboard.press('Enter')
  await page.mouse.dblclick(q.x, q.y)
  await expect(page.locator('textarea[aria-label="Edit label"]')).toBeFocused()
  await composingKey(page, 'Enter', true)
  await composingKey(page, 'Escape', false)
  await expect(page.locator('textarea[aria-label="Edit label"]')).toBeFocused()
  await page.evaluate(() => window.canvas.resumeValidation())
  await expect(input).toHaveText('End')
  await expect(input).toBeFocused()
  expect(await settledCode(page)).toBe(code.replace('Start', 'StartRn'))
})

test('a real composition Enter does not commit the label', async ({ page, browserName }, { project }) => {
  test.skip(browserName !== 'chromium', 'Chromium drives the composition through CDP')
  const code = 'flowchart TD\n A[Order] --> B[Done]'
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  const input = page.locator('main [contenteditable=true]')
  const { x, y } = await point(page, 'Order')
  await page.mouse.dblclick(x, y)
  await expect(input).toBeFocused()
  await page.keyboard.press('End')
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.imeSetComposition', { text: 'かな', selectionStart: 2, selectionEnd: 2 })
  await page.keyboard.press('Enter')
  await expect(input).toBeFocused()
  expect(await settledCode(page)).toBe(code)
  await cdp.send('Input.insertText', { text: '仮名' })
  await page.keyboard.press('Enter')
  await expect(input).toHaveCount(0)
  expect(await settledCode(page)).toContain('Order仮名')
})

const flowPairs = 'flowchart TD\n A[Alpha] -->|link| B[Beta]\n B -->|next| C[Gamma]'
const statePairs = 'stateDiagram-v2\n state "Waiting room" as Idle\n Idle --> Busy : start job\n state "Far away" as Far'
const classPairs = 'classDiagram\n class Ledger {\n +int age\n }\n class Book\n Ledger --> Book : uses it'
const sequencePairs = 'sequenceDiagram\n participant A as Alice\n A->>B: Hello\n Note over A: note text'
const editorPairs = [
  { name: 'node to edge', code: flowPairs, first: 'Beta', second: 'link', remove: true },
  { name: 'edge to node', code: flowPairs, first: 'link', second: 'Gamma', remove: true },
  { name: 'edge to edge', code: flowPairs, first: 'link', second: 'next', remove: true },
  { name: 'node to node', code: flowPairs, first: 'Alpha', second: 'Gamma', remove: true },
  { name: 'subgraph title to node', code: 'flowchart TD\n subgraph team [Team area]\n A[Start]\n end\n A --> B[End]', first: 'Team area', second: 'End', remove: true },
  { name: 'state to transition', code: statePairs, first: 'Waiting room', second: 'start job', remove: true },
  { name: 'transition to state', code: statePairs, first: 'start job', second: 'Far away', remove: true },
  { name: 'class name to member', code: classPairs, first: 'Book', second: '+int age', remove: false },
  { name: 'member to relation', code: classPairs, first: '+int age', second: 'uses it', remove: true },
  { name: 'participant to message', code: sequencePairs, first: 'Alice', second: 'Hello', remove: true },
  { name: 'message to note', code: sequencePairs, first: 'Hello', second: 'note text', remove: true },
]

for (const { name, code, first, second, remove } of editorPairs) {
  for (const close of ['Enter', 'Escape']) {
    test(`the open editor owns the selection: ${name}, ${close}`, async ({ page }, { project }) => {
      await mountDiagram(page, project.name, code, true)
      await page.evaluate(() => window.canvas.holdLiveWrites())
      const input = page.locator('main [contenteditable=true]')
      const entityAt = (text: string) => point(page, text).then(p => page.evaluate(({ x, y }) =>
        document.elementFromPoint(x, y)?.closest('[data-mw-entity]')?.getAttribute('data-mw-entity') ?? null, p))
      const firstId = await entityAt(first)
      const secondId = await entityAt(second)
      if (!firstId || !secondId || firstId === secondId) throw Error(`Labels ${first} and ${second} need two entities`)
      const selection = () => page.evaluate(() => window.canvas.editor.selection)
      const open = async (text: string) => {
        const p = await point(page, text)
        await page.mouse.dblclick(p.x, p.y)
        await expect(input).toBeFocused()
        await page.keyboard.press('End')
      }
      await open(first)
      await page.keyboard.insertText('A')
      await open(second)
      await expect(input).toHaveCount(1)
      await expect(input).toContainText(second)
      await expect.poll(selection, 'after opening').toEqual([secondId])
      await page.keyboard.insertText('B')
      await page.evaluate(() => window.canvas.releaseLiveWrites())
      expect(await selection(), 'after a live write').toEqual([secondId])
      await page.keyboard.press(close)
      await expect(input).toHaveCount(0)
      await settledCode(page)
      expect(await selection(), 'after ' + close).toEqual([secondId])
      await expect.poll(() => page.evaluate(() =>
        (window.canvas.view as unknown as { popover: { activeOwner?: string } }).popover.activeOwner), 'toolbar owner').toBe(secondId)
      if (!remove) return
      await page.keyboard.press('Delete')
      await settledCode(page)
      expect(await page.evaluate(id => window.canvas.editor.entityExists(id), secondId), 'Delete removes the edited item').toBe(false)
      expect(await page.evaluate(id => window.canvas.editor.entityExists(id), firstId), 'Delete keeps the first item').toBe(true)
    })
  }
}

const wrappingText = 'with several more words that wrap on to another line'
const freshCaptions = [
  { kind: 'edge', code: 'flowchart TD\n A[Start] --> B[Done]', labelled: 'flowchart TD\n A[Start] -->|old text| B[Done]', id: 'edge:A->B#0' },
  { kind: 'transition', code: 'stateDiagram-v2\n Idle --> Busy', labelled: 'stateDiagram-v2\n Idle --> Busy : old text', id: 'trans:Idle->Busy#0' },
]

for (const { kind, code, labelled, id } of freshCaptions) {
  for (const start of ['empty', 'cleared', 'pasted'] as const) {
    test(`typed spaces survive a wrapping ${start} ${kind} caption`, async ({ page }, { project }) => {
      await mountDiagram(page, project.name, start === 'cleared' ? labelled : code, true)
      await page.evaluate(() => window.canvas.holdLiveWrites())
      const input = page.locator('main [contenteditable=true]')
      if (start === 'cleared') {
        const p = await point(page, 'old text')
        await page.mouse.dblclick(p.x, p.y)
        await expect(input).toBeFocused()
        await page.keyboard.press('ControlOrMeta+a')
        await page.keyboard.press('Backspace')
      } else {
        const p = await page.locator(`main path[data-mw-entity="${id}"]`).first().evaluate(pathPoint)
        await page.mouse.dblclick(p.x, p.y)
        await expect(input).toBeFocused()
      }
      if (start === 'pasted') await page.keyboard.insertText(wrappingText)
      else await page.keyboard.type(wrappingText, { delay: 20 })
      await page.evaluate(() => window.canvas.settleLayout())
      expect((await input.textContent())?.replaceAll('\u00a0', ' ')).toBe(wrappingText)
      await page.keyboard.press('Enter')
      await expect(input).toHaveCount(0)
      expect(await settledCode(page)).toContain(wrappingText)
    })
  }
}

async function labelState(page: Page) {
  return page.locator('main [contenteditable=true]').evaluate(el => {
    const selection = document.getSelection()
    let caret = -1
    if (selection?.rangeCount && el.contains(selection.anchorNode)) {
      const range = document.createRange()
      range.selectNodeContents(el)
      range.setEnd(selection.getRangeAt(0).startContainer, selection.getRangeAt(0).startOffset)
      caret = range.toString().length
    }
    return { text: el.textContent?.replaceAll('\u00a0', ' '), html: el.innerHTML, caret }
  })
}

async function openAlpha(page: Page, projectName: string, code = 'flowchart TD\n A[Alpha] --> C[Gamma]', label = 'Alpha') {
  await mountDiagram(page, projectName, code, true)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  const p = await point(page, label)
  await page.mouse.dblclick(p.x, p.y)
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeFocused()
  await page.keyboard.press('End')
  return input
}

test('undo in a label never reaches a code pane', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A[Alpha] --> C[Gamma]'
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => window.canvas.addCodePane())
  const pane = page.locator('.cm-content')
  await pane.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.type(' typed')
  const typed = code.replace('Gamma', 'Gamma typed')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(typed)
  await page.waitForFunction(code => window.canvas.renders.some(r => r.ok && r.code === code), typed)
  await page.evaluate(() => window.canvas.settlePresses())
  const p = await point(page, 'Alpha')
  await page.mouse.dblclick(p.x, p.y)
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeFocused()
  for (const key of ['ControlOrMeta+z', 'ControlOrMeta+z', 'ControlOrMeta+Shift+z']) {
    await page.keyboard.press(key)
    await expect(input).toBeFocused()
    await expect(input).toHaveText('Alpha')
    expect(await settledCode(page)).toBe(typed)
  }
  await page.keyboard.press('Escape')
  expect(await settledCode(page)).toBe(typed)
})

test('label undo and redo stop at the ends and restore the caret', async ({ page }, { project }) => {
  const input = await openAlpha(page, project.name)
  await stopClock(page)
  await page.keyboard.type('abc')
  await page.keyboard.press('Home')
  await page.keyboard.type('X')
  expect(await labelState(page)).toMatchObject({ text: 'XAlphaabc', caret: 1 })
  await page.keyboard.press('ControlOrMeta+z')
  expect(await labelState(page)).toMatchObject({ text: 'Alphaabc', caret: 0 })
  await page.keyboard.press('ControlOrMeta+z')
  expect(await labelState(page)).toMatchObject({ text: 'Alpha', caret: 5 })
  await page.keyboard.press('ControlOrMeta+z')
  expect(await labelState(page)).toMatchObject({ text: 'Alpha' })
  await expect(input).toBeFocused()
  await page.keyboard.press('ControlOrMeta+Shift+z')
  expect(await labelState(page)).toMatchObject({ text: 'Alphaabc', caret: 8 })
  await page.keyboard.press('Control+y')
  expect(await labelState(page)).toMatchObject({ text: 'XAlphaabc', caret: 1 })
  await page.keyboard.press('ControlOrMeta+Shift+z')
  expect(await labelState(page)).toMatchObject({ text: 'XAlphaabc' })
  await expect(input).toBeFocused()
  await page.clock.resume()
  await page.keyboard.press('Enter')
  await expect(input).toHaveCount(0)
  expect(await settledCode(page)).toBe('flowchart TD\n A[XAlphaabc] --> C[Gamma]')
})

test('label undo goes back through the live write path', async ({ page }, { project }) => {
  test.skip(project.name === 'pele', 'Pele labels write on Enter only')
  const code = 'flowchart TD\n A[Alpha] --> C[Gamma]'
  const input = await openAlpha(page, project.name, code)
  await page.keyboard.type('abc')
  await page.evaluate(() => window.canvas.releaseLiveWrites())
  expect(await settledCode(page)).toBe(code.replace('Alpha', 'Alphaabc'))
  await page.evaluate(() => window.canvas.holdLiveWrites())
  await page.keyboard.press('ControlOrMeta+z')
  await expect(input).toHaveText('Alpha')
  await page.evaluate(() => window.canvas.releaseLiveWrites())
  expect(await settledCode(page)).toBe(code)
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await expect(input).toHaveText('Alphaabc')
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(code.replace('Alpha', 'Alphaabc'))
  await page.evaluate(() => window.canvas.editor.undo())
  expect(await settledCode(page)).toBe(code)
})

test('label undo after a refused Enter keeps the label open', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A[Alpha] --> C[Gamma]'
  const input = await openAlpha(page, project.name, code)
  await page.keyboard.type('\\n')
  await page.keyboard.press('Enter')
  await expect(page.locator('main [role=status]')).toContainText('Cannot')
  await page.keyboard.press('ControlOrMeta+z')
  await expect(input).toBeFocused()
  await expect(input).toHaveText('Alpha')
  expect(await settledCode(page)).toBe(code)
})

test('label undo removes a paste on its own', async ({ page }, { project }) => {
  await openAlpha(page, project.name)
  await stopClock(page)
  await page.keyboard.type('ab')
  await page.locator('main [contenteditable=true]').evaluate(el => {
    el.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertFromPaste', bubbles: true, cancelable: true }))
    const selection = document.getSelection()
    if (!selection?.rangeCount) throw Error('Missing caret')
    const range = selection.getRangeAt(0)
    const text = document.createTextNode('XY')
    range.insertNode(text)
    range.setStartAfter(text)
    range.collapse(true)
    selection.removeAllRanges()
    selection.addRange(range)
    el.dispatchEvent(new InputEvent('input', { inputType: 'insertFromPaste', bubbles: true }))
  })
  expect(await labelState(page)).toMatchObject({ text: 'AlphaabXY' })
  await page.keyboard.press('ControlOrMeta+z')
  expect(await labelState(page)).toMatchObject({ text: 'Alphaab' })
  await page.keyboard.press('ControlOrMeta+z')
  expect(await labelState(page)).toMatchObject({ text: 'Alpha' })
})

test('label undo restores formatted text', async ({ page }, { project }) => {
  test.skip(project.name === 'pele', 'Pele draws Markdown labels as plain text')
  await openAlpha(page, project.name, 'flowchart TD\n A["`**Bold** text`"] --> C[Gamma]', 'Bold')
  const opened = await labelState(page)
  expect(opened.html).toMatch(/<(strong|b)\b/)
  await page.keyboard.type(' more')
  await page.keyboard.press('Home')
  await page.keyboard.type('Very ')
  expect((await labelState(page)).text).toBe('Very Bold text more')
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.press('ControlOrMeta+z')
  expect((await labelState(page)).html).toBe(opened.html)
  await page.keyboard.press('ControlOrMeta+Shift+z')
  expect((await labelState(page)).text).toBe('Bold text more')
  expect((await labelState(page)).html).toMatch(/<(strong|b)\b/)
})

test('the browser menu undo and redo use the label history', async ({ page }, { project }) => {
  await openAlpha(page, project.name)
  await page.keyboard.type('abc')
  const menu = (inputType: string) => page.locator('main [contenteditable=true]').evaluate((el, inputType) =>
    !el.dispatchEvent(new InputEvent('beforeinput', { inputType, bubbles: true, cancelable: true })), inputType)
  expect(await menu('historyUndo'), 'undo is cancelled').toBe(true)
  expect(await labelState(page)).toMatchObject({ text: 'Alpha' })
  expect(await menu('historyRedo'), 'redo is cancelled').toBe(true)
  expect(await labelState(page)).toMatchObject({ text: 'Alphaabc' })
})

test('label undo inside a ProseMirror document leaves the document alone', async ({ page }, { project }) => {
  test.skip(project.name === 'pele', 'The Tiptap host renders with Mermaid')
  await page.evaluate(code => window.mountTiptap(code), 'flowchart TD\n A[Alpha] --> C[Gamma]')
  const paragraph = page.locator('main .ProseMirror p').first()
  await paragraph.click()
  await page.keyboard.press('End')
  await page.keyboard.type(' edited')
  const label = page.locator('main .visimer-mermaid-canvas [data-mw-entity="node:A"]').first()
  await expect(label).toBeVisible()
  const before = await page.evaluate(() => window.tiptap.text())
  expect(before).toContain('Before the chart edited')
  await label.dblclick()
  const input = page.locator('main [contenteditable=true]:not(.ProseMirror)')
  await expect(input).toBeFocused()
  await page.keyboard.press('End')
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.press('ControlOrMeta+z')
  await expect(input).toBeFocused()
  expect(await page.evaluate(() => window.tiptap.text())).toBe(before)
  await page.keyboard.type('X')
  await page.keyboard.press('ControlOrMeta+z')
  await expect(input).toHaveText('Alpha')
  expect(await page.evaluate(() => window.tiptap.text())).toBe(before)
})

const sealedChart = 'flowchart TD\n A[Finish] --> B["Two<br>lines"]\n B --> C["`**Bold** text`"]\n C --> D[A long label with several words that wraps onto another line]'
const sealedLabels = [
  { kind: 'one line', label: 'Finish', text: 'Finish' },
  { kind: 'line break', label: 'Two', text: 'Twolines' },
  { kind: 'bold', label: 'Bold', text: 'Bold text' },
  { kind: 'wrapped', label: 'A long label', text: 'A long label with several words that wraps onto another line' },
  { kind: 'empty', label: null, text: '' },
]
const startKeys = ['ArrowLeft', 'Alt+ArrowLeft', 'ControlOrMeta+ArrowLeft', 'Shift+ArrowLeft', 'ArrowUp', 'Shift+ArrowUp',
  'Backspace', 'Alt+Backspace', 'ControlOrMeta+Backspace', 'Home', 'PageUp']
const endKeys = ['ArrowRight', 'Alt+ArrowRight', 'ControlOrMeta+ArrowRight', 'Shift+ArrowRight', 'ArrowDown', 'Shift+ArrowDown',
  'Delete', 'Alt+Delete', 'End', 'PageDown']

async function openSealed(page: Page, label: string | null) {
  await page.evaluate(code => window.mountTiptap(code), sealedChart)
  const canvas = page.locator('main .visimer-mermaid-canvas')
  await expect(canvas.locator('[data-mw-entity="node:A"]').first()).toBeVisible()
  const before = await page.evaluate(() => window.tiptap.text())
  const input = page.locator('main [contenteditable=true]:not(.ProseMirror)')
  if (label) {
    const p = await canvas.locator('svg').evaluate((svg, text) => {
      const el = [...svg.querySelectorAll('text, p, span, tspan, div.label, div.html-label')].find(node => node.textContent?.trim().startsWith(text) && node.getBoundingClientRect().width > 0)
      if (!el) throw Error('No rendered label: ' + text)
      const r = el.getBoundingClientRect()
      return { x: r.x + Math.min(r.width / 2, 12), y: r.y + r.height / 2 }
    }, label)
    await page.mouse.dblclick(p.x, p.y)
  } else {
    const p = await canvas.locator('path[data-mw-entity="edge:A->B#0"]').first().evaluate(pathPoint)
    await page.mouse.dblclick(p.x, p.y)
  }
  await expect(input).toBeFocused()
  return { input, before }
}

for (const { kind, label, text } of sealedLabels) {
  for (const [edge, keys] of [['start', startKeys], ['end', endKeys]] as const) {
    test(`keys at the ${edge} of a ${kind} label stay inside it in a ProseMirror document`, async ({ page }, { project }) => {
      test.skip(project.name === 'pele', 'The Tiptap host renders with Mermaid')
      for (const key of keys) {
        await page.goto(origin)
        await page.waitForFunction(() => typeof window.mountTiptap === 'function')
        const { input, before } = await openSealed(page, label)
        await page.keyboard.press(edge === 'start' ? 'ControlOrMeta+Home' : 'ControlOrMeta+End')
        await page.keyboard.press(key)
        await expect(input, key).toBeFocused()
        await page.keyboard.insertText('Q')
        await expect(input, key).toBeFocused()
        const typed = (await input.textContent())?.replaceAll('\u00a0', ' ')
        expect(typed, key).toBe(edge === 'start' ? 'Q' + text : text + 'Q')
        expect(await page.evaluate(() => window.tiptap.text()), key).toBe(before)
      }
    })
  }
}

test('keys still move inside a label and between its lines in a ProseMirror document', async ({ page }, { project }) => {
  test.skip(project.name === 'pele', 'The Tiptap host renders with Mermaid')
  let { input, before } = await openSealed(page, 'Finish')
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.insertText('Q')
  await expect(input).toHaveText('FinisQh')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
  await expect(input).toHaveText('Finih')
  expect(await page.evaluate(() => window.tiptap.text())).toBe(before)
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mountTiptap === 'function')
  ;({ input, before } = await openSealed(page, 'Two'))
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.insertText('Q')
  const typed = (await input.textContent()) ?? ''
  expect(typed.indexOf('Q')).toBeLessThanOrEqual(3)
  expect(typed.replace('Q', '')).toBe('Twolines')
  expect(await page.evaluate(() => window.tiptap.text())).toBe(before)
})

for (const key of ['Backspace', 'Delete', 'ControlOrMeta+x']) {
  test(`select all then ${key} empties only the label in a ProseMirror document`, async ({ page }, { project }) => {
    test.skip(project.name === 'pele', 'The Tiptap host renders with Mermaid')
    const { input, before } = await openSealed(page, 'Finish')
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.press(key)
    await expect(input).toBeFocused()
    expect((await input.textContent())?.trim()).toBe('')
    await page.keyboard.press(key === 'Delete' ? 'Delete' : 'Backspace')
    await expect(input).toBeFocused()
    await page.keyboard.insertText('Q')
    await expect(input).toHaveText('Q')
    expect(await page.evaluate(() => window.tiptap.text())).toBe(before)
  })
}

const participantAttributes = [
  { position: 'after the alias', line: 'participant A as Main store@{ "type": "queue" }', drawn: 'Main store@{ "type": "queue" }', renamed: 'participant A as Depot' },
  { position: 'after the alias with a space', line: 'participant A as Main store @{ "type": "queue" }', drawn: 'Main store @{ "type": "queue" }', renamed: 'participant A as Depot' },
  { position: 'before the alias', line: 'participant A@{ "type": "queue" } as Main store', drawn: 'Main store', renamed: 'participant A@{ "type": "queue" } as Depot' },
]

for (const { position, line, drawn, renamed } of participantAttributes) {
  test('a participant rename with attributes ' + position + ' edits the drawn name', async ({ page }, { project }) => {
    test.skip(project.name === 'pele', 'Pele draws participant attributes differently')
    test.skip(position === 'before the alias' && /^1[12]\./.test(project.name),
      'Mermaid 11 and 12 draw a typed participant without a box the canvas can correlate, so it does not open')
    const code = `sequenceDiagram\n ${line}\n A->>B: hi`
    await mountDiagram(page, project.name, code, true)
    await page.evaluate(() => window.canvas.holdLiveWrites())
    const input = page.locator('main [contenteditable=true]')
    const p = await point(page, 'Main store')
    await page.mouse.dblclick(p.x, p.y)
    await expect(input).toBeFocused()
    expect((await input.textContent())?.replaceAll('\u00a0', ' ')).toBe(drawn)
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.insertText('Depot')
    await page.keyboard.press('Enter')
    await expect(input).toHaveCount(0)
    await expect(page.locator('main [role=status]')).toBeEmpty()
    expect(await settledCode(page)).toBe(code.replace(line, renamed))
  })
}

async function labelLines(page: Page) {
  return page.locator('main [contenteditable=true]').evaluate(el => {
    let out = ''
    const walk = (node: Node) => {
      for (const child of node.childNodes) {
        if (child instanceof Text) out += child.data.replaceAll('\u00a0', ' ')
        else if (child instanceof HTMLBRElement) out += '\n'
        else walk(child)
      }
    }
    walk(el)
    return out.replace(/\n$/, '')
  })
}

async function caretLine(page: Page) {
  return page.locator('main [contenteditable=true]').evaluate(el => {
    const selection = document.getSelection()
    if (!selection?.focusNode || !el.contains(selection.focusNode)) return null
    const point = (node: Node, offset: number) => {
      const range = document.createRange()
      range.selectNodeContents(el)
      range.setEnd(node, offset)
      let line = 0
      let column = 0
      const walker = document.createTreeWalker(range.cloneContents(), NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (n instanceof HTMLBRElement) { line++; column = 0 } else if (n instanceof Text) column += n.length
      }
      return [line, column]
    }
    return { anchor: point(selection.anchorNode!, selection.anchorOffset), focus: point(selection.focusNode, selection.focusOffset) }
  })
}

async function openBroken(page: Page, projectName: string, label: string, first: string) {
  await mountDiagram(page, projectName, `flowchart TD\n A["${label}"] --> B[Done]`, true)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  const p = await point(page, first)
  await page.mouse.dblclick(p.x, p.y)
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeFocused()
  return input
}

test('undo keeps a caret at the start of the second line', async ({ page }, { project }) => {
  test.skip(project.name === 'pele', 'Pele draws a line break as text')
  await openBroken(page, project.name, 'Alpha<br>cd', 'Alpha')
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  expect(await caretLine(page)).toEqual({ anchor: [1, 0], focus: [1, 0] })
  await page.keyboard.insertText('x')
  await page.keyboard.press('ControlOrMeta+z')
  expect(await caretLine(page)).toEqual({ anchor: [1, 0], focus: [1, 0] })
  await page.keyboard.insertText('y')
  expect(await labelLines(page)).toBe('Alpha\nycd')
})

test('undo keeps an emptied second line', async ({ page }, { project }) => {
  test.skip(project.name === 'pele', 'Pele draws a line break as text')
  await openBroken(page, project.name, 'Alpha<br>cd', 'Alpha')
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
  await page.keyboard.insertText('Q')
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.insertText('W')
  expect(await labelLines(page)).toBe('Alpha\nW')
})

test('Left from the start of the second line reaches an empty first line', async ({ page }, { project }) => {
  test.skip(project.name === 'pele', 'Pele draws a line break as text')
  await openBroken(page, project.name, 'A<br>cd', 'A')
  await page.keyboard.press('ControlOrMeta+Home')
  await page.keyboard.press('Delete')
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.insertText('Q')
  expect(await labelLines(page)).toBe('Q\ncd')
})

test('Left and Right on an emptied last line stay on the lines', async ({ page, browserName }, { project }) => {
  test.skip(project.name === 'pele', 'Pele draws a line break as text')
  test.skip(browserName === 'firefox', 'Firefox fills the emptied line with a newline text node in a label and its own Right key does not step onto it')
  await openBroken(page, project.name, 'Alpha<br>c', 'Alpha')
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.insertText('Q')
  expect(await labelLines(page)).toBe('Alpha\nQ')
})

test('undo restores a backwards selection across a line break', async ({ page }, { project }) => {
  test.skip(project.name === 'pele', 'Pele draws a line break as text')
  await openBroken(page, project.name, 'Alpha<br>cd', 'Alpha')
  await page.keyboard.press('ControlOrMeta+End')
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowLeft')
  const selected = await caretLine(page)
  expect(selected?.anchor).toEqual([1, 2])
  expect(selected?.focus[0]).toBe(0)
  await page.keyboard.insertText('Z')
  await page.keyboard.press('ControlOrMeta+z')
  expect(await labelLines(page)).toBe('Alpha\ncd')
  expect(await caretLine(page)).toEqual(selected)
})

for (const [line, label, first, keys, expected] of [
  ['first', '<br>mid<br>end', 'mid', ['ControlOrMeta+Home'], 'Q\nmid\nend'],
  ['middle', 'top<br><br>end', 'top', ['ControlOrMeta+Home', 'End', 'ArrowRight'], 'top\nQ\nend'],
  ['last', 'top<br>mid<br>z', 'top', ['ControlOrMeta+End', 'Backspace'], 'top\nmid\nQ'],
] as const) {
  test(`a caret on an empty ${line} line survives a live write`, async ({ page }, { project }) => {
    test.skip(project.name === 'pele', 'Pele writes on Enter only')
    await openBroken(page, project.name, label, first)
    for (const key of keys) await page.keyboard.press(key)
    const before = await caretLine(page)
    await page.keyboard.insertText('Q')
    await page.evaluate(() => window.canvas.releaseLiveWrites())
    await page.evaluate(() => window.canvas.holdLiveWrites())
    await expect(page.locator('main [contenteditable=true]')).toBeFocused()
    expect(await labelLines(page)).toBe(expected)
    expect((await caretLine(page))?.focus[0]).toBe(before?.focus[0])
  })
}

test('a caret at the start of the second line holds across a live write', async ({ page }, { project }) => {
  test.skip(project.name === 'pele', 'Pele writes on Enter only')
  await openBroken(page, project.name, 'Alpha<br>cd', 'Alpha')
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.insertText('x')
  await page.evaluate(() => window.canvas.releaseLiveWrites())
  await page.evaluate(() => window.canvas.holdLiveWrites())
  expect(await caretLine(page)).toEqual({ anchor: [1, 1], focus: [1, 1] })
  await page.keyboard.insertText('y')
  expect(await labelLines(page)).toBe('Alpha\nxycd')
})


for (const key of ['Alt+ArrowRight', 'Alt+ArrowLeft', 'ArrowRight', 'ArrowLeft', 'Shift+ArrowLeft', 'Shift+ArrowRight', 'ArrowUp', 'ArrowDown', 'ControlOrMeta+ArrowRight']) {
  test(`${key} as the first key in an open label stays inside a ProseMirror document`, async ({ page }, { project }) => {
    test.skip(project.name === 'pele', 'The Tiptap host renders with Mermaid')
    const { input, before } = await openSealed(page, 'Finish')
    await page.keyboard.press(key)
    await expect(input).toBeFocused()
    await page.keyboard.insertText('Q')
    await expect(input).toBeFocused()
    await expect(input).toContainText('Q')
    expect(await page.evaluate(() => window.tiptap.text())).toBe(before)
  })
}

for (const [edge, keys] of [['end', ['Control+f', 'Control+n', 'Control+e', 'Control+o']], ['start', ['Control+b', 'Control+p', 'Control+a', 'Control+o']]] as const) {
  test(`macOS text keys at the ${edge} of a label stay inside a ProseMirror document`, async ({ page }, { project }) => {
    test.skip(project.name === 'pele', 'The Tiptap host renders with Mermaid')
    await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'MacIntel' }))
    for (const key of keys) {
      await page.goto(origin)
      await page.waitForFunction(() => typeof window.mountTiptap === 'function')
      const { input, before } = await openSealed(page, 'Finish')
      await page.keyboard.press(edge === 'end' ? 'End' : 'Home')
      await page.keyboard.press(key)
      await expect(input, key).toBeFocused()
      await page.keyboard.insertText('Q')
      expect((await input.textContent())?.replaceAll('\u00a0', ' '), key).toBe(edge === 'end' ? 'FinishQ' : 'QFinish')
      expect(await page.evaluate(() => window.tiptap.text()), key).toBe(before)
    }
  })
}

test('two quick Shift+Left presses at the start stay inside a ProseMirror document', async ({ page }, { project }) => {
  test.skip(project.name === 'pele', 'The Tiptap host renders with Mermaid')
  const { input, before } = await openSealed(page, 'Finish')
  await page.keyboard.press('ControlOrMeta+Home')
  await page.keyboard.press('Shift+ArrowLeft')
  await page.keyboard.press('Shift+ArrowLeft')
  await page.keyboard.insertText('Q')
  await expect(input).toBeFocused()
  await expect(input).toHaveText('QFinish')
  expect(await page.evaluate(() => window.tiptap.text())).toBe(before)
})

test('a label of one space keeps the caret after Shift+Left and Right in a ProseMirror document', async ({ page }, { project }) => {
  test.skip(project.name === 'pele', 'The Tiptap host renders with Mermaid')
  const { input, before } = await openSealed(page, 'Finish')
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Space')
  await page.keyboard.press('Shift+ArrowLeft')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.insertText('Q')
  await expect(input).toBeFocused()
  expect((await input.textContent())?.replaceAll('\u00a0', ' ').trim()).toBe('Q')
  expect(await page.evaluate(() => window.tiptap.text())).toBe(before)
})


test('Left at the start of a right-to-left label moves as in a plain text box', async ({ page }, { project }) => {
  await mountDiagram(page, project.name, 'flowchart TD\n A[שלום עולם] --> B[Done]', true)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  await page.evaluate(() => {
    const twin = document.createElement('div')
    twin.id = 'twin'
    twin.contentEditable = 'true'
    twin.textContent = 'שלום עולם'
    document.body.append(twin)
  })
  const twin = page.locator('#twin')
  await twin.focus()
  await caretIn(twin, [0, 0])
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.insertText('Q')
  const native = await twin.evaluate(el => el.textContent?.indexOf('Q'))
  const p = await point(page, 'שלום')
  await page.mouse.dblclick(p.x, p.y)
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeFocused()
  await page.keyboard.press('ControlOrMeta+Home')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.insertText('Q')
  await expect(input).toBeFocused()
  expect((await input.textContent())?.indexOf('Q')).toBe(native)
})

const wrapped = 'Hello there with several words that wrap onto a second line'

const plainBoxCases: { label: string; from: number[]; keys: string[] }[] = [
  { label: 'Edit me now', from: [2, 4], keys: ['Control+ArrowRight'] },
  { label: 'Edit me now', from: [2, 2], keys: ['Alt+ArrowLeft'] },
  { label: wrapped, from: [0, 0], keys: ['Control+ArrowDown'] },
  { label: 'שלום עולם טוב', from: [1, 1], keys: ['Shift+ArrowLeft'] },
  { label: 'abc שלום def', from: [8, 8], keys: ['Control+Shift+ArrowLeft'] },
  { label: wrapped, from: [0, 0], keys: ['End', 'Home'] },
  { label: wrapped, from: [0, 0], keys: ['End', 'End'] },
  { label: wrapped, from: [0, 0], keys: ['Shift+End', 'Shift+End'] },
  { label: 'Alpha<br><br>cdefgh', from: [3, 3], keys: ['ArrowDown', 'ArrowDown'] },
  { label: 'Alphabet<br><br>gamma delta', from: [5, 5], keys: ['ArrowDown', 'ArrowDown'] },
  { label: 'Alphabet<br><br>gamma delta', from: [1, 1], keys: ['ArrowDown', 'ArrowDown'] },
  { label: 'Alpha beta<br>ab<br>gamma delta', from: [8, 8], keys: ['ArrowDown', 'ArrowDown'] },
  { label: 'Alpha beta<br>ab<br>gamma delta', from: [8, 8], keys: ['Shift+ArrowDown', 'Shift+ArrowDown'] },
  { label: 'Edit some words now', from: [0, 19], keys: ['Shift+Home'] },
  { label: 'Edit some words now', from: [10, 15], keys: ['Shift+ArrowLeft'] },
  { label: 'Edit some words now', from: [0, 0], keys: ['Control+ArrowRight', 'Control+ArrowRight', 'Control+Shift+ArrowLeft', 'Control+Shift+ArrowLeft', 'Control+Shift+ArrowLeft'] },
]

async function caretIn(target: Locator, set?: number[]) {
  return target.evaluate((root, set) => {
    const selection = document.getSelection()!
    if (set) {
      const at = (index: number): [Node, number] => {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const length = (node as Text).length
          if (index <= length) return [node, index]
          index -= length
        }
        return [root, root.childNodes.length]
      }
      selection.setBaseAndExtent(...at(set[0]), ...at(set[1]))
    }
    const index = (node: Node, offset: number) => {
      const range = document.createRange()
      range.selectNodeContents(root)
      range.setEnd(node, offset)
      return range.toString().length
    }
    return [index(selection.anchorNode!, selection.anchorOffset), index(selection.focusNode!, selection.focusOffset)]
  }, set)
}

async function openWithTwin(page: Page, project: string, label: string) {
  await mountDiagram(page, project, `flowchart TD\n A[Start] --> B["${label}"]`, true)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  const p = await point(page, label.split(/ |<br>/)[0])
  await page.mouse.dblclick(p.x, p.y)
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeFocused()
  const copy = await input.evaluate(el => {
    const computed = getComputedStyle(el)
    const props = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing', 'whiteSpace', 'overflowWrap',
      'wordBreak', 'textAlign', 'direction', 'unicodeBidi', 'paddingLeft', 'paddingRight', 'boxSizing'] as const
    const style = Object.fromEntries(props.map(prop => [prop, computed[prop]]))
    return { html: el.innerHTML, style: { ...style, width: computed.width === 'auto' ? el.getBoundingClientRect().width + 'px' : computed.width } }
  })
  await page.keyboard.press('Escape')
  await expect(input).toHaveCount(0)
  await page.evaluate(({ html, style }) => {
    const twin = document.createElement('div')
    twin.id = 'twin'
    twin.contentEditable = 'true'
    twin.innerHTML = html
    Object.assign(twin.style, style, { display: 'block' })
    document.body.append(twin)
  }, copy)
  const reopen = async () => {
    await page.mouse.dblclick(p.x, p.y)
    await expect(input).toBeFocused()
  }
  return { input, twin: page.locator('#twin'), reopen }
}

for (const { label, from, keys } of plainBoxCases) {
  test(`${keys.join(' ')} from ${from.join('-')} in "${label.slice(0, 11)}" moves as in a plain text box`, async ({ page, browserName }, { project }) => {
    test.skip(process.platform === 'darwin', 'The cases use the Linux and Windows key bindings')
    test.fixme((browserName === 'webkit' && keys[0].endsWith('ArrowDown')) ||
      (!!process.env.MERMAID_HTML_LABELS_PATH && label === wrapped && keys[0].endsWith('End')),
    'The label lays these lines out unlike a plain text box here; the browser\'s own keys in the label differ from it the same way')
    const { input, twin, reopen } = await openWithTwin(page, project.name, label)
    await twin.focus()
    await caretIn(twin, from)
    const native = []
    for (const key of keys) {
      await page.keyboard.press(key)
      native.push(await caretIn(twin))
    }
    await reopen()
    await caretIn(input, from)
    const moved = []
    for (const key of keys) {
      await page.keyboard.press(key)
      moved.push(await caretIn(input))
    }
    await expect(input).toBeFocused()
    expect(moved).toEqual(native)
  })
}

test('Shift+Left after double-clicking a word in an open label extends it as in a plain text box', async ({ page }, { project }) => {
  const { input, twin, reopen } = await openWithTwin(page, project.name, 'Edit some words now')
  const wordAt = (target: Locator) => target.evaluate(root => {
    const text = document.createTreeWalker(root, NodeFilter.SHOW_TEXT).nextNode()!
    const range = document.createRange()
    range.setStart(text, 11)
    range.setEnd(text, 12)
    const box = range.getBoundingClientRect()
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
  })
  const select = async (target: Locator) => {
    const p = await wordAt(target)
    await page.mouse.dblclick(p.x, p.y)
    await page.keyboard.press('Shift+ArrowLeft')
    return page.evaluate(() => document.getSelection()!.toString())
  }
  const native = await select(twin)
  await reopen()
  await page.evaluate(() => window.canvas.settlePresses(true))
  expect(await select(input)).toBe(native)
})

const macCases: { label: string; from: number; keys: string[]; selected: string }[] = [
  { label: 'Alpha one two<br>beta three', from: 9, keys: ['Alt+ArrowUp', 'Shift+ArrowRight'], selected: 'A' },
  { label: 'Alpha one two<br>beta three', from: 9, keys: ['Alt+ArrowDown', 'Shift+ArrowLeft'], selected: 'o' },
  { label: 'Alpha one two<br>beta three', from: 16, keys: ['Alt+Shift+ArrowUp'], selected: 'bet' },
  { label: 'Alpha one two<br>beta three', from: 2, keys: ['Alt+ArrowDown', 'Alt+ArrowDown', 'Shift+ArrowLeft'], selected: 'e' },
  { label: 'Alpha one two<br>beta three', from: 16, keys: ['Alt+ArrowUp', 'Alt+ArrowUp', 'Shift+ArrowRight'], selected: 'A' },
  { label: wrapped, from: 2, keys: ['Control+e', 'Shift+ArrowLeft'], selected: 'e' },
  { label: wrapped, from: 40, keys: ['Control+a', 'Shift+ArrowRight'], selected: 'H' },
  { label: 'Edit some words now', from: 0, keys: ['Alt+ArrowRight', 'Alt+ArrowRight', 'Alt+Shift+ArrowLeft', 'Alt+Shift+ArrowLeft', 'Alt+Shift+ArrowLeft'], selected: 'Edit some' },
]

for (const { label, from, keys, selected } of macCases) {
  test(`macOS ${keys.join(' ')} from ${from} in "${label.slice(0, 11)}" selects ${JSON.stringify(selected)}`, async ({ page }, { project }) => {
    await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'MacIntel' }))
    await page.goto(origin)
    await page.waitForFunction(() => typeof window.mount === 'function')
    await mountDiagram(page, project.name, `flowchart TD\n A[Start] --> B["${label}"]`, true)
    await page.evaluate(() => window.canvas.holdLiveWrites())
    const p = await point(page, label.split(/ |<br>/)[0])
    await page.mouse.dblclick(p.x, p.y)
    const input = page.locator('main [contenteditable=true]')
    await expect(input).toBeFocused()
    await caretIn(input, [from, from])
    for (const key of keys) await page.keyboard.press(key)
    await expect(input).toBeFocused()
    expect(await page.evaluate(() => document.getSelection()!.toString())).toBe(selected)
  })
}

const jumpsBack = ['Alt+Shift+ArrowUp', 'Meta+Shift+ArrowUp', 'Control+Shift+a', ...process.platform === 'darwin' ? ['Meta+Shift+ArrowLeft'] : []]

for (const how of ['a double-clicked word', 'the whole label'] as const) {
  test(`macOS jumps back from ${how} grow the selection`, async ({ page, browserName }, { project }) => {
    test.skip(browserName === 'firefox', 'Firefox keeps the anchor it has when a selection is extended, as its own fields do')
    await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'MacIntel' }))
    await page.goto(origin)
    await page.waitForFunction(() => typeof window.mount === 'function')
    await mountDiagram(page, project.name, 'flowchart TD\n A[Start] --> B["Edit some words now"]', true)
    await page.evaluate(() => window.canvas.holdLiveWrites())
    const p = await point(page, 'Edit')
    await page.mouse.dblclick(p.x, p.y)
    const input = page.locator('main [contenteditable=true]')
    await expect(input).toBeFocused()
    const word = await input.evaluate(root => {
      const text = document.createTreeWalker(root, NodeFilter.SHOW_TEXT).nextNode()!
      const range = document.createRange()
      range.setStart(text, 11)
      range.setEnd(text, 12)
      const box = range.getBoundingClientRect()
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
    })
    for (const key of jumpsBack) {
      if (how === 'a double-clicked word') {
        await page.evaluate(() => window.canvas.settlePresses(true))
        await page.mouse.dblclick(word.x, word.y)
      } else await page.keyboard.press('Meta+a')
      const before = await page.evaluate(() => document.getSelection()!.toString())
      await page.keyboard.press(key)
      const after = await page.evaluate(() => document.getSelection()!.toString())
      const grown = how === 'a double-clicked word' ? 'Edit some words' : 'Edit some words now'
      expect(after, key).toBe(grown)
      expect(before.length, key).toBeGreaterThan(0)
    }
  })
}

test('macOS Cmd+Right twice stays at the end of the first drawn line', async ({ page }, { project }) => {
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'MacIntel' }))
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mount === 'function')
  await mountDiagram(page, project.name, `flowchart TD\n A[Start] --> B["${wrapped}"]`, true)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  const p = await point(page, 'Hello')
  await page.mouse.dblclick(p.x, p.y)
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeFocused()
  await caretIn(input, [2, 2])
  await page.keyboard.press('Meta+ArrowRight')
  const [, first] = await caretIn(input)
  await page.keyboard.press('Meta+ArrowRight')
  expect(await caretIn(input)).toEqual([first, first])
  expect(first).toBeLessThan(wrapped.length - 5)
  await page.keyboard.press('Meta+ArrowLeft')
  expect(await caretIn(input)).toEqual([0, 0])
})

for (const keys of [['End'], ['ArrowLeft', 'ArrowRight'], ['Shift+ArrowLeft', 'ArrowRight']]) {
  test(`a typed trailing space survives ${keys.join(' then ')} before the next letter`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, 'flowchart LR\n  A[Start] --> B[Edit me]\n  B --> C[Next]\n', true)
    await page.evaluate(() => window.canvas.holdLiveWrites())
    const p = await point(page, 'Edit me')
    await page.mouse.dblclick(p.x, p.y)
    const input = page.locator('main [contenteditable=true]')
    await expect(input).toBeFocused()
    await page.keyboard.type('ab ')
    for (const key of keys) await page.keyboard.press(key)
    await page.keyboard.type('Q')
    await expect(input).toHaveText(/^ab\sQ$/)
    await page.keyboard.press('Enter')
    await checkEdit(page, { type: 'renameNode', id: 'B', label: 'ab Q' })
  })
}

const wordKey = process.platform === 'darwin' ? 'Alt' : 'Control'
for (const { spaces, at, keys, text, caret } of [
  { spaces: 'leading', at: 0, keys: ['Backspace'], text: ' Edit me now', caret: 1 },
  { spaces: 'leading', at: 0, keys: ['ArrowLeft'], text: '  Edit me now', caret: 1 },
  { spaces: 'leading', at: 0, keys: ['Home', 'Delete'], text: ' Edit me now', caret: 0 },
  { spaces: 'leading', at: 0, keys: ['ControlOrMeta+a', 'ControlOrMeta+x'], text: '', caret: 0 },
  { spaces: 'three inner', at: 5, keys: ['ArrowLeft'], text: 'Edit   me now', caret: 6 },
  { spaces: 'three inner', at: 5, keys: ['Backspace'], text: 'Edit  me now', caret: 6 },
  { spaces: 'three inner', at: 5, keys: ['ArrowLeft', 'ArrowLeft', 'Delete'], text: 'Edit  me now', caret: 5 },
]) {
  test(`${spaces} spaces take ${keys.join(' then ')} one at a time`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, 'flowchart TD\n A[Edit me now] --> B[Two]', true)
    await page.evaluate(() => window.canvas.holdLiveWrites())
    const p = await point(page, 'Edit me now')
    await page.mouse.dblclick(p.x, p.y)
    const input = page.locator('main [contenteditable=true]')
    await expect(input).toBeFocused()
    await caretIn(input, [at, at])
    await page.keyboard.type('  ')
    for (const key of keys) await page.keyboard.press(key)
    expect(await labelState(page)).toMatchObject({ text, caret })
  })
}

for (const { kind, code } of [
  { kind: 'node', code: 'flowchart TD\n A[Start] --> B[Hello there with several words that wrap around]' },
  { kind: 'edge', code: 'flowchart TD\n A[Start] -->|Hello there with several words that wrap around| B[Two]' },
]) {
  test(`a wrapped ${kind} label keeps its lines while the browser finds the start of one`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    await page.evaluate(() => window.canvas.holdLiveWrites())
    const p = await point(page, 'Hello')
    await page.mouse.dblclick(p.x, p.y)
    const input = page.locator('main [contenteditable=true]')
    await expect(input).toBeFocused()
    const lines = await input.evaluate(label => {
      const count = () => {
        const range = document.createRange()
        range.selectNodeContents(label)
        return new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size
      }
      const before = count()
      label.dispatchEvent(new InputEvent('beforeinput', { inputType: 'deleteSoftLineBackward', bubbles: true, cancelable: true }))
      return [before, count()]
    })
    expect(lines[0]).toBeGreaterThan(1)
    expect(lines[1]).toBe(lines[0])
  })

  for (const typed of ['', ' ']) {
    test(`Cmd+Backspace in a wrapped ${kind} label ${typed ? 'after a space ' : ''}deletes back to the start of its last line`, async ({ page }, { project }) => {
      test.skip(process.platform !== 'darwin', 'Only macOS has a key that deletes to the start of a line')
      await mountDiagram(page, project.name, code, true)
      await page.evaluate(() => window.canvas.holdLiveWrites())
      const p = await point(page, 'Hello')
      await page.mouse.dblclick(p.x, p.y)
      const input = page.locator('main [contenteditable=true]')
      await expect(input).toBeFocused()
      const end = 'Hello there with several words that wrap around'.length
      await caretIn(input, [end, end])
      if (typed) await page.keyboard.type(typed)
      await page.keyboard.press('Meta+Shift+ArrowLeft')
      const [, start] = await caretIn(input)
      expect(start).toBeGreaterThan(0)
      await caretIn(input, [end + typed.length, end + typed.length])
      await page.keyboard.press('Meta+Backspace')
      expect((await input.textContent())?.replaceAll('\u00a0', ' ')).toBe('Hello there with several words that wrap around'.slice(0, start))
    })
  }
}

for (const { kind, code } of [
  { kind: 'node', code: 'flowchart TD\n A[Customer order] --> B[Two]' },
  { kind: 'edge', code: 'flowchart TD\n A[One] -->|Customer order| B[Two]' },
]) {
  for (const [keys, left] of [
    [['Backspace'], 'Big Order'],
    [['Backspace', 'Backspace'], 'Big Orde'],
    [[wordKey + '+Backspace'], 'Big '],
    [['ArrowLeft', 'Delete'], 'Big Order'],
    [['Shift+ArrowLeft', 'ControlOrMeta+x'], 'Big Order'],
  ] as const) {
    test(`deleting a typed trailing space in a ${kind} label keeps the letters: ${keys.join(' then ')}`, async ({ page }, { project }) => {
      await mountDiagram(page, project.name, code, true)
      await page.evaluate(() => window.canvas.holdLiveWrites())
      const p = await point(page, 'Customer order')
      await page.mouse.dblclick(p.x, p.y)
      const input = page.locator('main [contenteditable=true]')
      await expect(input).toBeFocused()
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.type('Big Order ')
      for (const key of keys) await page.keyboard.press(key)
      expect((await input.textContent())?.replaceAll('\u00a0', ' ')).toBe(left)
      await page.keyboard.type('Q')
      await page.keyboard.press('Enter')
      expect(await settledCode(page)).toBe(code.replace('Customer order', left + 'Q'))
    })
  }
}

test('words typed at the end of a bold label keep their spaces', async ({ page }, { project }) => {
  const code = 'flowchart TD\n A["`**Alpha**`"] --> B[Two]'
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => window.canvas.holdLiveWrites())
  const p = await point(page, 'Alpha')
  await page.mouse.dblclick(p.x, p.y)
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeFocused()
  await page.keyboard.press('End')
  await page.keyboard.type(' x y z')
  await expect(input).toHaveText(/^Alpha\sx\sy\sz$/)
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(code.replace('Alpha', 'Alpha x y z'))
})

const installPalette = (timing: 'immediately' | 'on the next frame') => {
  document.body.insertAdjacentHTML('beforeend', '<div id="palette" contenteditable="true" style="position:fixed;top:0;left:0;width:200px;height:20px"></div>')
  const palette = document.getElementById('palette')!
  window.addEventListener('keydown', event => {
    if (event.key !== 'k' || !(event.ctrlKey || event.metaKey)) return
    event.preventDefault()
    if (timing === 'immediately') palette.focus()
    else requestAnimationFrame(() => palette.focus())
  }, true)
}

for (const timing of ['immediately', 'on the next frame'] as const) {
  test(`a host shortcut that focuses its own editable box ${timing} takes the typing from an open label`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, 'flowchart LR\n  A[Start] --> B[Edit me]\n  B --> C[Next]\n', true)
    await page.evaluate(installPalette, timing)
    const p = await point(page, 'Edit me')
    await page.mouse.dblclick(p.x, p.y)
    await expect(page.locator('main [contenteditable=true]')).toBeFocused()
    await page.keyboard.press('ControlOrMeta+k')
    const palette = page.locator('#palette')
    await expect(palette).toBeFocused()
    await page.keyboard.type('ZZ')
    await expect(palette).toHaveText('ZZ')
    await expect(palette).toBeFocused()
    expect(await settledCode(page)).toBe('flowchart LR\n  A[Start] --> B[Edit me]\n  B --> C[Next]\n')
  })

  test(`a host shortcut that focuses its own editable box ${timing} takes the typing from a label in a ProseMirror document`, async ({ page }, { project }) => {
    test.skip(project.name === 'pele', 'The Tiptap host renders with Mermaid')
    await page.evaluate(installPalette, timing)
    const { before } = await openSealed(page, 'Finish')
    await page.keyboard.press('ControlOrMeta+k')
    const palette = page.locator('#palette')
    await expect(palette).toBeFocused()
    await page.keyboard.type('ZZ')
    await expect(palette).toHaveText('ZZ')
    await expect(palette).toBeFocused()
    expect(await page.evaluate(() => window.tiptap.text())).toBe(before)
  })
}

test('Tab from an open label moves to an editable box that comes next', async ({ page }, { project }) => {
  const code = 'flowchart LR\n  A[Start] --> B[Edit me]\n  B --> C[Next]\n'
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'Edit me')
  await page.mouse.dblclick(p.x, p.y)
  await expect(page.locator('main [contenteditable=true]')).toBeFocused()
  await page.evaluate(() => (document.querySelector('main .mw-inplace-editor') ?? document.querySelector('main .mw-svg-host'))!
    .insertAdjacentHTML('afterend', '<div id="next" contenteditable="true" style="height:20px"></div>'))
  await page.keyboard.press('Tab')
  const next = page.locator('#next')
  await expect(next).toBeFocused()
  await page.keyboard.type('ZZ')
  await expect(next).toHaveText('ZZ')
  expect(await settledCode(page)).toBe(code)
})

test('macOS Option+Left with the whole label selected collapses to its start', async ({ page }, { project }) => {
  test.skip(project.name === 'pele', 'The Tiptap host renders with Mermaid')
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'MacIntel' }))
  await page.goto(origin)
  await page.waitForFunction(() => typeof window.mountTiptap === 'function')
  const { input, before } = await openSealed(page, 'Finish')
  await page.keyboard.press('Meta+a')
  await page.keyboard.press('Alt+ArrowLeft')
  await page.keyboard.insertText('Q')
  await expect(input).toHaveText('QFinish')
  await page.keyboard.press('Control+a')
  await page.keyboard.insertText('Z')
  await expect(input).toHaveText('ZQFinish')
  expect(await page.evaluate(() => window.tiptap.text())).toBe(before)
})

const leaveChart = 'flowchart LR\n A[Start] --> B{Check}\n B -->|yes| C[Do it]'
const leavePaths = ['press outside', 'Enter, then press outside', 'focus outside', 'window blur', 'pagehide', 'close'] as const
type LeavePath = typeof leavePaths[number] | 'Done' | 'Save'

async function openLeaving(page: Page, project: string, kind: HostKind, text: string, refuse?: string, chart = leaveChart) {
  const before = await mountLeaving(page, project, kind, chart, refuse)
  const p = await point(page, 'Do it')
  await page.mouse.dblclick(p.x, p.y)
  await expect(page.locator('main [contenteditable=true]:not(.ProseMirror)')).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type(text)
  return before
}

async function mountLeaving(page: Page, project: string, kind: HostKind, chart: string, refuse?: string) {
  if (kind === 'canvas') {
    await mountDiagram(page, project, chart, true)
    if (refuse) await page.evaluate(word => window.canvas.share(word), refuse)
  } else if (kind === 'react') {
    await page.evaluate(([code, pele, word]) => window.mountReact(code, pele, word), [chart, project === 'pele', refuse] as const)
  } else await page.evaluate(code => window.mountTiptap(code), chart)
  await page.waitForFunction(() => [...document.querySelectorAll('main .mw-svg-host > svg [data-mw-entity]')]
    .some(el => el.getBoundingClientRect().width > 0))
  await page.evaluate(host => window.leaving.watch(host), kind)
  return page.evaluate(() => window.leaving.now().source)
}

function oracle(code: string, edit: (editor: MermaidWysiwygEditor) => unknown) {
  const editor = new MermaidWysiwygEditor({ code })
  edit(editor)
  return editor.code
}

async function leaveBy(page: Page, path: LeavePath): Promise<HostSeen> {
  if (path === 'press outside' || path === 'Done' || path === 'Save') {
    await page.click(path === 'press outside' ? '#outside' : path === 'Done' ? '#done' : '#save')
  } else if (path === 'Enter, then press outside') {
    await page.evaluate(() => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      document.getElementById('outside')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, isPrimary: true }))
    })
  } else {
    return page.evaluate(path => {
      if (path === 'focus outside') document.getElementById('outside')!.focus()
      else if (path === 'window blur') window.dispatchEvent(new FocusEvent('blur'))
      else if (path === 'pagehide') window.dispatchEvent(new PageTransitionEvent('pagehide'))
      else window.leaving.close()
      return window.leaving.now()
    }, path)
  }
  const seen = await page.evaluate(() => window.leaving.seen)
  expect(seen).toHaveLength(1)
  if (path !== 'Save') return seen[0]
  return { source: (await page.evaluate(() => window.react.saved)).join('|'), changes: seen[0].changes }
}

async function settleLeaving(page: Page, kind: HostKind, text: string) {
  if (kind === 'canvas') await page.evaluate(() => window.canvas.view.whenWritesSettle())
  else if (kind === 'react') await page.evaluate(() => window.react.view().whenWritesSettle())
  else await expect.poll(() => page.evaluate(text => window.tiptap.text().includes(text), text)).toBe(true)
}

for (const kind of ['canvas', 'react', 'tiptap'] as const) {
  for (const path of [...leavePaths, ...kind === 'react' ? ['Done', 'Save'] as const : []]) {
    for (const delay of [0, 100, 300]) {
      test(`${kind}: ${path} ${delay} ms after the last key writes the label first`, async ({ page }, { project }) => {
        test.skip(kind === 'tiptap' && project.name === 'pele', 'The Tiptap host renders with Mermaid')
        const before = await openLeaving(page, project.name, kind, 'Last')
        await gestureGap(delay)
        const after = before.replace('Do it', 'Last')
        expect(await leaveBy(page, path)).toEqual({ source: after, changes: [after] })
        await settleLeaving(page, kind, 'Last')
        expect(await page.evaluate(() => window.leaving.now())).toEqual({ source: after, changes: [after] })
        const closed = path === 'close' || path === 'Done'
        if (kind === 'react') {
          await expect.poll(() => page.evaluate(() => window.react.state())).toBe(after)
          if (closed) return
        }
        if (kind === 'tiptap' && closed) return
        const undone = await page.evaluate(kind => {
          if (kind === 'tiptap') {
            const { editor } = window.tiptap
            return [editor.commands.undo(), editor.can().undo()]
          }
          const editor = kind === 'canvas' ? window.canvas.editor : window.react.editor()
          return [editor.undo(), editor.canUndo]
        }, kind)
        expect(undone).toEqual([true, false])
        expect((await page.evaluate(() => window.leaving.now())).source).toBe(before)
      })
    }
  }
}

for (const kind of ['canvas', 'react'] as const) {
  for (const checked of [true, false]) {
    for (const path of ['press outside', 'pagehide', 'close', ...kind === 'react' ? ['Done', 'Save'] as const : []] as const) {
      test(`${kind}: ${path} with ${checked ? 'a refused' : 'an unchecked'} label keeps the source drawable`, async ({ page }, { project }) => {
        await page.evaluate(() => window.leaving.holdLiveWrites())
        const before = await openLeaving(page, project.name, kind, 'Nope', 'Nope')
        const after = before.replace('Do it', 'Nope')
        const status = page.locator('main [role=status]')
        const input = page.locator('main [contenteditable=true]:not(.ProseMirror)')
        const closed = path === 'close' || path === 'Done'
        if (checked) {
          await page.keyboard.press('Enter')
          await expect(status).toContainText('Cannot apply this edit safely')
          expect(await leaveBy(page, path)).toEqual({ source: before, changes: [] })
          await settleLeaving(page, kind, 'Nope')
          expect(await page.evaluate(() => window.leaving.now())).toEqual({ source: before, changes: [] })
        } else {
          await page.evaluate(() => window.leaving.holdChecks())
          expect(await leaveBy(page, path)).toEqual({ source: after, changes: [after] })
          await page.evaluate(() => window.leaving.releaseChecks())
          await settleLeaving(page, kind, 'Nope')
          expect(await page.evaluate(() => window.leaving.now())).toEqual(closed ? { source: after, changes: [after] } : { source: before, changes: [after, before] })
        }
        if (closed) return expect(input).toHaveCount(0)
        await expect(input).toHaveText('Nope')
        await expect(status).toContainText('Cannot apply this edit safely')
        expect(await page.evaluate(kind => (kind === 'canvas' ? window.canvas.editor : window.react.editor()).canUndo, kind)).toBe(false)
      })
    }
  }
}

test('tiptap: undoing past a refused label taken back ends at the original document', async ({ page }, { project }) => {
  test.skip(project.name === 'pele', 'The Tiptap host renders with Mermaid')
  await page.evaluate(([code, word]) => window.mountTiptap(code, word), [leaveChart, 'Nope'] as const)
  await expect(page.locator('main .mw-svg-host > svg [data-mw-entity="node:C"]').first()).toBeVisible()
  await page.evaluate(() => window.leaving.watch('tiptap'))
  const before = await page.evaluate(() => window.tiptap.text())
  const p = await point(page, 'Do it')
  await page.mouse.dblclick(p.x, p.y)
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Nope')
  await page.click('#outside')
  const input = page.locator('main [contenteditable=true]:not(.ProseMirror)')
  await expect(input).toHaveText('Nope')
  await expect(page.locator('main [role=status]')).toContainText('Cannot apply this edit safely')
  expect(await page.evaluate(() => window.leaving.now())).toEqual({ source: before, changes: [before.replace('Do it', 'Nope'), before] })
  await page.keyboard.press('Escape')
  await page.evaluate(() => {
    const { editor } = window.tiptap
    while (editor.commands.undo()) continue
  })
  expect(await page.evaluate(() => window.tiptap.text())).toBe(before)
})

test('a redraw at the first SVG insertion keeps the first double-click on its label', async ({ page }, { project }) => {
  await page.evaluate(async args => {
    const redraw = new Promise<void>(resolve => {
      const main = document.querySelector('main')!
      const observer = new MutationObserver(() => {
        if (!main.querySelector('.mw-svg-host > svg')) return
        observer.disconnect()
        resolve(window.canvas.view.render())
      })
      observer.observe(main, { childList: true, subtree: true })
    })
    await window.mount(args)
    await redraw
  }, { code: leaveChart, plugin: false, usePele: project.name === 'pele', panZoom: true })
  const p = await point(page, 'Do it')
  await page.mouse.dblclick(p.x, p.y)
  await expect(page.locator('main [contenteditable=true]')).toBeFocused()
  expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['node:C'])
})

for (const close of ['while typing', 'after Escape', 'after Enter']) {
  test(`destroying a canvas ${close} removes every page listener it added`, async ({ page }, { project }) => {
    await page.addInitScript(() => {
      const listeners: [EventTarget, string, unknown, boolean][] = []
      const page = (target: EventTarget) => target === window || target === document || target === document.body
      const capture = (options?: boolean | AddEventListenerOptions) => typeof options === 'boolean' ? options : !!options?.capture
      const { addEventListener: add, removeEventListener: remove } = EventTarget.prototype
      EventTarget.prototype.addEventListener = function (type: string, listener: unknown, options?: boolean | AddEventListenerOptions) {
        if (page(this) && listener && !listeners.some(([t, k, l, c]) => t === this && k === type && l === listener && c === capture(options))) {
          listeners.push([this, type, listener, capture(options)])
        }
        return add.call(this, type, listener as EventListener, options)
      }
      EventTarget.prototype.removeEventListener = function (type: string, listener: unknown, options?: boolean | EventListenerOptions) {
        const at = listeners.findIndex(([t, k, l, c]) => t === this && k === type && l === listener && c === capture(options))
        if (at >= 0) listeners.splice(at, 1)
        return remove.call(this, type, listener as EventListener, options)
      }
      Object.assign(window, {
        pageListeners: () => listeners.map(([t, k]) => (t === window ? 'window ' : t === document ? 'document ' : 'body ') + k).sort(),
      })
    })
    await page.goto(origin)
    await page.waitForFunction(() => typeof window.mount === 'function')
    const listeners = () => page.evaluate(() => ({
      listeners: (window as unknown as { pageListeners(): string[] }).pageListeners(),
      elements: document.getElementsByTagName('*').length,
    }))
    await mountDiagram(page, project.name, leaveChart, true)
    await page.evaluate(() => window.canvas.view.destroy())
    const before = await listeners()
    await page.evaluate(([code, usePele]) => window.mount({ code, plugin: false, usePele, panZoom: true }), [leaveChart, project.name === 'pele'] as const)
    await page.evaluate(() => window.canvas.view.render())
    const p = await point(page, 'Do it')
    await page.mouse.dblclick(p.x, p.y)
    await expect(page.locator('main [contenteditable=true]')).toBeFocused()
    await page.keyboard.type('Open')
    if (close === 'after Escape') await page.keyboard.press('Escape')
    if (close === 'after Enter') await page.keyboard.press('Enter')
    expect(await listeners()).not.toEqual(before)
    await page.evaluate(() => window.canvas.view.destroy())
    expect((await listeners()).listeners).toEqual(before.listeners)
    await expect.poll(listeners).toEqual(before)
  })
}

for (const order of ['before', 'after'] as const) {
  for (const delay of [0, 100, 300]) {
    test(`react: a host listener added ${order} the canvas that unmounts it on pointerdown ${delay} ms after the last key keeps the label`, async ({ page }, { project }) => {
      const install = () => page.evaluate(() => document.addEventListener('pointerdown', event => {
        if (event.target instanceof Element && event.target.id === 'outside' && window.react.mounted()) window.react.unmount()
      }, true))
      if (order === 'before') await install()
      const before = await openLeaving(page, project.name, 'react', 'Last')
      if (order === 'after') await install()
      await gestureGap(delay)
      const after = before.replace('Do it', 'Last')
      expect(await leaveBy(page, 'press outside')).toEqual({ source: after, changes: [after] })
      expect(await page.evaluate(() => window.react.mounted())).toBe(false)
      await expect.poll(() => page.evaluate(() => window.react.state())).toBe(after)
      expect(await page.evaluate(() => window.react.changes)).toEqual([after])
    })
  }
}

test('react: a parent that echoes the canvas late keeps every key typed through three live writes', async ({ page }, { project }) => {
  await page.evaluate(([code, pele]) => window.mountReact(code, pele, undefined, true), [leaveChart, project.name === 'pele'] as const)
  await page.waitForFunction(() => document.querySelector('main .mw-svg-host > svg [data-mw-entity="node:C"]'))
  await page.evaluate(() => {
    window.leaving.watch('react')
    window.leaving.holdLiveWrites()
  })
  const p = await point(page, 'Do it')
  await page.mouse.dblclick(p.x, p.y)
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeFocused()
  await page.keyboard.press('End')
  const written: string[] = []
  for (const part of ['Lo', 'ng', 'er']) {
    await page.keyboard.type(part, { delay: 40 })
    await page.evaluate(async () => {
      await window.leaving.releaseLiveWrites()
      window.leaving.holdLiveWrites()
    })
    written.push(leaveChart.replace('Do it', 'Do it' + 'Longer'.slice(0, 2 * (written.length + 1))))
  }
  if (project.name === 'pele') written.length = 0
  expect(await page.evaluate(() => window.react.changes)).toEqual(written)
  for (const _ of written) await page.evaluate(() => window.react.echo())
  await expect(input).toBeFocused()
  await page.keyboard.type('!', { delay: 40 })
  await expect(input).toHaveText('Do itLonger!')
  await page.keyboard.press('Enter')
  const after = leaveChart.replace('Do it', 'Do itLonger!')
  await expect.poll(() => page.evaluate(() => window.leaving.now().source)).toBe(after)
  await page.evaluate(() => window.react.echo())
  await page.evaluate(() => window.react.view().whenWritesSettle())
  expect(await page.evaluate(() => [window.react.changes, window.react.editor().code])).toEqual([[...written, after], after])
  await expect(page.locator('main [role=status]')).toBeEmpty()
})

const outsideChanges = {
  'another label': (source: string) => source.replace('Start', 'Remote'),
  'the same line': (source: string) => source.replace('Start', 'Remote'),
  'lines inserted above': (source: string) => source.replace('flowchart LR\n', 'flowchart LR\n X[Above] --> A\n'),
}

for (const kind of ['canvas', 'react', 'tiptap'] as const) {
  for (const [change, edit] of Object.entries(outsideChanges)) {
    for (const written of kind === 'tiptap' || change !== 'another label' ? [false] : [false, true]) {
      test(`${kind}: an outside change to ${change} keeps the label being typed${written ? ' after a live write' : ''}`, async ({ page }, { project }) => {
        test.skip(kind === 'tiptap' && project.name === 'pele', 'The Tiptap host renders with Mermaid')
        test.skip(written && project.name === 'pele', 'Pele labels are written when they close')
        const chart = change === 'the same line' ? 'flowchart LR\n A[Start] --> C[Do it]' : leaveChart
        if (!written) await page.evaluate(() => window.leaving.holdLiveWrites())
        const before = await openLeaving(page, project.name, kind, 'Mine', undefined, chart)
        if (written) await expect.poll(() => page.evaluate(() => window.leaving.now().source)).toBe(before.replace('Do it', 'Mine'))
        await page.evaluate(next => window.leaving.external(next), edit((await page.evaluate(() => window.leaving.now())).source))
        const input = page.locator('main [contenteditable=true]:not(.ProseMirror)')
        await expect(input).toBeFocused()
        await expect(input).toHaveText('Mine')
        await page.keyboard.type('More')
        await expect(input).toHaveText('MineMore')
        await page.keyboard.press('Enter')
        await settleLeaving(page, kind, 'MineMore')
        const changed = edit(before)
        expect((await page.evaluate(() => window.leaving.now())).source).toBe(changed.replace('Do it', 'MineMore'))
        await expect(page.locator('main [role=status]')).not.toContainText('Discarded')
        await page.evaluate(kind => kind === 'tiptap' ? window.tiptap.editor.commands.undo() : (kind === 'canvas' ? window.canvas.editor : window.react.editor()).undo(), kind)
        await expect.poll(() => page.evaluate(() => window.leaving.now().source)).toBe(changed.replace('Do it', written ? 'Mine' : 'Do it'))
      })
    }
  }

  test(`${kind}: Escape after an outside change restores the original label`, async ({ page }, { project }) => {
    test.skip(kind === 'tiptap' && project.name === 'pele', 'The Tiptap host renders with Mermaid')
    if (kind === 'tiptap') await page.evaluate(() => window.leaving.holdLiveWrites())
    const before = await openLeaving(page, project.name, kind, 'Mine')
    if (kind !== 'tiptap' && project.name !== 'pele') {
      await expect.poll(() => page.evaluate(() => window.leaving.now().source)).toBe(before.replace('Do it', 'Mine'))
    }
    await page.evaluate(next => window.leaving.external(next), (await page.evaluate(() => window.leaving.now())).source.replace('Start', 'Remote'))
    await page.keyboard.type('More')
    await page.keyboard.press('Escape')
    await expect(page.locator('main [contenteditable=true]:not(.ProseMirror)')).toHaveCount(0)
    await expect.poll(() => page.evaluate(() => window.leaving.now().source)).toBe(before.replace('Start', 'Remote'))
    await expect(page.locator('main .mw-svg-host > svg')).toContainText('Do it')
  })

  test(`${kind}: outside changes every 100 ms keep the label being typed`, async ({ page }, { project }) => {
    test.skip(kind === 'tiptap' && project.name === 'pele', 'The Tiptap host renders with Mermaid')
    await openLeaving(page, project.name, kind, 'Mine')
    await page.evaluate(() => {
      let count = 0
      const timer = setInterval(() => {
        count++
        window.leaving.external(window.leaving.now().source.replace('C[', 'P' + count + '[Peer] --> C['))
        if (count === 8) clearInterval(timer)
      }, 100)
    })
    await page.keyboard.type('More', { delay: 100 })
    await expect.poll(() => page.evaluate(() => window.leaving.now().source)).toContain('P8[Peer]')
    const input = page.locator('main [contenteditable=true]:not(.ProseMirror)')
    await expect(input).toBeFocused()
    await expect(input).toHaveText('MineMore')
    await page.keyboard.press('Enter')
    await settleLeaving(page, kind, 'MineMore')
    const source = (await page.evaluate(() => window.leaving.now())).source
    expect(source).toContain('C[MineMore]')
    expect(source.match(/P\d\[Peer\]/g)).toHaveLength(8)
    await expect(page.locator('main [role=status]')).not.toContainText('Discarded')
  })

  test(`${kind}: a submitted label lands while outside changes never stop`, async ({ page }, { project }) => {
    test.skip(kind === 'tiptap', 'The Tiptap harness cannot hold drawing checks')
    await page.evaluate(() => window.leaving.holdLiveWrites())
    const before = await openLeaving(page, project.name, kind, 'Mine')
    await page.evaluate(() => {
      window.leaving.holdChecks()
      let count = 0
      setInterval(() => {
        count++
        window.leaving.external(window.leaving.now().source.replace('C[', 'P' + count + '[Peer] --> C['))
      }, 100)
    })
    await page.keyboard.press('Enter')
    await expect.poll(() => page.evaluate(() => window.leaving.now().source), { timeout: 3000 }).toMatch(/C\[Mine\]/)
    await expect(page.locator('main [contenteditable=true]:not(.ProseMirror)')).toHaveCount(0)
    await page.evaluate(() => window.leaving.releaseChecks())
    await expect(page.locator('main [role=status]')).not.toContainText('Discarded')
    expect((await page.evaluate(() => window.leaving.now())).source).toMatch(/^flowchart LR\n A\[Start\] --> B\{Check\}\n B -->\|yes\| (P\d+\[Peer\] --> )*C\[Mine\]$/)
    expect(before).toBe(leaveChart)
  })

  for (const change of ['the label being typed', 'its node away'] as const) {
    test(`${kind}: an outside change to ${change} still discards the typing`, async ({ page }, { project }) => {
      test.skip(kind === 'tiptap' && project.name === 'pele', 'The Tiptap host renders with Mermaid')
      await page.evaluate(() => window.leaving.holdLiveWrites())
      const before = await openLeaving(page, project.name, kind, 'Mine')
      const next = change === 'the label being typed' ? before.replace('Do it', 'Theirs') : before.replace(' B -->|yes| C[Do it]', ' B -->|yes| A')
      await page.evaluate(next => window.leaving.external(next), next)
      await expect(page.locator('main [role=status]')).toContainText('Discarded the edit to Do it')
      await expect(page.locator('main [contenteditable=true]:not(.ProseMirror)')).toHaveCount(0)
      await settleLeaving(page, kind, change === 'the label being typed' ? 'Theirs' : 'Check')
      expect((await page.evaluate(() => window.leaving.now())).source).toBe(next)
    })
  }
}

const journeyLines = 'journey\n section Go\n  Make tea: 5: Me\n  Sit: 3: Me'

for (const kind of ['canvas', 'react'] as const) {
  for (const path of kind === 'react' ? ['Done', 'press outside'] as const : ['close', 'press outside'] as const) {
    for (const { name, chart, open, text, edit } of [
      { name: 'a cleared optional label removes it', chart: leaveChart, open: 'yes', text: '', edit: (e: MermaidWysiwygEditor) => e.dispatch({ type: 'setEdgeLabel', edgeId: 'edge:B->C#0', label: '' }) },
      { name: 'a cleared required label keeps it', chart: leaveChart, open: 'Do it', text: '', edit: null },
      { name: 'an open line saves it', chart: journeyLines, open: 'line', text: 'Make coffee: 5: Me', edit: (e: MermaidWysiwygEditor) => e.dispatch({ type: 'li.setLine', itemId: 'item:2', text: 'Make coffee: 5: Me' }) },
      { name: 'an emptied line deletes the item', chart: journeyLines, open: 'line', text: '', edit: (e: MermaidWysiwygEditor) => e.deleteEntities(['item:2']) },
    ]) {
      test(`${kind}: ${path} with ${name}`, async ({ page }, { project }) => {
        const before = await mountLeaving(page, project.name, kind, chart)
        if (open === 'line') await openLine(page, 'Make tea')
        else {
          const p = await point(page, open)
          await page.mouse.dblclick(p.x, p.y)
          await expect(page.locator('main [contenteditable=true]')).toBeFocused()
          await page.keyboard.press('ControlOrMeta+a')
        }
        if (text) await page.keyboard.insertText(text)
        else await page.keyboard.press('Backspace')
        const after = edit ? oracle(before, edit) : before
        expect(after === before).toBe(!edit)
        expect(await leaveBy(page, path)).toEqual(edit ? { source: after, changes: [after] } : { source: before, changes: [] })
        await settleLeaving(page, kind, '')
        expect(await page.evaluate(() => window.leaving.now())).toEqual(edit ? { source: after, changes: [after] } : { source: before, changes: [] })
        if (!edit && path === 'press outside') await expect(page.locator('main [role=status]')).toContainText("can't be empty")
      })
    }
  }

  for (const same of [false, true]) {
    test(`${kind}: an outside change to ${same ? 'the open line discards it' : 'another line keeps the open line'}`, async ({ page }, { project }) => {
      await mountLeaving(page, project.name, kind, journeyLines)
      await openLine(page, 'Make tea')
      await page.keyboard.insertText('Make coffee: 5: Me')
      const next = same ? journeyLines.replace('Make tea: 5: Me', 'Make tea: 4: Me') : journeyLines.replace('Sit: 3: Me', 'Sit: 2: Me')
      await page.evaluate(code => window.leaving.external(code), next)
      const input = page.locator('main [contenteditable=true]')
      if (same) {
        await expect(page.locator('main [role=status]')).toContainText('Discarded the edit to')
        await expect(input).toHaveCount(0)
        await settleLeaving(page, kind, 'Make tea: 4')
        expect((await page.evaluate(() => window.leaving.now())).source).toBe(next)
        return
      }
      await expect(input).toBeFocused()
      await expect(input).toHaveText('Make coffee: 5: Me')
      await page.keyboard.press('Enter')
      await settleLeaving(page, kind, 'Make coffee')
      expect((await page.evaluate(() => window.leaving.now())).source).toBe(next.replace('Make tea: 5: Me', 'Make coffee: 5: Me'))
      await expect(page.locator('main [role=status]')).not.toContainText('Discarded')
    })
  }
}

const chainChart = (size: number) => 'flowchart TD\n  A[Start] --> C[Do it]\n' + Array.from({ length: size }, (_, i) => '  N' + (i / 2 | 0) + '[Node ' + (i / 2 | 0) + '] --> N' + (i + 1)).join('\n') + '\n  C --> N0\n'

test('layout reads per typed key do not grow with the diagram', async ({ page }, { project }) => {
  test.setTimeout(120_000)
  const perKey = async (size: number) => {
    await page.goto(origin)
    await page.waitForFunction(() => typeof window.mount === 'function')
    await page.evaluate(() => {
      window.pacing.slowRenders(150)
      window.pacing.holdPauses()
    })
    await page.evaluate(([code, usePele]) => window.mount({ code, plugin: false, usePele, panZoom: true }), [chainChart(size), project.name === 'pele'] as const)
    await page.waitForFunction(() => window.canvas.renders.length > 0, null, { timeout: 60_000 })
    await page.evaluate(() => {
      window.canvas.holdLiveWrites()
      window.canvas.view.editEntityLabel('node:C')
    })
    await page.waitForFunction(() => document.activeElement instanceof HTMLElement && document.activeElement.isContentEditable)
    await page.keyboard.press('End')
    const box = () => page.evaluate(() => document.activeElement?.closest('foreignObject')?.getBoundingClientRect().width ?? null)
    const opening = await box()
    await page.evaluate(() => {
      const reads = { on: true, count: 0 }
      Object.assign(window, { reads })
      for (const [target, name] of [[Element.prototype, 'getBoundingClientRect'], [Element.prototype, 'getClientRects'], [Range.prototype, 'getBoundingClientRect'],
        [Range.prototype, 'getClientRects'], [SVGGraphicsElement.prototype, 'getBBox'], [SVGTextContentElement.prototype, 'getComputedTextLength'], [window, 'getComputedStyle']] as const) {
        const host = target as unknown as Record<string, (...args: unknown[]) => unknown>
        const original = host[name]
        host[name] = function (this: unknown, ...args: unknown[]) {
          if (reads.on) reads.count++
          return original.apply(this, args)
        }
      }
    })
    await page.keyboard.type('abcdefghijklmnopqrstuvwxyz', { delay: 40 })
    const count = await page.evaluate(() => {
      const { reads } = window as unknown as { reads: { on: boolean; count: number } }
      reads.on = false
      return reads.count
    })
    await expect(page.locator('main [contenteditable=true]')).toHaveText('Do itabcdefghijklmnopqrstuvwxyz')
    expect(await page.evaluate(() => window.pacing.pauses())).toBe(1)
    await page.evaluate(() => window.pacing.endPauses())
    if (opening !== null) await expect.poll(box, { timeout: 10_000 }).toBeGreaterThan(opening)
    return count / 26
  }
  const small = await perKey(20)
  const large = await perKey(450)
  expect(large, `layout reads per key: ${small} at 20 nodes, ${large} at 450`).toBeLessThanOrEqual(small)
})

async function mountPaced(page: Page, project: string, code: string) {
  await page.evaluate(() => {
    window.pacing.slowRenders(150)
    window.pacing.holdPauses()
  })
  await mountDiagram(page, project, code, true)
  await page.evaluate(() => window.canvas.holdLiveWrites())
}

async function openPaced(page: Page) {
  const p = await point(page, 'Do it')
  await page.mouse.dblclick(p.x, p.y)
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeFocused()
  await page.keyboard.press('End')
  return input
}

const pauses = (page: Page) => page.evaluate(() => window.pacing.pauses())
const renderCount = (page: Page) => page.evaluate(() => window.canvas.renderCount())

for (const close of ['Enter', 'Escape', 'a press outside', 'destroy'] as const) {
  test(`${close} during the typing pause leaves no preview to draw`, async ({ page }, { project }) => {
    await mountPaced(page, project.name, leaveChart)
    await openPaced(page)
    await page.keyboard.type('abc', { delay: 20 })
    expect(await pauses(page)).toBe(1)
    const renders = await renderCount(page)
    if (close === 'Enter' || close === 'Escape') await page.keyboard.press(close)
    else if (close === 'a press outside') await page.mouse.click(3, 3)
    else await page.evaluate(() => window.canvas.view.destroy())
    expect(await pauses(page)).toBe(0)
    expect(await settledCode(page)).toBe(close === 'Escape' ? leaveChart : leaveChart.replace('Do it', 'Do itabc'))
    if (close === 'Escape' || close === 'destroy') expect(await renderCount(page)).toBe(renders)
  })
}

test('an IME composition across the typing pause keeps the preview off the label', async ({ page }, { project }) => {
  await mountPaced(page, project.name, leaveChart)
  const input = await openPaced(page)
  await page.evaluate(() => document.activeElement!.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' })))
  const renders = await renderCount(page)
  await page.evaluate(() => document.execCommand('insertText', false, 'かな'))
  expect(await pauses(page)).toBe(1)
  await page.evaluate(() => window.pacing.endPauses())
  expect(await renderCount(page)).toBe(renders)
  expect(await pauses(page)).toBe(1)
  await expect(input).toHaveText('Do itかな')
  await expect(input).toBeFocused()
  await page.evaluate(() => {
    document.activeElement!.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'かな' }))
    window.pacing.endPauses()
  })
  await expect.poll(() => renderCount(page)).toBeGreaterThan(renders)
  await expect(input).toHaveText('Do itかな')
  await expect(input).toBeFocused()
})

test('twenty fast keys on a slow chart stay visible while the box waits to grow', async ({ page }, { project }) => {
  await mountPaced(page, project.name, chainChart(80))
  await page.evaluate(() => {
    window.canvas.zoom(8)
    window.canvas.view.editEntityLabel('node:C')
  })
  await page.waitForFunction(() => document.activeElement instanceof HTMLElement && document.activeElement.isContentEditable)
  await page.keyboard.press('End')
  await page.keyboard.type('abcdefghijklmnopqrst', { delay: 10 })
  const seen = await page.evaluate(() => {
    const input = document.activeElement as HTMLElement
    const clips: Element[] = []
    let painted = true
    for (let el: Element | null = input; el; el = el.parentElement) {
      const style = getComputedStyle(el)
      if (style.opacity === '0' || style.visibility !== 'visible' || style.display === 'none') painted = false
      if (el !== input && (style.overflowX !== 'visible' || style.overflowY !== 'visible')) clips.push(el)
    }
    const inside = (box: DOMRect) => clips.every(clip => {
      const r = clip.getBoundingClientRect()
      return box.left >= r.left - 0.5 && box.right <= r.right + 0.5 && box.top >= r.top - 0.5 && box.bottom <= r.bottom + 0.5
    })
    const text = document.createRange()
    text.selectNodeContents(input)
    const caret = getSelection()!.getRangeAt(0)
    const caretBox = caret.getClientRects()[0] ?? caret.getBoundingClientRect()
    return {
      text: input.textContent,
      collapsed: caret.collapsed,
      textVisible: painted && [...text.getClientRects()].every(inside),
      caretVisible: inside(caretBox) && caretBox.height > 0,
    }
  })
  expect(await pauses(page)).toBe(1)
  expect(seen).toMatchObject({ text: 'Do itabcdefghijklmnopqrst', collapsed: true, textVisible: true, caretVisible: true })
})

for (const { kind, code, press, typed, outside } of [
  { kind: 'an attribute label', code: 'flowchart TD\n A[Alpha] --> B\n H@{ shape: cyl, label: "Disk" }', press: 'Disk', typed: 'H@{ shape: cyl, label: "DiskZqKk" }', outside: ['A[Alpha]', 'A[Begin]'] },
]) {
  test(`typing in ${kind} continues through an outside change elsewhere`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    await page.evaluate(() => window.canvas.holdLiveWrites())
    const p = await linePoint(page, press)
    await page.mouse.dblclick(p.x, p.y)
    const input = page.locator('main [contenteditable=true]')
    await expect(input).toHaveText(press)
    await page.keyboard.press('End')
    await page.keyboard.type('Zq')
    const changed = code.replace(outside[0], outside[1])
    await page.evaluate(source => window.canvas.editor.setCode(source, 'external'), changed)
    await expect(input).toBeFocused()
    await page.keyboard.type('Kk')
    await page.keyboard.press('Enter')
    const line = code.split('\n').find(l => l.includes(press))!
    expect(await settledCode(page)).toBe(changed.replace(line, ' ' + typed))
    await expect(page.locator('main [role=status]')).not.toContainText('Discarded')
  })
}

const followedRows = [
  { kind: 'state description', code: 'stateDiagram-v2\n state "Long named" as L\n Idle --> L\n L : one\n L : with detail\n L : tri', press: 'with detail', row: ' L : with detail', other: (t: string) => ' L : ' + t },
  { kind: 'ER attribute', code: 'erDiagram\n  E {\n    int one\n    long two\n    char tri\n  }', press: 'two', row: '    long two', other: (t: string) => '    byte ' + t },
  { kind: 'class member', code: 'classDiagram\n  class A {\n    +int one\n    +long two\n    +char tri\n  }', press: '+long two', row: '    +long two', other: (t: string) => '    ' + t.replace('+long', '+byte') },
]

for (const { kind, code, press, row, other } of followedRows) {
  for (const change of ['a row inserted above', 'the row above deleted', 'swapped with the row above', 'a row with the same text inserted above', 'a row with the typed text inserted above', 'a change elsewhere'] as const) {
    test(`typing in a ${kind} follows ${change} or says it discarded`, async ({ page }, { project }) => {
      await mountDiagram(page, project.name, code, true)
      await page.evaluate(() => window.canvas.holdLiveWrites())
      const p = await linePoint(page, press)
      await page.mouse.dblclick(p.x, p.y)
      const input = page.locator('main [contenteditable=true]')
      await expect(input).toHaveText(press)
      await page.keyboard.press('End')
      await page.keyboard.type('Zq')
      const lines = code.split('\n')
      let at = lines.indexOf(row)
      if (change === 'a row inserted above') lines.splice(at++, 0, other('Other'))
      else if (change === 'the row above deleted') lines.splice(--at, 1)
      else if (change === 'swapped with the row above') [lines[at - 1], lines[at]] = [lines[at], lines[at - 1]], at--
      else if (change === 'a row with the same text inserted above') lines.splice(at++, 0, other(press))
      else if (change === 'a row with the typed text inserted above') lines.splice(at++, 0, other(press + 'Zq'))
      else lines.splice(1, 0, kind === 'ER attribute' ? '  F {\n    int x\n  }' : kind === 'class member' ? '  class Z' : ' Idle --> Extra'), at++
      const outside = lines.join('\n')
      const notices = await recordNotices(page)
      await page.evaluate(source => window.canvas.editor.setCode(source, 'external'), outside)
      const open = await input.count() > 0
      if (open) await page.keyboard.type('Kk')
      await page.keyboard.press('Enter')
      const saved = await settledCode(page)
      const said = (await notices()).includes('Discarded the edit to ' + press)
      const kept = [...lines]
      kept[at] = row + (open ? 'ZqKk' : 'Zq')
      const twin = [...lines]
      if (other(press) === row) twin[at - 1] = kept[at]
      if (said) expect(saved).toBe(outside)
      else expect([kept.join('\n'), twin.join('\n')]).toContain(saved)
      if (change === 'a row inserted above' || change === 'the row above deleted' || change === 'a change elsewhere') {
        expect(open, 'the label stays open').toBe(true)
        expect(said).toBe(false)
      }
    })
  }
}

const typedAboveKinds = [
  { kind: 'edge', code: 'flowchart LR\n  A[Aa] -->|one| B[Bb]\n  A -.->|two| B\n  A ==>|tri| B\n', above: '  A --o|twoZq| B' },
  { kind: 'relation', code: 'classDiagram\n  direction LR\n  A --> B : one\n  A ..> B : two\n  A o-- B : tri\n', above: '  A *-- B : twoZq' },
]

for (const { kind, code, above } of typedAboveKinds) {
  test('an outside item above that carries the typed text drops the label with a notice: ' + kind, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code)
    await page.evaluate(() => window.canvas.holdLiveWrites())
    const p = await point(page, 'two')
    await page.mouse.dblclick(p.x, p.y)
    const input = page.locator('main [contenteditable=true]')
    await expect(input).toBeFocused()
    await page.keyboard.press('End')
    await page.keyboard.type('Zq')
    const lines = code.split('\n')
    const at = lines.findIndex(line => line.includes('two'))
    lines.splice(at, 0, above)
    const outside = lines.join('\n')
    await page.evaluate(source => window.canvas.editor.setCode(source, 'external'), outside)
    await expect(page.locator('main [role=status]')).toContainText('Discarded the edit to two')
    expect(await settledCode(page)).toBe(outside)
  })
}

async function renameDrawn(page: Page, project: string, code: string, text: string, name: string, find = linePoint) {
  await mountDiagram(page, project, code, true)
  const p = await find(page, text)
  await page.mouse.dblclick(p.x, p.y)
  const input = page.locator('main [contenteditable=true], main .mw-inplace-editor')
  await expect(input.first()).toBeFocused()
  const opened = await input.first().textContent()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText(name)
  await page.keyboard.press('Enter')
  const saved = await settledCode(page)
  return { opened, saved, status: await page.locator('main [role=status]').textContent() }
}

const sharedTexts = [
  { kind: 'a flowchart edge', code: 'flowchart TD\n  A -->|Yes| B\n  A -->|No| C\n', text: 'No', name: 'Yes' },
  { kind: 'a sequence message', code: 'sequenceDiagram\n  A->>B: ok\n  B->>A: hi\n', text: 'hi', name: 'ok' },
  { kind: 'a mindmap node', code: 'mindmap\n  root((R))\n    One\n    Two\n', text: 'Two', name: 'One' },
  { kind: 'a journey step', code: 'journey\n  section S\n    One: 5: Me\n    Two: 3: Me\n', text: 'Two', name: 'One' },
  { kind: 'a kanban card', code: 'kanban\n  a[Todo]\n    b[One]\n    c[Two]\n', text: 'Two', name: 'One' },
  { kind: 'a block', code: 'block-beta\n  a["One"]\n  b["Two"]\n', text: 'Two', name: 'One' },
  { kind: 'a C4 person', code: 'C4Context\n  Person(a, "Ann", "x")\n  Person(b, "Bob", "y")\n', text: 'Bob', name: 'Ann' },
  { kind: 'a quadrant point', code: 'quadrantChart\n  One: [0.2, 0.2]\n  Two: [0.8, 0.8]\n', text: 'Two', name: 'One' },
  { kind: 'a Gantt task', code: 'gantt\n  dateFormat YYYY-MM-DD\n  Pack :box, 2027-02-20, 30d\n  Ship :box, 2027-01-10, 30d\n', text: 'Ship', name: 'Pack' },
  { kind: 'a radar axis named by a year', code: 'radar-beta\n  axis a["2024"], b["2025"], c["2026"]\n  curve x["Fox"]{1, 2, 3}\n', text: '2024', name: '2025' },
]

for (const { kind, code, text, near = text, from, to } of [
  { kind: 'a subgraph whose id starts with the id of another', code: 'flowchart LR\n  subgraph S[Cat]\n    C\n  end\n  subgraph S2[Dog]\n    D\n  end\n', text: 'Dog', from: 'S2[Dog]', to: 'S2[Fox]' },
  { kind: 'a subgraph with the title of another', code: 'flowchart LR\n  subgraph S[Cat]\n    C\n  end\n  subgraph T[Cat]\n    D\n  end\n', text: 'Cat', near: 'D', from: 'T[Cat]', to: 'T[Fox]' },
  { kind: 'a node whose id ends with the id of another', code: 'flowchart LR\n  B[One]\n  subgraph G\n    C_B[Three] --> Z\n  end\n', text: 'Three', from: 'Three', to: 'Fox' },
]) {
  test(`${kind} is renamed and nothing else`, async ({ page }, { project }) => {
    const result = await renameDrawn(page, project.name, code, text, 'Fox', async page => {
      const lines = await drawnLines(page)
      const at = lines.find(line => line.text === near)
      if (!at) throw Error('Missing ' + near)
      return lines.filter(line => line.text === text).sort((a, b) => Math.hypot(a.x - at.x, a.y - at.y) - Math.hypot(b.x - at.x, b.y - at.y))[0]
    })
    expect(result).toEqual({ opened: text, saved: code.replace(from, to), status: '' })
  })
}

const packRow = '  Pack :box, 2027-02-20, 30d\n'
const shipRow = '  Ship :box, 2027-01-10, 30d\n'

for (const { name, row, place, rows, after } of [
  { name: 'Pack', row: packRow, place: 'first', rows: [packRow, shipRow], after: 'after box' },
  { name: 'Ship', row: shipRow, place: 'last', rows: [packRow, shipRow], after: '2027-01-10' },
  { name: 'Ship', row: shipRow, place: 'first', rows: [shipRow, packRow], after: 'after box' },
  { name: 'Pack', row: packRow, place: 'last', rows: [shipRow, packRow], after: '2027-02-20' },
]) {
  test(`of two Gantt tasks that share an id, a rename and a delete change only ${name}, the ${place}`, async ({ page }, { project }) => {
    const start = 'gantt\n  dateFormat YYYY-MM-DD\n'
    const tasks = `  section One\n${rows[0]}  section Two\n${rows[1]}  Last :z, after box, 3d\n`
    const moved = start + '  Early :2027-01-10, 9d\n' + tasks
    const drawn = async (code: string) => {
      await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, code)
      await page.evaluate(() => window.canvas.settlePresses())
    }
    await mountDiagram(page, project.name, start + tasks, true)
    await page.evaluate(code => window.canvas.editor.setCode(code, 'code'), moved)
    await drawn(moved)
    const p = await linePoint(page, name)
    await page.mouse.dblclick(p.x, p.y)
    await expect(page.locator('main [contenteditable=true], main .mw-inplace-editor').first()).toHaveText(name)
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.insertText('Load')
    await page.keyboard.press('Enter')
    const renamed = moved.replace(name, 'Load')
    expect(await settledCode(page)).toBe(renamed)
    await drawn(renamed)
    const load = await linePoint(page, 'Load')
    await page.mouse.click(load.x, load.y)
    await page.keyboard.press('Delete')
    expect(await settledCode(page)).toBe(moved.replace(row, '').replace('after box', after))
    await expect(page.locator('main [role=status]')).toHaveText('')
  })
}

async function lastDrawn(page: Page, text: string) {
  return page.evaluate(text => {
    const svg = document.querySelector('main .mw-svg-host > svg')!
    const el = [...svg.querySelectorAll('text, foreignObject')].filter(node =>
      node.textContent?.replace(/\s+/g, ' ').trim() === text && node.getBoundingClientRect().width > 1).at(-1)
    if (!el) throw new Error('No rendered label: ' + text)
    const rect = el.getBoundingClientRect()
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  }, text)
}

for (const { kind, code, text, name } of sharedTexts) {
  test(`renaming ${kind} to the text of another item saves it`, async ({ page }, { project }) => {
    const result = await renameDrawn(page, project.name, code, text, name, lastDrawn)
    expect(result).toEqual({ opened: text, saved: code.replace(text, name), status: '' })
  })
}

async function eventText(page: Page, id: string) {
  return page.evaluate(id => {
    const svg = document.querySelector('main .mw-svg-host > svg')!
    const el = [...svg.querySelectorAll(`[data-mw-entity="${id}"]`)].flatMap(owner => [owner, ...owner.querySelectorAll('text, p, span, div')])
      .find(node => node.matches('text, p, span, div') && node.textContent?.trim() === 'ok' && node.getBoundingClientRect().width > 0)
    if (!el) throw new Error('No drawn text for ' + id)
    const rect = el.getBoundingClientRect()
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  }, id)
}

test('the second of two equal messages opens, saves and deletes on its own line', async ({ page }, { project }) => {
  const code = 'sequenceDiagram\n  A->>B: ok\n  loop again\n    B->>A: ok\n  end\n  Note over A: ok\n'
  await mountDiagram(page, project.name, code, true)
  const p = await eventText(page, 'event:3')
  await page.mouse.dblclick(p.x, p.y)
  const input = page.locator('main [contenteditable=true], main .mw-inplace-editor').first()
  await expect(input).toHaveText('ok')
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('fine')
  await page.keyboard.press('Enter')
  const saved = code.replace('    B->>A: ok', '    B->>A: fine')
  expect(await settledCode(page)).toBe(saved)
  await expect(page.locator('main [role=status]')).toHaveText('')
  await page.keyboard.press('ControlOrMeta+z')
  expect(await settledCode(page)).toBe(code)
  await page.waitForFunction(code => window.canvas.renders.at(-1)?.code === code, code)
  await page.evaluate(() => window.canvas.settlePresses())
  const q = await eventText(page, 'event:3')
  await page.mouse.click(q.x, q.y)
  await expect.poll(() => page.evaluate(() => window.canvas.editor.selection)).toEqual(['event:3'])
  await page.keyboard.press('Delete')
  expect(await settledCode(page)).toBe('sequenceDiagram\n  A->>B: ok\n  Note over A: ok\n')
})

const crossed = 'flowchart TD\n  subgraph S[Group]\n    A[Alpha] --> B[Beta]\n  end\n  C[Gamma] --> A\n'

test('a label in a subgraph that a link crosses renames', async ({ page }, { project }) => {
  const result = await renameDrawn(page, project.name, crossed, 'Beta', 'Hi there', lastDrawn)
  expect(result).toEqual({ opened: 'Beta', saved: crossed.replace('B[Beta]', 'B[Hi there]'), status: '' })
})

for (const { kind, at, saved } of [
  { kind: 'the node', at: 'Gamma', saved: 'flowchart TD\n  subgraph S[Group]\n    A[Alpha] --> B[Beta]\n  end\n' },
]) {
  test(`deleting ${kind} whose link crosses into a subgraph saves`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, crossed, true)
    const p = await lastDrawn(page, at)
    await page.mouse.click(p.x, p.y)
    await page.keyboard.press('Delete')
    expect(await settledCode(page)).toBe(saved)
    await expect(page.locator('main [role=status]')).toHaveText('')
  })
}

test('Delete on a selection with a subgraph deletes the rest and keeps the subgraph', async ({ page }, { project }) => {
  const code = 'flowchart TD\n  subgraph S[Group]\n    A[Alpha] --> B[Beta]\n  end\n  C[Gamma] --> A\n'
  await mountDiagram(page, project.name, code, true)
  const gamma = await lastDrawn(page, 'Gamma')
  await page.mouse.click(gamma.x, gamma.y)
  const group = await lastDrawn(page, 'Group')
  await page.keyboard.down('Shift')
  await page.mouse.click(group.x, group.y)
  await page.keyboard.up('Shift')
  await expect.poll(() => page.evaluate(() => [...window.canvas.editor.selection].sort())).toEqual(['node:C', 'subgraph:S'])
  await page.keyboard.press('Delete')
  expect(await settledCode(page)).toBe('flowchart TD\n  subgraph S[Group]\n    A[Alpha] --> B[Beta]\n  end\n')
  expect(await page.evaluate(() => window.canvas.editor.selection)).not.toContain('node:C')
  await expect(page.locator('main [role=status]')).toHaveText('')
})

test('each of two timeline sections with one name opens its own line', async ({ page }, { project }) => {
  test.skip(project.name === 'pele', 'Pele does not tag timeline sections')
  const code = 'timeline\n  1990 : before any section\n  section Early\n    2000 : first\n  section Later\n    2010 : second\n  section Early\n    2020 : third\n'
  await mountDiagram(page, project.name, code, true)
  const tagged = await page.evaluate(() => [...document.querySelectorAll('main .mw-svg-host [data-mw-entity]')]
    .filter(el => el.textContent?.trim() === 'Early').map(el => el.getAttribute('data-mw-entity')))
  expect(new Set(tagged)).toEqual(new Set(['item:2', 'item:6']))
  for (const nth of [0, 1]) {
    const p = await linePoint(page, 'Early', nth)
    await page.mouse.dblclick(p.x, p.y)
    const input = page.locator('main [contenteditable=true], main .mw-inplace-editor').first()
    await expect(input).toHaveText('Early')
    await page.keyboard.press('Escape')
    await expect(input).toHaveCount(0)
  }
})

for (const { kind, code, inner, outer } of [
  { kind: 'a flowchart node', code: 'flowchart LR\n  start --> auth\n  mermaid auth {\n    sequenceDiagram\n      Alice->>Bob: sign in\n  }\n', inner: 'sign in', outer: 'start' },
  { kind: 'a state in a composite state', code: 'stateDiagram-v2\n  [*] --> Checkout\n  state Checkout {\n    [*] --> Cart\n    Cart --> pay\n    mermaid pay {\n      flowchart LR\n        Card --> Done\n    }\n  }\n  Checkout --> [*]\n', inner: 'Card', outer: 'Cart' },
]) {
  test(`a double-click inside a diagram embedded in ${kind} opens nothing`, async ({ page }, { project }) => {
    test.skip(!project.name.startsWith('13.'), 'Mermaid 13 draws embedded diagrams')
    await mountDiagram(page, project.name, code, true)
    const input = page.locator('main [contenteditable=true], main .mw-inplace-editor')
    const p = await linePoint(page, inner)
    await page.mouse.dblclick(p.x, p.y)
    expect(await page.evaluate(() => new Promise(done => requestAnimationFrame(() =>
      done(document.querySelectorAll('main [contenteditable=true], main .mw-inplace-editor').length))))).toBe(0)
    const q = await linePoint(page, outer)
    await page.mouse.dblclick(q.x, q.y)
    await expect(input.first()).toHaveText(outer)
    await expect(input).toHaveCount(1)
  })
}

for (const { kind, code, text, id, opens } of [
  { kind: 'a flowchart node with a link', code: 'flowchart LR\n  A[Docs] --> B\n  click A "https://example.com/docs" "Open docs"\n', text: 'Docs', id: 'node:A' },
  { kind: 'a flowchart node with an href', code: 'flowchart LR\n  A[Docs] --> B\n  click A href "https://example.com/docs" _blank\n', text: 'Docs', id: 'node:A' },
  { kind: 'a class with a link', code: 'classDiagram\n  class Shape\n  class Box\n  link Shape "https://example.com/docs" "Open"\n', text: 'Shape', id: 'class:Shape' },
  { kind: 'a kanban ticket', code: '---\nconfig:\n  kanban:\n    ticketBaseUrl: "https://example.com/#TICKET#"\n---\nkanban\n  todo[Todo]\n    t1[Card]@{ ticket: docs }\n', text: 'docs', id: 'item:7', opens: /Card/ },
]) {
  test(`a click on ${kind} selects it in an editable canvas and follows the link when read-only`, async ({ page }, { project }) => {
    test.skip(project.name === 'pele' && kind === 'a kanban ticket', 'Pele draws no ticket links')
    await mountDiagram(page, project.name, code, true)
    const url = page.url()
    await page.evaluate(() => {
      const host = document.querySelector('main')!.parentElement!
      host.addEventListener('click', () => host.setAttribute('data-host-clicks', String(Number(host.getAttribute('data-host-clicks') ?? 0) + 1)))
    })
    const p = await point(page, text)
    await page.mouse.click(p.x, p.y)
    await expect.poll(() => page.evaluate(() => window.canvas.editor.selection)).toEqual([id])
    expect(await page.evaluate(() => document.querySelector('main')!.parentElement!.getAttribute('data-host-clicks'))).toBe('1')
    await page.evaluate(() => window.canvas.settlePresses())
    await page.mouse.dblclick(p.x, p.y)
    await expect(page.locator('main [contenteditable=true], main .mw-inplace-editor').first()).toHaveText(opens ?? text)
    await page.keyboard.press('Escape')
    expect(page.url()).toBe(url)
    await page.evaluate(() => window.canvas.view.setReadOnly(true))
    await page.context().route('https://example.com/**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>docs' }))
    const followed = page.context().waitForEvent('request', request => request.url() === 'https://example.com/docs')
    const q = await point(page, text)
    await page.mouse.click(q.x, q.y)
    await followed
  })
}

for (const { kind, code, text, id } of [
  { kind: 'a node with a javascript link', code: 'flowchart LR\n  A[Docs] --> B\n  click A href "javascript:alert(1)"\n', text: 'Docs', id: 'node:A' },
  { kind: 'a participant with a link menu', code: 'sequenceDiagram\n  participant Alice\n  link Alice: Docs @ https://example.com/docs\n  Alice->>Bob: hi\n', text: 'Alice', id: 'participant:Alice' },
]) {
  test(`a click on ${kind} only selects it in an editable canvas`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    const url = page.url()
    const dialogs: string[] = []
    page.on('dialog', dialog => {
      dialogs.push(dialog.message())
      void dialog.dismiss()
    })
    const p = await point(page, text)
    await page.mouse.click(p.x, p.y)
    await expect.poll(() => page.evaluate(() => window.canvas.editor.selection)).toEqual([id])
    await page.evaluate(() => window.canvas.settlePresses())
    await page.mouse.dblclick(p.x, p.y)
    await expect(page.locator('main [contenteditable=true], main .mw-inplace-editor').first()).toHaveText(text)
    expect([page.url(), dialogs]).toEqual([url, []])
  })
}

test('a press on a subgraph title that a link crosses selects the subgraph', async ({ page }, { project }) => {
  test.skip(!project.name.startsWith('13.') || !!process.env.MERMAID_HTML_LABELS_PATH, 'Only the Mermaid 13 layered SVG drawing runs a link through this title')
  const code = "---\ntitle: '#675 edge through a subgraph title'\ndescription:\n  Layered engine (forced; the bug shows in any flowchart with subgraphs). Fixed when no edge runs through the X2 title (or any other\n  subgraph title). Owned by #903.\nconfig:\n  layout: layered\n---\nflowchart TD\nsubgraph X1\n  A(Start)\n  B{{B------}}\n  I[I]\n  id1[(Database)]\nend\nsubgraph X3\n  Sys1\n  E\nend\nsubgraph X2\n  C{{C------------}}\n  D{{D}}\n  F\n  G@{ shape: notch-pent }\n  H\n  exit(Exit)\nend\n  A --> Sys1\n  --> B\n  -->|Agree| C\n  -->|Agree| D\n  -->|Agree| E\n  --> F\n  --> G\n  --> H[H-]\n  --> I\n  --> exit\n  B -->|Disagree| exit\n  C -->|Disagree| exit\n  D -->|Disagree| exit"
  await mountDiagram(page, project.name, code, true)
  const crossing = await page.evaluate(() => {
    const group = document.querySelector('main .mw-svg-host svg [data-mw-entity="subgraph:X2"]')
    const label = group && [...group.querySelectorAll('text')].find(e => e.textContent?.trim() === 'X2')
    if (!label) return null
    const letters = document.createRange()
    letters.selectNodeContents(label)
    const r = letters.getBoundingClientRect()
    for (let i = 0; i <= 16; i++) for (let j = 1; j <= 3; j++) {
      const x = r.x + r.width * i / 16, y = r.y + r.height * j / 4
      const [top, ...below] = document.elementsFromPoint(x, y)
      const over = top?.closest('[data-mw-entity]')?.getAttribute('data-mw-entity')
      if (over?.startsWith('edge:') && below.includes(label)) return { x, y }
    }
    return null
  })
  expect(crossing, 'a link crosses the X2 title').not.toBeNull()
  await page.mouse.click(crossing!.x, crossing!.y)
  await expect.poll(() => page.evaluate(() => window.canvas.editor.selection)).toEqual(['subgraph:X2'])
})

for (const { kind, code, press, opens } of [
  { kind: 'a wrapped sequence message', code: "---\nconfig:\n  sequence:\n    wrap: true\n    width: 120\ndescription: long message and note text wrapped to the participant width\n---\nsequenceDiagram\n  participant A as Alice with a long name\n  participant B as Bob\n  A->>B: This message is long enough that it wraps onto several lines\n  note over A,B: This note is long enough that it wraps onto several lines as well\n  B-->>A: short", press: 'This message', opens: 'This message is long enough that it wraps onto several lines' },
  { kind: 'a state label with icons', code: 'stateDiagram-v2\n  Idle --> Ringing : fal:fa-circle-check press\n', press: 'press', opens: 'fal:fa-circle-check press' },
  { kind: 'a participant description after a wrap flag', code: 'sequenceDiagram\n  participant A as wrap:Extremely utterly long line of longness which had previously overflown the actor box\n  A->>B: hi\n', press: 'Extremely', opens: 'Extremely utterly long line of longness which had previously overflown the actor box' },
]) {
  test(`a double-click on ${kind} opens its source text`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    const p = await page.locator('main .mw-svg-host > svg').evaluate((svg, press) => {
      const el = [...svg.querySelectorAll('text, tspan, p, span, div')].find(node =>
        node.textContent?.includes(press) && ![...node.children].some(child => child.textContent?.includes(press)) && node.getBoundingClientRect().width > 0)
      if (!el) throw Error('No rendered label: ' + press)
      const r = el.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    }, press)
    await page.mouse.dblclick(p.x, p.y)
    await expect(page.locator('main [contenteditable=true], main .mw-inplace-editor').first()).toHaveText(opens)
  })
}

for (const { kind, code, press, opens, end } of [
  { kind: 'a two-line label whose second icon is not drawn as one', code: 'flowchart LR\n  B --> C["Two lines<br/>fa:fa-bell then fal:fa-circle-check"]\n', press: /then/, opens: () => 'Two lines\nfa:fa-bell then fal:fa-circle-check', end: 'fal:fa-circle-check' },
  { kind: 'a node whose tags Mermaid 11 and 12 draw as text', code: '---\nconfig:\n  htmlLabels: false\n  flowchart:\n    htmlLabels: false\n---\ngraph TD\n  a["<strong>Haiya</strong>"]-->b\n', press: /Haiya/, opens: (literal: boolean) => literal ? '<strong>Haiya</strong>' : 'Haiya', end: '</strong>' },
  { kind: 'a message whose tags Mermaid 11 and 12 draw as text', code: 'sequenceDiagram\n  A->>B: say <b>hi</b> now\n', press: /now/, opens: (literal: boolean) => literal ? 'say <b>hi</b> now' : 'say hi now', end: 'now' },
  { kind: 'a link label whose tags Mermaid 11 and 12 draw as text', code: '---\nconfig:\n  htmlLabels: false\n  flowchart:\n    htmlLabels: false\n---\nflowchart LR\n  A -- "go <b>fast</b> now" --> B\n', press: /now/, opens: (literal: boolean) => literal ? 'go <b>fast</b> now' : 'go fast now', end: 'now' },
  { kind: 'a participant whose tags Mermaid 11 and 12 draw as text', code: 'sequenceDiagram\n  participant P5 as alias <b>bold</b> <i>ital</i><br>next H<sub>2</sub>O\n  P5->>B: hi\n', press: /next/, opens: (literal: boolean) => (literal ? 'alias <b>bold</b> <i>ital</i>' : 'alias bold ital') + '\nnext H<sub>2</sub>O', end: '</sub>O' },
]) {
  test(`appending to ${kind} keeps the rest of the label`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    const at = (await drawnLines(page)).find(line => press.test(line.text))
    if (!at) throw Error('Missing label')
    await page.mouse.dblclick(at.x, at.y)
    const input = page.locator('main [contenteditable=true]')
    await expect(input).toBeFocused()
    expect((await input.innerText()).trim()).toBe(opens(/^1[12]\./.test(project.name)))
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.type('Zq')
    await page.keyboard.press('Enter')
    expect(await settledCode(page)).toBe(code.replace(end, end + 'Zq'))
    await expect(page.locator('main [role=status]')).toHaveText('')
  })
}

for (const [origin, before, change, after] of [
  ['a host dispatch', null, 'dispatch', 'Host'],
  ['a host api edit', null, 'api', 'Host'],
  ['a host undo', 'dispatch', 'undo', 'Before'],
] as const) {
  for (const { kind, code, press, typed, host, kept } of [
    { kind: 'a label', code: 'flowchart LR\n  A[Before] --> C[Do it]\n', press: 'Do it', typed: 'Do itTyped',
      host: { dispatch: { type: 'renameNode', id: 'A', label: 'Host' }, api: (code: string) => code.replace('A[Before]', 'A[Host]') },
      kept: (code: string) => code.includes('C[Do itTyped]') && code.includes('A[' + after + ']') },
    { kind: 'an ER attribute', code: 'erDiagram\n  A {\n    int one\n    int two\n  }\n', press: 'two', typed: 'twoTyped',
      host: { dispatch: { type: 'er.addAttribute', id: 'A', text: 'int new' }, api: (code: string) => code.replace('    int one', '    int new\n    int one') },
      kept: (code: string) => code.includes('int twoTyped') && code.includes('int one') && code.includes('int new') === (after === 'Host') },
  ]) {
    test(`${kind} being typed stays open through ${origin} that changes another item`, async ({ page }, { project }) => {
      await mountDiagram(page, project.name, code, true)
      const apply = (how: 'dispatch' | 'api' | 'undo') => page.evaluate(({ how, host }) => {
        const { editor } = window.canvas
        if (how === 'dispatch') editor.dispatch(host.dispatch as Parameters<typeof editor.dispatch>[0])
        else if (how === 'api') editor.setCode(new Function('code', 'return (' + host.api + ')(code)')(editor.code), 'api')
        else editor.undo()
      }, { how, host: { dispatch: host.dispatch, api: host.api.toString() } })
      if (before) {
        await apply(before)
        await page.waitForFunction(code => window.canvas.renders.some(r => r.ok && r.code === code), await page.evaluate(() => window.canvas.editor.code))
      }
      const p = await textPoint(page, press)
      await page.mouse.dblclick(p.x, p.y)
      const input = page.locator('main [contenteditable=true], main .mw-inplace-editor').first()
      await expect(input).toBeFocused()
      await page.keyboard.press('End')
      await page.keyboard.type('Typed')
      await apply(change)
      await expect(input).toBeFocused()
      await expect(input).toHaveText(typed)
      await page.keyboard.press('Enter')
      const saved = await settledCode(page)
      expect(kept(saved), saved).toBe(true)
      await expect(page.locator('main [role=status]')).toHaveText('')
    })
  }
}

async function refuseAfterLeaving(page: Page, project: string, between: () => Promise<void>,
  { code = 'flowchart LR\n  A[Start] --> B[Box]\n', press = 'Start', drop = 'Box' } = {}) {
  await mountDiagram(page, project, code, true)
  await page.evaluate(([when, drop]) => {
    const away = document.createElement('button')
    away.id = 'away'
    away.textContent = 'Away'
    document.body.prepend(away)
    window.canvas.distortRenders(when, drop)
  }, [press + 'x', drop])
  const p = await point(page, press)
  await page.mouse.dblclick(p.x, p.y)
  await expect(page.locator('main [contenteditable=true], main .mw-inplace-editor').first()).toHaveText(press)
  await page.keyboard.press('End')
  await page.evaluate(() => window.canvas.holdLiveWrites())
  await page.keyboard.type('x')
  await page.evaluate(() => window.canvas.holdValidation())
  await page.click('#away')
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain(press + 'x')
  await between()
  const notices = await recordNotices(page)
  await page.evaluate(() => window.canvas.resumeValidation())
  return { code, notices }
}

test('a label refused after leaving is taken back without cancelling a write the host started meanwhile', async ({ page }, { project }) => {
  test.skip(project.name === 'pele', 'The distorted render wraps Mermaid only')
  test.skip(!!process.env.MERMAID_HTML_LABELS_PATH, 'The HTML-labels plugin writes label text after the SVG string is inserted, so the harness cannot drop it from the render')
  const { code } = await refuseAfterLeaving(page, project.name, () => page.evaluate(() => { window.canvas.view.addNode('rect', 'Added') }))
  const saved = await settledCode(page)
  expect(saved).not.toContain('Startx')
  expect(saved).toContain('Added')
  expect(saved.startsWith(code.trimEnd())).toBe(true)
})

test('a label refused after leaving stays with a notice when another change landed on it', async ({ page }, { project }) => {
  test.skip(project.name === 'pele', 'The distorted render wraps Mermaid only')
  test.skip(!!process.env.MERMAID_HTML_LABELS_PATH, 'The HTML-labels plugin writes label text after the SVG string is inserted, so the harness cannot drop it from the render')
  const { notices } = await refuseAfterLeaving(page, project.name, () => page.evaluate(() => window.canvas.editor.setCode(window.canvas.editor.code.replace('Box', 'Crate'), 'code')))
  expect(await settledCode(page)).toBe('flowchart LR\n  A[Startx] --> B[Crate]\n')
  expect(await notices()).toContain('Kept the edit to Start, but it cannot be applied safely')
})

test('a label refused after the window lost focus keeps what was typed after it', async ({ page }, { project }) => {
  test.skip(project.name === 'pele', 'The distorted render wraps Mermaid only')
  test.skip(!!process.env.MERMAID_HTML_LABELS_PATH, 'The HTML-labels plugin writes label text after the SVG string is inserted, so the harness cannot drop it from the render')
  await mountDiagram(page, project.name, 'flowchart LR\n  A[Start] --> B[Box]\n', true)
  await page.evaluate(() => window.canvas.distortRenders('Startx', 'Box'))
  const p = await point(page, 'Start')
  await page.mouse.dblclick(p.x, p.y)
  const input = page.locator('main [contenteditable=true], main .mw-inplace-editor').first()
  await expect(input).toHaveText('Start')
  await page.keyboard.press('End')
  await page.evaluate(() => window.canvas.holdLiveWrites())
  await page.keyboard.type('x')
  await page.evaluate(() => window.canvas.holdValidation())
  await page.evaluate(() => window.dispatchEvent(new FocusEvent('blur')))
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toContain('Startx')
  await expect(input).toBeFocused()
  await page.keyboard.type('yz')
  await page.evaluate(() => window.canvas.editor.setCode(window.canvas.editor.code.replace('Box', 'Crate'), 'code'))
  await page.evaluate(() => window.canvas.resumeValidation())
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  const typed = await page.evaluate(() => [window.canvas.editor.code, document.querySelector('main [contenteditable=true], main .mw-inplace-editor')?.textContent ?? ''])
  expect(typed.some(text => text.includes('Startxyz'))).toBe(true)
  expect(typed[0]).toContain('Crate')
})

for (const [how, gone] of [
  ['an undo', () => { window.canvas.editor.undo() }],
  ['a rename by the host', () => { window.canvas.editor.setCode('flowchart LR\n  A[Other] --> B[Box]\n', 'external') }],
  ['a delete by the host', () => { window.canvas.editor.setCode('flowchart LR\n  B[Box]\n', 'external') }],
  ['a host rename to a longer word that starts with it', () => { window.canvas.editor.setCode('flowchart LR\n  A[Startxer] --> B[Box]\n', 'external') }],
] as const) {
  test(`a label refused after leaving gives no notice once ${how} has removed its text`, async ({ page }, { project }) => {
    test.skip(project.name === 'pele', 'The distorted render wraps Mermaid only')
    test.skip(!!process.env.MERMAID_HTML_LABELS_PATH, 'The HTML-labels plugin writes label text after the SVG string is inserted, so the harness cannot drop it from the render')
    const { notices } = await refuseAfterLeaving(page, project.name, () => page.evaluate(gone))
    expect(await settledCode(page)).not.toMatch(/\bStartx\b/)
    await page.evaluate(() => window.canvas.view.whenWritesSettle())
    expect(await notices()).toBe('')
  })
}

test('a state description refused after leaving is taken back with a notice that shows its text', async ({ page }, { project }) => {
  test.skip(project.name === 'pele', 'The distorted render wraps Mermaid only')
  test.skip(!!process.env.MERMAID_HTML_LABELS_PATH, 'The HTML-labels plugin writes label text after the SVG string is inserted, so the harness cannot drop it from the render')
  const code = 'stateDiagram-v2\n  S1 : first line\n  S1 : second line\n  S1 --> Other\n'
  const { notices } = await refuseAfterLeaving(page, project.name, async () => {}, { code, press: 'second line', drop: 'Other' })
  expect(await settledCode(page)).toBe(code)
  expect(await notices()).toContain('second linex')
})

test('a typed rename whose drawing loses another label is refused', async ({ page }, { project }) => {
  test.skip(project.name === 'pele', 'The distorted render wraps Mermaid only')
  test.skip(!!process.env.MERMAID_HTML_LABELS_PATH, 'The HTML-labels plugin writes label text after the SVG string is inserted, so the harness cannot drop it from the render')
  const code = 'flowchart LR\n  A[Start] --> B[Box]\n'
  await mountDiagram(page, project.name, code, true)
  await page.evaluate(() => window.canvas.distortRenders('Startx', 'Box'))
  const p = await point(page, 'Start')
  await page.mouse.dblclick(p.x, p.y)
  await expect(page.locator('main [contenteditable=true], main .mw-inplace-editor').first()).toHaveText('Start')
  await page.keyboard.press('End')
  await page.keyboard.type('x')
  await page.keyboard.press('Enter')
  expect(await settledCode(page)).toBe(code)
  await expect(page.locator('main [role=status]')).toContainText('Cannot')
})

test('a Markdown label of two paragraphs opens whole and keeps the second paragraph', async ({ page }, { project }) => {
  const code = 'flowchart LR\n  b("`The dog in **the** hog\n  Word!\n\n  Another line with words.`") --> c\n'
  await mountDiagram(page, project.name, code, true)
  const p = await point(page, 'The dog in')
  await page.mouse.dblclick(p.x, p.y)
  const editor = page.locator('main [contenteditable=true], main .mw-inplace-editor').first()
  await expect(editor).toBeFocused()
  expect((await editor.textContent())?.replace(/\s+/g, ' ')).toContain('Another line with words.')
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.insertText(' More')
  await page.keyboard.press('Enter')
  const saved = await settledCode(page)
  expect(saved).toContain('Another line with words. More')
  expect(saved).toContain('The dog in **the** hog')
})

const markupKept = [
  { kind: 'a node with HTML markup', code: 'flowchart LR\n  A["Water is H<sub>2</sub>O and <a href=\'https://example.com\'>linked</a>"] --> B\n', text: 'Water', kept: ['H<sub>2</sub>O', "<a href='https://example.com'>linked"] },
  { kind: 'a state with Markdown', code: 'stateDiagram-v2\n  state "Some **bold** and *it* here" as S\n  [*] --> S\n', text: 'Some', kept: ['**bold** and *it*'] },
  { kind: 'a node with a script element', code: 'flowchart LR\n  A["before <script>alert(1)</script> after"] --> B\n', text: 'before', kept: ['<script>alert(1)</script>'] },
  { kind: 'a node with unclosed style and script elements', code: 'flowchart LR\n  A["a <style>.x { color: red }</style> b <script> c"] --> B\n', text: 'a', kept: ['<style>.x { color: red }</style>', '<script> c'] },
]

for (const { kind, code, text, kept } of markupKept) {
  test(`adding a word to ${kind} keeps its markup`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    const p = await point(page, text)
    await page.mouse.dblclick(p.x, p.y)
    const editor = page.locator('main [contenteditable=true], main .mw-inplace-editor').first()
    await expect(editor).toBeFocused()
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.press('End')
    await page.keyboard.insertText(' More')
    await page.keyboard.press('Enter')
    const saved = await settledCode(page)
    expect(saved).toContain('More')
    for (const part of kept) expect(saved).toContain(part)
  })
}

const quietOpens = [
  { kind: 'a plain label', code: 'flowchart LR\n  A[Plain words] --> B\n', text: 'Plain' },
  { kind: 'a label with HTML markup', code: markupKept[0].code, text: markupKept[0].text },
]

for (const { kind, code, text } of quietOpens) {
  test(`opening ${kind} changes nothing before the first key`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    await page.evaluate(() => {
      const seen: string[] = []
      Object.assign(window, { openingEvents: seen })
      for (const type of ['input', 'beforeinput']) document.addEventListener(type, () => seen.push(type), true)
      new MutationObserver(records => {
        for (const record of records) if (record.type === 'characterData') seen.push('text')
      }).observe(document.querySelector('main')!, { subtree: true, characterData: true })
    })
    const events = () => page.evaluate(() => (window as unknown as { openingEvents: string[] }).openingEvents.slice())
    const p = await point(page, text)
    await page.mouse.dblclick(p.x, p.y)
    const editor = page.locator('main [contenteditable=true], main .mw-inplace-editor').first()
    await expect(editor).toBeFocused()
    const opened = await editor.evaluate(el => ({ text: el.textContent, selected: getSelection()?.toString() }))
    expect(opened.selected?.replace(/\s+/g, ' ').trim()).toBe(opened.text?.replace(/\s+/g, ' ').trim())
    expect(await events()).toEqual([])
    await page.keyboard.press('ControlOrMeta+z')
    expect(await editor.textContent()).toBe(opened.text)
    expect((await events()).filter(type => type !== 'beforeinput')).toEqual([])
    await page.keyboard.press('Escape')
    expect(await settledCode(page)).toBe(code)
  })
}

const renamedEverywhere = [
  { kind: 'an ER entity whose body is on one line', code: 'erDiagram\n  BOOK { string title }\n  AUTHOR ||--o{ BOOK : writes\n', text: 'BOOK', opens: 'BOOK', name: 'NOVEL', saved: 'erDiagram\n  NOVEL { string title }\n  AUTHOR ||--o{ NOVEL : writes\n' },
  ...['both', 'around', 'half'].map(text => ({ kind: `the text of a "${text}" message`, code: 'sequenceDiagram\n  Alice <<->> Bob: both\n  Alice ()->>() Bob: around\n  Bob -|\\ Alice: half\n', text, opens: text, name: 'Changed', saved: 'sequenceDiagram\n  Alice <<->> Bob: both\n  Alice ()->>() Bob: around\n  Bob -|\\ Alice: half\n'.replace(text, 'Changed') })),
  { kind: 'a participant of two-headed, central and half-arrow messages', code: 'sequenceDiagram\n  participant Alice\n  participant Bob\n  Alice <<->> Bob: both\n  Alice ()->>() Bob: around\n  Bob -|\\ Alice: half\n', text: 'Alice', opens: 'Alice', name: 'Ann', saved: 'sequenceDiagram\n  participant Ann\n  participant Bob\n  Ann <<->> Bob: both\n  Ann ()->>() Bob: around\n  Bob -|\\ Ann: half\n' },
  { kind: 'a quoted ER entity through its shown alias', code: 'erDiagram\n  "Customer Account"["Shown"] {\n    string name\n  }\n', text: 'Shown', opens: 'Shown', name: 'New name', saved: 'erDiagram\n  "Customer Account"["New name"] {\n    string name\n  }\n' },
  { kind: 'a class with a type parameter', code: 'classDiagram\n  class Box~T~\n  Box --> Dog\n', text: 'Box<T>', opens: 'Box', name: 'Crate', saved: 'classDiagram\n  class Crate~T~\n  Crate --> Dog\n' },
  { kind: 'a class whose type parameter stands only in a relation', code: 'classDiagram\n  Box~T~ --> Dog\n', text: 'Box<T>', opens: 'Box', name: 'Crate', saved: 'classDiagram\n  Crate~T~ --> Dog\n' },
  { kind: 'a labelled class with a type parameter', code: 'classDiagram\n  class Box~T~["Shown"]\n  Box --> Dog\n', text: 'Shown', find: point, opens: 'Shown', name: 'Crate', saved: 'classDiagram\n  class Box~T~["Crate"]\n  Box --> Dog\n' },
  { kind: 'a class with a label on its first declaration', code: 'classDiagram\n  class Box["Shown"]\n  class Box~T~\n  Box --> Dog\n', text: 'Shown', find: point, opens: 'Shown', name: 'Crate', saved: 'classDiagram\n  class Box["Crate"]\n  class Box~T~\n  Box --> Dog\n' },
  { kind: 'a class in a two-way relation with a label', code: 'classDiagram\n  Class08 <--> C2: Cool label\n  Class09 --> C2\n', text: 'C2', opens: 'C2', name: 'Cx', saved: 'classDiagram\n  Class08 <--> Cx: Cool label\n  Class09 --> Cx\n' },
  { kind: 'a participant with link lines', code: 'sequenceDiagram\n  participant Alice\n  participant John\n  link Alice: Wiki @ https://wiki.example.com/alice\n  Alice->>John: Hello John\n', text: 'Alice', opens: 'Alice', name: 'Ann', saved: 'sequenceDiagram\n  participant Ann\n  participant John\n  link Ann: Wiki @ https://wiki.example.com/alice\n  Ann->>John: Hello John\n' },
  { kind: 'a participant whose name takes two lines', code: 'sequenceDiagram\n  participant A as Alice<br/>Johnson\n  A->>Bob: Hi\n', text: 'Alice', find: point, opens: 'AliceJohnson', name: 'Alice\nSmith', saved: 'sequenceDiagram\n  participant A as Alice<br/>Smith\n  A->>Bob: Hi\n' },
  { kind: 'a note through its second line', code: 'sequenceDiagram\n  participant A\n  Note over A: One<br/>Two\n  Note over A: Three\n', text: 'Two', find: textPoint, opens: 'OneTwo', name: 'Four', saved: 'sequenceDiagram\n  participant A\n  Note over A: Four\n  Note over A: Three\n' },
  { kind: 'a note below one of three lines', code: 'sequenceDiagram\n  participant A\n  Note over A: One<br/>More<br/>Two\n  Note over A: Three\n  Note over A: Five\n', text: 'Three', opens: 'Three', name: 'Four', saved: 'sequenceDiagram\n  participant A\n  Note over A: One<br/>More<br/>Two\n  Note over A: Four\n  Note over A: Five\n' },
  { kind: 'a message while a long one wraps at another place', code: '---\nconfig:\n  sequence:\n    wrap: true\n---\nsequenceDiagram\n  A->>B: This is a very long message that should wrap properly in the diagram rendering\n  B->>A: Second one<br>with explicit line break\n', text: 'Second one', find: textPoint, opens: 'Second onewith explicit line break', name: 'Second one\nwith explicit line breakZq', saved: '---\nconfig:\n  sequence:\n    wrap: true\n---\nsequenceDiagram\n  A->>B: This is a very long message that should wrap properly in the diagram rendering\n  B->>A: Second one<br>with explicit line breakZq\n' },
  { kind: 'an actor through the last of three lines', code: 'sequenceDiagram\n  actor U as Multi<br/>line<br/>actor\n  participant P as Plain\n  U ->> P: go\n', text: 'actor', find: textPoint, opens: 'Multilineactor', name: 'Multi\nline\nactorZq', saved: 'sequenceDiagram\n  actor U as Multi<br/>line<br/>actorZq\n  participant P as Plain\n  U ->> P: go\n' },
  { kind: 'a created actor with an alias', code: 'sequenceDiagram\n  Alice->>Bob: Hello\n  create actor D as Donald\n  Bob->>D: Hi!\n', text: 'Donald', opens: 'Donald', name: 'Don', saved: 'sequenceDiagram\n  Alice->>Bob: Hello\n  create actor D as Don\n  Bob->>D: Hi!\n' },
  { kind: 'a created participant that is destroyed', code: 'sequenceDiagram\n  Alice->>Bob: Hello\n  create participant Carl\n  Alice->>Carl: Hi\n  destroy Carl\n  Alice-xCarl: Bye\n', text: 'Carl', opens: 'Carl', name: 'Karl', saved: 'sequenceDiagram\n  Alice->>Bob: Hello\n  create participant Karl\n  Alice->>Karl: Hi\n  destroy Karl\n  Alice-xKarl: Bye\n' },
  { kind: 'a sankey name that a row over two lines uses', code: 'sankey\n\n"Salary, after tax",Housing,1200\n"Salary, after tax","Savings\nand pension",550\n', text: 'Salary, after tax', find: point, opens: 'Salary, after tax', name: 'Pay', saved: 'sankey\n\n"Pay",Housing,1200\n"Pay","Savings\nand pension",550\n' },
  { kind: 'a flowchart node after a label over two lines', code: 'flowchart TB\n  mermaid{"What is\nyour version?"} --> v10["<11"] --"`<**1**1`"--> fine["No bug"]\n', text: 'No bug', opens: 'No bug', name: 'Fine', saved: 'flowchart TB\n  mermaid{"What is\nyour version?"} --> v10["<11"] --"`<**1**1`"--> fine["Fine"]\n' },
]

for (const { text, name } of [{ text: 'Some long name', name: 'Short' }, { text: 'The description', name: 'Other words' }]) {
  test(`a state title and description on one line: ${text} opens and saves alone`, async ({ page }, { project }) => {
    const code = 'stateDiagram-v2\n  [*] --> S1\n  state "Some long name" as S1: The description\n'
    const result = await renameDrawn(page, project.name, code, text, name)
    expect(result).toEqual({ opened: text, saved: code.replace(text, name), status: '' })
  })
}

test('a message with an empty line keeps it', async ({ page, browserName }, { project }) => {
  test.skip(browserName === 'webkit' && /^1[12]\./.test(project.name), 'Mermaid 11 and 12 cannot draw an empty line in WebKit')
  const code = 'sequenceDiagram\n  A->>B: One<br/><br/>Two\n  B->>A: Three\n'
  const result = await renameDrawn(page, project.name, code, 'Two', 'Four\n\nFive', textPoint)
  expect(result).toEqual({ opened: 'OneTwo', saved: code.replace('One<br/><br/>Two', 'Four<br/><br/>Five'), status: '' })
})

test('a packet field keeps a name too long for its box', async ({ page }, { project }) => {
  const code = 'packet-beta\n  0-15: "Source"\n  16: "URG"\n  17-31: "Rest"\n'
  const result = await renameDrawn(page, project.name, code, 'URG', 'URGENT')
  const cut = !/^1[12]\./.test(project.name)
  expect(result).toEqual({ opened: 'URG', saved: code.replace('URG', 'URGENT'), status: cut ? 'Saved. The renderer hides part of this label. Edit again to see the full text.' : '' })
})

for (const { name, left } of [{ name: 'Homes', left: null }, { name: 'Loss', left: 'sankey-beta\n\nPower,Homes,97\n' }]) {
  test(`Delete on the Sankey name ${name} ${left ? 'removes its only link' : 'keeps a name that another link uses'}`, async ({ page }, { project }) => {
    const code = 'sankey-beta\n\nPower,Homes,97\nHomes,Loss,10\n'
    await mountDiagram(page, project.name, code, true)
    const p = await point(page, name)
    await page.mouse.click(p.x, p.y)
    await page.keyboard.press('Delete')
    expect(await settledCode(page)).toBe(left ?? code)
    if (!left) await expect(page.locator('main [role=status]')).toContainText('Cannot delete')
  })
}

const nodeA = async (page: Page) => {
  const box = (await page.locator('main .mw-svg-host > svg [data-mw-entity="node:A"]').first().boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

for (const [label, typed] of [['x > y', 'x > z'], ['a &lt; b', 'a < c'], ['5 > 3 && 2 < 4', '5 > 3 && 2 < 9']]) {
  test(`a label with ${label} can be edited without HTML labels`, async ({ page }, { project }) => {
    const code = `---\nconfig:\n  htmlLabels: false\n  flowchart:\n    htmlLabels: false\n---\nflowchart TD\n  A["${label}"] --> B[End]\n`
    const { saved, status } = await renameDrawn(page, project.name, code, label, typed, nodeA)
    expect({ saved: saved.replace('&lt;', '<'), status }).toEqual({ saved: code.replace(label, typed), status: '' })
  })
}

test('a new angle bracket is written so that it is drawn, or refused', async ({ page }, { project }) => {
  test.skip(!/^1[12]\./.test(project.name), 'only Mermaid 11 and 12 drop a bare one')
  const code = '---\nconfig:\n  htmlLabels: false\n  flowchart:\n    htmlLabels: false\n---\nflowchart TD\n  A["x y"] --> B[End]\n'
  const { saved, status } = await renameDrawn(page, project.name, code, 'x y', 'x > y', nodeA)
  expect({ saved, status }).toEqual(project.name === '11.13.0'
    ? { saved: code, status: 'Cannot apply this edit safely. Correct the text or press Escape to cancel.' }
    : { saved: code.replace('x y', 'x #gt; y'), status: '' })
})

for (const type of ['participant', 'actor', 'boundary', 'control', 'entity', 'database', 'collections', 'queue']) {
  test(`both names of a ${type} open that participant`, async ({ page }, { project }) => {
    const code = `sequenceDiagram\n  participant Shop@{ "type": "${type}" }\n  participant Mail@{ "type": "${type}" }\n  Shop->>Mail: go\n`
    await mountDiagram(page, project.name, code, true)
    const names = (await drawnLines(page)).filter(line => line.text === 'Mail')
    expect(names.length).toBeGreaterThan(1)
    for (const { x, y } of names) {
      await page.mouse.click(x, y)
      expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['participant:Mail'])
      await page.keyboard.press('Escape')
    }
    const [low] = names.sort((a, b) => b.y - a.y)
    await page.mouse.dblclick(low.x, low.y)
    await expect(page.locator('main [contenteditable=true], main .mw-inplace-editor').first()).toBeFocused()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.insertText('Post')
    await page.keyboard.press('Enter')
    expect(await settledCode(page)).toBe(code.replaceAll('Mail', 'Post'))
  })
}

test('an ellipse node opens its label without the dashes', async ({ page }, { project }) => {
  test.skip(/^1[12]\./.test(project.name), 'Mermaid 11 and 12 cannot draw an ellipse')
  const result = await renameDrawn(page, project.name, 'flowchart LR\n  id(-text-) --> B\n', 'text', 'Oval')
  expect(result).toEqual({ opened: 'text', saved: 'flowchart LR\n  id(-Oval-) --> B\n', status: '' })
})

for (const { kind, code, text, find, opens, name, saved } of renamedEverywhere) {
  test(`renaming ${kind} renames every reference`, async ({ page }, { project }) => {
    const result = await renameDrawn(page, project.name, code, text, name, find)
    expect(result).toEqual({ opened: opens, saved, status: '' })
  })
}

for (const { kind, code, text } of [
  { kind: 'a Gantt marker that the next task starts from', code: 'gantt\n    dateFormat HH:mm\n    axisFormat %H:%M\n    Initial vert : vert, v1, 17:30, 2m\n    Task A : 3m\n    Task B : 8m\n', text: 'Initial vert' },
  { kind: 'the only node of a subgraph that a link enters', code: 'flowchart TB\n  b-->B\n  a-->c\n  subgraph O\n  A\n  end\n  subgraph B\n  c\n  end\n  subgraph A\n    a\n    b\n    B\n  end\n', text: 'a' },
]) {
  test(`a delete lands only where the renderer draws the result: ${kind}`, async ({ page }, { project }) => {
    test.skip(project.name === 'pele' && kind.startsWith('a Gantt marker'), 'Pele does not tag Gantt markers')
    await mountDiagram(page, project.name, code, true)
    const p = await linePoint(page, text)
    await page.mouse.click(p.x, p.y)
    await page.keyboard.press('Delete')
    const saved = await settledCode(page)
    if (saved !== code) expect(await drawnAfter(page, saved)).toEqual({ code: saved, ok: true })
    else await expect(page.locator('main [role=status]')).toContainText('Cannot')
  })
}

for (const { kind, code, text, saved } of [
  { kind: 'a kanban card', code: 'kanban\n  a[Todo]\n    b[Cat]\n    c[Dog]\n', text: 'Cat', saved: 'kanban\n  a[Todo]\n    c[Dog]\n' },
  { kind: 'the first of two equal journey tasks with its own actor', code: 'journey\n  section Go\n    Same: 5: Me, Cat\n    Same: 3: Me\n', text: 'Same', saved: 'journey\n  section Go\n    Same: 3: Me\n' },
  { kind: 'a journey section named like its tasks', code: 'journey\n  section Same\n    Same: 5: Me, Cat\n    Same: 3: Me\n', text: 'Same', saved: 'journey\n    Same: 5: Me, Cat\n    Same: 3: Me\n' },
]) {
  test(`deleting ${kind} saves on every renderer`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    const p = await textPoint(page, text)
    await page.mouse.click(p.x, p.y)
    await page.keyboard.press('Delete')
    expect(await settledCode(page)).toBe(saved)
    await expect(page.locator('main [role=status]')).toHaveText('')
  })
}

const drawnTextList = (page: Page) => page.evaluate(() => [...document.querySelectorAll('main .mw-svg-host > svg foreignObject, main .mw-svg-host > svg text')]
  .filter(el => el.localName === 'foreignObject' || !el.closest('foreignObject')).map(el => (el.textContent ?? '').replace(/\s+/g, '')).filter(Boolean))

for (const { kind, code, text, gone } of [
  { kind: 'an ER entity whose body is on one line', code: 'erDiagram\n  BOOK { string title }\n  AUTHOR ||--o{ BOOK : writes\n', text: 'BOOK', gone: ['BOOK', 'string', 'title', 'writes'] },
  { kind: 'a flowchart node whose chain goes on in the next line', code: 'flowchart LR\n  A[Start] --> B[Mid]\n  --> C[End]\n', text: 'Mid', gone: ['Mid'] },
  { kind: 'a flowchart node whose link text goes on in the next line', code: 'flowchart LR\n  A[Start] -- yes\n  no --> B[Next]\n', text: 'Start', gone: ['Start', 'yesno'] },
  { kind: 'a class with a compact link to a name that starts with o', code: 'classDiagram\n  Car--owner\n', text: 'Car', gone: ['Car'] },
]) {
  test(`deleting ${kind} removes it and nothing else`, async ({ page }, { project }) => {
    await mountDiagram(page, project.name, code, true)
    const before = await drawnTextList(page)
    const p = await linePoint(page, text)
    await page.mouse.click(p.x, p.y)
    await page.keyboard.press('Delete')
    const saved = await settledCode(page)
    expect(saved).not.toBe(code)
    expect(await drawnAfter(page, saved)).toEqual({ code: saved, ok: true })
    expect(before).toEqual(expect.arrayContaining(gone))
    expect((await drawnTextList(page)).sort()).toEqual(before.filter(text => !gone.includes(text)).sort())
  })
}

const neighbourCharts = [
  { kind: 'node', code: 'flowchart LR\n  A[Start] --> C[Do it]\n  C --> D[End]\n', neighbour: 'End', opens: 'End' },
  { kind: 'edge label', code: 'flowchart LR\n  A[Start] --> C[Do it]\n  C -->|go on| D[End]\n', neighbour: 'go on', opens: 'go on' },
  { kind: 'node in a subgraph', code: 'flowchart LR\n  A[Start] --> C[Do it]\n  subgraph S\n    D[End]\n  end\n  C --> D\n', neighbour: 'End', opens: 'End' },
]

async function neighbourPoint(page: Page, neighbour: string) {
  return page.evaluate(text => {
    const el = [...document.querySelectorAll('main svg p, main svg span, main svg div, main svg text, main svg tspan')]
      .find(node => !node.childElementCount && node.textContent?.trim() === text)
    const owner = el?.closest('[data-mw-entity]')
    const id = owner?.getAttribute('data-mw-entity')
    const rect = (owner?.querySelector('rect, polygon, path') ?? el)?.getBoundingClientRect()
    if (!rect || !id) return null
    const hits = (p: { x: number; y: number }) => document.elementFromPoint(p.x, p.y)?.closest('[data-mw-entity]')?.getAttribute('data-mw-entity') === id &&
      !document.elementFromPoint(p.x, p.y)?.closest('[contenteditable=true]')
    return [rect.y + 3, rect.y + rect.height / 2, rect.bottom - 3].map(y => ({ x: rect.x + rect.width / 2, y })).find(hits) ?? 'covered'
  }, neighbour)
}

for (const pointer of ['mouse', 'touch'] as const) {
  test.describe(() => {
    test.use({ hasTouch: pointer === 'touch' })
    for (const { kind, code, neighbour, opens } of neighbourCharts) {
      {
        test(`a ${pointer} double-press on a ${kind} opens it when its second press comes after the label just left grew`, async ({ page, browserName }, { project }) => {
          test.skip(pointer === 'touch' && browserName === 'firefox', 'Firefox has no touch input here')
          await mountPaced(page, project.name, code)
          await page.evaluate(() => window.canvas.view.editEntityLabel('node:C'))
          await page.waitForFunction(() => document.activeElement instanceof HTMLElement && document.activeElement.isContentEditable)
          await page.keyboard.press('End')
          await page.keyboard.type(' and a good deal more text', { delay: 10 })
          await page.evaluate(() => window.canvas.settleLayout())
          const box = await neighbourPoint(page, neighbour)
          if (!box) throw Error('Missing ' + neighbour)
          test.skip(box === 'covered', 'The typed text covers the whole neighbour, so the first press lands in the label')
          if (box === 'covered') return
          await page.evaluate(() => {
            document.addEventListener('pointerdown', e => {
              if (e.isTrusted) Object.assign(window, { firstPress: e.timeStamp })
            }, { capture: true, once: true })
          })
          if (pointer === 'touch') await page.touchscreen.tap(box.x, box.y)
          else {
            await page.mouse.move(box.x, box.y)
            await page.mouse.down({ clickCount: 1 })
            await page.mouse.up({ clickCount: 1 })
          }
          const typed = code.replace('Do it', 'Do it and a good deal more text')
          await page.waitForFunction(source => window.canvas.editor.code === source, typed, { polling: 'raf' })
          await page.evaluate(async () => {
            await window.canvas.view.whenWritesSettle()
            await window.canvas.settleLayout()
          })
          if (pointer === 'mouse') {
            await page.mouse.down({ clickCount: 2 })
            await page.mouse.up({ clickCount: 2 })
          } else {
            await page.evaluate(({ x, y }) => {
              const first = (window as unknown as { firstPress: number }).firstPress
              for (const [type, at] of [['pointerdown', first + 150], ['pointerup', first + 220]] as const) {
                const event = new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, pointerId: 2, pointerType: 'touch', isPrimary: true })
                Object.defineProperty(event, 'timeStamp', { value: at })
                document.elementFromPoint(x, y)?.dispatchEvent(event)
              }
            }, box)
          }
          await expect(page.locator('main [contenteditable=true]')).toHaveText(opens)
          expect(await settledCode(page)).toBe(typed)
        })
      }
    }
  })
}

const waitingKinds = [
  { kind: 'node', code: 'flowchart LR\n  A[Start] --> C[Do it]\n  C --> D[End]\n', id: 'node:C', zoom: 1 },
  { kind: 'zoomed node', code: chainChart(40), id: 'node:C', zoom: 8 },
  { kind: 'unfilled node', code: 'flowchart LR\n  A[Start] --> C[Do it]\n  C --> D[End]\n  style C fill:none\n', id: 'node:C', zoom: 1 },
  { kind: 'right-to-left node', code: 'flowchart LR\n  A[Start] --> C[שלום]\n  C --> D[End]\n', id: 'node:C', zoom: 1 },
  { kind: 'edge', code: 'flowchart LR\n  A[Start] -->|go on| C[Do it]\n  C --> D[End]\n', id: 'edge:A->C#0', zoom: 1 },
  { kind: 'transition', code: 'stateDiagram-v2\n  A --> B: go on\n  B --> C\n', id: 'trans:A->B#0', zoom: 1 },
  { kind: 'relation', code: 'classDiagram\n  A --> B : go on\n  B --> C\n', id: 'rel:A->B#0', zoom: 1 },
  { kind: 'message', code: 'sequenceDiagram\n  A->>B: go on\n  B->>C: next\n', id: 'event:1', zoom: 1 },
  { kind: 'attribute-label node', code: 'flowchart LR\n  A[Start] --> C@{ shape: rect, label: "Do it" }\n  C --> D[End]\n', id: 'node:C', zoom: 1 },
  { kind: 'state description', code: 'stateDiagram-v2\n  direction LR\n  state "Long named" as L\n  Idle --> L\n  L : with detail\n  L --> Done\n', id: 'state:L', zoom: 1, press: 'with detail' },
]

const svgOrder = (page: Page) => page.evaluate(() => {
  const svg = document.querySelector('main .mw-svg-host > svg')
  return svg ? { ids: [...svg.querySelectorAll('[data-mw-entity]')].map(el => el.getAttribute('data-mw-entity')), parts: svg.querySelectorAll(':not(foreignObject *)').length } : null
})

async function unpaintedLetters(page: Page, id: string, shot: Buffer) {
  return page.evaluate(async ([entity, png]) => {
    const image = new Image()
    image.src = 'data:image/png;base64,' + png
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d', { willReadFrequently: true })!
    context.drawImage(image, 0, 0)
    const input = document.activeElement as HTMLElement
    const shape = document.querySelector(`[data-mw-entity="${CSS.escape(entity)}"]`)?.getBoundingClientRect()
    const view = document.querySelector('main')!.getBoundingClientRect()
    const missing: string[] = []
    const text = document.createTreeWalker(input, NodeFilter.SHOW_TEXT)
    for (let node = text.nextNode(); node instanceof Text; node = text.nextNode()) {
      for (let i = 0; i < node.data.length; i++) {
        if (!/[a-z]/i.test(node.data[i])) continue
        const range = document.createRange()
        range.setStart(node, i)
        range.setEnd(node, i + 1)
        const r = range.getBoundingClientRect()
        const x = r.left + r.width / 2
        if (!shape || (x >= shape.left && x <= shape.right) || r.left < view.left || r.right > view.right || r.top < view.top || r.bottom > view.bottom) continue
        const pixels = context.getImageData(Math.floor(r.left), Math.floor(r.top), Math.max(1, Math.ceil(r.width)), Math.max(1, Math.ceil(r.height))).data
        const rows = new Set<number>()
        for (let p = 0; p < pixels.length; p += 4) {
          if (0.3 * pixels[p] + 0.59 * pixels[p + 1] + 0.11 * pixels[p + 2] < 100) rows.add(Math.floor(p / 4 / Math.max(1, Math.ceil(r.width))))
        }
        if (rows.size < 4) missing.push(`${node.data[i]} at ${Math.round(x)}`)
      }
    }
    return missing
  }, [id, shot.toString('base64')] as const)
}

async function typeByFrame(page: Page, text: string) {
  for (const letters of text.match(/.{1,4}/g) ?? []) {
    await page.keyboard.type(letters)
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)))
  }
}

async function openWaiting(page: Page, project: string, code: string, id: string, zoom: number, press?: string) {
  await mountPaced(page, project, code)
  if (press) {
    const p = await linePoint(page, press)
    await page.mouse.dblclick(p.x, p.y)
  } else {
    await page.evaluate(([entity, factor]) => {
      if (factor !== 1) window.canvas.zoom(factor)
      window.canvas.view.editEntityLabel(entity)
    }, [id, zoom] as const)
  }
  await page.waitForFunction(() => document.activeElement instanceof HTMLElement && document.activeElement.isContentEditable)
  await page.keyboard.press('End')
}

for (const { kind, code, id, zoom, press } of waitingKinds) {
  test('typed text stays on top in its own fill while a slow chart waits: ' + kind, async ({ page }, { project }) => {
    await openWaiting(page, project.name, code, id, zoom, press)
    const opening = await svgOrder(page)
    await page.evaluate(entity => window.canvas.startWaiting(entity), id)
    await typeByFrame(page, ' and a good deal more text')
    expect(await pauses(page)).toBe(1)
    expect(await unpaintedLetters(page, id, await page.screenshot())).toEqual([])
    const renders = await renderCount(page)
    await page.evaluate(() => window.pacing.endPauses())
    await expect.poll(() => renderCount(page)).toBeGreaterThan(renders)
    const { frames, failures } = await page.evaluate(() => window.canvas.endWaiting())
    expect(failures).toEqual([])
    expect(frames).toBeGreaterThan(5)
    await page.keyboard.press('Escape')
    expect(await svgOrder(page)).toEqual(opening)
  })
}

test('a long text typed while a slow chart waits stays in the canvas', async ({ page }, { project }) => {
  const { code, id, zoom } = waitingKinds.find(({ kind }) => kind === 'zoomed node')!
  await openWaiting(page, project.name, code, id, zoom)
  await page.evaluate(entity => window.canvas.startWaiting(entity), id)
  await typeByFrame(page, ' and a very great deal more text than one view can hold')
  expect(await pauses(page)).toBe(1)
  const { frames, failures } = await page.evaluate(() => window.canvas.endWaiting())
  expect(failures.filter(failure => failure.includes('caret'))).toEqual([])
  expect(frames).toBeGreaterThan(5)
})

for (const close of ['the redraw', 'Enter'] as const) {
  test(`the camera after ${close} does not depend on a wait`, async ({ page }, { project }) => {
    const { code, id, zoom } = waitingKinds.find(({ kind }) => kind === 'zoomed node')!
    const run = async (waits: boolean) => {
      if (waits) await openWaiting(page, project.name, code, id, zoom)
      else {
        await mountDiagram(page, project.name, code, true)
        await page.evaluate(([entity, factor]) => {
          window.canvas.holdLiveWrites()
          window.canvas.zoom(factor)
          window.canvas.view.editEntityLabel(entity)
        }, [id, zoom] as const)
        await expect(page.locator('main [contenteditable=true]')).toBeFocused()
        await page.keyboard.press('End')
      }
      await page.keyboard.insertText(' and a very great deal more text than one view can hold')
      if (waits) {
        expect(await pauses(page)).toBe(1)
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      }
      if (close === 'Enter') await page.keyboard.press('Enter')
      await page.evaluate(() => window.pacing.endPauses())
      await settledCode(page)
      await page.evaluate(() => window.canvas.settleLayout())
      return page.evaluate(() => window.canvas.labelLayout().camera)
    }
    const direct = await run(false)
    await page.goto(origin)
    await page.waitForFunction(() => typeof window.mount === 'function')
    expect(await run(true)).toBe(direct)
  })
}

const waitingClosers = ['Enter', 'Escape', 'a press outside', 'destroy', 'undo', 'an outside change', 'a composition'] as const
for (const close of waitingClosers) {
  test(`the drawing replaces the waiting look in one frame after ${close}`, async ({ page }, { project }) => {
    const code = waitingKinds[0].code
    await openWaiting(page, project.name, code, 'node:C', 1)
    const opening = await svgOrder(page)
    if (close === 'a composition') {
      await page.evaluate(() => document.activeElement!.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' })))
    }
    await page.evaluate(() => window.canvas.startWaiting('node:C'))
    if (close === 'a composition') await page.evaluate(() => document.execCommand('insertText', false, ' and a good deal more text'))
    else await page.keyboard.type(' and a good deal more text', { delay: 20 })
    expect(await pauses(page)).toBe(1)
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    if (close === 'Enter' || close === 'Escape') await page.keyboard.press(close)
    else if (close === 'a press outside') await page.mouse.click(3, 3)
    else if (close === 'destroy') await page.evaluate(() => window.canvas.view.destroy())
    else if (close === 'undo') await page.keyboard.press('ControlOrMeta+z')
    else if (close === 'an outside change') await page.evaluate(source => window.canvas.editor.setCode(source.replace('Start', 'Begin'), 'external'), code)
    else {
      await page.evaluate(() => document.activeElement!.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: ' and a good deal more text' })))
    }
    await page.evaluate(() => window.pacing.endPauses())
    await page.evaluate(() => window.canvas.view.whenWritesSettle())
    const { failures } = await page.evaluate(() => window.canvas.endWaiting())
    expect(failures).toEqual([])
    if (close === 'destroy') return
    const settled = await svgOrder(page)
    expect(settled?.ids).toEqual(opening?.ids)
    if (close === 'Escape') expect(settled).toEqual(opening)
  })
}

test('a press on a neighbour while the closed label waits for its drawing selects that neighbour', async ({ page }, { project }) => {
  const code = waitingKinds[0].code
  await openWaiting(page, project.name, code, 'node:C', 1)
  await page.evaluate(() => window.canvas.startWaiting('node:C'))
  await page.keyboard.type(' and a good deal more text', { delay: 20 })
  expect(await pauses(page)).toBe(1)
  const start = await point(page, 'Start')
  await page.mouse.click(3, 3)
  await page.mouse.click(start.x, start.y)
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  expect((await page.evaluate(() => window.canvas.endWaiting())).failures).toEqual([])
  await expect.poll(() => page.evaluate(() => window.canvas.editor.selection)).toEqual(['node:A'])
  expect(await settledCode(page)).toBe(code.replace('Do it', 'Do it and a good deal more text'))
})

for (const close of ['a press outside', 'destroy'] as const) {
  test(`a label whose check was skipped is not refused when it comes back, then ${close}`, async ({ page }, { project }) => {
    await page.evaluate(() => window.leaving.holdLiveWrites())
    const before = await openLeaving(page, project.name, 'canvas', 'Mine')
    const mine = before.replace('Do it', 'Mine')
    await page.evaluate(() => window.leaving.holdChecks())
    await page.click('#outside')
    expect((await page.evaluate(() => window.leaving.now())).source).toBe(mine)
    await page.evaluate(code => window.canvas.editor.setCode(code, 'external'), mine.replace('Start', 'Moved'))
    await page.evaluate(() => window.leaving.releaseChecks())
    await page.evaluate(() => window.canvas.view.whenWritesSettle())
    await page.evaluate(code => window.canvas.editor.setCode(code, 'external'), before)
    await page.evaluate(() => window.canvas.view.render())
    const p = await point(page, 'Do it')
    await page.mouse.dblclick(p.x, p.y)
    await expect(page.locator('main [contenteditable=true]')).toBeFocused()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('Mine')
    if (close === 'a press outside') await page.click('#outside')
    else await page.evaluate(() => window.canvas.view.destroy())
    expect((await page.evaluate(() => window.leaving.now())).source).toBe(mine)
    if (close === 'a press outside') await expect(page.locator('main [role=status]')).not.toContainText('Cannot apply')
  })
}

for (const close of ['destroy', 'a press outside'] as const) {
  test(`a change listener that throws while ${close} writes the label leaves nothing half closed`, async ({ page }, { project }) => {
    await page.evaluate(() => window.leaving.holdLiveWrites())
    const before = await openLeaving(page, project.name, 'canvas', 'Mine')
    await page.evaluate(() => {
      let thrown = false
      window.canvas.editor.on('change', () => {
        if (thrown) return
        thrown = true
        throw Error('host listener failed')
      })
    })
    const mine = before.replace('Do it', 'Mine')
    expectedPageErrors.add('host listener failed')
    if (close === 'destroy') {
      const failure = await page.evaluate(() => {
        try {
          window.canvas.view.destroy()
          return null
        } catch (error) {
          return (error as Error).message
        }
      })
      expect(failure).toBe(null)
      expect(await page.evaluate(() => {
        const main = document.querySelector('main')!
        window.canvas.view.destroy()
        return { classes: main.className, children: main.children.length, editors: document.querySelectorAll('[contenteditable=true]').length }
      })).toEqual({ classes: '', children: 0, editors: 0 })
      expect((await page.evaluate(() => window.leaving.now())).source).toBe(mine)
      return
    }
    await page.click('#outside')
    await expect(page.locator('main [contenteditable=true]')).toHaveCount(0)
    expect((await page.evaluate(() => window.leaving.now())).source).toBe(mine)
    await page.evaluate(() => window.canvas.view.render())
    const p = await point(page, 'Mine')
    await page.mouse.dblclick(p.x, p.y)
    await expect(page.locator('main [contenteditable=true]')).toBeFocused()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('Again')
    await page.keyboard.press('Enter')
    expect(await settledCode(page)).toBe(before.replace('Do it', 'Again'))
  })
}

async function mountLagging(page: Page, project: string) {
  await page.evaluate(([code, pele]) => window.mountReact(code, pele, undefined, true), [leaveChart, project === 'pele'] as const)
  await page.waitForFunction(() => document.querySelector('main .mw-svg-host > svg [data-mw-entity="node:C"]'))
  await page.evaluate(() => {
    window.leaving.watch('react')
    window.leaving.holdLiveWrites()
  })
}

const writeNow = (page: Page) => page.evaluate(async () => {
  await window.leaving.releaseLiveWrites()
  window.leaving.holdLiveWrites()
})

test('react: an echo equal to the canvas does not forget later echoes of the same text', async ({ page }, { project }) => {
  await mountLagging(page, project.name)
  const p = await point(page, 'Do it')
  await page.mouse.dblclick(p.x, p.y)
  const input = page.locator('main [contenteditable=true]')
  await expect(input).toBeFocused()
  await page.keyboard.press('End')
  for (const key of ['x', 'Backspace', 'x']) {
    await page.keyboard.press(key)
    await writeNow(page)
  }
  const sent = await page.evaluate(() => window.react.changes)
  if (project.name !== 'pele') expect(sent).toEqual(['Do itx', 'Do it', 'Do itx'].map(label => leaveChart.replace('Do it', label)))
  for (const _ of sent) await page.evaluate(() => window.react.echo())
  await expect(input).toBeFocused()
  await expect(input).toHaveText('Do itx')
  await page.keyboard.type('y end')
  await page.keyboard.press('Enter')
  const after = leaveChart.replace('Do it', 'Do itxy end')
  await expect.poll(() => page.evaluate(() => window.react.editor().code)).toBe(after)
  while (await page.evaluate(() => window.react.changes.length > window.react.saved.length)) {
    if (!await page.evaluate(() => { try { window.react.echo(); return true } catch { return false } })) break
  }
  await gestureGap(100)
  expect(await page.evaluate(() => window.react.editor().code)).toBe(after)
  await expect(page.locator('main [role=status]')).not.toContainText('Discarded')
})

test('react: delete, undo and redo answered late keep the node deleted', async ({ page }, { project }) => {
  await mountLagging(page, project.name)
  const deleted = oracle(leaveChart, editor => editor.deleteEntities(['node:A']))
  await page.evaluate(() => {
    const editor = window.react.editor()
    editor.deleteEntities(['node:A'])
    editor.undo()
    editor.redo()
  })
  expect(await page.evaluate(() => window.react.changes)).toEqual([deleted, leaveChart, deleted])
  for (const _ of [1, 2, 3]) {
    await page.evaluate(() => window.react.echo())
    expect(await page.evaluate(() => window.react.editor().code)).toBe(deleted)
  }
  await gestureGap(100)
  expect(await page.evaluate(() => window.react.editor().code)).toBe(deleted)
})

for (const kind of ['canvas', 'react'] as const) {
  for (const { name, edit } of [
    { name: 'the original label and a new comment line', edit: (source: string) => source.replace(/C\[[^\]]*\]/, 'C[Do it]') + '\n%% ok' },
    { name: 'a label this session wrote and a new comment line', edit: (source: string) => source + '\n%% ok' },
    { name: 'the label in quotes', edit: (source: string) => source.replace(/C\[([^\]"]*)\]/, 'C["$1"]') },
  ]) {
    test(`${kind}: an outside change with ${name} keeps the label being typed`, async ({ page }, { project }) => {
      test.skip(project.name === 'pele' && name.startsWith('a label this session'), 'Pele labels are written when they close')
      await page.evaluate(() => window.leaving.holdLiveWrites())
      const before = await openLeaving(page, project.name, kind, 'Mine')
      if (project.name !== 'pele') await writeNow(page)
      await page.keyboard.type('More')
      expect(before).toBe(leaveChart)
      const outside = edit((await page.evaluate(() => window.leaving.now())).source)
      await page.evaluate(code => window.leaving.external(code), outside)
      const input = page.locator('main [contenteditable=true]')
      await expect(input).toBeFocused()
      await expect(input).toHaveText('MineMore')
      await page.keyboard.press('Enter')
      await settleLeaving(page, kind, 'MineMore')
      const source = (await page.evaluate(() => window.leaving.now())).source
      expect(source).toContain('MineMore')
      expect(source.replace(/C\[("?)[^\]"]*\1\]/, 'C[X]')).toBe(outside.replace(/C\[("?)[^\]"]*\1\]/, 'C[X]'))
      await expect(page.locator('main [role=status]')).not.toContainText('Discarded')
    })
  }
}

for (const kind of ['canvas', 'react', 'tiptap'] as const) {
  for (const focus of ['outside', 'inside'] as const) {
    test(`${kind}: a host undo of a written label with focus ${focus} the label ${focus === 'outside' ? 'closes it and writes nothing again' : 'keeps it open'}`, async ({ page }, { project }) => {
      test.skip(project.name === 'pele', 'Pele labels are written when they close')
      test.skip(kind === 'tiptap' && (focus === 'inside' || project.name.startsWith('13.')), 'The Tiptap host writes a label only when it is left, and renders with Mermaid 11')
      await page.evaluate(() => window.leaving.holdLiveWrites())
      const before = await openLeaving(page, project.name, kind, 'Last')
      if (kind !== 'tiptap') await writeNow(page)
      await page.keyboard.type('X')
      if (focus === 'outside') await page.evaluate(() => document.getElementById('outside')!.focus())
      await expect.poll(async () => (await page.evaluate(() => window.leaving.now())).source).toContain(focus === 'outside' ? 'LastX' : 'Last')
      if (kind === 'react') await expect.poll(() => page.evaluate(() => window.react.state() === window.react.latest())).toBe(true)
      await page.evaluate(([kind, before]) => {
        if (kind === 'tiptap') window.tiptap.editor.commands.undo()
        else window.leaving.external(before)
      }, [kind, before] as const)
      await page.evaluate(() => window.leaving.releaseLiveWrites().catch(() => {}))
      await settleLeaving(page, kind, focus === 'outside' ? 'Do it' : 'X')
      const input = page.locator('main [contenteditable=true]:not(.ProseMirror)')
      if (focus === 'inside') {
        await expect(input).toBeFocused()
        await expect(input).toHaveText('LastX')
        return
      }
      await expect(input).toHaveCount(0)
      await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 600)))
      expect((await page.evaluate(() => window.leaving.now())).source).toBe(before)
      await expect(page.locator('main [role=status]')).not.toContainText('Discarded')
    })
  }
}

test('a host that always answers with an old copy gets one write per key, not a write per answer', async ({ page }, { project }) => {
  test.skip(project.name === 'pele', 'Pele labels are written when they close')
  const before = await openLeaving(page, project.name, 'canvas', 'M')
  await page.evaluate(code => {
    const { editor } = window.canvas
    editor.on('change', ({ origin }) => {
      if (origin !== 'external') setTimeout(() => editor.setCode(code + '\n%% ok', 'external'), 20)
    })
  }, before)
  const writes = () => page.evaluate(() => window.canvas.changes.filter(code => !code.includes('%% ok') || /C\[(?!Do it\])/.test(code)).length)
  await page.keyboard.type('abc')
  await expect.poll(writes).toBeGreaterThan(0)
  const counted = await writes()
  await gestureGap(800)
  expect(await writes()).toBe(counted)
  await expect(page.locator('main [contenteditable=true]')).toHaveText('Mabc')
  await expect(page.locator('main [role=status]')).not.toContainText('Discarded')
})

test('a listener added after the canvas hears a forced submission after the outside change that forced it', async ({ page }, { project }) => {
  await page.evaluate(() => window.leaving.holdLiveWrites())
  const before = await openLeaving(page, project.name, 'canvas', 'Mine')
  await page.evaluate(() => {
    const heard: string[] = []
    Object.assign(window, { heard })
    window.canvas.editor.on('change', event => heard.push(event.code))
    window.leaving.holdChecks()
  })
  await page.keyboard.press('Enter')
  const first = before.replace('Start', 'One')
  const second = first.replace('One', 'Two')
  await page.evaluate(([a, b]) => {
    window.canvas.editor.setCode(a, 'external')
    window.canvas.editor.setCode(b, 'external')
  }, [first, second])
  await expect.poll(() => page.evaluate(() => window.canvas.editor.code)).toBe(second.replace('Do it', 'Mine'))
  await page.evaluate(() => window.leaving.releaseChecks())
  await page.evaluate(() => window.canvas.view.whenWritesSettle())
  const heard = await page.evaluate(() => (window as unknown as { heard: string[] }).heard)
  expect(heard).toEqual([first, second, second.replace('Do it', 'Mine')])
  expect(heard.at(-1)).toBe(await page.evaluate(() => window.canvas.editor.code))
})

const throwOnEveryChange = (page: Page) => page.evaluate(() => {
  window.canvas.editor.on('change', () => { throw Error('host listener broke') })
})

for (const path of ['Enter', 'a live write, then Enter', 'toolbar Delete', 'Undo and Redo'] as const) {
  test(`a change listener that throws on ${path} changes nothing the canvas does`, async ({ page }, { project }) => {
    expectedPageErrors.add('host listener broke')
    await page.evaluate(() => window.leaving.holdLiveWrites())
    const input = page.locator('main [contenteditable=true]')
    if (path === 'toolbar Delete' || path === 'Undo and Redo') {
      await mountLeaving(page, project.name, 'canvas', leaveChart)
      await throwOnEveryChange(page)
      const deleted = oracle(leaveChart, editor => editor.deleteEntities(['node:A']))
      const p = await point(page, 'Start')
      await page.mouse.click(p.x, p.y)
      await page.getByTitle('Delete', { exact: true }).click()
      expect(await settledCode(page)).toBe(deleted)
      if (path === 'Undo and Redo') {
        await page.evaluate(() => window.canvas.view.render())
        await page.locator('main').focus()
        await page.keyboard.press('ControlOrMeta+z')
        expect(await settledCode(page)).toBe(leaveChart)
        await page.keyboard.press('ControlOrMeta+Shift+z')
        expect(await settledCode(page)).toBe(deleted)
      }
      return
    }
    const before = await openLeaving(page, project.name, 'canvas', 'Thrown')
    await throwOnEveryChange(page)
    if (path === 'a live write, then Enter') {
      await writeNow(page)
      await page.keyboard.type('Two')
    }
    await page.keyboard.press('Enter')
    const label = path === 'Enter' ? 'Thrown' : 'ThrownTwo'
    expect(await settledCode(page)).toBe(before.replace('Do it', label))
    await expect(input).toHaveCount(0)
    await expect(page.locator('main [role=status]')).not.toContainText('Cannot apply')
    await page.evaluate(() => window.canvas.view.render())
    await page.evaluate(() => window.canvas.settlePresses())
    const p = await point(page, label)
    await page.mouse.dblclick(p.x, p.y)
    await expect(input).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(input).toHaveCount(0)
  })
}
