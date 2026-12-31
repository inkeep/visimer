import type { FlowGraph, LineInfo } from '@visimer/core'
import { hasUnreadAgentflowEdges } from '@visimer/core/diagrams/agentflow'
import { addEdgeHitOverlay, astId, correlateFlowchart, ownId, uniqueBy } from './correlate'

export function correlateAgentflow(svg: SVGSVGElement, graph: FlowGraph, lines: LineInfo[]) {
  const result = correlateFlowchart(svg, graph)
  const nodes = uniqueBy(svg.querySelectorAll<SVGGElement>('g.node'), node => /^agentflow-(.+)-\d+$/.exec(ownId(svg, node))?.[1] ?? null)
  for (const node of graph.nodes) {
    if (result.nodes.has(node.entityId)) continue
    const element = nodes.get(node.id)
    if (!element) continue
    element.setAttribute('data-mw-entity', node.entityId)
    result.nodes.set(node.entityId, element)
  }
  const paths = uniqueBy(svg.querySelectorAll<SVGPathElement>('path[data-ast^="e:"]'), path => path.getAttribute('data-ast'))
  const drawnCounts = new Map<string, number>()
  for (const element of svg.querySelectorAll('[data-ast^="e:"]')) {
    const key = element.getAttribute('data-ast')!.replace(/[@#](?:[2-9]|[1-9]\d+)$/, '')
    drawnCounts.set(key, (drawnCounts.get(key) ?? 0) + 1)
  }
  const owners = uniqueBy(svg.querySelectorAll<SVGPathElement>('path[data-ast^="e:"]'), path => path.getAttribute('data-id'))
  const labels = uniqueBy(svg.querySelectorAll<SVGGElement>('g.edgeLabel[data-id]'), label => label.getAttribute('data-id'))
  const counts = new Map<string, number>()
  for (const edge of graph.edges) {
    const key = `e:${astId(edge.source)}>${astId(edge.target)}`
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const unread = hasUnreadAgentflowEdges(lines, graph)
  const ambiguous = new Set(graph.edges.filter(edge => {
    const key = `e:${astId(edge.source)}>${astId(edge.target)}`
    const drawn = drawnCounts.get(key)
    return unread || (drawn !== undefined && drawn !== counts.get(key))
  }).map(edge => edge.entityId))
  if (ambiguous.size) {
    const failed = new Set(result.failed)
    for (const id of ambiguous) {
      result.edges.delete(id)
      result.edgeLabels.delete(id)
      failed.add(id)
    }
    result.failed = [...failed]
    for (const element of svg.querySelectorAll('[data-mw-entity]')) {
      if (!ambiguous.has(element.getAttribute('data-mw-entity') ?? '')) continue
      if (element.hasAttribute('data-mw-hit-overlay')) element.remove()
      else element.removeAttribute('data-mw-entity')
    }
  }
  for (const edge of graph.edges) {
    if (ambiguous.has(edge.entityId) || result.edges.has(edge.entityId)) continue
    const key = `e:${astId(edge.source)}>${astId(edge.target)}`
    if (counts.get(key) !== 1 || drawnCounts.get(key) !== 1) continue
    const path = paths.get(key)
    if (!path) continue
    path.setAttribute('data-mw-entity', edge.entityId)
    result.edges.set(edge.entityId, path)
    addEdgeHitOverlay(path, edge.entityId)
    const dataId = path.getAttribute('data-id')
    const label = dataId && owners.get(dataId) === path && labels.get(dataId)
    if (label) {
      label.setAttribute('data-mw-entity', edge.entityId)
      result.edgeLabels.set(edge.entityId, label)
    }
  }
  result.failed = result.failed.filter(id => !result.nodes.has(id) && !result.edges.has(id))
  return result
}
