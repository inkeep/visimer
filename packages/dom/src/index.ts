import type { EditorOptions } from '@visimer/core'
import { CanvasEditor } from './diagram'
import { loadDiagram } from './load'
import { CanvasView, type ViewOptions, type RendererViewOptions } from './view'

export * from './api'
export { correlateFlowchart, correlateSequence } from './correlate'

export function createEditor(options: EditorOptions = {}) {
  return new CanvasEditor(options, [], loadDiagram)
}

export class MermaidCanvasView extends CanvasView {
  constructor(options: ViewOptions | RendererViewOptions) {
    super(options, loadDiagram)
  }
}
