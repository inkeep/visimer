import type { EditorOptions } from '@visimer/core'
import { CanvasEditor, type CanvasDiagram } from './diagram'
import { CanvasView, type ViewOptions as BaseOptions, type RendererViewOptions as BaseRendererOptions } from './view'

export * from './api'
export * from './diagrams'

export interface ViewOptions extends BaseOptions {
  editor: CanvasEditor
}

export interface RendererViewOptions extends BaseRendererOptions {
  editor: CanvasEditor
}

export function createEditor(options: EditorOptions & { diagrams: readonly CanvasDiagram[] }) {
  return new CanvasEditor(options, options.diagrams)
}

export class MermaidCanvasView extends CanvasView {
  constructor(options: ViewOptions | RendererViewOptions) {
    super(options)
  }
}
