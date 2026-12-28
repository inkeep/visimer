// @vitest-environment jsdom
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { MermaidWysiwygEditor } from '@visimer/core'
import { MermaidCanvasView, type MermaidLike } from '../src'
import { CanvasWrites } from '../src/canvas-writes'
import { LIVE_COMMIT_MS } from '../src/live-commit'

if (typeof (globalThis as { CSS?: unknown }).CSS === 'undefined') {
  ;(globalThis as { CSS?: { escape(s: string): string } }).CSS = { escape: (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, c => `\\${c}`) }
}

const CODE = 'flowchart TD\n  A[Start] --> B[End]\n'

function fakeMermaid() {
  const gates: (() => void)[] = []
  let holding = false
  let failing = 0
  const fake: MermaidLike & { hold(on: boolean): void; release(): void; fail(times: number): void } = {
    initialize() {},
    async parse() { return {} },
    async render(_id: string, code: string) {
      if (holding) await new Promise<void>(resolve => gates.push(resolve))
      if (failing > 0) {
        failing--
        throw new Error('renderer unavailable')
      }
      const nodes = [...code.matchAll(/(\w+)\[([^\]]*)\]/g)]
      return {
        svg: '<svg xmlns="http://www.w3.org/2000/svg"><g class="nodes">' + nodes.map(([, id, label], i) =>
          `<g class="node" id="flowchart-${id}-${i}"><g class="label"><foreignObject width="80" height="24"><div xmlns="http://www.w3.org/1999/xhtml"><span class="nodeLabel"><p>${label}</p></span></div></foreignObject></g></g>`).join('') + '</g></svg>',
      }
    },
    hold(on) { holding = on },
    release() { for (const gate of gates.splice(0)) gate() },
    fail(times) { failing = times },
  }
  return fake
}

const views: MermaidCanvasView[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const view of views.splice(0)) view.destroy()
  document.body.replaceChildren()
})

function mount(editor: MermaidWysiwygEditor, mermaid = fakeMermaid()) {
  const container = document.createElement('div')
  document.body.append(container)
  const view = new MermaidCanvasView({ editor, container, mermaid })
  views.push(view)
  return { view, mermaid }
}

it('forgets a removed view in the flush list', async () => {
  const editor = new MermaidWysiwygEditor({ code: CODE })
  const { view } = mount(editor)
  await view.render()
  view.addNode('rect', 'One')
  const writes = CanvasWrites.for(editor) as unknown as { flushes: Map<object, unknown> }
  expect(writes.flushes.has(view)).toBe(true)
  view.destroy()
  expect(writes.flushes.has(view)).toBe(false)
})

it('refuses an edit while the renderer throws and takes the same edit once it draws again', async () => {
  const editor = new MermaidWysiwygEditor({ code: CODE })
  const { view, mermaid } = mount(editor)
  await view.render()
  vi.spyOn(console, 'debug').mockImplementation(() => {})
  mermaid.fail(Infinity)
  view.addNode('rect', 'One')
  await view.whenWritesSettle()
  expect(editor.code).toBe(CODE)
  mermaid.fail(0)
  view.addNode('rect', 'One')
  await view.whenWritesSettle()
  expect(editor.code).toContain('One')
})

it('writes a label on closing although the renderer threw while it was being typed', async () => {
  vi.useFakeTimers()
  onTestFinished(() => { vi.useRealTimers() })
  const editor = new MermaidWysiwygEditor({ code: CODE })
  const { view, mermaid } = mount(editor)
  await view.render()
  const thrown = vi.spyOn(console, 'debug').mockImplementation(() => {})
  mermaid.fail(Infinity)
  view.editEntityLabel('node:A')
  const input = document.querySelector<HTMLElement>('[contenteditable="true"]')
  if (!input) throw new Error('no open label')
  input.textContent = 'Begin'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await vi.advanceTimersByTimeAsync(LIVE_COMMIT_MS)
  expect(thrown).toHaveBeenCalled()
  expect(editor.code).toBe(CODE)
  view.destroy()
  expect(editor.code).toBe(CODE.replace('Start', 'Begin'))
})

it('runs the next gesture after a failing one and reports the failure', async () => {
  const editor = new MermaidWysiwygEditor({ code: CODE })
  const writes = CanvasWrites.for(editor)
  const failures: unknown[] = []
  vi.spyOn(globalThis, 'queueMicrotask').mockImplementation(task => {
    try { task() } catch (error) { failures.push(error) }
  })
  let draw: (() => void) | undefined
  const drawing = new Promise<void>(resolve => { draw = resolve })
  let first = true
  const failed = writes.gesture(() => first ? (first = false, drawing) : null, () => { throw new Error('host callback') })
  let ran = false
  const next = writes.gesture(() => null, () => { ran = true })
  draw!()
  await failed?.catch(() => {})
  await next
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(ran).toBe(true)
  expect(failures.map(error => (error as Error).message)).toEqual(['host callback'])
})

it('lets a write go on when the slow view it waited for is removed', async () => {
  const editor = new MermaidWysiwygEditor({ code: CODE })
  const { view } = mount(editor)
  const slow = mount(editor)
  await view.render()
  await slow.view.render()
  slow.mermaid.hold(true)
  view.addNode('rect', 'One')
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(editor.code).not.toContain('One')
  slow.view.destroy()
  await view.whenWritesSettle()
  expect(editor.code).toContain('One')
})

