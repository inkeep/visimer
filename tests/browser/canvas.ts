import mermaid from 'mermaid'
import { MermaidWysiwygEditor, type EditorOp } from '@visimer/core'
import { createEditor, MermaidCanvasView, peleAdapter, type RendererOptions } from '@visimer/dom'
import { PRESS_INTENT_MS } from '../../packages/dom/src/press-history'
import { LIVE_COMMIT_MS } from '../../packages/dom/src/live-commit'
import { previewPace } from '../../packages/dom/src/preview-pace'
import { captionFrame, type CaptionBounds } from './label-centers'
import { labelLayout, typingFrame, waitingFrame } from './typing'

type Render = { code?: string; ok: boolean; error?: string }

const slowMs = previewPace.slowMs
previewPace.slowMs = Infinity
let renderBlock = 0
const pauses = new Set<number>()
const heldPauses = new Map<number, () => void>()
let pausesHeld = false
const { setTimeout: schedulePause, clearTimeout: cancelPause } = window
window.setTimeout = ((handler: TimerHandler, delay?: number, ...args: unknown[]) => {
  if (delay !== previewPace.pauseMs || typeof handler !== 'function') return schedulePause(handler, delay, ...args)
  if (pausesHeld) {
    const id = schedulePause(() => {}, 2 ** 31 - 1)
    heldPauses.set(id, () => handler(...args))
    pauses.add(id)
    return id
  }
  const id = schedulePause(() => {
    pauses.delete(id)
    handler(...args)
  }, delay)
  pauses.add(id)
  return id
}) as typeof window.setTimeout
window.clearTimeout = ((id?: number) => {
  if (id !== undefined) {
    pauses.delete(id)
    heldPauses.delete(id)
  }
  cancelPause(id)
}) as typeof window.clearTimeout

function blockRender() {
  const end = performance.now() + renderBlock
  while (performance.now() < end) continue
}

let liveWrites: { held: Map<number, () => void>; restore: () => void } | undefined

function holdLiveWrites() {
  if (liveWrites) return
  const held = new Map<number, () => void>()
  const { setTimeout: schedule, clearTimeout: cancel } = window
  window.setTimeout = ((handler: TimerHandler, delay?: number, ...args: unknown[]) => {
    if (delay !== LIVE_COMMIT_MS || typeof handler !== 'function') return schedule(handler, delay, ...args)
    const id = schedule(() => {}, 2 ** 31 - 1)
    held.set(id, () => handler(...args))
    return id
  }) as typeof window.setTimeout
  window.clearTimeout = ((id?: number) => {
    if (id !== undefined) held.delete(id)
    cancel(id)
  }) as typeof window.clearTimeout
  liveWrites = { held, restore: () => Object.assign(window, { setTimeout: schedule, clearTimeout: cancel }) }
}

function releaseLiveWrites() {
  if (!liveWrites) throw Error('Live writes are not held')
  const { held, restore } = liveWrites
  liveWrites = undefined
  restore()
  const due = [...held]
  held.clear()
  for (const [id, run] of due) {
    clearTimeout(id)
    run()
  }
}

