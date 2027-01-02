import type { Diagram } from '../editor'
import { buildLineItemsGraph, compileLineItemOp, lineItemAt, lineItemSpans, type LineItemOp } from '../lineitems/index'
import { eventOp } from '../lineitems/eventmodeling'
import { addQuadrantPoint } from '../lineitems/quadrant-insert'
import { addSankeyFlow } from '../lineitems/sankey-insert'
import { addGitGraphCommit } from '../lineitems/gitgraph-insert'

const lineItems: Omit<Diagram, 'id'> = {
  project(result, id) {
    result.lineItems = buildLineItemsGraph(result.lines, result.headerIndex, id)
    if (id === 'zenuml' && !result.lineItems?.items.length && result.typeInfo) result.typeInfo = { ...result.typeInfo, capability: 'render' }
    if (id === 'wardley' && !result.lineItems && result.typeInfo) result.typeInfo = { ...result.typeInfo, capability: 'render' }
  },
  compile({ code, lines, lineItems: graph }, op) {
    if (graph?.typeId === 'gitgraph' && op.type === 'gitgraph.addCommit') return addGitGraphCommit({ code, lines, graph }, op)
    if (graph?.typeId === 'sankey' && op.type === 'sankey.addFlow') return addSankeyFlow({ code, lines, graph }, op)
    if (graph?.typeId === 'quadrant' && op.type === 'quadrant.addPoint') return addQuadrantPoint({ code, lines, graph }, op)
    if (graph?.typeId === 'eventmodeling' && op.type === 'eventmodeling.addFrame') return eventOp({ code, lines, graph }, op)
    if (!graph || !op.type.startsWith('li.')) return null
    return compileLineItemOp({ code, lines, graph }, op as LineItemOp)
  },
  matchesLabel(op, result) {
    const { lineItems } = result
    switch (op.type) {
      case 'li.setJourneyLabel':
      case 'li.setLabel':
        return lineItems?.items.find(i => i.entityId === op.itemId)?.label === op.label
      default:
        return true
    }
  },
  spans({ lineItems: graph, lines }, id) { return graph ? lineItemSpans(graph, lines, id) : [] },
  at({ lineItems: graph, lines }, offset) { return graph ? lineItemAt(graph, lines, offset) : null },
}

export const journey: Diagram = { id: 'journey', ...lineItems }
export const quadrant: Diagram = { id: 'quadrant', ...lineItems }
export const requirement: Diagram = { id: 'requirement', ...lineItems }
export const gitgraph: Diagram = { id: 'gitgraph', ...lineItems }
export const c4: Diagram = { id: 'c4', ...lineItems }
export const c4beta: Diagram = { id: 'c4beta', ...lineItems }
export const zenuml: Diagram = { id: 'zenuml', ...lineItems }
export const mindmap: Diagram = { id: 'mindmap', ...lineItems }
export const timeline: Diagram = { id: 'timeline', ...lineItems }
export const sankey: Diagram = { id: 'sankey', ...lineItems }
export const xychart: Diagram = { id: 'xychart', ...lineItems }
export const block: Diagram = { id: 'block', ...lineItems }
export const packet: Diagram = { id: 'packet', ...lineItems }
export const kanban: Diagram = { id: 'kanban', ...lineItems }
export const architecture: Diagram = { id: 'architecture', ...lineItems }
export const radar: Diagram = { id: 'radar', ...lineItems }
export const treemap: Diagram = { id: 'treemap', ...lineItems }
export const treeview: Diagram = { id: 'treeview', ...lineItems }
export const ishikawa: Diagram = { id: 'ishikawa', ...lineItems }
export const venn: Diagram = { id: 'venn', ...lineItems }
export const cynefin: Diagram = { id: 'cynefin', ...lineItems }
export const wardley: Diagram = { id: 'wardley', ...lineItems }
export const usecase: Diagram = { id: 'usecase', ...lineItems }
export const eventmodeling: Diagram = { id: 'eventmodeling', ...lineItems }
