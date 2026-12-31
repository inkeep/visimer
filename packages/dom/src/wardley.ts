import type { LineItemsGraph } from '@visimer/core'
import type { Correlation } from './correlate'

export function correlateWardley(svg: SVGSVGElement, graph: LineItemsGraph): Correlation<Element> {
  const result: Correlation<Element> = { nodes: new Map(), edges: new Map(), edgeLabels: new Map(), failed: [] }
  const candidates = new Map<string, Element[]>()
  for (const node of svg.querySelectorAll('g.wardley-node:not(.wardley-node--evolved)')) {
    const labels = node.querySelectorAll('.wardley-node-label')
    if (labels.length !== 1) continue
    const caption = (labels[0].textContent ?? '').replace(/\s+/g, ' ').trim()
    const matches = candidates.get(caption) ?? []
    matches.push(node)
    candidates.set(caption, matches)
  }
  for (const item of graph.items) {
    const matches = candidates.get(item.label?.replace(/\s+/g, ' ').trim() ?? '') ?? []
    if (matches.length !== 1) { result.failed.push(item.entityId); continue }
    matches[0].setAttribute('data-mw-entity', item.entityId)
    matches[0].setAttribute('tabindex', '0')
    matches[0].setAttribute('role', 'button')
    matches[0].setAttribute('aria-label', `Select ${item.label}`)
    result.nodes.set(item.entityId, matches[0])
  }
  return result
}
