import type { EditorOptions } from '@visimer/core'
import { CanvasEditor } from './diagram'
import * as diagrams from './diagrams'
import { CanvasView, type ViewOptions, type RendererViewOptions } from './view'

export * from './api'
export { correlateFlowchart, correlateSequence } from './correlate'

const all = Object.values(diagrams)

export function createEditor(options: EditorOptions = {}) {
  return new CanvasEditor(options, all)
}

export class MermaidCanvasView extends CanvasView {
  constructor(options: ViewOptions | RendererViewOptions) {
    super(options, id => all.find(d => d.engine.id === id))
  }
}
