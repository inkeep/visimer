// @vitest-environment jsdom
import { MermaidWysiwygEditor } from '@visimer/core'
import mermaid from 'mermaid-13'
import { expect, it, onTestFinished, vi } from 'vitest'
import { MermaidCanvasView, mermaidAdapter, type MermaidLike } from '../src'
import { useRendererTextMetrics } from './headless-text'

useRendererTextMetrics()

const clean = 'flowchart LR\n A --> B'
const broken = 'flowchart LR\n  A[Draft'
const html = 'flowchart LR\n A["<div>Draft</div>"] --> B'

async function mount(code: string, host: MermaidLike = mermaid) {
  const container = document.createElement('div')
  document.body.append(container)
  const editor = new MermaidWysiwygEditor({ code })
  const view = new MermaidCanvasView({ editor, container, mermaid: host })
  onTestFinished(() => {
    view.destroy()
    container.remove()
  })
  await new Promise(resolve => view.on('render', resolve))
  return { editor, view, container }
}

it('keeps the drawing and reports each Mermaid error against the original source', async () => {
  const { editor, view, container } = await mount(clean)
  const svg = container.querySelector('.mw-svg-host svg')
  expect(svg).not.toBeNull()
  editor.setCode(broken)
  await view.render()
  expect(container.querySelector('.mw-svg-host svg')).toBe(svg)
  expect(view.renderError).toContain('line 2, column 4')
  expect(editor.diagnostics).toMatchObject([{
    source: 'mermaid', severity: 'error', message: view.renderError,
    errorCode: 'SYNTAX', code: 'UNCLOSED', span: { start: 16, end: 17 }, line: 2, column: 4,
  }])
  editor.setCode(broken + '\n  B[Draft')
  expect(await view.validate()).toBe(false)
  expect(editor.diagnostics).toMatchObject([
    { code: 'UNCLOSED', span: { start: 16, end: 17 } },
    { code: 'UNCLOSED', span: { start: 26, end: 27 }, line: 3, column: 4 },
  ])
  editor.undo()
  editor.undo()
  await view.render()
  expect(editor.diagnostics).toEqual([])
  expect(view.renderError).toBeNull()
})

it('keeps render-only warnings through validation and restores them on undo', async () => {
  const { editor, view, container } = await mount(html)
  const svg = container.querySelector('.mw-svg-host svg')
  expect(svg).not.toBeNull()
  expect(view.renderError).toBeNull()
  const warnings = editor.diagnostics
  expect(warnings).toEqual([{
    source: 'mermaid', severity: 'warning', code: 'HTML_NOT_RENDERED',
    message: expect.stringContaining('HTML'), span: null,
  }])
  expect(await view.validate()).toBe(true)
  expect(editor.diagnostics).toEqual(warnings)
  editor.setCode(broken)
  await view.render()
  editor.undo()
  await view.render()
  expect(container.querySelector('.mw-svg-host svg')).toBe(svg)
  expect(editor.diagnostics).toEqual(warnings)
  editor.setCode(clean)
  await view.render()
  expect(editor.diagnostics).toEqual([])
})

it('reports parser warnings without rejecting the source, then clears them', async () => {
  const { editor, view } = await mount(clean)
  const code = clean + '\n click A callback'
  expect(await mermaidAdapter(mermaid).validate?.(code)).toBeNull()
  editor.setCode(code)
  expect(await view.validate()).toBe(true)
  expect(editor.diagnostics).toMatchObject([{
    code: 'CALLBACK_IGNORED', severity: 'warning', line: 3, column: 2,
    span: { start: code.indexOf('click'), end: code.length },
  }])
  await view.render()
  expect(await view.validate()).toBe(true)
  expect(editor.diagnostics).toHaveLength(1)
  editor.setCode(clean)
  expect(await view.validate()).toBe(true)
  expect(editor.diagnostics).toEqual([])
})

it('reports the configured limit and recovers on the same source', async () => {
  const { editor, view } = await mount(clean)
  view.setMermaidConfig({ limits: { maxNodes: 1 } })
  await view.render()
  expect(editor.diagnostics).toMatchObject([{ errorCode: 'LIMIT', code: 'NODE_LIMIT', span: { start: 20, end: 21 } }])
  view.setMermaidConfig({ limits: { maxNodes: 2 } })
  await view.render()
  expect(view.renderError).toBeNull()
  expect(editor.diagnostics).toEqual([])
})

