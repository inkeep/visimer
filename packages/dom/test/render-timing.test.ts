// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { MermaidWysiwygEditor } from '@visimer/core'
import { MermaidCanvasView, type MermaidLike } from '../src'

const first = 'flowchart LR\n  A[First]'
const second = 'flowchart LR\n  B[Second]'

function svg(label: string) {
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" aria-label="${label}"></svg>` }
}

function setup() {
  let finishSecond!: (markup: ReturnType<typeof svg>) => void
  const secondMarkup = new Promise<ReturnType<typeof svg>>(resolve => { finishSecond = resolve })
  const rendered: string[] = []
  const mermaid: MermaidLike = {
    initialize() {},
    parse: async () => ({}),
    async render(_id, code) {
      rendered.push(code)
      return code === second ? secondMarkup : svg('First')
    },
  }
  const editor = new MermaidWysiwygEditor({ code: first })
  const container = document.createElement('div')
  const view = new MermaidCanvasView({ editor, container, mermaid })
  const initial = new Promise<void>(resolve => {
    const off = view.on('render', () => {
      off()
      resolve()
    })
  })
  return { editor, container, view, initial, rendered, finishSecond }
}

it('an explicit render consumes the pending debounced render', async () => {
  vi.useFakeTimers()
  const { editor, container, view, initial, rendered, finishSecond } = setup()
  try {
    await initial
    editor.setCode(second, 'api')
    const immediate = view.render()
    await vi.advanceTimersByTimeAsync(201)
    finishSecond(svg('Second'))
    await immediate
    expect(rendered).toEqual([first, second])
    expect(container.querySelector('svg')?.getAttribute('aria-label')).toBe('Second')
  } finally {
    view.destroy()
    vi.useRealTimers()
  }
})

it('returning to the displayed diagram suppresses an older render that finishes later', async () => {
  const { editor, container, view, initial, finishSecond } = setup()
  try {
    await initial
    editor.setCode(second, 'api')
    const older = view.render()
    editor.setCode(first, 'api')
    await view.render()
    finishSecond(svg('Second'))
    await older
    expect(container.querySelector('svg')?.getAttribute('aria-label')).toBe('First')
  } finally {
    view.destroy()
  }
})
