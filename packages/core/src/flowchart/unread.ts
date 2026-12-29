import type { LineInfo } from '../types'
import type { FlowGraph } from './graph'
import { ACCESSIBLE_TEXT, parseFlowStatement, type FlowStmt } from './parse'

export interface UnreadStatement {
  start: number
  end: number
  text: string
  statement: FlowStmt
}

const NUMBERED_STYLE = /(?:^|;)\s*linkStyle\s+\d/
const CONNECTION = /--|==|-\.|\.-|~~~/
const NAME = /[\p{L}\p{N}_]+(?:-[\p{L}\p{N}_]+)*/gu

const blank = (part: string) => '_'.repeat(part.length)
const outside = (text: string) => text.replace(/"[^"]*"/g, blank).replace(/\[[^\]]*\]|\([^)]*\)|\{[^}]*\}|\|[^|]*\|/g, blank)

function statementsFrom(line: LineInfo, text: string, skip: number): UnreadStatement[] {
  const outline = outside(text)
  const read = (from: number, to: number) => {
    const own = { text: text.slice(from, to), start: line.start + from, end: line.start + to }
    return { ...own, statement: parseFlowStatement({ ...line, ...own, kind: 'statement' }) }
  }
  const stopAfter = (from: number) => {
    const stop = outline.indexOf(';', from)
    return stop === -1 ? text.length : stop
  }
  const next = (from: number): UnreadStatement => {
    let to = stopAfter(from)
    const first = read(from, to)
    if (ACCESSIBLE_TEXT.test(first.text)) {
      return { ...read(from, text.length), statement: { kind: 'metadata', lineIndex: line.index, ids: [], idsSpan: null } }
    }
    if (first.statement.kind !== 'unknown') return first
    while (to < text.length) {
      to = stopAfter(to + 1)
      const longer = read(from, to)
      if (longer.statement.kind === 'chain') return longer
    }
    return read(from, to)
  }
  const found: UnreadStatement[] = []
  let at = skip ? stopAfter(0) + 1 : 0
  while (at < text.length) {
    if (!text.slice(at, stopAfter(at)).trim()) {
      at = stopAfter(at) + 1
      continue
    }
    const statement = next(at)
    found.push(statement)
    at = statement.end - line.start + 1
  }
  return found
}

export function unreadStatements(lines: LineInfo[], graph: FlowGraph): UnreadStatement[] {
  const found = statementsFrom(lines[graph.headerLine], lines[graph.headerLine].text, 1)
  for (const [index, { kind, endLine = index }] of graph.statements) {
    if (kind === 'chain' || kind === 'metadata') continue
    const text = lines.slice(index, endLine + 1)
      .map(line => line.kind === 'statement' ? line.text : ' '.repeat(line.text.length)).join('\n')
    found.push(...statementsFrom(lines[index], text, kind === 'unknown' ? 0 : 1))
  }
  return found
}

export function namesIn({ text, statement }: UnreadStatement): string[] {
  if (statement.kind === 'chain') {
    return [...statement.groups.flat().map(ref => ref.id), ...statement.edges.flatMap(edge => edge.id ?? [])]
  }
  if (statement.kind === 'subgraphOpen') return [statement.id]
  if (statement.kind === 'direction') return []
  if (statement.kind !== 'unknown') return statement.ids
  return [...text.matchAll(NAME)].flatMap(([name]) => /^[xo]./.test(name) ? [name, name.slice(1)] : [name])
}

export function linkNumbers(lines: LineInfo[], graph: FlowGraph) {
  const unread = unreadStatements(lines, graph)
  const numbered = (text: string) => NUMBERED_STYLE.test(text)
  const hiddenStyles = unread.map(({ text }) => text).filter(numbered)
  const connections = unread.filter(({ text, statement }) =>
    statement.kind === 'chain' ? statement.edges.length > 0 : statement.kind === 'unknown' && CONNECTION.test(outside(text)))
  const firstHidden = Math.min(...connections.map(({ statement }) => statement.lineIndex))
  return {
    knownAt: (lineIndex: number) => !hiddenStyles.length && lineIndex < firstHidden,
    styles: [...hiddenStyles, ...[...graph.statements.keys()].map(index => lines[index].text).filter(numbered)],
  }
}
