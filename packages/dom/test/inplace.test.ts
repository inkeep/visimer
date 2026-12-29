// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { MermaidWysiwygEditor } from '@visimer/core'
import { MermaidCanvasView, type MermaidLike } from '../src'
import { correlateClass, correlateState } from '../src/correlate'
import { ChannelWithoutTurns } from './channel-without-turns'

// jsdom has no CSS.escape (browsers do)
if (typeof (globalThis as { CSS?: unknown }).CSS === 'undefined') {
  ;(globalThis as { CSS?: { escape(s: string): string } }).CSS = {
    escape: (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`),
  }
}

beforeEach(() => {
  vi.stubGlobal('MessageChannel', ChannelWithoutTurns)
  onTestFinished(() => { vi.unstubAllGlobals() })
})

const CODE = 'flowchart TD\n  A[Write a doc] --> B[End]\n'

/**
 * Fake mermaid that emits the structural skeleton correlateFlowchart matches
 * on (g.node ids, edge path ids, .edgeLabels) with foreignObject HTML labels,
 * so the in-place editing loop runs against the same DOM shape as production.
 * Set `gate` to hold the next render un-resolved — that models the async gap
 * between a live commit and the SVG swap landing.
 */
function makeFakeMermaid(renderLabel: (label: string, id: string) => string = (label) => label) {
  let release: (() => void) | null = null
  const fake: MermaidLike & { gate(): void; release(): void } = {
    initialize() {},
    async render(_id: string, code: string) {
      if (release === undefined) {
        // unreachable; keeps TS happy about the closure shape
      }
      if (gateNext) {
        gateNext = false
        await new Promise<void>((r) => {
          release = r
        })
      }
      const nodes = [...code.matchAll(/(\w+)\[([^\]]*)\]/g)]
      const edges = [...code.matchAll(/(\w+)\[[^\]]*\]\s*-->\s*(\w+)/g)]
      const svg = [
        '<svg xmlns="http://www.w3.org/2000/svg">',
        '<g class="nodes">',
        ...nodes.map(
          ([, id, label], i) =>
            `<g class="node" id="flowchart-${id}-${i}"><g class="label"><foreignObject width="80" height="24">` +
            `<div xmlns="http://www.w3.org/1999/xhtml"><span class="nodeLabel"><p>${renderLabel(label.replace(/^"(.*)"$/, '$1'), id)}</p></span></div>` +
            `</foreignObject></g></g>`,
        ),
        '</g>',
        '<g class="edgePaths">',
        ...edges.map(([, s, t], i) => `<path id="L_${s}_${t}_${i}"></path>`),
        '</g>',
        '<g class="edgeLabels">',
        ...edges.map(() => '<g class="edgeLabel"></g>'),
        '</g>',
        '</svg>',
      ].join('')
      return { svg }
    },
    async parse() {
      return {}
    },
    gate() {
      gateNext = true
    },
    release() {
      release?.()
      release = null
    },
  }
  let gateNext = false
  return fake
}

function labelOf(container: HTMLElement, entity: string): HTMLElement {
  const p = container.querySelector<HTMLElement>(`[data-mw-entity="${entity}"] .nodeLabel p`)
  if (!p) throw new Error(`no label for ${entity}`)
  return p
}

/** simulate typing: replace the label text and fire the input event */
function typeInto(label: HTMLElement, text: string) {
  label.textContent = text
  label.dispatchEvent(new Event('input'))
}

it('keeps selection only across live views of the same editor', async () => {
  const editor = new MermaidWysiwygEditor({ code: CODE })
  const other = new MermaidWysiwygEditor({ code: CODE })
  const mount = async (editor: MermaidWysiwygEditor) => {
    const container = document.createElement('div')
    document.body.append(container)
    const view = new MermaidCanvasView({ editor, container, mermaid: makeFakeMermaid() })
    onTestFinished(() => {
      view.destroy()
      container.remove()
    })
    await view.render()
    return view
  }
  const first = await mount(editor)
  const second = await mount(editor)
  const third = await mount(editor)
  await mount(other)
  editor.setSelection(['node:A'])
  other.setSelection(['node:B'])
  labelOf(third.container, 'node:A').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
  expect(editor.selection).toEqual(['node:A'])
  expect(other.selection).toEqual([])
  const margin = second.container.querySelector<HTMLElement>('.mw-svg-host')
  if (!margin) throw Error('Missing canvas background')
  margin.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
  margin.click()
  expect(editor.selection).toEqual([])
  editor.setSelection(['node:A'])
  third.destroy()
  third.container.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
  expect(editor.selection).toEqual([])
  expect(first.container.querySelector('.mw-popover')).toBeNull()
  expect(second.container.querySelector('.mw-popover')).toBeNull()
})

it('validates canvas edits against every mounted renderer before emitting any source', async () => {
  const editor = new MermaidWysiwygEditor({ code: CODE })
  const updates: string[] = []
  editor.on('change', change => updates.push(change.code))
  const mount = async (mermaid: MermaidLike) => {
    const container = document.createElement('div')
    document.body.append(container)
    const view = new MermaidCanvasView({ editor, container, mermaid })
    onTestFinished(() => {
      view.destroy()
      container.remove()
    })
    await view.render()
    return { container, view }
  }
  const { view, container } = await mount(makeFakeMermaid())
  const blocked = await mount({ ...makeFakeMermaid(), async parse() { throw Error('Not supported') } })
  view.editEntityLabel('node:A')
  typeInto(labelOf(container, 'node:A'), 'Refused')
  await view.commitEdit()
  expect(updates).toEqual([])
  expect(editor.canUndo).toBe(false)
  expect(container.querySelector('[role=status]')?.textContent).toContain('Cannot')
  view.addNode()
  await view.commitEdit()
  expect(updates).toEqual([])
  blocked.view.destroy()
  view.addNode()
  await view.commitEdit()
  expect(updates).toHaveLength(1)
})

it('refuses a parseable label that a sibling renderer truncates, even if another node has the requested text', async () => {
  const editor = new MermaidWysiwygEditor({ code: CODE })
  const mount = async (mermaid: MermaidLike) => {
    const container = document.createElement('div')
    document.body.append(container)
    const view = new MermaidCanvasView({ editor, container, mermaid })
    onTestFinished(() => { view.destroy(); container.remove() })
    await view.render()
    return { container, view }
  }
  const { container, view } = await mount(makeFakeMermaid())
  await mount(makeFakeMermaid((label, id) => id === 'A' && label === 'End' ? 'En' : label))
  const changes: string[] = []
  editor.on('change', change => changes.push(change.code))
  view.editEntityLabel('node:A')
  typeInto(labelOf(container, 'node:A'), 'End')
  await view.commitEdit()
  expect(changes).toEqual([])
  expect(editor.canUndo).toBe(false)
  expect(container.querySelector('[role=status]')?.textContent).toContain('Cannot')
})

it.each([
  ['absent before and after', '', '', true, true],
  ['absent but does not parse', '', '', false, false],
  ['disappears', 'Write a doc', '', true, false],
  ['changes', 'Write a doc', 'Wrong', true, false],
])('compares a peer label only if drawn: %s', async (_, before, after, parses, accepted) => {
  const editor = new MermaidWysiwygEditor({ code: CODE })
  const container = document.createElement('div')
  document.body.append(container)
  const view = new MermaidCanvasView({ editor, container, mermaid: makeFakeMermaid() })
  const peer = new MermaidCanvasView({
    editor, container: document.createElement('div'),
    mermaid: {
      ...makeFakeMermaid((label, id) => id !== 'A' ? label : label === 'Write a doc' ? before : after),
      async parse() { return parses },
    },
  })
  onTestFinished(() => { view.destroy(); peer.destroy(); container.remove() })
  await Promise.all([view.render(), peer.render()])
  view.editEntityLabel('node:A')
  const draft = labelOf(container, 'node:A')
  typeInto(draft, 'New label')
  await view.commitEdit()
  expect(editor.code).toBe(accepted ? CODE.replace('Write a doc', 'New label') : CODE)
  if (!accepted) {
    expect(draft.getAttribute('contenteditable')).toBe('true')
    expect(draft.textContent).toBe('New label')
    expect(container.querySelector('[role=status]')?.textContent).toContain('Cannot')
  }
})

it('rechecks the same edit when a peer mounts during validation', async () => {
  const editor = new MermaidWysiwygEditor({ code: CODE })
  let allow!: () => void
  const gate = new Promise<void>(resolve => { allow = resolve })
  const container = document.createElement('div')
  const view = new MermaidCanvasView({ editor, container, mermaid: { ...makeFakeMermaid(), parse: () => gate } })
  onTestFinished(() => view.destroy())
  await view.render()
  view.addNode()
  const checked: string[] = []
  const peer = new MermaidCanvasView({ editor, container: document.createElement('div'), mermaid: {
    ...makeFakeMermaid(), async parse(code) { checked.push(code) },
  } })
  onTestFinished(() => peer.destroy())
  allow()
  await view.whenWritesSettle()
  expect(editor.code).toContain('C[New node]')
  expect(checked).toEqual([editor.code])
})

async function heldLabel(value = 'After') {
  const editor = new MermaidWysiwygEditor({ code: CODE })
  editor.setCode(CODE.replace('End', 'Earlier'))
  const opening = editor.code
  const changes: string[] = []
  const checked: string[] = []
  editor.on('change', e => changes.push(e.code))
  let allow!: (value: boolean) => void
  const gate = new Promise<boolean>(resolve => { allow = resolve })
  const mermaid = { ...makeFakeMermaid(), async parse(code: string) {
    checked.push(code)
    return checked.length === 1 ? gate : true
  } }
  const container = document.createElement('div')
  document.body.append(container)
  const view = new MermaidCanvasView({ editor, container, mermaid })
  onTestFinished(() => { view.destroy(); container.remove() })
  await view.render()
  view.editEntityLabel('node:A')
  const input = labelOf(container, 'node:A')
  typeInto(input, value)
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  expect(checked).toHaveLength(1)
  return { editor, view, opening, changes, checked, allow, container, input }
}

it.each([true, false])('host Undo cancels a pending label and Redo validates again, first verdict %s', async accepted => {
  const { editor, opening, view, changes, checked, allow, input, container } = await heldLabel()
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(opening)
  expect(input.hasAttribute('contenteditable')).toBe(false)
  expect(editor.canRedo).toBe(true)
  expect(editor.redo()).toBe(true)
  allow(accepted)
  await view.whenWritesSettle()
  const renamed = opening.replace('Write a doc', 'After')
  expect(changes).toEqual([renamed])
  expect(checked).toEqual([renamed, renamed])
  expect(container.querySelector('[role=status]')?.textContent).toBe('')
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(opening)
})

it.each(['dispatch', 'batch', 'edits', 'code', 'session'] as const)('revalidates the draft on top of a synchronous %s', async which => {
  const { editor, view, opening, allow, changes, checked } = await heldLabel()
  const op = { type: 'renameNode', id: 'B', label: 'FromHost' } as const
  const expected = opening.replace('Earlier', 'FromHost')
  const start = opening.indexOf('Earlier')
  if (which === 'batch') expect(editor.dispatchBatch([op])?.edits).toHaveLength(1)
  if (which === 'dispatch') expect(editor.dispatch(op)?.edits).toHaveLength(1)
  if (which === 'edits') editor.applyEdits([{ start, end: start + 7, text: 'FromHost' }])
  if (which === 'code') editor.setCode(expected)
  if (which === 'session') {
    const session = editor.beginEdit()
    session.update(op)
    session.commit()
  }
  expect(editor.code).toBe(expected)
  allow(true)
  await view.whenWritesSettle()
  expect(changes).toEqual([expected, expected.replace('Write a doc', 'After')])
  expect(checked.at(-1)).toBe(editor.code)
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(expected)
})

it('names the lost draft if a host delete removes the target', async () => {
  const { editor, view, container, allow } = await heldLabel()
  expect(editor.deleteEntities(['node:A'])?.idRemap.get('node:A')).toBeNull()
  const expected = editor.code
  allow(true)
  await view.whenWritesSettle()
  expect(editor.code).toBe(expected)
  expect(container.querySelector('[role=status]')?.textContent).toContain('Write a doc')
})

it.each([true, false])('external source wins over a pending label and queued history, verdict %s', async accepted => {
  const { editor, view, changes, allow, container, input } = await heldLabel()
  container.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))
  const replacement = 'flowchart TD\nA[Replacement] --> D[New]'
  editor.setCode(replacement, 'external')
  expect(editor.code).toBe(replacement)
  expect(input.hasAttribute('contenteditable')).toBe(false)
  allow(accepted)
  await view.whenWritesSettle()
  expect(changes).toEqual([replacement])
  expect(container.querySelector('[role=status]')?.textContent).toContain('Write a doc')
})

it('does not claim a lost label when external source includes the submitted edit', async () => {
  const { editor, view, opening, allow, container } = await heldLabel()
  const replacement = opening.replace('Write a doc', 'After').replace('Earlier', 'New')
  editor.setCode(replacement, 'external')
  allow(false)
  await view.whenWritesSettle()
  expect(editor.code).toBe(replacement)
  expect(container.querySelector('[role=status]')?.textContent).toBe('')
})

it('submits a pending edit again when the external source is the same revision', async () => {
  const { editor, view, opening, changes, checked, input, container, allow } = await heldLabel()
  editor.setCode(opening, 'external')
  expect(input.hasAttribute('contenteditable')).toBe(true)
  allow(true)
  await view.whenWritesSettle()
  const renamed = opening.replace('Write a doc', 'After')
  expect(editor.code).toBe(renamed)
  expect(changes).toEqual([renamed])
  expect(checked).toEqual([renamed, renamed])
  expect(container.querySelector('[role=status]')?.textContent).toBe('')
})

it('writes a structural edit onto an external change that lands during its check', async () => {
  const editor = new MermaidWysiwygEditor({ code: CODE })
  const container = document.createElement('div')
  let allow!: () => void
  const gate = new Promise<void>(resolve => { allow = resolve })
  const view = new MermaidCanvasView({ editor, container, mermaid: { ...makeFakeMermaid(), parse: () => gate } })
  onTestFinished(() => view.destroy())
  await view.render()
  view.addNode()
  const updated = CODE.replace('End', 'Updated')
  editor.setCode(updated, 'external')
  allow()
  expect(await view.whenWritesSettle()).toBe(true)
  const both = new MermaidWysiwygEditor({ code: updated })
  both.dispatch({ type: 'addNode', shape: 'rect', label: 'New node' })
  expect(editor.code).toBe(both.code)
  expect(container.querySelector('[role=status]')?.textContent).toBe('')
})

it('revalidates a cancelled edit even after moving the editor to a new view', async () => {
  const { editor, view, opening, allow } = await heldLabel()
  expect(editor.undo()).toBe(true)
  view.destroy()
  const checks: string[] = []
  const next = new MermaidCanvasView({ editor, container: document.createElement('div'), mermaid: {
    ...makeFakeMermaid(), async parse(source) { checks.push(source) },
  } })
  onTestFinished(() => next.destroy())
  await next.render()
  expect(editor.redo()).toBe(true)
  allow(true)
  await next.whenWritesSettle()
  expect(checks).toEqual([opening.replace('Write a doc', 'After')])
  expect(editor.code).toBe(checks[0])
})

it('external replacement after a rebase still identifies the lost label', async () => {
  const { editor, view, container, allow } = await heldLabel()
  editor.dispatch({ type: 'renameNode', id: 'B', label: 'Host' })
  editor.setCode('flowchart TD\n C --> D', 'external')
  allow(true)
  await view.whenWritesSettle()
  expect(editor.code).toBe('flowchart TD\n C --> D')
  expect(container.querySelector('[role=status]')?.textContent).toContain('Write a doc')
})

it('keeps a cancelled newer write redoable while the earlier write finishes', async () => {
  const editor = new MermaidWysiwygEditor({ code: CODE })
  const container = document.createElement('div')
  let allow!: () => void
  const wait = new Promise<void>(resolve => { allow = resolve })
  const view = new MermaidCanvasView({ editor, container, mermaid: { ...makeFakeMermaid(), parse: () => wait } })
  onTestFinished(() => view.destroy())
  await view.render()
  view.addNode('rect', 'First')
  view.addNode('rect', 'Second')
  expect(editor.undo()).toBe(true)
  allow()
  await view.whenWritesSettle()
  expect(editor.code).toContain('[First]')
  expect(editor.code).not.toContain('[Second]')
  expect(editor.redo()).toBe(true)
  await view.whenWritesSettle()
  expect(editor.code).toContain('[First]')
  expect(editor.code).toContain('[Second]')
})

it('never publishes a late validation over an external replacement', async () => {
  const editor = new MermaidWysiwygEditor({ code: CODE })
  const updates: string[] = []
  editor.on('change', change => updates.push(change.code))
  let allow!: () => void
  const gate = new Promise<void>(resolve => { allow = resolve })
  const mermaid = { ...makeFakeMermaid(), parse: () => gate }
  const container = document.createElement('div')
  const view = new MermaidCanvasView({ editor, container, mermaid })
  onTestFinished(() => view.destroy())
  await view.render()
  view.addNode()
  const pending = view.commitEdit()
  const external = CODE.replace('End', 'External')
  editor.setCode(external, 'external')
  allow()
  await pending
  const both = new MermaidWysiwygEditor({ code: external })
  both.dispatch({ type: 'addNode', shape: 'rect', label: 'New node' })
  expect(updates).toEqual([external, both.code])
})

it.each(['missing node', 'duplicate node', 'duplicate relation'])('leaves a split class loop unmapped: %s', conflict => {
  const code = 'classDiagram\n class A\n A --> A : self' + (conflict === 'duplicate relation' ? '\n A --> A : second' : '')
  const graph = new MermaidWysiwygEditor({ code }).result.classGraph
  if (!graph) throw Error('Missing class graph')
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const count = conflict === 'missing node' ? 0 : conflict === 'duplicate node' ? 2 : 1
  svg.innerHTML = Array.from({ length: count }, (_, i) => `<g class="node" id="classId-A-${i}"/>`).join('') +
    `<g class="edgePaths"><path id="A-cyclic-special-1"/><path id="A-cyclic-special-mid"/><path id="A-cyclic-special-2"/></g>
     <g class="edgeLabels"><g class="edgeLabel"><g data-id="A-cyclic-special-mid">self</g></g></g>`
  const result = correlateClass(svg, graph)
  expect(result.edges.size).toBe(0)
  expect(result.edgeLabels.size).toBe(0)
  expect(svg.querySelector('path[data-mw-entity], .edgeLabel[data-mw-entity]')).toBeNull()
})

it('leaves contradictory transition keys and captions view-only', () => {
  const graph = new MermaidWysiwygEditor({ code: 'stateDiagram-v2\nA --> B : go\nB --> A : back' }).result.state
  if (!graph) throw Error('Missing state graph')
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.innerHTML = `<g class="edgePaths"><path id="edge0"/><path id="edge1"/></g>
    <g class="edgeLabels">
      <g class="edgeLabel"><g data-id="edge0"><text>back</text></g></g>
      <g class="edgeLabel"><g data-id="edge1"><text>go</text></g></g>
    </g>`
  const result = correlateState(svg, graph)
  expect(result.failed).toContain('trans:A->B#0')
  expect(result.failed).toContain('trans:B->A#0')
  expect(svg.querySelectorAll('[data-mw-entity]')).toHaveLength(0)
})

it('does not compact missing, duplicate or empty transition carriers onto other edges', () => {
  const code = 'stateDiagram-v2\nA --> B : go\nnote right of B: here\nB --> A : back\nA --> B'
  const graph = new MermaidWysiwygEditor({ code }).result.state
  if (!graph) throw Error('Missing state graph')
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.innerHTML = `<g class="edgePaths"><path id="edge2"/><path id="edge3"/><path id="edge2"/></g>
    <g class="edgeLabels">
      <g class="edgeLabel"><g data-id="edge3"/></g>
      <g class="edgeLabel"><g data-id="edge0">go</g></g>
      <g class="edgeLabel"><g data-id="edge2">back</g></g>
    </g>`
  const result = correlateState(svg, graph)
  expect([...result.edges.keys()]).toEqual(['trans:A->B#1'])
  expect(result.edgeLabels.size).toBe(0)
  expect(svg.querySelectorAll('.edgeLabel[data-mw-entity]')).toHaveLength(0)
})

describe('in-place label editing survives the live-commit re-render', () => {
  let editor: MermaidWysiwygEditor
  let container: HTMLElement
  let view: MermaidCanvasView
  let mermaid: ReturnType<typeof makeFakeMermaid>

  beforeEach(async () => {
    vi.useFakeTimers()
    editor = new MermaidWysiwygEditor({ code: CODE })
    container = document.createElement('div')
    document.body.appendChild(container)
    mermaid = makeFakeMermaid()
    view = new MermaidCanvasView({ editor, container, mermaid, debounceMs: 0 })
    await view.render()
  })

  afterEach(() => {
    view.destroy()
    container.remove()
    vi.useRealTimers()
  })

  it('live-commits typing after the debounce', async () => {
    view.editEntityLabel('node:A')
    const label = labelOf(container, 'node:A')
    expect(label.getAttribute('contenteditable')).toBe('true')

    typeInto(label, 'Write a docX')
    await vi.advanceTimersByTimeAsync(450)
    expect(editor.code).toContain('A[Write a docX]')
  })

  it('removes quoting introduced by an intermediate live commit when text returns to the original', async () => {
    view.editEntityLabel('node:A')
    const label = labelOf(container, 'node:A')
    typeInto(label, 'Write (a)')
    await vi.advanceTimersByTimeAsync(450)
    expect(editor.code).toBe(CODE.replace('Write a doc', '"Write (a)"'))
    typeInto(label, 'Write a doc')
    label.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    await view.whenWritesSettle()
    expect(editor.code).toBe(CODE)
  })

  it('does not restore a stale document over a host edit during live commit', async () => {
    view.editEntityLabel('node:A')
    const label = labelOf(container, 'node:A')
    const external = CODE.replace('End', 'Finish')
    editor.on('change', ({ origin }) => {
      if (origin === 'canvas') editor.setCode(external, 'external')
    })
    typeInto(label, 'Write (a)')
    await vi.advanceTimersByTimeAsync(450)
    expect(editor.code).toBe(external)
    typeInto(label, 'Write a doc')
    label.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    expect(editor.code).toBe(external)
  })

  it('never swaps the label out from under an active session', async () => {
    view.editEntityLabel('node:A')
    const label = labelOf(container, 'node:A')
    typeInto(label, 'Write a docX')
    // the live commit fires and schedules a re-render, but the canvas must
    // hold it while the session is typing — like any textbox, the element
    // under the caret never changes
    await vi.advanceTimersByTimeAsync(2000)
    expect(editor.code).toContain('A[Write a docX]')
    const sameLabel = labelOf(container, 'node:A')
    expect(sameLabel).toBe(label)
    expect(sameLabel.getAttribute('contenteditable')).toBe('true')

    // finishing the session applies the held render
    label.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    await vi.advanceTimersByTimeAsync(500)
    const newLabel = labelOf(container, 'node:A')
    expect(newLabel).not.toBe(label)
    expect(newLabel.textContent).toBe('Write a docX')
    expect(newLabel.getAttribute('contenteditable')).toBeNull()
  })

  it('carries typed text and caret across a swap that was already in flight', async () => {
    // a render is mid-flight (started before the session opened) …
    mermaid.gate()
    editor.dispatch({ type: 'renameNode', id: 'B', label: 'Finish' })
    await vi.advanceTimersByTimeAsync(1)

    // … when the user starts editing and types
    view.editEntityLabel('node:A')
    const label = labelOf(container, 'node:A')
    typeInto(label, 'Write a docXY')
    // caret mid-text (offset 5, after "Write")
    const sel = window.getSelection()!
    const range = document.createRange()
    range.setStart(label.firstChild!, 5)
    range.collapse(true)
    sel.removeAllRanges()
    sel.addRange(range)

    // the in-flight swap lands mid-session
    mermaid.release()
    for (let i = 0; i < 5; i++) await Promise.resolve()
    await vi.advanceTimersByTimeAsync(0)

    const newLabel = labelOf(container, 'node:A')
    expect(newLabel).not.toBe(label)
    // typed text carried over, session re-attached
    expect(newLabel.textContent).toBe('Write a docXY')
    expect(newLabel.getAttribute('contenteditable')).toBe('true')
    // caret back at its absolute offset
    const after = window.getSelection()!
    expect(newLabel.contains(after.anchorNode)).toBe(true)
    const measure = document.createRange()
    measure.selectNodeContents(newLabel)
    measure.setEnd(after.anchorNode!, after.anchorOffset)
    expect(measure.toString().length).toBe(5)

    // and the carried delta commits through the normal debounce
    await vi.advanceTimersByTimeAsync(450)
    expect(editor.code).toContain('A[Write a docXY]')
  })

  it('editing another entity first commits the open session', async () => {
    view.editEntityLabel('node:A')
    const labelA = labelOf(container, 'node:A')
    typeInto(labelA, 'Write a docZ')

    // switch to node B before the live commit debounce fires
    view.editEntityLabel('node:B')
    await vi.advanceTimersByTimeAsync(0)
    expect(editor.code).toContain('A[Write a docZ]')
    expect(labelA.getAttribute('contenteditable')).toBeNull()
    expect(labelOf(container, 'node:B').getAttribute('contenteditable')).toBe('true')
    await vi.advanceTimersByTimeAsync(1000)
    expect(editor.code).toContain('A[Write a docZ]')
  })

  it('a second double-click on the same node does not restart the session', async () => {
    view.editEntityLabel('node:A')
    const label = labelOf(container, 'node:A')
    typeInto(label, 'Write a docQ')

    // same entity again (e.g. double-click while already editing)
    view.editEntityLabel('node:A')
    expect(labelOf(container, 'node:A')).toBe(label)
    // the pending live edit still commits exactly once
    await vi.advanceTimersByTimeAsync(450)
    expect(editor.code).toContain('A[Write a docQ]')
    await vi.advanceTimersByTimeAsync(1000)
    expect(editor.code.match(/Write a docQ/g)?.length).toBe(1)
  })

  it('Escape mid-session reverts live-committed intermediate states', async () => {
    view.editEntityLabel('node:A')
    const label = labelOf(container, 'node:A')
    typeInto(label, 'Half typed')
    await vi.advanceTimersByTimeAsync(500)
    expect(editor.code).toContain('A[Half typed]')

    const current = labelOf(container, 'node:A')
    expect(current.getAttribute('contenteditable')).toBe('true')
    current.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await vi.advanceTimersByTimeAsync(500)
    expect(editor.code).toContain('A[Write a doc]')
    expect(editor.code).not.toContain('Half typed')
    // the canvas label must revert too — the reverted code can equal the last
    // rendered code, in which case no re-render will repaint it
    expect(labelOf(container, 'node:A').textContent).toBe('Write a doc')
  })

  it('going read-only stops a session before its first live commit without writing', async () => {
    const original = editor.code
    view.editEntityLabel('node:A')
    typeInto(labelOf(container, 'node:A'), 'Never committed')
    const changes: string[] = []
    editor.on('change', ({ origin }) => changes.push(origin))

    view.setReadOnly(true)
    await vi.advanceTimersByTimeAsync(1000)
    expect(changes).toEqual([])
    expect(editor.code).toBe(original)
    const label = labelOf(container, 'node:A')
    expect(label.getAttribute('contenteditable')).toBeNull()
    expect(label.textContent).toBe('Write a doc')
    expect(container.querySelector('[role=status]')?.textContent).toBe('Discarded the edit to Write a doc')
  })

  it('going read-only names the text typed after the last live commit', async () => {
    view.editEntityLabel('node:A')
    typeInto(labelOf(container, 'node:A'), 'Half typed')
    await vi.advanceTimersByTimeAsync(500)
    typeInto(labelOf(container, 'node:A'), 'Half typed more')
    view.setReadOnly(true)
    await vi.advanceTimersByTimeAsync(1000)
    expect(editor.code).toContain('A[Half typed]')
    expect(container.querySelector('[role=status]')?.textContent).toBe('Discarded the edit to Write a doc')
  })

  it('going read-only stops a session after a live commit and keeps what was committed', async () => {
    view.editEntityLabel('node:A')
    typeInto(labelOf(container, 'node:A'), 'Half typed')
    await vi.advanceTimersByTimeAsync(500)
    expect(editor.code).toContain('A[Half typed]')
    const changes: string[] = []
    editor.on('change', ({ origin }) => changes.push(origin))

    view.setReadOnly(true)
    typeInto(labelOf(container, 'node:A'), 'Half typed more')
    await vi.advanceTimersByTimeAsync(1000)
    expect(changes).toEqual([])
    expect(editor.code).toContain('A[Half typed]')
    const label = labelOf(container, 'node:A')
    expect(label.getAttribute('contenteditable')).toBeNull()
    expect(label.textContent).toBe('Half typed')
    expect(container.querySelector('[role=status]')?.textContent).toBe('')
  })

  it('repaints the label when the host reverts a committed edit to the rendered text', async () => {
    const original = editor.code
    editor.on('change', ({ origin }) => {
      if (origin === 'canvas') editor.setCode(original, 'external')
    })
    view.editEntityLabel('node:A')
    const label = labelOf(container, 'node:A')
    typeInto(label, 'Rejected')
    label.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    await vi.advanceTimersByTimeAsync(500)
    expect(editor.code).toBe(original)
    expect(labelOf(container, 'node:A').textContent).toBe('Write a doc')
  })

  it('Escape after an in-flight render swapped the label repaints it from source', async () => {
    mermaid.gate()
    editor.dispatch({ type: 'renameNode', id: 'A', label: 'Renamed' })
    await vi.advanceTimersByTimeAsync(1)

    view.editEntityLabel('node:A')
    const openedOn = labelOf(container, 'node:A')
    mermaid.release()
    for (let i = 0; i < 5; i++) await Promise.resolve()
    await vi.advanceTimersByTimeAsync(0)

    const swapped = labelOf(container, 'node:A')
    expect(swapped).not.toBe(openedOn)
    expect(swapped.getAttribute('contenteditable')).toBe('true')
    swapped.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await vi.advanceTimersByTimeAsync(500)
    expect(editor.code).toContain('A[Renamed]')
    expect(labelOf(container, 'node:A').textContent).toBe('Renamed')
  })
})

describe('formatted label source', () => {
  const markdown = '`**Review** *order*`'
  const rendered = '<strong>Review</strong> <em>order</em>'

  async function open(source: string, html: string) {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const code = 'flowchart TD\n  A["' + source + '"] --> B\n'
    const editor = new MermaidWysiwygEditor({ code })
    const container = document.createElement('div')
    document.body.append(container)
    const view = new MermaidCanvasView({ editor, container, mermaid: makeFakeMermaid(label =>
      label === markdown.replace('*order*', '*orders*') ? '<strong>Review</strong> <em>orders</em>' : html) })
    onTestFinished(() => {
      view.destroy()
      container.remove()
      vi.useRealTimers()
    })
    await view.render()
    view.editEntityLabel('node:A')
    const label = labelOf(container, 'node:A')
    expect(label.getAttribute('contenteditable')).toBe('true')
    return { editor, code, label }
  }

  it.each([
    [markdown, rendered, rendered],
    [markdown, rendered, '<strong>Review order</strong>'],
    ['Review<br />order', 'Review<br>order', 'Review<br>order<br>'],
  ])('preserves %s when the editor contains %s and finishes with %s', async (source, html, replacement) => {
    const { editor, code, label } = await open(source, html)
    if (replacement !== html) {
      label.innerHTML = replacement
      label.dispatchEvent(new Event('input'))
      await vi.advanceTimersByTimeAsync(450)
      expect(editor.code).toBe(code)
    }
    label.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    expect(editor.code).toBe(code)
    expect(editor.canUndo).toBe(false)
    expect(label.innerHTML).toBe(html)
  })

  it('live-commits edited emphasis and recovers the exact source after retyping', async () => {
    const { editor, code, label } = await open(markdown, rendered)
    label.innerHTML = '<strong>Review</strong> <em>orders</em>'
    label.dispatchEvent(new Event('input'))
    await vi.advanceTimersByTimeAsync(450)
    expect(editor.code).toBe(code.replace('*order*', '*orders*'))
    typeInto(label, 'Review order')
    await vi.advanceTimersByTimeAsync(450)
    expect(editor.code).toBe(code)
    label.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    expect(editor.code).toBe(code)
  })
})

describe('Escape restores what mermaid rendered, never the raw source label', () => {
  let editor: MermaidWysiwygEditor
  let container: HTMLElement
  let view: MermaidCanvasView

  const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

  beforeEach(async () => {
    vi.useFakeTimers()
    editor = new MermaidWysiwygEditor({ code: 'flowchart TD\n  A[<i>raw</i>] --> B[End]\n' })
    container = document.createElement('div')
    document.body.appendChild(container)
    view = new MermaidCanvasView({ editor, container, mermaid: makeFakeMermaid(escapeHtml), debounceMs: 0 })
    await view.render()
  })

  afterEach(() => {
    view.destroy()
    container.remove()
    vi.useRealTimers()
  })

  it('cancelling an untouched edit does not parse the source label as HTML', async () => {
    view.editEntityLabel('node:A')
    const label = labelOf(container, 'node:A')
    label.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(label.querySelector('i')).toBeNull()

    await vi.advanceTimersByTimeAsync(500)
    expect(labelOf(container, 'node:A')).toBe(label)
    expect(label.querySelector('i')).toBeNull()
    expect(label.textContent).toBe('<i>raw</i>')
  })

  it('cancelling after a live commit does not parse the source label as HTML', async () => {
    view.editEntityLabel('node:A')
    typeInto(labelOf(container, 'node:A'), 'Half typed')
    await vi.advanceTimersByTimeAsync(500)
    expect(editor.code).toContain('A[Half typed]')

    const label = labelOf(container, 'node:A')
    label.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(label.querySelector('i')).toBeNull()
    expect(label.textContent).toBe('<i>raw</i>')

    await vi.advanceTimersByTimeAsync(500)
    expect(editor.code).toContain('<i>raw</i>')
    expect(editor.code).not.toContain('Half typed')
  })
})

/**
 * Fresh, unlabeled edges land in `openOverlayEditor` with the edge `<path>`
 * as the anchor — its bounding box is the whole arrow and it has no text
 * descendants. The pre-fix `findTextTarget` would widen to the parent
 * `.edgeLabels` group and pick the FIRST text leaf there, which happens to
 * be a sibling edge's label. The overlay then parked over an unrelated
 * label (and hid that sibling's visibility for the duration of editing).
 * These tests pin the new behavior: overlay opens on the arrow itself and
 * no sibling label is disturbed.
 */
function makeFakeMermaidWithMixedEdges() {
  const fake: MermaidLike = {
    initialize() {},
    async render(_id: string, code: string) {
      const nodes = [...code.matchAll(/(\w+)\[([^\]]*)\]/g)]
      // Match `A[…]? --> |label|? B[…]?` — mermaid lets the source/target
      // brackets appear once anywhere in the source and be omitted on later
      // references. Captures: 1 source id, 2 optional label, 3 target id.
      const edges = [
        ...code.matchAll(
          /(\w+)(?:\[[^\]]*\])?\s*-->\s*(?:\|([^|]+)\|\s*)?(\w+)(?:\[[^\]]*\])?/g,
        ),
      ]
      const svg = [
        '<svg xmlns="http://www.w3.org/2000/svg">',
        '<g class="nodes">',
        ...nodes.map(
          ([, id, label], i) =>
            `<g class="node" id="flowchart-${id}-${i}"><g class="label"><foreignObject width="80" height="24">` +
            `<div xmlns="http://www.w3.org/1999/xhtml"><span class="nodeLabel"><p>${label}</p></span></div>` +
            `</foreignObject></g></g>`,
        ),
        '</g>',
        '<g class="edgePaths">',
        ...edges.map(
          ([, s, , t]) => `<path id="L_${s}_${t}_0" d="M0,0 L100,0"></path>`,
        ),
        '</g>',
        '<g class="edgeLabels">',
        ...edges.map(([, s, label, t]) =>
          // Only labeled edges get inner text — matches production Mermaid,
          // which omits the label span entirely for bare arrows.
          label
            ? `<g class="edgeLabel" data-id="L_${s}_${t}_0"><foreignObject width="30" height="14"><div xmlns="http://www.w3.org/1999/xhtml"><span class="edgeLabel">${label}</span></div></foreignObject></g>`
            : '<g class="edgeLabel"></g>',
        ),
        '</g>',
        '</svg>',
      ].join('')
      return { svg }
    },
    async parse() {
      return {}
    },
  }
  return fake
}

describe('overlay editor on a fresh edge with no label', () => {
  let editor: MermaidWysiwygEditor
  let container: HTMLElement
  let view: MermaidCanvasView

  beforeEach(async () => {
    vi.useFakeTimers()
    // Two edges: A→B carries no label yet (the freshly-created arrow), while
    // B→C carries "Yes". The pre-fix defect used the "Yes" label's rect for
    // the A→B overlay because findTextTarget widened to the shared parent.
    editor = new MermaidWysiwygEditor({
      code: 'flowchart LR\n  A[Write a doc] --> B[Needs a diagram?]\n  B -->|Yes| C[Click a node to edit]\n',
    })
    container = document.createElement('div')
    document.body.appendChild(container)
    view = new MermaidCanvasView({
      editor,
      container,
      mermaid: makeFakeMermaidWithMixedEdges(),
      debounceMs: 0,
    })
    await view.render()
  })

  afterEach(() => {
    view.destroy()
    container.remove()
    vi.useRealTimers()
  })

  it('Enter on a fresh-edge overlay dispatches setEdgeLabel with the typed value', async () => {
    view.editEntityLabel('edge:A->B#0')
    const overlay = document.querySelector<HTMLDivElement>('.mw-inplace-editor')
    expect(overlay).not.toBeNull()
    // Typing lands in the contentEditable div, which the overlay's Enter
    // handler reads on commit. The commit flow was previously exercised only
    // by node-editing tests, where the anchor is a rendered label element
    // and `inlineHidden` gets set. The fresh-edge path leaves
    // `inlineHidden === null`; pin that the commit branch still fires and
    // updates the source with the new label.
    if (overlay) overlay.textContent = 'wired'
    overlay?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await view.whenWritesSettle()
    expect(editor.code).toContain('|wired|')
    expect(editor.code).toMatch(/A\[Write a doc\]\s*-->\|wired\|/)
  })

  it('Escape on a fresh-edge overlay closes without touching a nonexistent hidden element', () => {
    view.editEntityLabel('edge:A->B#0')
    const overlay = document.querySelector<HTMLDivElement>('.mw-inplace-editor')
    expect(overlay).not.toBeNull()
    // `closeInlineEditor` earlier restored `inlineHidden.el.style.visibility`
    // unconditionally — but the fresh-edge path never populated `inlineHidden`,
    // so a naive access would throw. Assert Escape teardown is clean.
    expect(() => {
      overlay?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    }).not.toThrow()
    expect(document.querySelector('.mw-inplace-editor')).toBeNull()
    // Source is unchanged — no commit dispatched on Escape. Check that the
    // A→B edge specifically stayed unlabeled (the seed's `B -->|Yes| C`
    // stays as-is).
    expect(editor.code).toMatch(/A\[Write a doc\]\s*-->\s*B/)
    expect(editor.code).not.toMatch(/A\[Write a doc\]\s*-->\|/)
  })

  it('does not hide the sibling edge`s label when opening the overlay', () => {
    // sanity: entity ids present in the rendered DOM (used to pick the
    // fresh-edge entityId below without hardcoding the correlation's
    // internal shape).
    const entities = [...container.querySelectorAll('[data-mw-entity]')].map(
      (el) => `${el.getAttribute('data-mw-entity')} (${el.tagName})`,
    )
    // Two edges: the labeled one (B->C) has its label rendered as text; the
    // fresh one (A->B) has an empty label. The pre-fix `findTextTarget`
    // widened to the parent `.edgeLabels` group and returned the FIRST text
    // leaf — the labeled sibling — and the overlay hid THAT label for the
    // duration of editing. Post-fix, the empty path is detected and the
    // overlay uses the arrow's midpoint — no sibling label is touched.
    const siblingLabel = container.querySelector<HTMLElement>(
      '[data-mw-entity="edge:B->C#0"] .edgeLabel',
    )
    expect(siblingLabel, `entities: ${entities.join(', ')}`).not.toBeNull()
    const before = siblingLabel?.style.visibility ?? ''

    view.editEntityLabel('edge:A->B#0')

    // Overlay editor was created.
    const overlay = document.querySelector<HTMLDivElement>('.mw-inplace-editor')
    expect(overlay).not.toBeNull()

    // Sibling label's visibility is unchanged — this is the assertion the
    // pre-fix code would fail on: the sibling would carry `visibility: hidden`.
    expect(siblingLabel?.style.visibility ?? '').toBe(before)
  })

})
