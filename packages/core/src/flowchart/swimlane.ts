import type { CompiledOp, FlowOpContext } from './ops'
import type { FlowGraph } from './graph'
import type { LineInfo } from '../types'
import { namesIn, unreadStatements } from './unread'

export type SwimlaneOp = { type: 'swimlane.addStep'; lane: string } | { type: 'swimlane.addLane'; after: string }

function implicitGroup(group: FlowGraph['subgraphs'][number], lines: LineInfo[]) {
  const heading = group.id.replace(/^"(.*)"$/, '$1')
  return !group.titleSpan && (/\s/.test(heading) || /[ \t]+$/.test(lines[group.openLine].text.replace(/\r$/, '')))
}

export function hasAmbiguousSwimlaneGroups(graph: FlowGraph, lines: LineInfo[]) {
  const implicit = graph.subgraphs.some(group => implicitGroup(group, lines))
  const generated = graph.subgraphs.some(group => {
    const match = /^subGraph(\d+)$/.exec(group.id.replace(/^"(.*)"$/, '$1'))
    return !!match && String(Number(match[1])) === match[1] && Number(match[1]) < Math.max(graph.subgraphs.length, graph.groupSpans.length)
  })
  return implicit && generated
}

export function safeSwimlaneTarget(ctx: FlowOpContext, id: string): boolean {
  const { graph } = ctx
  if (graph.groupSpans.length !== graph.subgraphs.length || graph.groupSpans.some(group => group.endLine < 0)) return false
  const groups = graph.subgraphs.filter(group => group.id === id)
  if (groups.length) {
    const group = groups[0]
    if (ctx.lines[group.openLine].text.includes(';')) return false
    if (!group.titleSpan && /[ \t]+$/.test(ctx.lines[group.openLine].text.replace(/\r$/, ''))) return false
    const node = graph.nodeById.get(id)
    return groups.length === 1 && (!node || node.refs.every(({ lineIndex, ref }) => {
      const statement = graph.statements.get(lineIndex)
      return !ref.shape && ref.label === null && !ref.attrsRaw && statement?.kind === 'chain' && statement.edges.length > 0
    }))
  }
  const node = graph.nodeById.get(id)
  if (!node) return false
  if (graph.subgraphs.some(group => group.id.startsWith('"') && group.id.replace(/^"(.*)"$/, '$1') === id)) return false
  if (node.refs.some(ref => graph.groupSpans.some(group => ref.lineIndex === group.openLine || ref.lineIndex === group.endLine))) return false
  const lanes = graph.subgraphs.filter(group => group.parent === null)
  const owners = new Set(node.refs.flatMap(ref => lanes.filter(lane => lane.openLine < ref.lineIndex && ref.lineIndex < lane.endLine).map(lane => lane.id)))
  return owners.size <= 1
}

export function compileSwimlaneOp(ctx: FlowOpContext, op: SwimlaneOp): CompiledOp | null {
  const { graph, lines, code } = ctx
  if (graph.keyword !== 'swimlane' && graph.keyword !== 'swimlane-beta') return null
  if (op.type !== 'swimlane.addStep' && op.type !== 'swimlane.addLane') return null
  const anchor = op.type === 'swimlane.addStep' ? op.lane : op.after
  const lanes = graph.subgraphs.filter(group => group.id === anchor && group.parent === null)
  if (lanes.length !== 1) return null
  const unread = unreadStatements(lines, graph)
  if (unread.some(({ statement }) => statement.kind === 'unknown' || statement.kind === 'subgraphOpen' || statement.kind === 'end')) return null
  const lane = lanes[0]
  if (!safeSwimlaneTarget(ctx, lane.id)) return null
  if (hasAmbiguousSwimlaneGroups(graph, lines)) return null
  if (op.type === 'swimlane.addLane' && graph.subgraphs.some(group => implicitGroup(group, lines))) return null
  const end = lines[lane.endLine]
  if (!end || !/^\s*end\s*;?\s*$/.test(end.text)) return null
  const newline = end.text.endsWith('\r') || (end.end === code.length && code.slice(end.start - 2, end.start) === '\r\n') ? '\r\n' : '\n'
  const names = new Set([...graph.nodeById.keys(), ...graph.unparsedMetadata, ...graph.subgraphs.map(group => group.id), ...graph.edges.flatMap(edge => edge.id ?? []), ...unread.flatMap(namesIn)])
  for (const statement of graph.statements.values()) if ('ids' in statement && statement.kind !== 'direction') for (const id of statement.ids) names.add(id)
  const freshId = (base: string) => {
    let index = 1
    while (names.has(`${base}${index}`) || new RegExp(`\\b${base}${index}\\b`).test(code)) index++
    return `${base}${index}`
  }
  const id = freshId(op.type === 'swimlane.addStep' ? 'step' : 'lane')
  if (op.type === 'swimlane.addStep') {
    const child = lines.slice(lane.openLine + 1, lane.endLine).find(line => line.kind === 'statement')
    const indent = child?.indent.length && child.indent.length > end.indent.length ? child.indent : end.indent + '  '
    return { edits: [{ start: end.start, end: end.start, text: `${indent}${id}[New step]${newline}` }], created: [`node:${id}`] }
  }
  const at = end.end - (end.text.endsWith('\r') ? 1 : 0)
  const step = freshId('step')
  return { edits: [{ start: at, end: at, text: `${newline}${end.indent}subgraph ${id} [New lane]${newline}${end.indent}  ${step}[New step]${newline}${end.indent}end` }], created: [`subgraph:${id}`, `node:${step}`] }
}
