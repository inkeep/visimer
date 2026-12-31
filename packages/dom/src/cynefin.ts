import type { LineItemsGraph } from '@visimer/core'
import type { Correlation } from './correlate'

export function correlateCynefin(svg: SVGSVGElement, graph: LineItemsGraph): Correlation<Element> {
  const result: Correlation<Element> = { nodes: new Map(), edges: new Map(), edgeLabels: new Map(), failed: [] }
  let owner = ''
  let confusion = 0
  const visible = graph.items.filter(item => {
    if (item.label === null) { owner = item.text; return true }
    if (owner !== 'confusion') return true
    return ++confusion <= 3
  })
  if (visible.some(item => item.label !== null && (/[*`#&<>]/.test(item.label) || /_[^_]*_/.test(item.label)))) {
    result.failed = graph.items.map(item => item.entityId)
    return result
  }
  const normalize = (text: string) => text.replace(/\s+/g, ' ').trim()
  const key = (isDomain: boolean, caption: string) => `${isDomain ? 'domain' : 'item'}:${normalize(caption)}`
  const rows = new Map<string, number>()
  const drawn = new Map<string, Element[]>()
  for (const item of visible) {
    const name = key(item.label === null, item.matchText ?? '')
    rows.set(name, (rows.get(name) ?? 0) + 1)
  }
  for (const el of svg.querySelectorAll('.cynefinDomainLabel, .cynefinItemText')) {
    const isDomain = el.classList.contains('cynefinDomainLabel')
    const badge = isDomain ? el : el.parentElement
    if (!badge || (!isDomain && (!badge.querySelector(':scope > rect.cynefinItem') || badge.querySelectorAll(':scope > .cynefinItemText').length !== 1))) continue
    const name = key(isDomain, el.textContent ?? '')
    const candidates = drawn.get(name) ?? []
    candidates.push(badge)
    drawn.set(name, candidates)
  }
  const visibleIds = new Set(visible.map(item => item.entityId))
  for (const item of graph.items) {
    if (!visibleIds.has(item.entityId)) {
      result.failed.push(item.entityId)
      continue
    }
    const caption = normalize(item.matchText ?? '')
    const name = key(item.label === null, caption)
    const candidates = drawn.get(name) ?? []
    if (!caption || rows.get(name) !== 1 || candidates.length !== 1) {
      result.failed.push(item.entityId)
      continue
    }
    const el = candidates[0]
    el.setAttribute('data-mw-entity', item.entityId)
    result.nodes.set(item.entityId, el)
  }
  return result
}
