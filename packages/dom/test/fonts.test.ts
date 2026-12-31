// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MermaidWysiwygEditor } from '@visimer/core'
import { MermaidCanvasView, type MermaidLike } from '../src'
import { CanvasEditor } from '../src/diagram'
import { flowchart } from '../src/slim'

// jsdom has no CSS.escape (browsers do)
if (typeof (globalThis as { CSS?: unknown }).CSS === 'undefined') {
  ;(globalThis as { CSS?: { escape(s: string): string } }).CSS = {
    escape: (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`),
  }
}

const CODE = 'flowchart TD\n  A[Tests green?] --> B[Ship it]\n'

/**
 * Mermaid measures label text against the fonts the document can use at the
 * moment it renders, then bakes those measurements into fixed-width
 * `foreignObject` boxes. A webfont that arrives afterwards leaves every label
 * clipped, and nothing re-measures on its own. These tests pin the view's
 * response to that: re-render once the document's fonts have settled, and
 * only when there was something to wait for.
 */

function makeFakeMermaid() {
  const renders: string[] = []
  const fake: MermaidLike & { renders: string[] } = {
    renders,
    initialize() {},
    async render(_id: string, code: string) {
      renders.push(code)
      const nodes = [...code.matchAll(/(\w+)\[([^\]]*)\]/g)]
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
        '<g class="edgePaths"></g>',
        '<g class="edgeLabels"></g>',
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

/**
 * Stand-in for the slice of `FontFaceSet` the view reads. jsdom does not
 * implement one, and the real thing cannot be driven from a test.
 */
function installFontFaceSet(status: 'loading' | 'loaded') {
  let resolve!: () => void
  const ready = new Promise<void>((r) => {
    resolve = r
  })
  const fonts = {
    status,
    ready,
    /** the webfont finished loading (or failed) and metrics are now final */
    settle() {
      fonts.status = 'loaded'
      resolve()
    },
  }
  Object.defineProperty(document, 'fonts', { value: fonts, configurable: true, writable: true })
  return fonts
}

function removeFontFaceSet() {
  Object.defineProperty(document, 'fonts', { value: undefined, configurable: true, writable: true })
}

function rendered(view: MermaidCanvasView) {
  return new Promise<void>(resolve => {
    const off = view.on('render', () => {
      off()
      resolve()
    })
  })
}

describe('re-measures when the document fonts land after the first render', () => {
  let editor: MermaidWysiwygEditor
  let container: HTMLElement
  let view: MermaidCanvasView | null
  let mermaid: ReturnType<typeof makeFakeMermaid>

  beforeEach(() => {
    editor = new MermaidWysiwygEditor({ code: CODE })
    container = document.createElement('div')
    document.body.appendChild(container)
    mermaid = makeFakeMermaid()
    view = null
  })

  afterEach(() => {
    view?.destroy()
    container.remove()
    // drop the stub so the next test starts from whatever the environment has
    delete (document as unknown as { fonts?: unknown }).fonts
  })

  it('re-renders once the fonts finish loading', async () => {
    const fonts = installFontFaceSet('loading')
    view = new MermaidCanvasView({ editor, container, mermaid, debounceMs: 0 })
    await rendered(view)
    expect(mermaid.renders).toEqual([CODE])

    fonts.settle()
    await rendered(view)

    // same code, rendered again: the boxes from the first pass were measured
    // with the fallback font and have to be thrown away
    expect(mermaid.renders).toEqual([CODE, CODE])
  })

  it.each([true, false])('shows the drawing and remeasures it while the editor import is pending (readOnly: %s)', async readOnly => {
    const fonts = installFontFaceSet('loading')
    const load = Promise.withResolvers<typeof flowchart>()
    const lazy = new CanvasEditor({ code: CODE }, [], () => load.promise)
    view = new MermaidCanvasView({ editor: lazy, container, mermaid, readOnly })
    const ready = rendered(view)
    await vi.waitFor(() => expect(container.querySelector('.mw-svg-host svg')).not.toBeNull())
    expect(mermaid.renders).toEqual([CODE])
    fonts.settle()
    await vi.waitFor(() => expect(mermaid.renders).toEqual([CODE, CODE]))
    load.resolve(flowchart)
    await ready
    await vi.waitFor(() => expect(container.querySelector('[data-mw-entity="node:A"]')).not.toBeNull())
    expect(mermaid.renders).toEqual([CODE, CODE])
  })

  it('fits the read-only drawing and clears a previous render error before editing code arrives', async () => {
    const load = Promise.withResolvers<typeof flowchart>()
    const lazy = new CanvasEditor({ code: CODE }, [], () => load.promise)
    Object.defineProperties(container, { clientWidth: { value: 400 }, clientHeight: { value: 300 } })
    let failed = true
    mermaid.render = async () => {
      if (failed) throw new Error('bad drawing')
      return { svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000"></svg>' }
    }
    view = new MermaidCanvasView({ editor: lazy, container, mermaid, readOnly: true, panZoom: true })
    await rendered(view)
    expect(view.renderError).toBe('bad drawing')
    failed = false
    const success = vi.fn()
    view.on('render', success)
    const draw = view.render()
    await vi.waitFor(() => expect(container.querySelector('.mw-svg-host svg')).not.toBeNull())
    const svg = container.querySelector<SVGSVGElement>('.mw-svg-host svg')!
    expect(svg.style.transform).toContain('scale(0.244)')
    expect(view.renderError).toBeNull()
    expect(success).toHaveBeenCalledWith({ ok: true })
    view.zoomBy(2)
    const zoomed = svg.style.transform
    load.resolve(flowchart)
    await draw
    expect(svg.style.transform).toBe(zoomed)
    expect(success).toHaveBeenCalledTimes(1)
  })

  it('does not keep re-rendering after the fonts have settled', async () => {
    const fonts = installFontFaceSet('loading')
    view = new MermaidCanvasView({ editor, container, mermaid, debounceMs: 0 })
    await rendered(view)
    fonts.settle()
    await rendered(view)

    expect(mermaid.renders.length).toBe(2)
  })

  it('arms only one re-measure when several renders land before the fonts do', async () => {
    const fonts = installFontFaceSet('loading')
    view = new MermaidCanvasView({ editor, container, mermaid, debounceMs: 0 })
    await rendered(view)

    // a second render while the fonts are still loading: re-theming, say
    view.setMermaidConfig({})
    await rendered(view)
    expect(mermaid.renders.length).toBe(2)

    fonts.settle()
    await rendered(view)

    // one corrective render, not one per render that was waiting
    expect(mermaid.renders.length).toBe(3)
  })

  it('does not re-render when the fonts were already available', async () => {
    installFontFaceSet('loaded')
    view = new MermaidCanvasView({ editor, container, mermaid, debounceMs: 0 })
    await rendered(view)

    expect(mermaid.renders).toEqual([CODE])
  })

  it('renders normally where the document exposes no font set', async () => {
    removeFontFaceSet()
    view = new MermaidCanvasView({ editor, container, mermaid, debounceMs: 0 })
    await rendered(view)

    expect(mermaid.renders).toEqual([CODE])
  })

  it('does not re-render a destroyed view when the fonts land late', async () => {
    const fonts = installFontFaceSet('loading')
    view = new MermaidCanvasView({ editor, container, mermaid, debounceMs: 0 })
    await rendered(view)
    view.destroy()
    view = null

    fonts.settle()
    await fonts.ready

    expect(mermaid.renders).toEqual([CODE])
  })
})
