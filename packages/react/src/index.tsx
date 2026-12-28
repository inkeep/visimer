import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { MermaidWysiwygEditor } from '@visimer/core'
import { MermaidCanvasView, type MermaidLike, type RendererAdapter, type Tool, type ViewHooks } from '@visimer/dom'

export { MermaidWysiwygEditor } from '@visimer/core'
export { MermaidCanvasView } from '@visimer/dom'

const ECHO_WINDOW_MS = 2000
const ECHO_LIMIT = 1000

const useCommitEffect = typeof document === 'undefined' ? useEffect : useLayoutEffect

interface OpenCanvas {
  view: MermaidCanvasView
  ready(): void
  close(): void
}

function useCanvas(open: () => OpenCanvas | undefined, deps: readonly unknown[]) {
  const opened = useRef<OpenCanvas | undefined>(undefined)
  const tool = useRef<Tool | undefined>(undefined)
  const mounted = useRef(false)
  const [, runEffects] = useState({})

  useCommitEffect(() => {
    const canvas = open()
    if (!canvas) return
    if (tool.current) canvas.view.setTool(tool.current)
    canvas.view.on('toolChange', next => {
      tool.current = next
    })
    opened.current = canvas
    if (mounted.current) runEffects({})
    return () => {
      opened.current = undefined
      canvas.close()
    }
  }, deps)

  useEffect(() => {
    opened.current?.ready()
    opened.current = undefined
  })

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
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

interface MermaidWysiwygSettings {
  /** mermaid source (controlled when `onCodeChange` is provided) */
  code: string
  onCodeChange?: (code: string) => void
  accentColor?: string
  readOnly?: boolean
  /** fit-to-canvas + drag-pan + pinch/ctrl-wheel zoom with corner controls */
  panZoom?: boolean
  tool?: Tool
  hooks?: ViewHooks
  onSelectionChange?: (entityIds: string[]) => void
  /** access the underlying editor and canvas view */
  onReady?: (editor: MermaidWysiwygEditor, view: MermaidCanvasView) => void
  className?: string
  style?: CSSProperties
}

export interface MermaidWysiwygProps extends MermaidWysiwygSettings {
  /** your mermaid instance (`import mermaid from 'mermaid'`) */
  mermaid: MermaidLike
  /** passed to `mermaid.initialize` (theme, curves, securityLevel, …) */
  mermaidConfig?: Record<string, unknown>
  renderer?: never
}

export interface MermaidWysiwygRendererProps extends MermaidWysiwygSettings {
  renderer: RendererAdapter
  mermaid?: never
  mermaidConfig?: never
}

/**
 * Drop-in visual Mermaid editor: full WYSIWYG canvas bound to a `code` prop.
 *
 * ```tsx
 * const [code, setCode] = useState('flowchart TD\n  A --> B')
 * <MermaidWysiwyg code={code} onCodeChange={setCode} mermaid={mermaid} />
 * ```
 */
export function MermaidWysiwyg(props: MermaidWysiwygProps | MermaidWysiwygRendererProps) {
  const { code, onCodeChange, mermaid, renderer, mermaidConfig, accentColor, readOnly, panZoom, tool, hooks, onSelectionChange, onReady, className, style } = props
  const hostRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<MermaidWysiwygEditor | null>(null)
  const viewRef = useRef<MermaidCanvasView | null>(null)
  const onCodeChangeRef = useRef(onCodeChange)
  const onSelectionChangeRef = useRef(onSelectionChange)
  const shown = useRef(code)
  const sent = useRef({ codes: [] as string[], at: 0 })

  useEffect(() => () => {
    editorRef.current = null
  }, [])

  useEffect(() => {
    onCodeChangeRef.current = onCodeChange
    onSelectionChangeRef.current = onSelectionChange
  })

  useEffect(() => {
    const editor = editorRef.current
    if (!editor) return
    shown.current = code
    const { codes } = sent.current
    const echo = codes.indexOf(code)
    if (echo >= 0) codes.splice(echo, 1)
    if (code === editor.code) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const apply = () => {
      const wait = echo < 0 ? 0 : sent.current.at + ECHO_WINDOW_MS - performance.now()
      if (wait > 0) timer = setTimeout(apply, wait)
      else if (code !== editor.code) editor.setCode(code, 'external')
    }
    apply()
    return () => clearTimeout(timer)
  }, [code])

  useEffect(() => {
    if (tool) viewRef.current?.setTool(tool)
  }, [tool])

  useEffect(() => {
    viewRef.current?.setReadOnly(readOnly ?? false)
  }, [readOnly])

  useEffect(() => {
    if (accentColor) viewRef.current?.setAccentColor(accentColor)
  }, [accentColor])

  useEffect(() => {
    if (mermaidConfig) viewRef.current?.setMermaidConfig(mermaidConfig)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(mermaidConfig)])

  useEffect(() => {
    viewRef.current?.setHooks(hooks ?? {})
  }, [hooks])

  useCanvas(() => {
    if (!hostRef.current) return
    const replaced = code !== shown.current && !sent.current.codes.includes(code)
    if (replaced) {
      editorRef.current = null
      sent.current = { codes: [], at: 0 }
    }
    const editor = editorRef.current ??= new MermaidWysiwygEditor({ code })
    const view = new MermaidCanvasView({
      editor,
      container: hostRef.current,
      ...(renderer ? { renderer, mermaid, mermaidConfig } : { mermaid, mermaidConfig }),
      accentColor,
      readOnly,
      panZoom,
      hooks,
    })
    viewRef.current = view
    const offChange = editor.on('change', ({ code: next, origin }) => {
      if (origin === 'external') return
      const { codes } = sent.current
      codes.push(next)
      if (codes.length > ECHO_LIMIT) codes.shift()
      sent.current.at = performance.now()
      onCodeChangeRef.current?.(next)
    })
    const offSelection = editor.on('selectionChange', ({ entityIds }) => {
      onSelectionChangeRef.current?.(entityIds)
    })
    return {
      view,
      ready: () => onReady?.(editor, view),
      close: () => {
        view.destroy()
        offChange()
        offSelection()
        viewRef.current = null
      },
    }
  }, [mermaid, renderer])

  return <div ref={hostRef} className={className} style={{ minHeight: 240, ...style }} />
}

interface MermaidCanvasSettings {
  /** an editor you own (e.g. from `useMermaidEditor`) */
  editor: MermaidWysiwygEditor
  accentColor?: string
  readOnly?: boolean
  /** fit-to-canvas + drag-pan + pinch/ctrl-wheel zoom with corner controls */
  panZoom?: boolean
  hooks?: ViewHooks
  onReady?: (view: MermaidCanvasView) => void
  className?: string
  style?: CSSProperties
}

export interface MermaidCanvasProps extends MermaidCanvasSettings {
  mermaid: MermaidLike
  mermaidConfig?: Record<string, unknown>
  renderer?: never
}

export interface MermaidCanvasRendererProps extends MermaidCanvasSettings {
  renderer: RendererAdapter
  mermaid?: never
  mermaidConfig?: never
}

/** Canvas-only binding for an editor instance you manage yourself. */
export function MermaidCanvas(props: MermaidCanvasProps | MermaidCanvasRendererProps) {
  const { editor, mermaid, renderer, mermaidConfig, accentColor, readOnly, panZoom, hooks, onReady, className, style } = props
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<MermaidCanvasView | null>(null)

  useEffect(() => {
    viewRef.current?.setHooks(hooks ?? {})
  }, [hooks])

  useEffect(() => {
    viewRef.current?.setReadOnly(readOnly ?? false)
  }, [readOnly])

  useEffect(() => {
    if (accentColor) viewRef.current?.setAccentColor(accentColor)
  }, [accentColor])

  useEffect(() => {
    if (mermaidConfig) viewRef.current?.setMermaidConfig(mermaidConfig)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(mermaidConfig)])

  useCanvas(() => {
    if (!hostRef.current) return
    const view = new MermaidCanvasView({
      editor,
      container: hostRef.current,
      ...(renderer ? { renderer, mermaid, mermaidConfig } : { mermaid, mermaidConfig }),
      accentColor,
      readOnly,
      panZoom,
      hooks,
    })
    viewRef.current = view
    return {
      view,
      ready: () => onReady?.(view),
      close: () => {
        view.destroy()
        viewRef.current = null
      },
    }
  }, [editor, mermaid, renderer])

  return <div ref={hostRef} className={className} style={{ minHeight: 240, ...style }} />
}
