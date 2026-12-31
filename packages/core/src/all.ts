import { DiagramEditor, parseWith, type EditorOptions } from './editor'
import * as diagrams from './diagrams'

const all = Object.values(diagrams)

export class MermaidWysiwygEditor extends DiagramEditor {
  constructor(options: EditorOptions = {}) {
    super(options, all)
  }
}

export function parse(code: string) {
  return parseWith(code, new Map(all.map(diagram => [diagram.id, diagram])))
}
