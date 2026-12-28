import type { LineInfo, Span } from '../types'
import type { ErGraph } from './graph'

export interface ErNameSite {
  id: string
  lineIndex: number
  inner: Span
  quoted: boolean
  classes: string[]
}

const RESERVED = /^(?:one|many|to|style|class|classDef|end|subgraph|direction|erDiagram|accTitle|accDescr)\b/i

export function plainEntityName(name: string) {
  return /^[A-Za-z_][\w-]*$/.test(name) && !RESERVED.test(name)
}

export function entityNames(graph: ErGraph, lines: LineInfo[]): ErNameSite[] {
  const site = (id: string, lineIndex: number, inner: Span): ErNameSite => {
    const line = lines[lineIndex]
    const quoted = line.text[inner.start - line.start - 1] === '"'
    const after = line.text.slice(inner.end - line.start + (quoted ? 1 : 0))
    const classes = /^(?:\[[^\]]*\])?:::([\w-]+(?:\s*,\s*[\w-]+)*)/.exec(after)?.[1].split(',').map((name) => name.trim()) ?? []
    return { id, lineIndex, inner, quoted, classes }
  }
  return [...graph.statements.values()].flatMap((stmt) => {
    if (stmt.kind === 'entityDecl') return [site(stmt.id, stmt.lineIndex, stmt.idSpan)]
    if (stmt.kind !== 'relation') return []
    return [site(stmt.source, stmt.lineIndex, stmt.sourceSpan), site(stmt.target, stmt.lineIndex, stmt.targetSpan)]
  })
}

export function writtenEntity(sites: ErNameSite[], id: string) {
  const plain = /^(?:[\p{L}_][\p{L}\p{N}_-]*|\d+(?:\.\d+)?)$/u.test(id) && !RESERVED.test(id)
  return !plain || sites.some((site) => site.id === id && site.quoted) ? `"${id}"` : id
}
