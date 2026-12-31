// @vitest-environment jsdom
import { createElement, startTransition, StrictMode, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { MermaidWysiwyg as LazyCanvas } from '../src/canvas'
import { mermaidAdapter } from '../../dom/src'
import { makeFakeMermaid } from '../../tiptap/test/fake-mermaid'
import { MermaidCanvas, type MermaidCanvasView, MermaidWysiwyg, type MermaidWysiwygProps, MermaidWysiwygEditor } from '../src'

const CHART = 'flowchart TD\n  A[Start] --> B[End]'
const RENDER_SETTLE_MS = 500
const TYPED = CHART.replace('Start', 'Begin')

type Ready = [MermaidWysiwygEditor, MermaidCanvasView]

let root: Root
let element: HTMLElement
let mermaid: ReturnType<typeof makeFakeMermaid>

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  mermaid = makeFakeMermaid()
  element = document.createElement('div')
  document.body.append(element)
  root = createRoot(element)
})

afterEach(() => {
  root.unmount()
  element.remove()
  vi.useRealTimers()
})

async function show(node: ReactNode) {
  flushSync(() => root.render(node))
  await vi.dynamicImportSettled()
  await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
}

function label(entity: string): HTMLElement {
  const found = element.querySelector<HTMLElement>(`[data-mw-entity="${entity}"] .nodeLabel p`)
  if (!found) throw new Error(`no rendered label for ${entity}`)
  return found
}

