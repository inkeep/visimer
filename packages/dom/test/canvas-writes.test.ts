// @vitest-environment jsdom
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { MermaidWysiwygEditor, type EditorOp } from '@visimer/core'
import { MermaidCanvasView, type MermaidLike } from '../src'
import { CanvasEditor } from '../src/diagram'
import { flowchart } from '../src/slim'
import { CanvasWrites } from '../src/canvas-writes'
import { LIVE_COMMIT_MS } from '../src/live-commit'

if (typeof (globalThis as { CSS?: unknown }).CSS === 'undefined') {
  ;(globalThis as { CSS?: { escape(s: string): string } }).CSS = { escape: (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, c => `\\${c}`) }
}

const CODE = 'flowchart TD\n  A[Start] --> B[End]\n'

it('refuses a queued contextual write when a host dispatch changes its anchor', async () => {
  const code = 'gitGraph\n commit\n branch dev\n commit\n checkout main\n commit'
  const editor = new MermaidWysiwygEditor({ code })
  const { view, mermaid } = mount(editor)
  await view.render()
  mermaid.hold(true)
  const pending = CanvasWrites.for(editor).write(view, { op: { type: 'gitgraph.addCommit', after: 'item:4' } }, 'add commit')
  expect(editor.dispatch({ type: 'li.setLine', itemId: 'item:4', text: 'checkout dev' })).not.toBeNull()
  const replacement = code.replace('checkout main', 'checkout dev')
  mermaid.hold(false)
  mermaid.release()
  await pending
  expect(editor.code).toBe(replacement)
})

for (const { code, replacement, op } of [
    { code: 'quadrantChart\n A: [0.2, 0.2]\n B: [0.8, 0.8]', replacement: 'quadrantChart\n A: [0.3, 0.2]\n B: [0.8, 0.8]', op: { type: 'quadrant.addPoint', after: 'item:1' } },
    { code: 'sankey-beta\nA,B,1\nB,C,2', replacement: 'sankey-beta\nA,Z,1\nB,C,2', op: { type: 'sankey.addFlow', source: 'A', target: 'D', value: 1 } },
    { code: 'gitGraph\n commit\n branch dev\n commit', replacement: 'gitGraph\n commit\n branch other\n commit', op: { type: 'gitgraph.addCommit', after: 'item:2' } },
  ] as { code: string; replacement: string; op: EditorOp }[]) {
  it.each(['external', 'api', 'code'] as const)(`refuses queued ${op.type} after replacement from %s`, async origin => {
    const editor = new MermaidWysiwygEditor({ code })
    const { view, mermaid } = mount(editor)
    await view.render()
    mermaid.hold(true)
    const pending = CanvasWrites.for(editor).write(view, { op }, 'add contextual item')
    editor.setCode(replacement, origin)
    mermaid.hold(false)
    mermaid.release()
    await pending
    expect(editor.code).toBe(replacement)
  })
}

it.each(['external', 'code', 'api'] as const)('does not open a pending Event Modeling insertion on a replaced target from %s', async origin => {
  const code = 'eventmodeling\n tf 01 evt Stable\n rf 02 evt NewEvent'
  const editor = new MermaidWysiwygEditor({ code })
  const { view } = mount(editor)
  await view.render()
  const internal = view as unknown as { pendingEditEntity: string | null }
  internal.pendingEditEntity = 'item:2'
  editor.setCode(code.replace('rf 02 evt NewEvent', 'rf 02 cmd Replacement'), origin)
  expect(internal.pendingEditEntity).toBeNull()
  expect(editor.code).toContain('rf 02 cmd Replacement')
})

it('keeps Connect after an earlier listener undoes an Agentflow switch', async () => {
  const editor = new MermaidWysiwygEditor({ code: CODE })
  editor.on('change', ({ origin }) => { if (origin === 'code') editor.undo() })
  const { view } = mount(editor)
  await view.render()
  view.setTool('connect')
  editor.setCode('agentflow\n  flow a["A"]\n    x["X"]\n  end')
  expect(editor.code).toBe(CODE)
  expect(view.currentTool).toBe('connect')
})

it('leaves Connect when source changes to Agentflow', async () => {
  const editor = new MermaidWysiwygEditor({ code: CODE })
  const { view } = mount(editor)
  await view.render()
  view.setTool('connect')
  editor.setCode('agentflow\n  flow a["A"]\n    x["X"]\n  end', 'external')
  expect(view.currentTool).toBe('select')
})

