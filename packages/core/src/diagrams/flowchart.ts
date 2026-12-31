import { labelDisplayText } from '../flowchart/label'
import type { Diagram } from '../editor'
import { buildFlowGraph, entitySpans, entityAtOffset } from '../flowchart/graph'
import { compileFlowchartOp, type FlowchartOp } from '../flowchart/ops'

export { edgeAnimationFor } from '../flowchart/graph'

export const flowchart: Diagram = {
  id: 'flowchart',
  project(result) { result.flowchart = buildFlowGraph(result.lines, result.headerIndex) },
  compile({ code, lines, flowchart: graph }, op) {
    if (!graph || op.type.includes('.')) return null
    return compileFlowchartOp({ code, lines, graph }, op as FlowchartOp)
  },
  matchesLabel(op, result, compiled) {
    const { flowchart } = result
    const created = compiled.created?.[0]
    switch (op.type) {
      case 'addNode':
        return op.label === undefined || labelDisplayText(flowchart?.nodes.find(n => n.entityId === created)?.label ?? '') === op.label
      case 'connect':
        return op.label === undefined || labelDisplayText(flowchart?.edges.find(e => e.entityId === created)?.label ?? '') === op.label
      case 'renameNode': {
        const node = flowchart?.nodeById.get(op.id)
        return !!node && labelDisplayText(node.label) === labelDisplayText(op.label)
      }
      case 'setEdgeLabel': {
        const edge = flowchart?.edges.find(e => e.entityId === op.edgeId)
        return !!edge && labelDisplayText(edge.label ?? '') === labelDisplayText(op.label)
      }
      case 'renameSubgraph': {
        const subgraph = flowchart?.subgraphs.find(s => s.id === op.id)
        const span = subgraph?.titleSpan
        return subgraph?.title === op.title || (!!span && result.code.slice(span.start, span.end) === op.title.replaceAll('"', '#quot;'))
      }
      default:
        return true
    }
  },
  spans({ flowchart: graph, lines }, id) { return graph ? entitySpans(graph, lines, id) : [] },
  at({ flowchart: graph }, offset) { return graph ? entityAtOffset(graph, offset) : null },
}
