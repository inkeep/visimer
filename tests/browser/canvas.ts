import mermaid from 'mermaid'
import { MermaidWysiwygEditor, type EditorOp } from '@visimer/core'
import { MermaidCanvasView } from '@visimer/dom'

type Render = { code?: string; ok: boolean; error?: string }

async function mount({ code, plugin }: { code: string; plugin: boolean }) {
  if (plugin) {
    const { default: zenuml } = await import('@mermaid-js/mermaid-zenuml')
    await mermaid.registerExternalDiagrams([zenuml])
  }
  const editor = new MermaidWysiwygEditor({ code })
  const container = document.querySelector('main')
  if (!container) throw new Error('Missing canvas')
  const sources = new Map<string, string>()
  const view = new MermaidCanvasView({
    editor,
    container,
    mermaid: {
      ...mermaid,
      render(id, source, host) {
        sources.set(id, source)
        return mermaid.render(id, source, host)
      },
    },
  })
  const changes: string[] = []
  editor.on('change', (change) => changes.push(change.code))
  const renders: Render[] = []
  window.canvas = {
    editor,
    changes,
    renders,
    expected(op) {
      const oracle = new MermaidWysiwygEditor({ code })
      if (!oracle.dispatch(op) || oracle.code === code) throw new Error('Ineffective oracle: ' + JSON.stringify(op))
      return oracle.code
    },
  }
  view.on('render', (result) => {
    const svg = container.querySelector('.mw-svg-host > svg')
    renders.push(result.ok && svg ? { code: sources.get(svg.id), ...result } : result)
  })
}

declare global {
  interface Window {
    mount: typeof mount
    canvas: {
      editor: MermaidWysiwygEditor
      expected(op: EditorOp): string
      changes: string[]
      renders: Render[]
    }
  }
}

window.mount = mount
