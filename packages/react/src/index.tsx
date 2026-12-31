import { useState, useSyncExternalStore } from 'react'
import { MermaidWysiwygEditor } from '@visimer/core'
import { MermaidCanvasView } from '@visimer/dom/all'
import { useOwnedCanvas, useWysiwyg, type MermaidCanvasProps, type MermaidCanvasRendererProps, type MermaidWysiwygProps, type MermaidWysiwygRendererProps } from './components'

export type { MermaidCanvasProps, MermaidCanvasRendererProps, MermaidWysiwygProps, MermaidWysiwygRendererProps }
export { MermaidWysiwygEditor, MermaidCanvasView }

export function MermaidCanvas(props: MermaidCanvasProps | MermaidCanvasRendererProps) {
  return useOwnedCanvas(props, MermaidCanvasView)
}

export function MermaidWysiwyg(props: MermaidWysiwygProps | MermaidWysiwygRendererProps) {
  return useWysiwyg(props, code => new MermaidWysiwygEditor({ code }), MermaidCanvasView)
}

/**
 * Own an editor instance in React. Re-renders on document and selection
 * changes; dispatch ops or bind the code string to your own state.
 */
export function useMermaidEditor(initialCode: string) {
  const [editor] = useState(() => new MermaidWysiwygEditor({ code: initialCode }))
  const code = useSyncExternalStore(
    (cb) => editor.on('change', cb),
    () => editor.code,
  )
  const selection = useSyncExternalStore(
    (cb) => editor.on('selectionChange', cb),
    () => editor.selection,
  )
  return { editor, code, selection }
}