async function mount({ code, plugin, usePele, panZoom, editorMode, editorDiagram }: { code: string; plugin: boolean; usePele: boolean; panZoom?: boolean; editorMode?: 'slim' | 'all'; editorDiagram?: 'swimlane' | 'agentflow' | 'radar' }) {
  if (plugin) {
    const { default: zenuml } = await import('@mermaid-js/mermaid-zenuml')
    await mermaid.registerExternalDiagrams([zenuml])
  }
  const module = editorMode === 'slim' ? await import('@visimer/dom/slim') : editorMode === 'all' ? await import('@visimer/dom/all') : null
  const editor = editorMode === 'slim' && module && 'swimlane' in module
    ? module.createEditor({ code, diagrams: [editorDiagram === 'agentflow' ? module.agentflow : editorDiagram === 'radar' ? module.radar : module.swimlane] })
    : module ? module.createEditor({ code, diagrams: [] }) : createEditor({ code })
  const container = document.querySelector('main')
  if (!container) throw new Error('Missing canvas')
  const sources = new Map<string, string>()
  let renderingNow: Promise<unknown> = Promise.resolve()
  let rendered: { svg: string; bindFunctions?: (el: Element) => void } = { svg: '' }
  let validation: Promise<void> | undefined
  let release: (() => void) | undefined
  let rendering: RendererOptions
  const held: Array<() => void> = []
  let pause = false
  function track<T>(render: Promise<T>) {
    const gate = pause ? new Promise<void>(resolve => held.push(resolve)) : null
    const result = gate ? Promise.all([render, gate]).then(([diagram]) => diagram) : render
    renderingNow = result
    return result
  }
  let distortion: { when: string; drop: string } | null = null
  const checkedSources: string[] = []
  const keep = <T extends { svg: string }>(diagram: T) => {
    rendered = diagram
    return diagram
  }
  const distort = <T extends { svg: string }>(source: string, diagram: T) =>
    distortion && source.includes(distortion.when) ? { ...diagram, svg: diagram.svg.replaceAll('>' + distortion.drop + '<', '><') } : diagram
  if (usePele) {
    const { pele } = await import('../../packages/dom/test/pele-fixture')
    const renderer = peleAdapter(pele)
    rendering = {
      renderer: {
        ...renderer,
        async validate(source) {
          checkedSources.push(source)
          if (validation) await validation
          return renderer.validate?.(source) ?? null
        },
        async render(source) {
          blockRender()
          const { svg } = await track(renderer.render(source))
          const id = 'pele-' + sources.size
          sources.set(id, source)
          return keep({ svg: svg.replace('<svg ', '<svg id="' + id + '" ') })
        },
      },
    }
  } else {
    rendering = {
      mermaid: {
        ...mermaid,
        async parse(source) {
          checkedSources.push(source)
          if (validation) await validation
          return mermaid.parse(source)
        },
        render(id, source, host) {
          blockRender()
          sources.set(id, source)
          return track(mermaid.render(id, source, host).then(diagram => keep(distort(source, diagram))))
        },
      },
    }
  }
  const View = module?.MermaidCanvasView ?? MermaidCanvasView
  const view = new View({ editor, container, panZoom, ...rendering })
  const changes: string[] = []
  editor.on('change', (change) => changes.push(change.code))
  const renders: Render[] = []
  const frames: ReturnType<typeof typingFrame>[] = []
  const layouts: ReturnType<typeof labelLayout>[] = []
  const captions: ReturnType<typeof captionFrame>[] = []
  const waiting = { frames: 0, failures: [] as string[], animation: 0 }
  let animation = 0
  let move: { x: number; y: number; svg: SVGSVGElement; paint?: number } | undefined
  function captionCenter(text: string) {
    const svg = container?.querySelector<SVGSVGElement>('.mw-svg-host > svg')
    const caption = svg && [...svg.querySelectorAll('text, tspan, p, span, .html-label')]
      .find(el => !el.childElementCount && el.textContent === text && el.getBoundingClientRect().width)
    if (!caption || !svg) throw Error('Missing caption: ' + text)
    const box = caption.getBoundingClientRect()
    return { x: box.left + box.width / 2, y: box.top + box.height / 2, svg }
  }
  function pressAt(x: number, y: number, down: number, hold: number) {
    for (const name of ['pointerdown', 'pointerup']) {
      const el = document.elementFromPoint(x, y)
      if (!el) throw Error('Point outside canvas')
      const e = new PointerEvent(name, { bubbles: true, cancelable: true, clientX: x, clientY: y,
        button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true })
      Object.defineProperty(e, 'timeStamp', { value: name === 'pointerdown' ? down : down + hold })
      el.dispatchEvent(e)
    }
  }
  let paint: Promise<number> | undefined
  const painted = () => { paint = new Promise(resolve => requestAnimationFrame(resolve)) }
  window.canvas = {
    async pressAfterPaint({ x, y, age, hold }) {
      if (!paint) throw Error('Missing redraw')
      pressAt(x, y, await paint + age, hold)
      await view.whenWritesSettle()
    },
    watchMove(text = 'stop') {
      const start = captionCenter(text)
      move = start
      const check = (time: number) => {
        if (move !== start) return
        const point = captionCenter(text)
        if (Math.hypot(point.x - start.x, point.y - start.y) > 2) move.paint = time
        else requestAnimationFrame(check)
      }
      requestAnimationFrame(check)
    },
    pressMoved(age: number, twice: boolean, part?: 'first' | 'second') {
      if (!move || move.paint === undefined) throw Error('Stop node never moved')
      const { x, y, paint, svg } = move
      if (part !== 'first') move = undefined
      const swapped = svg !== container?.querySelector('.mw-svg-host > svg')
      const at = () => {
        const el = document.elementFromPoint(x, y)
        if (!el) throw Error('Stop position outside viewport')
        return el
      }
      const current = at().closest('[data-mw-entity]')?.getAttribute('data-mw-entity') ?? null
      pressAt(x, y, paint + age, 0)
      if (twice && !part) pressAt(x, y, paint + age, 0)
      if (twice && part !== 'first') at().dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: x, clientY: y }))
      return { current, selection: editor.selection, swapped }
    },
    paintTime: () => paint,
    async settlePresses(afterPreview = false) {
      if (afterPreview) painted()
      if (!paint) return
      const ready = await paint + PRESS_INTENT_MS
      while (performance.now() < ready) await new Promise(resolve => requestAnimationFrame(resolve))
    },
    editor,
    view,
    changes,
    renders,
    pauseRendering() { pause = true },
    renderHeld: () => held.length > 0,
    checkedSources,
    renderCount: () => sources.size,
    releaseRender(more = false) {
      pause = more
      const release = held.shift()
      if (!release) throw Error('No renderer result waiting')
      release()
    },
    holdValidation() {
      validation = new Promise(resolve => { release = resolve })
    },
    distortRenders(when: string, drop: string) {
      distortion = { when, drop }
    },
    holdLiveWrites,
    async releaseLiveWrites() {
      releaseLiveWrites()
      await view.whenWritesSettle()
    },
    resumeValidation() {
      release?.()
      validation = undefined
    },
    async addCodePane() {
      const { MermaidCodeMirror } = await import('../../packages/codemirror/src')
      const host = document.createElement('section')
      host.style.cssText = 'position:fixed;top:10px;right:0;width:250px'
      document.body.append(host)
      new MermaidCodeMirror(host, editor)
    },
    async share(refuse?: string, real = false) {
      const peer = document.createElement('aside')
      peer.style.cssText = container.style.cssText
      container.after(peer)
      const options: RendererOptions = (real || usePele) && !refuse ? { mermaid } : {
        renderer: peleAdapter((await import('../../packages/dom/test/pele-fixture')).pele),
      }
      if (refuse && options.renderer) {
        const validate = options.renderer.validate
        options.renderer.validate = async code => code.includes(refuse)
          ? { message: 'Unsupported' } : validate?.(code) ?? null
      }
      const sibling = new MermaidCanvasView({ editor, container: peer, panZoom, ...options })
      sibling.on('render', result => {
        if (result.ok) {
          window.canvas.peerCode = editor.code
          painted()
        }
      })
      await new Promise<void>((resolve, reject) => sibling.on('render', r => r.ok ? resolve() : reject(Error(r.error))))
    },
    changedDrawing() {
      const host = container.querySelector<HTMLElement>('.mw-svg-host')
      const svg = host?.querySelector<SVGSVGElement>(':scope > svg')
      if (!host || !svg) throw Error('No drawing')
      const twin = document.createElement('div')
      twin.className = host.className
      twin.innerHTML = rendered.svg
      const read = (root: SVGSVGElement) => {
        const matrix = root.getScreenCTM()?.inverse()
        if (!matrix) throw Error('No layout')
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
        const lines: { text: string; box: number[] }[] = []
        while (walker.nextNode()) {
          const range = document.createRange()
          range.selectNodeContents(walker.currentNode)
          const box = range.getBoundingClientRect()
          const text = walker.currentNode.textContent ?? ''
          if (!text.trim() || !box.width) continue
          const [start, end] = [[box.left, box.top], [box.right, box.bottom]].map(([x, y]) => new DOMPoint(x, y).matrixTransform(matrix))
          lines.push({ text, box: [start.x, start.y, end.x, end.y] })
        }
        return lines
      }
      const now = read(svg)
      host.replaceWith(twin)
      if (host.querySelector('.mermaid-html-label')) rendered.bindFunctions?.(twin)
      const drawing = twin.querySelector<SVGSVGElement>(':scope > svg')
      for (const { name, value } of svg.attributes) if (name !== 'xmlns') drawing?.setAttribute(name, value)
      const before = drawing ? read(drawing) : []
      twin.replaceWith(host)
      const ids = [...svg.querySelectorAll('[id]')].map(el => el.id)
      return {
        lines: before.length,
        moved: before.filter(({ text, box }, i) => now[i]?.text !== text || box.some((n, axis) => Math.abs(n - now[i].box[axis]) > 0.01)).map(line => line.text),
        added: now.length - before.length,
        repeatedIds: ids.filter((id, i) => ids.indexOf(id) !== i),
      }
    },
    underToolbar() {
      const toolbar = container.querySelector('.mw-popover')
      if (!toolbar) return null
      const box = toolbar.getBoundingClientRect()
      const hits = new Set<string>()
      for (let x = box.left + 2; x < box.right; x += 6) {
        for (let y = box.top + 2; y < box.bottom; y += 6) {
          const hit = document.elementsFromPoint(x, y).find(node => node.closest('.mw-svg-host'))
          const id = hit?.closest('[data-mw-entity]')?.getAttribute('data-mw-entity')
          if (id) hits.add(id)
        }
      }
      return [...hits]
    },
    frame: () => typingFrame(container, container.querySelector('[contenteditable=true]')),
    zoom: factor => view.zoomBy(factor),
    labelLayout,
    startCaptions(target) {
      const record = () => {
        captions.push(captionFrame(target))
        animation = requestAnimationFrame(record)
      }
      record()
    },
    async endCaptions() {
      await window.canvas.settleLayout()
      cancelAnimationFrame(animation)
      return captions.splice(0)
    },
    startLayouts() {
      const record = () => {
        layouts.push(labelLayout())
        animation = requestAnimationFrame(record)
      }
      record()
    },
    async endLayouts() {
      await window.canvas.endFrames()
      return layouts.splice(0)
    },
    startWaiting(entity) {
      const record = () => {
        waiting.frames++
        waiting.failures.push(...waitingFrame(entity).map(failure => `frame ${waiting.frames}: ${failure}`))
        waiting.animation = requestAnimationFrame(record)
      }
      waiting.animation = requestAnimationFrame(record)
    },
    async endWaiting() {
      await window.canvas.settleLayout()
      cancelAnimationFrame(waiting.animation)
      return { frames: waiting.frames, failures: waiting.failures.splice(0, 12) }
    },
    startFrames() {
      const record = () => {
        frames.push(window.canvas.frame())
        animation = requestAnimationFrame(record)
      }
      animation = requestAnimationFrame(record)
    },
    async settleLayout() {
      let observed: Promise<unknown>
      do {
        observed = renderingNow
        await observed
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      } while (observed !== renderingNow)
    },
    async endFrames() {
      await window.canvas.settleLayout()
      cancelAnimationFrame(animation)
      return frames.splice(0)
    },
    async reference(label) {
      const host = document.createElement('main')
      host.style.cssText = container.style.cssText + ';position:absolute;opacity:0;pointer-events:none;'
      host.style.left = container.offsetLeft + 'px'
      host.style.top = container.offsetTop + 'px'
      document.body.append(host)
      const draft = new MermaidWysiwygEditor({ code })
      draft.dispatch({ type: 'renameNode', id: 'A', label })
      const reference = new MermaidCanvasView({ editor: draft, container: host, panZoom, ...rendering })
      try {
        await new Promise<void>((resolve, reject) => reference.on('render', r => r.ok ? resolve() : reject(Error(r.error))))
        const svg = host.querySelector<SVGSVGElement>('.mw-svg-host > svg')
        const live = container.querySelector<SVGSVGElement>('.mw-svg-host > svg')
        if (panZoom && svg && live) svg.style.transform = live.style.transform
        return typingFrame(host, null)
      } finally {
        reference.destroy()
        host.remove()
      }
    },
    expected(op, from = code) {
      const oracle = new MermaidWysiwygEditor({ code: from })
      if (!oracle.dispatch(op) || oracle.code === from) throw new Error('Ineffective oracle: ' + JSON.stringify(op))
      return oracle.code
    },
  }
  view.on('render', (result) => {
    if (renders.length) painted()
    const svg = container.querySelector('.mw-svg-host > svg')
    renders.push(result.ok && svg ? { code: sources.get(svg.id), ...result } : result)
  })
}

