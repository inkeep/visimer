import { DiagramEditor } from '@visimer/core/base'
import type { Diagram, EditorOptions, EditorOp, EdgeLine, EdgeArrow, ParseResult } from '@visimer/core'
import type { Correlation, correlateSequence } from './correlate'
import type { PopoverAction } from './popover'
import type { RendererAdapter } from './renderer'

export interface ActionContext {
  readonly editor: DiagramEditor
  readonly defaultEdge: { line?: EdgeLine; arrowEnd?: EdgeArrow }
  readonly svg: SVGSVGElement | null
  readonly renderer: RendererAdapter
  readonly mermaidConfig: Record<string, unknown>
  selectedElement(id: string): Element | null
  dispatch(op: EditorOp, reason?: string, applied?: () => void): void
  addAndEdit(op: EditorOp): void
  openPrompt(open: (host: HTMLElement, close: () => void) => () => void): void
  discardPrompt(name: string): void
  isReadOnly(): boolean
  isChanging(id: string): boolean
  isSecondary(id: string): boolean
  addAndType(make: (id: string) => EditorOp): void
  addPacketField(itemId: string, width: number): void
  addRadarSeries(itemId: string): void
  addItem(place: 'childOf' | 'after'): void
  canRename(): boolean
  editLabel(): void
  editLine(): void
  editValue(current: string, edit: ((value: string) => EditorOp[] | null) | { entityId: string; operation: (value: string) => EditorOp; row?: { line: number; read(result: ParseResult, line: number): string | null }; structural?: boolean }, accessibleName?: string): void
}

export type DiagramActions = (view: ActionContext, id: string, rename: PopoverAction, del: PopoverAction) => PopoverAction[]

export interface CanvasDiagram {
  readonly actions: DiagramActions
  readonly engine: Diagram
  readonly correlate?: (svg: SVGSVGElement, parsed: ParseResult, renderer: RendererAdapter) => Correlation<Element> | null
  readonly events?: typeof correlateSequence
}

export type LoadDiagram = (id: string) => Promise<CanvasDiagram> | undefined

export class CanvasEditor extends DiagramEditor {
  private readonly drawings: Map<string, CanvasDiagram>

  constructor(options: EditorOptions, diagrams: readonly CanvasDiagram[], load?: LoadDiagram) {
    const drawings = new Map(diagrams.map(diagram => [diagram.engine.id, diagram]))
    super(options, diagrams.map(diagram => diagram.engine), id => load?.(id)?.then(diagram => {
      drawings.set(id, diagram)
      return diagram.engine
    }))
    this.drawings = drawings
  }

  get drawing() {
    return this.diagram && this.drawings.get(this.diagram.id)
  }
}
