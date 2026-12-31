import { useEffect, useRef } from 'react'
import mermaid from './mermaid'
import type { MermaidCanvasView } from '@visimer/dom'

function onIdle(run: () => void): () => void {
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(run)
    return () => window.cancelIdleCallback(id)
  }
  const id = window.setTimeout(run, 150)
  return () => window.clearTimeout(id)
}

export function usePresetCanvas(presets: Readonly<Record<string, string>>) {
  const view = useRef<MermaidCanvasView | null>(null)
  const cancelIdle = useRef<() => void>()
  useEffect(() => () => cancelIdle.current?.(), [])

  return {
    mermaid,
    onReady(canvas: MermaidCanvasView) {
      view.current = canvas
      const off = canvas.on('render', ({ ok }) => {
        if (!ok) return
        off()
        cancelIdle.current = onIdle(() => {
          const types = Object.values(presets).map(code => mermaid.detectType(code))
          void mermaid.preload({ types }).catch(error => console.warn('Could not preload sample diagrams', error))
        })
      })
    },
    renderPreset() {
      void view.current?.render()
    },
  }
}