export type HostKind = 'canvas' | 'react' | 'tiptap'
export type HostSeen = { source: string; changes: string[] }

declare global {
  interface Window {
    mount: typeof mount
    mountTiptap(code: string, refuse?: string): Promise<void>
    tiptap: { text(): string; updates: string[]; editor: ReturnType<typeof import('../../packages/tiptap/test/browser-host').mountTiptap> }
    pacing: {
      slowRenders(ms: number): void
      pauses(): number
      holdPauses(): void
      endPauses(): void
    }
    leaving: {
      seen: HostSeen[]
      watch(kind: HostKind): void
      now(): HostSeen
      close(): void
      holdLiveWrites(): void
      releaseLiveWrites(): Promise<void>
      holdChecks(): void
      releaseChecks(): void
      external(code: string): void
    }
    mountReact(code: string, pele: boolean, refuse?: string, lagging?: boolean): Promise<void>
    react: import('../../apps/playground/test/react-host').ReactHost
    canvas: {
      editor: MermaidWysiwygEditor
      view: MermaidCanvasView
      pauseRendering(): void
      renderHeld(): boolean
      checkedSources: string[]
      renderCount(): number
      releaseRender(more?: boolean): void
      holdValidation(): void
      distortRenders(when: string, drop: string): void
      resumeValidation(): void
      holdLiveWrites(): void
      releaseLiveWrites(): Promise<void>
      peerCode?: string
      share(refuse?: string, real?: boolean): Promise<void>
      addCodePane(): Promise<void>
      changedDrawing(): { lines: number; moved: string[]; added: number; repeatedIds: string[] }
      underToolbar(): string[] | null
      frame(): ReturnType<typeof typingFrame>
      zoom(factor: number): void
      labelLayout: typeof labelLayout
      startCaptions(target: CaptionBounds | string): void
      endCaptions(): Promise<ReturnType<typeof captionFrame>[]>
      startLayouts(): void
      settleLayout(): Promise<void>
      pressAfterPaint(point: { x: number; y: number; age: number; hold: number }): Promise<void>
      watchMove(text?: string): void
      pressMoved(age: number, twice: boolean, part?: 'first' | 'second'): { current: string | null; selection: readonly string[]; swapped: boolean }
      paintTime(): Promise<number> | undefined
      settlePresses(afterPreview?: boolean): Promise<void>
      endLayouts(): Promise<ReturnType<typeof labelLayout>[]>
      startFrames(): void
      endFrames(): Promise<ReturnType<typeof typingFrame>[]>
      startWaiting(entity: string): void
      endWaiting(): Promise<{ frames: number; failures: string[] }>
      reference(label: string): Promise<ReturnType<typeof typingFrame>>
      expected(op: EditorOp, from?: string): string
      changes: string[]
      renders: Render[]
    }
  }
}