it.each(['swimlane.addStep', 'swimlane.addLane'] as const)('refuses queued %s when external source replaces and reuses a lane id', async type => {
  const source = 'swimlane-beta\n  subgraph target [Original]\n    A[First]\n  end\n  subgraph stable [Stable]\n    B[Second]\n  end'
  const replacement = source.replace('target [Original]\n    A[First]', 'target [Replacement]\n    Z[Different]')
  const editor = new MermaidWysiwygEditor({ code: source })
  const { view, mermaid } = mount(editor)
  await view.render()
  mermaid.hold(true)
  const op = type === 'swimlane.addStep' ? { type, lane: 'target' } as const : { type, after: 'target' } as const
  const pending = CanvasWrites.for(editor).write(view, { op }, 'add to lane')
  let sourceReplaced: boolean | undefined
  editor.on('change', change => { if (change.origin === 'external') sourceReplaced = change.sourceReplaced })
  editor.setCode(replacement, 'external')
  mermaid.hold(false)
  mermaid.release()
  await pending
  expect(sourceReplaced).toBe(false)
  expect(editor.code).toBe(replacement)
  expect(document.querySelector('[role=status]')?.textContent).toContain('add to lane')
})

it.each(['Add step in lane', 'Add lane with step'])('refuses toolbar action %s if its lane is replaced while a redraw is pending', async title => {
  const source = 'swimlane-beta\n  subgraph target [Original]\n    A[First]\n  end\n  subgraph stable [Stable]\n    B[Second]\n  end'
  const replacement = source.replace('target [Original]\n    A[First]', 'target [Replacement]\n    Z[Different]') + '\n%% redraw'
  const editor = new MermaidWysiwygEditor({ code: source })
  const { view, mermaid } = mount(editor)
  await view.render()
  editor.setSelection(['subgraph:target'], 'canvas')
  mermaid.hold(true)
  editor.setCode(source + '\n%% redraw', 'code')
  const rendering = view.render()
  const choose = view as unknown as { chooseAction(id: string, title: string, panel: null): void }
  choose.chooseAction('subgraph:target', title, null)
  editor.setCode(replacement, 'external')
  mermaid.hold(false)
  mermaid.release()
  await rendering
  await view.whenWritesSettle()
  expect(editor.code).toBe(replacement)
  expect(document.querySelector('[role=status]')?.textContent).toContain('replaced selection')
})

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

it('checks a rename against a second canvas before its first drawing has arrived', async () => {
  const editor = new MermaidWysiwygEditor({ code: CODE })
  const { view } = mount(editor)
  await view.render()
  const slow = fakeMermaid()
  const checks = vi.spyOn(slow, 'parse')
  slow.hold(true)
  mount(editor, slow)
  slow.hold(false)
  onTestFinished(() => slow.release())
  view.editEntityLabel('node:A')
  const input = document.querySelector('[contenteditable=true]')!
  input.textContent = 'Begin'
  input.dispatchEvent(new Event('input'))
  expect(await view.commitEdit()).toBe(true)
  expect(editor.code).toBe(CODE.replace('Start', 'Begin'))
  expect(checks).toHaveBeenCalledWith(editor.code)
})

it('checks an edit on the original canvas after a second canvas drew a different diagram and closed', async () => {
  const editor = new MermaidWysiwygEditor({ code: CODE })
  const { view } = mount(editor)
  const other = mount(editor)
  await Promise.all([view.render(), other.view.render()])
  editor.setCode('sequenceDiagram\n  A->>B: Hello', 'api')
  await other.view.render()
  other.view.destroy()
  expect(editor.undo()).toBe(true)
  await view.render()
  view.editEntityLabel('node:A')
  const input = document.querySelector('[contenteditable=true]')!
  input.textContent = 'Restored'
  input.dispatchEvent(new Event('input'))
  expect(await view.commitEdit()).toBe(true)
  expect(editor.code).toBe(CODE.replace('Start', 'Restored'))
})

