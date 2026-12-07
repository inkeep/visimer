// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MermaidWysiwygEditor } from '@visimer/core'
import { MermaidCanvasView, type MermaidLike } from '../src'

if (typeof (globalThis as { CSS?: unknown }).CSS === 'undefined') {
  ;(globalThis as { CSS?: { escape(s: string): string } }).CSS = {
    escape: (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`),
  }
}

describe('foreignObject label CSS isolation', () => {
  const cleanups: (() => void)[] = []

  afterEach(() => {
    while (cleanups.length) cleanups.pop()!()
  })

  it('injects a (0,2,2) foreignObject p reset rule that beats host .ProseMirror p and .prose p selectors', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const mermaid: MermaidLike = {
      initialize() {},
      async parse() {
        return {}
      },
      async render(id: string) {
        return { svg: `<svg id="${id}" xmlns="http://www.w3.org/2000/svg"></svg>` }
      },
    }
    const editor = new MermaidWysiwygEditor({ code: 'flowchart LR\n  A[Start]\n' })
    const view = new MermaidCanvasView({ editor, container, mermaid, debounceMs: 0 })
    cleanups.push(() => {
      view.destroy()
      container.remove()
    })
    await view.render()

    const styleEl = document.head.querySelector('style[data-mw]')
    expect(styleEl).not.toBeNull()
    const sheet = styleEl!.textContent ?? ''
    const rule = sheet.match(/\.mw-canvas\s+\.mw-svg-host\s+foreignObject\s+p\s*\{([^}]*)\}/)
    expect(rule).not.toBeNull()
    const decls = rule![1]
    expect(decls).toContain('margin: 0')
    expect(decls).toContain('padding: 0')
    expect(decls).toContain('font-size: inherit')
    expect(decls).toContain('line-height: inherit')
    expect(decls).toContain('text-align: inherit')
    expect(decls).toContain('color: inherit')
  })

  it('passes an isolated .mw-canvas > .mw-svg-host scratch container to mermaid.render and removes it afterwards', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    let seenContainer: Element | undefined
    let seenParentClass: string | null = null
    let seenConnected = false

    const render = vi.fn(async (id: string, _code: string, host?: Element) => {
      seenContainer = host
      seenParentClass = host?.parentElement?.className ?? null
      seenConnected = Boolean(host?.isConnected)
      return { svg: `<svg id="${id}" xmlns="http://www.w3.org/2000/svg"></svg>` }
    })

    const mermaid: MermaidLike = {
      initialize() {},
      parse: async () => ({}),
      render,
    }

    const editor = new MermaidWysiwygEditor({ code: 'flowchart LR\n  A[Start]\n' })
    const view = new MermaidCanvasView({ editor, container, mermaid, debounceMs: 0 })
    cleanups.push(() => {
      view.destroy()
      container.remove()
    })
    await view.render()

    expect(render).toHaveBeenCalled()
    expect(seenConnected).toBe(true)
    expect(seenContainer?.className).toBe('mw-svg-host')
    expect(seenParentClass).toBe('mw-canvas')
    expect(seenContainer?.isConnected).toBe(false)
    expect(seenContainer?.parentElement?.isConnected).toBe(false)
  })

  it('cleans up the scratch measurement container when mermaid.render throws', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    let seenContainer: Element | undefined

    const mermaid: MermaidLike = {
      initialize() {},
      parse: async () => ({}),
      async render(_id: string, _code: string, host?: Element) {
        seenContainer = host
        throw new Error('syntax error')
      },
    }

    const editor = new MermaidWysiwygEditor({ code: 'flowchart LR\n  A[Start]\n' })
    const view = new MermaidCanvasView({ editor, container, mermaid, debounceMs: 0 })
    cleanups.push(() => {
      view.destroy()
      container.remove()
    })
    await view.render()

    expect(seenContainer).toBeDefined()
    expect(seenContainer?.isConnected).toBe(false)
  })
})
