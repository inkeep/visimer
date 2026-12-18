import { expect, test as base, type Page } from '@playwright/test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { basename } from 'node:path'
import { correlations, expectedIdentity } from './identity'
import { cases, rows, type Edit } from './samples'
import type { EditorOp } from '@visimer/core'

const origin = 'http://visimer.test'
const scripts = new Map<string, Buffer>()

base.beforeAll(async ({}, info) => {
  const { outputFiles } = await build({
    entryPoints: ['tests/browser/canvas.ts'],
    bundle: true,
    splitting: true,
    format: 'esm',
    outdir: 'dist',
    write: false,
    alias: { mermaid: createRequire(info.project.metadata.manifest).resolve('mermaid') },
    loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' },
  })
  for (const file of outputFiles) scripts.set(origin + '/' + basename(file.path), Buffer.from(file.contents))
})

const test = base.extend({
  page: async ({ page }, use) => {
    const errors: string[] = []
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
    if (process.env.SMOKE_PLANT_CONSOLE) await page.evaluate(() => console.error('PLANTED console error'))
    await use(page)
    await page.close()
    await page.context().unrouteAll({ behavior: 'wait' })
    expect(errors).toEqual([])
  },
})

async function point(page: Page, label: string) {
  return page.locator('.mw-svg-host > svg').evaluate((svg, text) => {
    const el = [...svg.querySelectorAll('text, p, span, tspan, div.label')].find(
      (node) => node.textContent?.trim().startsWith(text) && node.getBoundingClientRect().width > 0,
    )
    if (!el) throw new Error('No rendered label: ' + text)
    const rect = el.getBoundingClientRect()
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  }, label)
}

async function checkEdit(page: Page, op: EditorOp) {
  const expected = await page.evaluate((operation) => window.canvas.expected(operation), op)
  const actual = await page.evaluate(() => window.canvas.editor.code)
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

async function rename(page: Page, edit: Edit, inert = false) {
  const { x, y } = await point(page, edit.label)
  await page.mouse.click(x, y)
  expect.soft(await page.evaluate(() => window.canvas.editor.selection)).toEqual(inert ? [] : [edit.entity])
  expect(await page.evaluate(() => window.canvas.changes)).toEqual([])
  await page.mouse.dblclick(x, y)
  expect(await page.evaluate(() => window.canvas.changes)).toEqual([])
  const opened = await page.evaluate(
    () => document.activeElement instanceof HTMLElement && document.activeElement.isContentEditable,
  )
  expect.soft(opened, 'double-click opened editor').toBe(!inert)
  if (opened) {
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type(edit.text)
    await page.keyboard.press('Enter')
    await checkEdit(page, edit.op)
  } else {
    expect(await page.evaluate(() => window.canvas.changes)).toEqual([])
  }
}

for (const sample of cases) {
  const { name, code, typeId, edit, edge, connect } = sample
  test.describe(name, () => {
    test.beforeEach(async ({ page }, { project }) => {
      const plugin = typeId === 'zenuml' && project.name.startsWith('11.')
      await page.evaluate((args) => window.mount(args), { code, plugin })
      await page.waitForFunction(() => window.canvas.renders.length > 0)
      test.info().annotations.push({ type: 'canvas-render' })
      expect(await page.evaluate(() => window.canvas.editor.result.typeInfo?.id)).toBe(typeId)
      const result = await page.evaluate(() => window.canvas.renders[0])
      if (typeId === 'zenuml' && project.name.startsWith('12.')) {
        expect(result, 'ZenUML plugin peer range excludes Mermaid 12').toEqual({
          ok: false,
          error: 'No diagram type detected matching given configuration for text: zenuml',
        })
        return
      }
      expect(result).toEqual({ code, ok: true })
      await expect(page.locator('.mw-svg-host > svg')).toBeVisible()
    })

    test(edit ? 'correlate, select and edit' : 'view only', async ({ page }, { project }) => {
      const found = await page.locator('.mw-svg-host [data-mw-entity]').evaluateAll(correlations)
      const tags = [...new Set(found.map((el) => el.entity))]
      expect.soft(found.filter((el) => !el.exists)).toEqual([])
      if (!project.name.startsWith('11.') && !project.name.startsWith('12.')) {
        const wrong = found.filter((el) => el.identity && el.identity !== expectedIdentity(typeId, el.entity))
        expect.soft(wrong, 'incorrect Mermaid identities').toEqual([])
      }
      console.log(name, tags.length, sample.gap ?? '')
      expect.soft(tags, sample.gap).toHaveLength(sample.count)
      if (sample.partial) expect.soft(tags.sort(), sample.gap).toEqual([...sample.partial].sort())
      if (edit) await rename(page, edit, sample.inert)
      else expect(await page.evaluate(() => window.canvas.changes)).toEqual([])
    })

    if (rows[name]) test('edit row', async ({ page }) => rename(page, rows[name]))

    if (name === 'sequence')
      test('set participant type', async ({ page }) => {
        const { x, y } = await point(page, 'Alice')
        await page.mouse.click(x, y)
        expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual(['participant:Alice'])
        await page.getByTitle('Participant type', { exact: true }).click()
        expect(await page.evaluate(() => window.canvas.changes)).toEqual([])
        await page.getByTitle('database', { exact: true }).click()
        await checkEdit(page, { type: 'seq.setParticipantType', id: 'Alice', ptype: 'database' })
      })

    if (edge)
      test('select edge line', async ({ page }) => {
        const path = page
          .locator(
            '.mw-svg-host svg :is(path.flowchart-link, path.transition, path.relation, path.relationshipLine, g[data-ast^="e:"] > path):not([data-mw-hit-overlay])',
          )
          .first()
        const { x, y } = await path.evaluate((el: SVGPathElement) => {
          const screen = el.getScreenCTM()
          if (!screen) throw new Error('Edge has no screen transform')
          const p = el.getPointAtLength(el.getTotalLength() / 4).matrixTransform(screen)
          return { x: p.x, y: p.y }
        })
        await page.mouse.click(x, y)
        expect(await page.evaluate(() => window.canvas.changes)).toEqual([])
        expect(await page.evaluate(() => window.canvas.editor.selection)).toEqual([edge])
      })

    if (connect)
      test('drag to connect', async ({ page }) => {
        const to = await point(page, connect.to)
        let from = await point(page, connect.from)
        if (typeId === 'sequence') {
          const start = await page.locator('.mw-svg-host line.actor-line').evaluateAll((lines, x) => {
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
      })
  })
}
