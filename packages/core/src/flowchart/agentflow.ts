import type { EditorOp, ParseResult } from '../editor'
import { compileFlowchartOp } from './ops'
import { distinctAgentflowGroup, safeAgentflowContext } from './agentflow-safety'
import { namesIn, unreadStatements } from './unread'

export type AgentflowOp = { type: 'agentflow.addTask'; flow: string }

export function compileAgentflowOp(result: ParseResult, op: EditorOp) {
  const { code, lines, flowchart: graph } = result
  if (!graph) return null
  const context = { code, lines, graph }
  if (!safeAgentflowContext(context)) return null
  if (op.type === 'agentflow.addTask') {
    if (/\bview\b|[\\&*]/.test(code)) return null
    const group = graph.subgraphs.find(item => item.id === op.flow)
    if (!group || !distinctAgentflowGroup(context, group.id)) return null
    const end = lines[group.endLine]
    if (!end || !/^\s*end\s*$/.test(end.text)) return null
    const child = lines.slice(group.openLine + 1, group.endLine).find(line => line.kind === 'statement')
    const indent = child && child.indent.length > end.indent.length ? child.indent : end.indent + '  '
    const newline = end.text.endsWith('\r') || (end.end === code.length && code.slice(end.start - 2, end.start) === '\r\n') ? '\r\n' : '\n'
    const names = new Set([...graph.nodeById.keys(), ...graph.subgraphs.map(group => group.id), ...graph.edges.flatMap(edge => edge.id ?? []), ...graph.unparsedMetadata, ...unreadStatements(lines, graph).flatMap(namesIn)])
    let n = 1
    while (names.has(`step${n}`) || new RegExp(`\\bstep${n}\\b`).test(code)) n++
    const id = `step${n}`
    return { edits: [{ start: end.start, end: end.start, text: `${indent}${id}[New task]@{ shape: task }${newline}` }], created: [`node:${id}`] }
  }
  if (op.type === 'renameNode' || op.type === 'renameSubgraph' || op.type === 'setEdgeLabel') return compileFlowchartOp(context, op)
  return null
}