it('replays a cancelled rename into a replacement canvas before its first drawing', async () => {
  const editor = new MermaidWysiwygEditor({ code: CODE })
  const { view, mermaid } = mount(editor)
  await view.render()
  const started = Promise.withResolvers<void>()
  const check = Promise.withResolvers<void>()
  mermaid.parse = async () => {
    started.resolve()
    await check.promise
  }
  const write = CanvasWrites.for(editor).write(view, {
    op: { type: 'renameNode', id: 'A', label: 'Begin' },
    label: { original: 'Start', display: 'Begin' },
  }, 'Start')
  await started.promise
  expect(editor.undo()).toBe(true)
  check.resolve()
  await write
  view.destroy()
  const slow = fakeMermaid()
  slow.hold(true)
  const replacement = mount(editor, slow)
  slow.hold(false)
  onTestFinished(() => slow.release())
  expect(editor.redo()).toBe(true)
  expect(await replacement.view.whenWritesSettle()).toBe(true)
  expect(editor.code).toBe(CODE.replace('Start', 'Begin'))
})

it.each([true, false])('keeps a working SVG and retries a failed editor import (readOnly: %s)', async readOnly => {
  let unavailable = true
  const editor = new CanvasEditor({ code: CODE }, [], async () => {
    if (unavailable) throw new Error('unavailable chunk')
    return flowchart
  })
  const container = document.createElement('div')
  document.body.append(container)
  const view = new MermaidCanvasView({ editor, container, mermaid: fakeMermaid(), readOnly })
  views.push(view)
  await view.render()
  expect(container.querySelector('.mw-svg-host svg')?.textContent).toContain('Start')
  expect(container.querySelector('[data-mw-entity]')).toBeNull()
  expect(editor.diagnostics).toMatchObject([{ severity: 'warning', source: 'core' }])
  expect(editor.diagnostics[0].message).toContain('unavailable chunk')
  const status = container.querySelector('[role=status]')!
  if (readOnly) expect(status.textContent).toBe('')
  else {
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    expect(status.textContent).toContain('Editing is unavailable')
    view.setReadOnly(true)
    expect(status.textContent).toBe('')
  }
  unavailable = false
  await view.render()
  expect(container.querySelector('[data-mw-entity="node:A"]')).not.toBeNull()
  expect(container.querySelector('[role=status]')?.textContent).toBe('')
  expect(editor.diagnostics).toEqual([])
  view.setReadOnly(false)
  view.editEntityLabel('node:A')
  const input = container.querySelector('[contenteditable=true]')!
  input.textContent = 'Recovered'
  input.dispatchEvent(new Event('input'))
  expect(await view.commitEdit()).toBe(true)
  expect(editor.code).toBe(CODE.replace('Start', 'Recovered'))
})

it('does not publish a late import failure over a newer diagram', async () => {
  const old = Promise.withResolvers<typeof flowchart>()
  const editor = new CanvasEditor({ code: CODE }, [], id => id === 'flowchart' ? old.promise : undefined)
  const { view } = mount(editor)
  const pending = view.render()
  await vi.waitFor(() => expect(document.querySelector('.mw-svg-host svg')).not.toBeNull())
  const renders: string[] = []
  view.on('render', () => renders.push(editor.code))
  editor.setCode('sequenceDiagram\n  A->>B: Hello')
  await view.render()
  old.reject(new Error('obsolete'))
  await pending
  expect(renders).toEqual([editor.code])
  expect(editor.diagnostics).toEqual([])
  expect(document.querySelector('[role=status]')?.textContent).toBe('')
})

it('keeps Mermaid source warnings alongside a failed editor import and clears only the recovered warning', async () => {
  let unavailable = true
  const editor = new CanvasEditor({ code: CODE }, [], async () => {
    if (unavailable) throw new Error('unavailable chunk')
    return flowchart
  })
  const mermaid = fakeMermaid()
  const render = mermaid.render
  const start = CODE.indexOf('Start')
  const range = { start, end: start + 'Start'.length }
  mermaid.render = async (...args) => ({
    ...await render(...args),
    warnings: [{ code: 'LABEL', message: 'Check label', range }],
  })
  const { view } = mount(editor, mermaid)
  await view.render()
  const label = { source: 'mermaid', severity: 'warning', code: 'LABEL', span: range, line: 2, column: 5 }
  expect(view.renderError).toBeNull()
  expect(editor.diagnostics).toMatchObject([label, { severity: 'warning', source: 'core' }])
  expect(await view.validate()).toBe(true)
  expect(editor.diagnostics).toMatchObject([label, { severity: 'warning', source: 'core' }])
  unavailable = false
  await view.render()
  expect(editor.diagnostics).toMatchObject([label])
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