it('lets later writes go on when the slow view checking a label written on leaving is removed', async () => {
  const editor = new MermaidWysiwygEditor({ code: CODE })
  const { view } = mount(editor)
  const slow = mount(editor)
  await view.render()
  await slow.view.render()
  view.editEntityLabel('node:A')
  const input = document.querySelector('[contenteditable=true]')!
  input.textContent = 'Started'
  input.dispatchEvent(new Event('input'))
  slow.mermaid.hold(true)
  const outside = document.createElement('button')
  document.body.append(outside)
  outside.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
  expect(editor.code).toContain('Started')
  view.addNode('rect', 'One')
  for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0))
  expect(editor.code).not.toContain('One')
  slow.view.destroy()
  let settled = false
  void view.whenWritesSettle().then(() => { settled = true })
  for (let i = 0; i < 20 && !settled; i++) await new Promise(resolve => setTimeout(resolve, 0))
  expect(settled).toBe(true)
  expect(editor.code).toContain('One')
  slow.mermaid.release()
})

it('finishes destroying the canvas when a connect preview listener throws', async () => {
  const editor = new MermaidWysiwygEditor({ code: CODE })
  const { view } = mount(editor)
  await view.render()
  const failures: unknown[] = []
  vi.spyOn(globalThis, 'queueMicrotask').mockImplementation(task => {
    try { task() } catch (error) { failures.push(error) }
  })
  view.on('connectPreview', () => { throw new Error('host listener') })
  const container = document.body.lastElementChild as HTMLElement
  view.destroy()
  expect(container.classList.contains('mw-canvas')).toBe(false)
  expect(container.querySelector('.mw-svg-host')).toBeNull()
  expect(failures.map(error => (error as Error).message)).toEqual(['host listener'])
})

it('says whether the edits waiting at the call were written', async () => {
  const editor = new MermaidWysiwygEditor({ code: CODE })
  const mermaid = fakeMermaid()
  mermaid.parse = async (code: string) => {
    if (code.includes('Nope')) throw new Error('refused')
    return {}
  }
  const { view } = mount(editor, mermaid)
  await view.render()
  expect(await view.whenWritesSettle()).toBe(true)
  view.addNode('rect', 'Added')
  expect(await view.whenWritesSettle()).toBe(true)
  expect(editor.code).toContain('Added')
  view.editEntityLabel('node:A')
  const input = document.querySelector('[contenteditable=true]')!
  input.textContent = 'Nope'
  input.dispatchEvent(new Event('input'))
  expect(await view.commitEdit()).toBe(false)
  expect(document.querySelector('[role=status]')?.textContent).toContain('Cannot apply this edit safely')
  expect(editor.code).not.toContain('Nope')
  expect(await view.whenWritesSettle()).toBe(true)
})

it.each([
  ['a host dispatch', (editor: MermaidWysiwygEditor) => { editor.dispatch({ type: 'renameNode', id: 'A', label: 'Host' }) }, 'A[Host]'],
  ['a host api edit', (editor: MermaidWysiwygEditor) => { editor.setCode(editor.code.replace('Before', 'Host'), 'api') }, 'A[Host]'],
  ['a host undo', (editor: MermaidWysiwygEditor) => { editor.undo() }, 'A[Start]'],
])('keeps a label open with its typed text through %s that changes another item', async (_, change, expected) => {
  const editor = new MermaidWysiwygEditor({ code: CODE })
  const { view } = mount(editor)
  await view.render()
  editor.setCode(editor.code.replace('Start', 'Before'), 'canvas')
  await view.render()
  view.editEntityLabel('node:B')
  const input = document.querySelector('[contenteditable=true]')!
  input.textContent = 'Typed'
  input.dispatchEvent(new Event('input'))
  change(editor)
  await view.render()
  expect(editor.code).toContain(expected)
  expect(document.querySelector('[contenteditable=true]')?.textContent).toBe('Typed')
  expect(await view.commitEdit()).toBe(true)
  expect(editor.code).toContain('B[Typed]')
  expect(editor.code).toContain(expected)
})

it('keeps a label open with its typed text while another canvas of the editor renames another item', async () => {
  const editor = new MermaidWysiwygEditor({ code: CODE })
  const { view } = mount(editor)
  const other = mount(editor)
  await view.render()
  await other.view.render()
  view.editEntityLabel('node:B')
  const input = document.querySelector('[contenteditable=true]')!
  input.textContent = 'Typed'
  input.dispatchEvent(new Event('input'))
  void CanvasWrites.for(editor).write(other.view, { op: { type: 'renameNode', id: 'A', label: 'Other' } }, 'Start')
  await other.view.whenWritesSettle()
  await view.render()
  expect(editor.code).toContain('A[Other]')
  expect(document.body.firstElementChild?.querySelector('[contenteditable=true]')?.textContent).toBe('Typed')
  expect(await view.commitEdit()).toBe(true)
  expect(editor.code).toContain('B[Typed]')
})