window.mount = mount
window.pacing = {
  slowRenders(ms) {
    renderBlock = ms
    previewPace.slowMs = slowMs
  },
  pauses: () => pauses.size,
  holdPauses() { pausesHeld = true },
  endPauses() {
    const due = [...heldPauses]
    heldPauses.clear()
    for (const [id, run] of due) {
      pauses.delete(id)
      cancelPause(id)
      run()
    }
  },
}
window.mountTiptap = async (code: string, refuse?: string) => {
  const { mountTiptap } = await import('../../packages/tiptap/test/browser-host')
  const host = document.querySelector('main')
  if (!host) throw new Error('Missing canvas')
  holdLiveWrites()
  const editor = mountTiptap(host, refuse === undefined ? mermaid : {
    ...mermaid,
    parse: async (source, options) => {
      if (source.includes(refuse)) throw Error('Unsupported')
      return mermaid.parse(source, options)
    },
  }, code)
  const text = () => editor.state.doc.textBetween(0, editor.state.doc.content.size, '\n', '\n')
  const updates: string[] = []
  editor.on('update', () => updates.push(text()))
  window.tiptap = { text, updates, editor }
}
window.leaving = {
  seen: [],
  watch(kind) {
    const now = (): HostSeen => {
      if (kind === 'canvas') return { source: window.canvas.editor.code, changes: [...window.canvas.changes] }
      if (kind === 'react') return { source: window.react.latest(), changes: [...window.react.changes] }
      return { source: window.tiptap.text(), changes: [...window.tiptap.updates] }
    }
    const outside = document.createElement('button')
    outside.id = 'outside'
    outside.textContent = 'Outside'
    document.body.append(outside)
    for (const target of [outside, ...document.querySelectorAll('#done, #save')]) {
      target.addEventListener('pointerdown', () => this.seen.push(now()))
    }
    this.now = now
    this.close = () => {
      if (kind === 'canvas') window.canvas.view.destroy()
      else if (kind === 'react') window.react.unmount()
      else window.tiptap.editor.destroy()
    }
    this.external = code => {
      if (kind === 'canvas') return window.canvas.editor.setCode(code, 'external')
      if (kind === 'react') return window.react.setCode(code)
      const { editor } = window.tiptap
      let block: [number, number] | undefined
      editor.state.doc.descendants((node, at) => {
        if (node.type.name === 'codeBlock') block = [at + 1, at + 1 + node.content.size]
      })
      if (!block) throw Error('Missing chart block')
      const chart = code.split('\n').slice(1, -1).join('\n')
      editor.view.dispatch(editor.state.tr.insertText(chart, ...block).setMeta('addToHistory', false))
    }
    this.releaseLiveWrites = async () => {
      releaseLiveWrites()
      if (kind === 'tiptap') throw Error('Tiptap hosts keep live writes held')
      await (kind === 'react' ? window.react.view() : window.canvas.view).whenWritesSettle()
    }
    this.holdChecks = () => {
      if (kind === 'canvas') window.canvas.holdValidation()
      else {
        let resolve = () => {}
        const promise = new Promise<void>(done => { resolve = done })
        reactChecks = { promise, resolve }
      }
    }
    this.releaseChecks = () => {
      if (kind === 'canvas') window.canvas.resumeValidation()
      else reactChecks?.resolve()
      reactChecks = undefined
    }
  },
  now() { throw Error('Not watching a host') },
  close() { throw Error('Not watching a host') },
  holdLiveWrites,
  releaseLiveWrites() { throw Error('Not watching a host') },
  holdChecks() { throw Error('Not watching a host') },
  external() { throw Error('Not watching a host') },
  releaseChecks() { throw Error('Not watching a host') },
}
window.mountReact = async (code, pele, refuse, lagging) => {
  const { mountReact } = await import('../../apps/playground/test/react-host')
  const host = document.querySelector('main')
  if (!host) throw new Error('Missing canvas')
  const refused = async (source: string) => {
    await reactChecks?.promise
    return refuse !== undefined && source.includes(refuse)
  }
  if (pele) {
    const renderer = peleAdapter((await import('../../packages/dom/test/pele-fixture')).pele)
    window.react = mountReact(host, { renderer: { ...renderer, validate: async source => await refused(source) ? { message: 'Unsupported' } : renderer.validate?.(source) ?? null } }, code, lagging)
  } else {
    window.react = mountReact(host, { mermaid: { ...mermaid, parse: async (source, options) => {
      if (await refused(source)) throw Error('Unsupported')
      return mermaid.parse(source, options)
    } } }, code, lagging)
  }
}
let reactChecks: { promise: Promise<void>; resolve(): void } | undefined
