import type { FlowOpContext, FlowchartOp } from './ops'
import { outside } from './parse'
import { unreadStatements } from './unread'
import type { FlowGraph } from './graph'
import type { LineInfo } from '../types'

export function hasUnreadAgentflowEdges(lines: LineInfo[], graph: FlowGraph) {
  return unreadStatements(lines, graph).some(({ statement, text }) => statement.kind === 'unknown' && /--|-\./.test(outside(text)))
}

export function safeAgentflowContext({ lines, graph }: FlowOpContext) {
  if (!graph.keyword.startsWith('agentflow')) return false
  if (lines.some(line => line.kind === 'statement' && /^\s*global\b/.test(line.text))) return false
  if (lines.some(line => (line.kind === 'statement' || line.kind === 'header') && /;\s*(?:flow|global|end|connector)\b/.test(outside(line.text)))) return false
  if (graph.groupSpans.length !== graph.subgraphs.length || graph.groupSpans.some(group => group.endLine < 0)) return false
  if (new Set(graph.subgraphs.map(group => group.id)).size !== graph.subgraphs.length) return false
  const ends = new Set(graph.groupSpans.map(group => group.endLine))
  return ![...graph.statements].some(([line, statement]) => statement.kind === 'end' && !ends.has(line))
}

export function distinctAgentflowGroup({ graph }: FlowOpContext, id: string) {
  return graph.nodeById.get(id)?.refs.every(({ lineIndex, ref }) => {
    const statement = graph.statements.get(lineIndex)
    return !ref.shape && ref.label === null && !ref.attrsRaw && statement?.kind === 'chain' && statement.edges.length > 0
  }) ?? true
}

export function safeAgentflowFlowOp(ctx: FlowOpContext, op: FlowchartOp) {
  if (!safeAgentflowContext(ctx)) return false
  const { graph } = ctx
  if (op.type === 'renameNode') {
    const node = graph.nodeById.get(op.id)
    const connector = node?.refs.filter(ref => /^\s*connector\s/.test(ctx.lines[ref.lineIndex].text)) ?? []
    if (connector.length && (node?.attrLabel || connector.length !== 1 || connector[0].ref !== node?.labelRef)) return false
    return !!node?.labelRef?.labelSpan && node.refs.filter(ref => ref.ref.labelSpan).length === 1 && !graph.subgraphs.some(group => group.id === op.id)
  }
  if (op.type === 'renameSubgraph') {
    const group = graph.subgraphs.find(item => item.id === op.id)
    return !!group?.titleSpan && distinctAgentflowGroup(ctx, op.id)
  }
  if (op.type === 'setEdgeLabel') {
    if (hasUnreadAgentflowEdges(ctx.lines, graph)) return false
    const edge = graph.edges.find(item => item.entityId === op.edgeId)
    const span = edge?.seg.labelSpan
    return !!edge && edge.label !== null && !!span && !/^[ox]-{2,}>/.test(ctx.code.slice(span.end, edge.seg.span.end))
  }
  return false
}
