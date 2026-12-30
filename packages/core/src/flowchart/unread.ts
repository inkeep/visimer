import type { LineInfo } from '../types'
import type { FlowGraph } from './graph'
import { outside, statementsFrom, type UnreadStatement } from './parse'

const NUMBERED_STYLE = /(?:^|;)\s*linkStyle\s+\d/
const CONNECTION = /--|==|-\.|\.-|~~~/
const NAME = /[\p{L}\p{N}_]+(?:-[\p{L}\p{N}_]+)*/gu

export function unreadStatements(lines: LineInfo[], graph: FlowGraph): UnreadStatement[] {
  const combined = (from: number, through: number) => lines.slice(from, through + 1)
    .map(line => line.kind === 'statement' || line.kind === 'header' ? line.text : ' '.repeat(line.text.length)).join('\n')
  const header = graph.headerLine
  const found = statementsFrom(lines[header], combined(header, graph.headerEndLine ?? header), true)
  for (const [index, { kind, endLine = index }] of graph.statements) {
    if (kind === 'chain' || kind === 'metadata' || kind === 'direction') continue
    found.push(...statementsFrom(lines[index], combined(index, endLine), kind !== 'unknown'))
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
