import { createEditor, MermaidCanvasView, type CanvasEditor } from '@visimer/dom'
import {
  useOwnedCanvas,
  useWysiwyg,
  type MermaidCanvasProps,
  type MermaidCanvasRendererProps,
  type MermaidWysiwygProps as WysiwygProps,
  type MermaidWysiwygRendererProps as WysiwygRendererProps,
} from './components'

export { MermaidCanvasView, type MermaidCanvasProps, type MermaidCanvasRendererProps }
export type MermaidWysiwygProps = WysiwygProps<CanvasEditor>
export type MermaidWysiwygRendererProps = WysiwygRendererProps<CanvasEditor>

export function MermaidCanvas(props: MermaidCanvasProps | MermaidCanvasRendererProps) {
  return useOwnedCanvas(props, MermaidCanvasView)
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
  return useWysiwyg(props, code => createEditor({ code }), MermaidCanvasView)
}
