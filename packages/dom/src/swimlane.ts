import type { FlowGraph, LineInfo } from '@visimer/core'
import { hasAmbiguousSwimlaneGroups } from '@visimer/core/diagrams/swimlane'
import { correlateFlowchart, ownId, uniqueBy, type Correlation } from './correlate'

export function correlateSwimlane(svg: SVGSVGElement, graph: FlowGraph, lines: LineInfo[]): Correlation {
  const result = correlateFlowchart(svg, graph)
  const ambiguousGroups = hasAmbiguousSwimlaneGroups(graph, lines)
  if (ambiguousGroups) {
    for (const group of graph.subgraphs) {
      const element = result.nodes.get(group.entityId)
      if (element?.getAttribute('data-mw-entity') === group.entityId) element.removeAttribute('data-mw-entity')
      result.nodes.delete(group.entityId)
      if (!result.failed.includes(group.entityId)) result.failed.push(group.entityId)
    }
  }
  const sourceNames = uniqueBy(graph.subgraphs, group => (group.title ?? group.id).replace(/^"(.*)"$/, '$1'))
  const clusters = [...svg.querySelectorAll<SVGGElement>('g.cluster')]
  const quoted = uniqueBy(clusters, group => {
    const id = group.getAttribute('data-ast')?.replace(/^s:/, '') ?? ownId(svg, group)
    return group.hasAttribute('data-mw-entity') ? null : id
  })
  const synthetic = uniqueBy(clusters, group => {
    const id = group.getAttribute('data-ast') ?? ownId(svg, group)
    if (!/^(?:s:)?subGraph\d+$/.test(id) || group.hasAttribute('data-mw-entity')) return null
    return group.querySelector(':scope > .cluster-label')?.textContent?.trim() ?? null
  })
  for (const group of graph.subgraphs) {
    if (result.nodes.has(group.entityId) || group.titleSpan || !(/[\s"]/.test(group.id)) || ambiguousGroups) continue
    const name = group.id.replace(/^"(.*)"$/, '$1')
    const simpleQuoted = /^"[A-Za-z_][\w-]*"$/.test(group.id) && !graph.nodeById.has(name)
    const element = sourceNames.get(name) === group && (simpleQuoted ? quoted.get(name) ?? synthetic.get(name) : synthetic.get(name))
    if (!element) continue
    element.setAttribute('data-mw-entity', group.entityId)
    result.nodes.set(group.entityId, element)
    result.failed = result.failed.filter(id => id !== group.entityId)
  }
  const candidates = [...svg.querySelectorAll<SVGGElement>('g.label.edgeLabel[id]')]
  const expected = graph.edges.flatMap(edge => {
    const path = result.edges.get(edge.entityId)
    const key = path?.getAttribute('data-id')
    return edge.label && key ? [{ edge, id: `edge-label-${edge.source}-${edge.target}-${key}` }] : []
  })
  for (const { edge, id } of expected) {
    if (result.edgeLabels.has(edge.entityId) || expected.filter(item => item.id === id).length !== 1) continue
    const matches = candidates.filter(candidate => candidate.id === id)
    if (matches.length !== 1) continue
    matches[0].setAttribute('data-mw-entity', edge.entityId)
    result.edgeLabels.set(edge.entityId, matches[0])
  }
  return result
}
