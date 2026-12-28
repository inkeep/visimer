import { createElement, Fragment, useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import type { MermaidWysiwygEditor } from '@visimer/core'
import type { MermaidCanvasView, MermaidLike, RendererAdapter } from '@visimer/dom'
import { MermaidWysiwyg, type MermaidWysiwygProps, type MermaidWysiwygRendererProps } from '../../../packages/react/src'

export interface ReactHost {
  changes: string[]
  saved: string[]
  state(): string
  latest(): string
  editor(): MermaidWysiwygEditor
  view(): MermaidCanvasView
  mounted(): boolean
  unmount(): void
  setCode(code: string): void
  echo(): void
}

export function mountReact(element: HTMLElement, rendering: { mermaid: MermaidLike } | { renderer: RendererAdapter }, code: string, lagging = false) {
  const host = document.createElement('div')
  element.append(host)
  let current = code
  let latest = code
  let shown = true
  let ready: [MermaidWysiwygEditor, MermaidCanvasView] | undefined
  let show = (_: boolean) => {}
  let setCode = (_: string) => {}
  const changes: string[] = []
  const saved: string[] = []
  const echoes: string[] = []
  function App() {
    const [visible, setVisible] = useState(true)
    const [value, setValue] = useState(code)
    show = setVisible
    setCode = setValue
    current = value
    shown = visible
    const settings = {
      code: value,
      onCodeChange: (next: string) => {
        changes.push(next)
        latest = next
        if (lagging) echoes.push(next)
        else setValue(next)
      },
      onReady: (editor: MermaidWysiwygEditor, view: MermaidCanvasView) => { ready = [editor, view] },
      style: { width: 900, height: 600 },
    }
    const props: MermaidWysiwygProps | MermaidWysiwygRendererProps = 'renderer' in rendering
      ? { ...settings, renderer: rendering.renderer }
      : { ...settings, mermaid: rendering.mermaid }
    return createElement(Fragment, null,
      visible ? createElement(MermaidWysiwyg, props) : null,
      createElement('button', { id: 'done', onClick: () => setVisible(false) }, 'Done'),
      createElement('button', { id: 'save', onClick: () => saved.push(latest) }, 'Save'))
  }
  createRoot(host).render(createElement(App))
  const mounted = () => {
    if (!ready) throw Error('React canvas is not ready')
    return ready
  }
  const result: ReactHost = {
    changes,
    saved,
    state: () => current,
    latest: () => latest,
    editor: () => mounted()[0],
    view: () => mounted()[1],
    mounted: () => shown && !!ready,
    unmount: () => flushSync(() => show(false)),
    setCode: next => {
      latest = next
      flushSync(() => setCode(next))
    },
    echo: () => {
      const next = echoes.shift()
      if (next === undefined) throw Error('No change to echo')
      flushSync(() => setCode(next))
    },
  }
  return result
}
