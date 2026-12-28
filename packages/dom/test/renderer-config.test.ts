// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '@visimer/core'
import { MermaidCanvasView, mermaidAdapter, type MermaidLike } from '../src'

const quiet: MermaidLike = { initialize() {}, async parse() { return {} }, async render() { return { svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' } } }

it('keeps the data-ast output on so items can be matched', () => {
  const configs: Record<string, unknown>[] = []
  const adapter = mermaidAdapter({ ...quiet, initialize: config => { configs.push(config) } }, { output: { dataAst: false, other: 1 } })
  expect(adapter.mermaidConfig).toMatchObject({ output: { dataAst: true, other: 1 } })
  expect(configs.at(-1)).toMatchObject({ output: { dataAst: true } })
})

it('initializes its own config before parsing a source for a check', async () => {
  const order: string[] = []
  const adapter = mermaidAdapter({ ...quiet, initialize: () => { order.push('initialize') }, async parse() { order.push('parse'); return {} } }, { theme: 'dark' })
  order.length = 0
  await adapter.validate?.('flowchart TD\n  A --> B')
  expect(order).toEqual(['initialize', 'parse'])
})

it('reports a renderer result without an SVG as a failed render', async () => {
  const container = document.createElement('div')
  document.body.append(container)
  const view = new MermaidCanvasView({ editor: new MermaidWysiwygEditor({ code: 'flowchart TD\n  A --> B' }), container, mermaid: { ...quiet, async render() { return { svg: '' } } } })
  const result = await new Promise(resolve => view.on('render', resolve))
  expect(result).toMatchObject({ ok: false })
  view.destroy()
})

it('keeps the last drawing when a renderer result has no SVG, so undo back to it draws nothing new', async () => {
  const container = document.createElement('div')
  document.body.append(container)
  const editor = new MermaidWysiwygEditor({ code: 'flowchart TD\n  A --> B' })
  const view = new MermaidCanvasView({ editor, container, debounceMs: 0, mermaid: { ...quiet, async render(_, code) { return { svg: code.includes('C') ? '' : '<svg xmlns="http://www.w3.org/2000/svg"><g id="drawn"></g></svg>' } } } })
  await view.render()
  const renders: unknown[] = []
  view.on('render', event => renders.push(event))
  editor.setCode('flowchart TD\n  A --> C')
  await view.render()
  expect(renders.at(-1)).toMatchObject({ ok: false })
  expect(container.querySelector('#drawn')).not.toBeNull()
  editor.undo()
  await view.render()
  expect(renders.at(-1)).toMatchObject({ ok: true })
  expect(container.querySelector('#drawn')).not.toBeNull()
  view.destroy()
})

it('keeps the data-ast output on when a host changes the config later', async () => {
  const configs: Record<string, unknown>[] = []
  const container = document.createElement('div')
  document.body.append(container)
  const view = new MermaidCanvasView({ editor: new MermaidWysiwygEditor({ code: 'flowchart TD\n  A --> B' }), container, mermaid: { ...quiet, initialize: config => { configs.push(config) } } })
  view.setMermaidConfig({ output: { dataAst: false } })
  await view.render()
  expect(configs.at(-1)).toMatchObject({ output: { dataAst: true } })
  view.destroy()
})