const drawing = { svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' }
const host: MermaidLike = {
  initialize() {},
  async render() { return drawing },
  async parse() { return {} },
}

it('clears a validation error on retry and ignores an older answer for the same source', async () => {
  const late = Promise.withResolvers<unknown>()
  const parse = vi.fn(host.parse).mockReturnValueOnce(late.promise).mockResolvedValueOnce(false)
  const { view, editor } = await mount(clean, { ...host, parse })
  const older = view.validate()
  expect(await view.validate()).toBe(false)
  expect(editor.diagnostics).toEqual([{ source: 'mermaid', severity: 'error', message: 'Invalid diagram', span: null }])
  expect(await view.validate()).toBe(true)
  late.reject(new Error('stale'))
  expect(await older).toBe(false)
  expect(editor.diagnostics).toEqual([])
})

it('ignores an obsolete rejection before the next debounced draw', async () => {
  const late = Promise.withResolvers<typeof drawing>()
  const { view, editor } = await mount(clean, {
    ...host, render: async (_, code) => code === broken ? late.promise : drawing,
  })
  editor.setCode(broken)
  const older = view.render()
  editor.setCode(html)
  late.reject(new Error('stale'))
  await older
  expect(editor.diagnostics).toEqual([])
  expect(view.renderError).toBeNull()
})

it('does not let a stale parse overwrite a new render or publish after teardown', async () => {
  const first = Promise.withResolvers<unknown>()
  const second = Promise.withResolvers<unknown>()
  const parse = vi.fn(host.parse).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
  const { view, editor } = await mount(clean, { ...host, parse })
  const old = view.validate()
  view.setMermaidConfig({ theme: 'dark' })
  await view.render()
  first.resolve(false)
  expect(await old).toBe(false)
  expect(editor.diagnostics).toEqual([])
  const pending = view.validate()
  view.destroy()
  second.reject(new Error('late'))
  expect(await pending).toBe(false)
  expect(editor.diagnostics).toEqual([])
})

it('keeps a render failure when parsing alone succeeds, until a successful retry', async () => {
  const render = vi.fn(host.render).mockRejectedValueOnce(new Error('Cannot draw\nDetails'))
  const { view, editor } = await mount(clean, { ...host, render })
  expect(await view.validate()).toBe(true)
  expect(editor.diagnostics).toEqual([{ source: 'mermaid', severity: 'error', message: 'Cannot draw', span: null }])
  await view.render()
  expect(editor.diagnostics).toEqual([])
  expect(view.renderError).toBeNull()
})

it('uses the host validator even when it replaces an adapter method', async () => {
  const editor = new MermaidWysiwygEditor({ code: clean })
  const refusal = Promise.withResolvers<{ message: string }>()
  const renderer = { ...mermaidAdapter(host), validate: () => refusal.promise }
  const view = new MermaidCanvasView({ editor, renderer, container: document.createElement('div') })
  onTestFinished(() => view.destroy())
  await view.render()
  const pending = view.validate()
  await view.render()
  const message = 'Host refused\nSelect a different label'
  refusal.resolve({ message })
  expect(await pending).toBe(false)
  const expected = [{ source: 'mermaid', severity: 'error', message, span: null }]
  expect(editor.diagnostics).toEqual(expected)
  await view.render()
  expect(editor.diagnostics).toEqual(expected)
})

it('reports the enclosing code even without itemized Mermaid diagnostics', async () => {
  const { editor, view } = await mount('not-a-diagram')
  expect(editor.diagnostics).toMatchObject([{ errorCode: 'UNSUPPORTED_DIAGRAM' }])
  expect(editor.diagnostics[0].code).toBeUndefined()
  expect(await view.validate()).toBe(false)
  expect(editor.diagnostics).toMatchObject([{ errorCode: 'UNSUPPORTED_DIAGRAM' }])
})

it('keeps diagnostics from other views until their owner is destroyed', async () => {
  const { editor, view } = await mount(broken)
  const renderer = { id: 'pele' as const, async render() { throw new Error('Pele failed') }, async validate() { return null } }
  const other = new MermaidCanvasView({ editor, renderer, container: document.createElement('div') })
  onTestFinished(() => other.destroy())
  await other.render()
  expect(await other.validate()).toBe(true)
  expect(editor.diagnostics).toMatchObject([{ code: 'UNCLOSED' }, { source: 'pele', message: 'Pele failed' }])
  other.destroy()
  expect(editor.diagnostics).toMatchObject([{ code: 'UNCLOSED' }])
  view.destroy()
  expect(editor.diagnostics).toEqual([])
})

it('drops stale spans from all views before notifying diagnostics listeners', async () => {
  const { editor } = await mount(broken)
  const other = new MermaidCanvasView({ editor, mermaid, container: document.createElement('div') })
  onTestFinished(() => other.destroy())
  await other.render()
  expect(editor.diagnostics).toHaveLength(2)
  const spans: unknown[] = []
  editor.on('diagnostics', entries => spans.push(...entries.map(d => d.span)))
  editor.setCode('pie')
  expect(spans).toEqual([])
})

it('ignores an edit already undone by an earlier change listener', async () => {
  const editor = new MermaidWysiwygEditor({ code: html })
  editor.on('change', ({ origin }) => {
    if (origin === 'code') editor.undo()
  })
  const view = new MermaidCanvasView({ editor, mermaid, container: document.createElement('div') })
  onTestFinished(() => view.destroy())
  await view.render()
  editor.setCode(broken)
  expect(editor.code).toBe(html)
  expect(editor.diagnostics).toMatchObject([{ code: 'HTML_NOT_RENDERED' }])
})

it('clears an old render badge without discarding a new validation refusal', async () => {
  const { editor, view } = await mount(clean, {
    ...host,
    async parse() { return false },
    async render(_, code) {
      if (code === broken) throw new Error('Broken')
      return drawing
    },
  })
  editor.setCode(broken)
  await view.render()
  expect(view.renderError).toBe('Broken')
  editor.setCode(clean)
  expect(await view.validate()).toBe(false)
  await view.render()
  expect(view.renderError).toBeNull()
  expect(editor.diagnostics).toMatchObject([{ message: 'Invalid diagram' }])
})

it('delivers teardown after the event that triggered it', async () => {
  const { editor, view } = await mount(clean)
  const counts: number[] = []
  editor.on('diagnostics', entries => { if (entries.length) view.destroy() })
  editor.on('diagnostics', entries => counts.push(entries.length))
  editor.setCode(broken)
  await view.render()
  expect(counts).toEqual([1, 0])
  expect(editor.diagnostics).toEqual([])
})

it('keeps the original warning when a host mutates its copy', async () => {
  const { editor, view } = await mount(html)
  editor.diagnostics.splice(0)
  editor.setCode(broken)
  await view.render()
  editor.diagnostics[0].message = 'modified'
  expect(view.renderError).toContain('line 2')
  editor.undo()
  await view.render()
  expect(editor.diagnostics).toMatchObject([{ code: 'HTML_NOT_RENDERED' }])
})

it('merges successful parse warnings with a render-only failure', async () => {
  const { view, editor } = await mount(clean, {
    ...host,
    async render() { throw new Error('Cannot draw') },
    async parse() { return { warnings: [{ code: 'IGNORED', message: 'Ignored' }] } },
  })
  expect(await view.validate()).toBe(true)
  expect(editor.diagnostics).toMatchObject([{ message: 'Cannot draw' }, { code: 'IGNORED' }])
})

it('ignores a validation that finishes before the next debounced draw', async () => {
  const late = Promise.withResolvers<unknown>()
  const { view, editor } = await mount(clean, { ...host, parse: () => late.promise })
  const pending = view.validate()
  editor.setCode(broken)
  late.resolve(false)
  expect(await pending).toBe(false)
  expect(editor.diagnostics).toEqual([])
})

it('discards a late validation after an edit and undo to identical text', async () => {
  const late = Promise.withResolvers<unknown>()
  const { view, editor } = await mount(clean, { ...host, parse: () => late.promise })
  const pending = view.validate()
  editor.setCode(broken)
  editor.undo()
  late.resolve(false)
  expect(await pending).toBe(false)
  expect(editor.code).toBe(clean)
  expect(editor.diagnostics).toEqual([])
})

it('preserves a forwarded adapter error with its location and both codes', async () => {
  const editor = new MermaidWysiwygEditor({ code: clean })
  const adapter = mermaidAdapter(mermaid)
  const renderer = { ...adapter, async validate(code: string) { return adapter.validate?.(code) ?? null } }
  const view = new MermaidCanvasView({ editor, renderer, container: document.createElement('div') })
  onTestFinished(() => view.destroy())
  await view.render()
  editor.setCode(broken)
  expect(await view.validate()).toBe(false)
  expect(editor.diagnostics).toMatchObject([{
    code: 'UNCLOSED', errorCode: 'SYNTAX', line: 2, column: 4, span: { start: 16, end: 17 },
  }])
})

it('publishes warnings from an inline preview only when the drawing is adopted', async () => {
  vi.stubGlobal('SVGPathElement', class extends SVGElement {})
  onTestFinished(() => vi.unstubAllGlobals())
  const source = 'kanban\n  Todo\n    a[Draft]'
  const { editor, view, container } = await mount(source, {
    initialize: config => mermaid.initialize(config),
    parse: code => mermaid.parse(code),
    async render(id, code, parent) {
      const result = await mermaid.render(id, code, parent)
      return code === source ? result : { ...result, warnings: [{ code: 'LABEL', message: 'Label warning' }] }
    },
  })
  const original = container.querySelector('.mw-svg-host svg')
  if (!original?.parentElement) throw new Error('Missing chart')
  const replaced = Promise.withResolvers<void>()
  const observer = new MutationObserver(() => {
    if (!original.isConnected) replaced.resolve()
  })
  observer.observe(original.parentElement, { childList: true })
  onTestFinished(() => observer.disconnect())
  Object.defineProperty(original, 'getScreenCTM', { value: () => null })
  view.editEntityLabel('item:2')
  const field = container.querySelector('.mw-inplace-editor')
  if (!field) throw new Error('Missing chart label editor')
  field.textContent = 'Next'
  field.dispatchEvent(new Event('input', { bubbles: true }))
  await replaced.promise
  const preview = container.querySelector('.mw-svg-host svg')
  expect(preview).not.toBeNull()
  expect(editor.diagnostics).toEqual([])
  field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await view.whenWritesSettle()
  expect(editor.code).toBe(source.replace('Draft', 'Next'))
  expect(container.querySelector('.mw-svg-host svg')).toBe(preview)
  expect(editor.diagnostics).toMatchObject([{ code: 'LABEL' }])
})
