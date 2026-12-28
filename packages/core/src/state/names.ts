import type { LineInfo, Span } from '../types'
import type { StateGraph } from './graph'
import { CLASS } from './parse'

export interface StateNameSite {
  id: string
  lineIndex: number
  span: Span
  cssClass: string
}

const SUFFIX = new RegExp('^' + CLASS)
const KEYWORD = /^(?:state|note|class|classDef|style|stateDiagram)$/i

export const opensStatement = (id: string) => !KEYWORD.test(id)

export function stateNameAt(line: LineInfo, id: string, name: Span): StateNameSite {
  const suffix = SUFFIX.exec(line.text.slice(name.end - line.start))
  return { id, lineIndex: line.index, span: { start: name.start, end: name.end + (suffix?.[0].length ?? 0) }, cssClass: suffix?.[1] ?? '' }
}

export function stateNames(graph: StateGraph, lines: LineInfo[]): StateNameSite[] {
  return [...graph.statements.values()].flatMap((stmt) => {
    const line = lines[stmt.lineIndex]
    if (stmt.kind === 'decl') return [stateNameAt(line, stmt.id, stmt.idSpan)]
    if (stmt.kind !== 'transition') return []
    return [stateNameAt(line, stmt.source, stmt.sourceSpan), stateNameAt(line, stmt.target, stmt.targetSpan)]
  })
}