function type(entity: string, text: string) {
  label(entity).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  const input = label(entity)
  expect(input.getAttribute('contenteditable')).toBe('true')
  input.textContent = text
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

describe('a label still being typed when React removes the canvas', () => {
  const removals: [string, (hide: () => void) => void][] = [
    ['a state update in flushSync', hide => flushSync(hide)],
    ['a state update from a timer or a response', hide => hide()],
    ['a transition', hide => startTransition(hide)],
    ['root.unmount()', () => root.unmount()],
  ]

  for (const component of ['MermaidWysiwyg', 'MermaidCanvas'] as const) {
    it.each(removals)(`${component}: is reported before any effect or cleanup of its parents after %s`, async (_, remove) => {
      const seen: string[] = []
      let hide = () => {}
      let latest = CHART
      const owned = new MermaidWysiwygEditor({ code: CHART })
      owned.on('change', ({ code }) => { latest = code })
      function Parent({ children }: { children: ReactNode }) {
        useLayoutEffect(() => {
          if (!children) seen.push(latest)
        }, [children])
        useEffect(() => () => { seen.push(latest) }, [children])
        return children
      }
      function App() {
        const [open, setOpen] = useState(true)
        const [canvas] = useState(() => component === 'MermaidCanvas'
          ? createElement(MermaidCanvas, { editor: owned, mermaid })
          : createElement(MermaidWysiwyg, { code: CHART, mermaid, onCodeChange: next => { latest = next } }))
        hide = () => setOpen(false)
        return createElement(Parent, null, open ? canvas : null)
      }
      await show(createElement(App))
      type('node:A', 'Begin')
      remove(hide)
      await vi.waitFor(() => expect(seen).not.toEqual([]))
      expect(new Set(seen)).toEqual(new Set([TYPED]))
    })
  }
})

describe('onReady', () => {
  it('keeps the headless editor usable synchronously on the original entry', async () => {
    let preview: string | null = null
    await show(createElement(MermaidWysiwyg, {
      code: CHART, mermaid,
      onReady: editor => { preview = editor.preview({ type: 'renameNode', id: 'A', label: 'Begin' }) },
    }))
    expect(preview).toBe(TYPED)
  })

  it('prepares diagram support on the canvas-only entry', async () => {
    let prepared: Promise<string | null> | undefined
    await show(createElement(LazyCanvas, {
      code: CHART, mermaid,
      onReady: editor => {
        prepared = editor.prepare().then(() => editor.preview({ type: 'renameNode', id: 'A', label: 'Begin' }))
      },
    }))
    expect(await prepared).toBe(TYPED)
    expect(label('node:A').textContent).toBe('Start')
  })

  it('runs after the refs of its parents are set and before their effects, for each canvas React keeps', async () => {
    const order: string[] = []
    const views: MermaidCanvasView[] = []
    function Parent() {
      const box = useRef<HTMLDivElement>(null)
      useEffect(() => { order.push('effect') }, [])
      return createElement('div', { ref: box }, createElement(MermaidWysiwyg, {
        code: CHART, mermaid,
        onReady: (_, view) => {
          views.push(view)
          order.push(box.current ? 'ready' : 'ready without ref')
        },
      }))
    }
    await show(createElement(StrictMode, null, createElement(Parent)))
    expect(order).toEqual(['ready', 'effect', 'ready', 'effect'])
    expect(new Set(views).size).toBe(2)
    expect(element.querySelectorAll('.mw-svg-host')).toHaveLength(1)
  })
})

describe('replacing the canvas', () => {
  it('forgets Connect when an Agentflow canvas refuses it', async () => {
    const ready: MermaidCanvasView[] = []
    const editors = [new MermaidWysiwygEditor({ code: CHART }), new MermaidWysiwygEditor({ code: 'agentflow\n flow a["A"]\n x["X"]\n end' }), new MermaidWysiwygEditor({ code: CHART })]
    const canvas = (step: number) => createElement(MermaidCanvas, { editor: editors[step], mermaid, onReady: view => { ready.push(view) } })
    await show(canvas(0))
    ready[0].setTool('connect')
    await show(canvas(1))
    expect(ready[1].currentTool).toBe('select')
    await show(canvas(2))
    expect(ready[2].currentTool).toBe('select')
  })
  it('runs onReady after a parent ref that changed in the same commit is set, with every new prop applied', async () => {
    const seen: unknown[] = []
    const renderers = [mermaidAdapter(mermaid), mermaidAdapter(mermaid)]
    const box: { current: HTMLElement | null } = { current: null }
    const app = (step: number) => createElement('div', null,
      createElement(MermaidWysiwyg, {
        code: [CHART, TYPED][step], renderer: renderers[step], tool: step ? 'connect' : 'select',
        onReady: editor => { seen.push([box.current?.id, editor.code, !!element.querySelector('.mw-tool-connect')]) },
      }),
      createElement('i', { key: step, id: 'box' + step, ref: box }))
    await show(app(0))
    await show(app(1))
    expect(seen).toEqual([['box0', CHART, false], ['box1', TYPED, true]])
  })

  it('keeps a tool chosen through the view when the renderer changes, until the prop changes', async () => {
    const ready: Ready[] = []
    const renderers = [mermaidAdapter(mermaid), mermaidAdapter(mermaid), mermaidAdapter(mermaid)]
    const canvas = (step: number, tool?: 'select' | 'connect') => createElement(MermaidWysiwyg, {
      code: CHART, renderer: renderers[step], tool, onReady: (...args) => { ready.push(args) },
    })
    await show(canvas(0))
    ready[0][1].setTool('connect')
    await show(canvas(1))
    expect(element.querySelector('.mw-tool-connect')).not.toBeNull()
    await show(canvas(2, 'select'))
    expect(element.querySelector('.mw-tool-connect')).toBeNull()
  })

  it('keeps the unsaved label, the undo history and the tool when the renderer changes', async () => {
    const ready: Ready[] = []
    const first = mermaidAdapter(mermaid)
    const second = mermaidAdapter(mermaid)
    const canvas = (renderer: typeof first) => createElement(MermaidWysiwyg, {
      code: CHART, renderer, tool: 'connect', onReady: (...args) => { ready.push(args) },
    })
    await show(canvas(first))
    expect(element.querySelector('.mw-tool-connect')).not.toBeNull()
    ready[0][1].setTool('select')
    type('node:A', 'Begin')
    ready[0][1].setTool('connect')
    await show(canvas(second))
    expect(ready).toHaveLength(2)
    expect(ready[1][1]).not.toBe(ready[0][1])
    expect(ready[1][0].code).toBe(TYPED)
    expect(label('node:A').textContent).toBe('Begin')
    expect(element.querySelector('.mw-tool-connect')).not.toBeNull()
    expect(ready[1][0].undo()).toBe(true)
    expect(ready[1][0].code).toBe(CHART)
  })

  it('keeps the label and the undo history when Suspense hides and shows it', async () => {
    const ready: Ready[] = []
    let resolve = () => {}
    let loaded = true
    const loading = new Promise<void>(done => { resolve = () => { loaded = true; done() } })
    const Sibling = ({ step }: { step: number }) => {
      if (!loaded) throw loading
      return step
    }
    const app = (step: number) => createElement(Suspense, { fallback: 'Loading' },
      createElement(MermaidWysiwyg, { code: CHART, mermaid, onReady: (...args) => { ready.push(args) } }),
      createElement(Sibling, { step }))
    await show(app(0))
    type('node:A', 'Begin')
    loaded = false
    await show(app(1))
    expect(element.textContent).toContain('Loading')
    expect(ready[0][0].code).toBe(TYPED)
    resolve()
    await vi.waitFor(() => expect(ready).toHaveLength(2))
    await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
    expect(label('node:A').textContent).toBe('Begin')
    expect(ready[1][0].undo()).toBe(true)
    expect(ready[1][0].code).toBe(CHART)
  })
})

describe('showing another document while a label is open', () => {
  const OTHER = 'flowchart TD\n  X[Other]'

  function switching() {
    const codes = [CHART, OTHER]
    const reported: string[][] = [[], []]
    const ready: { editor: MermaidWysiwygEditor; code: string }[] = []
    const renderers = [mermaidAdapter(mermaid), mermaidAdapter(mermaid)]
    let layout = () => {}
    let pending: Promise<void> | undefined
    const Sibling = () => {
      if (pending) throw pending
      return null
    }
    const Host = () => {
      useLayoutEffect(() => layout())
      return null
    }
    const app = (doc: number, renderer: number) => createElement(Suspense, { fallback: 'Loading' },
      createElement(Host),
      createElement(MermaidWysiwyg, {
        code: codes[doc], renderer: renderers[renderer],
        onCodeChange: next => { reported[doc].push(next) },
        onReady: editor => { ready.push({ editor, code: editor.code }) },
      }),
      createElement(Sibling))
    return { codes, reported, ready, app, atLayout: (run: () => void) => { layout = run }, suspend: () => { pending = new Promise(() => {}) } }
  }

  it('reports the label to the document it was typed in and hands over an editor with the new code only', async () => {
    const { app, reported, ready } = switching()
    await show(app(0, 0))
    type('node:A', 'Begin')
    await show(app(1, 1))
    expect(reported).toEqual([[TYPED], []])
    expect(ready.map(({ code }) => code)).toEqual([CHART, OTHER])
    expect(ready[1].editor.undo()).toBe(false)
    expect(label('node:X').textContent).toBe('Other')
  })

  it('shows the first document again when the parent goes back to it right after its label was reported', async () => {
    const { app, codes, reported, ready } = switching()
    await show(app(0, 0))
    type('node:A', 'Begin')
    await show(app(1, 1))
    codes[0] = TYPED
    await show(app(0, 0))
    expect(ready.map(({ code }) => code)).toEqual([CHART, OTHER, TYPED])
    ready[2].editor.dispatch({ type: 'renameNode', id: 'B', label: 'Finish' })
    expect(reported).toEqual([[TYPED, TYPED.replace('End', 'Finish')], []])
  })

  it('reports the label to its own document and starts without its history when the key changes', async () => {
    const { app, reported, ready } = switching()
    await show(createElement('div', { key: 0 }, app(0, 0)))
    type('node:A', 'Begin')
    await show(createElement('div', { key: 1 }, app(1, 0)))
    expect(reported).toEqual([[TYPED], []])
    expect([ready[1].code, ready[1].editor.undo()]).toEqual([OTHER, false])
  })

  it('reports the label to its own document when the next one is still loading', async () => {
    const { app, reported, suspend } = switching()
    await show(app(0, 0))
    type('node:A', 'Begin')
    suspend()
    await show(app(1, 0))
    expect(element.textContent).toContain('Loading')
    expect(reported).toEqual([[TYPED], []])
  })

  it('reports a change made before the new code is applied to the old document', async () => {
    const { app, reported, ready, atLayout } = switching()
    await show(app(0, 0))
    let written = false
    atLayout(() => {
      if (written) return
      written = true
      ready[0].editor.dispatch({ type: 'renameNode', id: 'A', label: 'Begin' })
    })
    await show(app(1, 0))
    expect(reported).toEqual([[TYPED], []])
    expect(ready[0].editor.code).toBe(OTHER)
  })
})

it('rejects mermaid and renderer passed together, as the canvas does', () => {
  // @ts-expect-error the props accept one of the two
  const both: MermaidWysiwygProps = { code: CHART, mermaid, renderer: mermaidAdapter(mermaid) }
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => report.mockRestore())
  expect(() => flushSync(() => root.render(createElement(MermaidWysiwyg, both)))).toThrow(/exactly one of `mermaid` or `renderer`/)
})

it.each(['MermaidWysiwyg', 'MermaidCanvas'] as const)('%s rejects a mermaidConfig beside a renderer, which would not read it', component => {
  const options = { renderer: mermaidAdapter(mermaid), mermaidConfig: { securityLevel: 'strict' } }
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => report.mockRestore())
  expect(() => flushSync(() => root.render(component === 'MermaidCanvas'
    // @ts-expect-error an adapter takes its Mermaid config when it is created
    ? createElement(MermaidCanvas, { ...options, editor: new MermaidWysiwygEditor({ code: CHART }) })
    // @ts-expect-error an adapter takes its Mermaid config when it is created
    : createElement(MermaidWysiwyg, { ...options, code: CHART })))).toThrow(/pass `mermaidConfig` to the renderer/)
})

describe('a code prop that returns reported changes late', () => {
  const written = (text: string) => CHART.replace('Start', text)

  async function lagging() {
    const ready: Ready[] = []
    const canvas = (code: string) => createElement(MermaidWysiwyg, { code, mermaid, onReady: (...args) => { ready.push(args) } })
    await show(canvas(CHART))
    const [[editor]] = ready
    return {
      code: () => editor.code,
      write: (text: string) => { editor.dispatch({ type: 'renameNode', id: 'A', label: text }) },
      receive: (text: string) => flushSync(() => root.render(canvas(written(text)))),
      wait: (ms: number) => vi.advanceTimersByTimeAsync(ms),
    }
  }

  it.each([
    { name: 'written long before the last one', gap: 10_000, received: ['B', 'C'] },
    { name: 'written just before the last one', gap: 100, received: ['B', 'C'] },
    { name: 'returned out of order', gap: 100, received: ['C', 'B', 'C'] },
    { name: 'written long before and returned out of order', gap: 10_000, received: ['C', 'B', 'C'] },
  ])('keeps the newest edit when an older one $name comes back', async ({ gap, received }) => {
    const host = await lagging()
    host.write('B')
    await host.wait(gap)
    host.write('C')
    for (const text of received) {
      host.receive(text)
      expect(host.code()).toBe(written('C'))
      await host.wait(500)
      expect(host.code()).toBe(written('C'))
    }
    await host.wait(5000)
    expect(host.code()).toBe(written('C'))
  })

  it('knows the first of many changes when it comes back during a long burst', async () => {
    const host = await lagging()
    const texts = Array.from({ length: 200 }, (_, i) => 'Step ' + i)
    for (const text of texts) host.write(text)
    host.receive(texts[0])
    expect(host.code()).toBe(written(texts[199]))
  })

  it('takes an older value the parent still holds 2 s after the last change', async () => {
    const host = await lagging()
    host.write('B')
    host.write('C')
    host.receive('C')
    host.receive('B')
    await host.wait(1999)
    expect(host.code()).toBe(written('C'))
    await host.wait(1)
    expect(host.code()).toBe(written('B'))
  })

  it('takes an older value at once when the last change is 2 s old', async () => {
    const host = await lagging()
    host.write('B')
    host.write('C')
    await host.wait(2000)
    host.receive('B')
    expect(host.code()).toBe(written('B'))
  })

  it('goes back to the accepted value when the parent refuses the next one', async () => {
    const host = await lagging()
    host.write('B')
    host.write('C')
    host.receive('B')
    expect(host.code()).toBe(written('C'))
    await host.wait(2000)
    expect(host.code()).toBe(written('B'))
  })

  it('leaves the editor alone when the component is removed while an older value waits', async () => {
    const host = await lagging()
    host.write('B')
    host.write('C')
    host.receive('B')
    flushSync(() => root.render(null))
    await host.wait(5000)
    expect(host.code()).toBe(written('C'))
  })

  it('takes a value the parent already returned once at once, as a host undo does', async () => {
    const host = await lagging()
    host.write('B')
    host.receive('B')
    host.write('C')
    host.receive('C')
    host.receive('B')
    expect(host.code()).toBe(written('B'))
  })
})
