import { radarTargets } from '@visimer/core/diagrams/radar-targets'
import type { ParseResult } from '@visimer/core'
import type { Correlation } from './correlate'

export function correlateRadarTargets(svg: SVGSVGElement, parsed: ParseResult, result: Correlation<Element>) {
  const graph = parsed.lineItems
  if (!graph) return result
  const targets = radarTargets({ code: parsed.code, graph, lines: parsed.lines })
  const counts = new Map<string, number>()
  for (const target of targets) counts.set(target.entityId, (counts.get(target.entityId) ?? 0) + 1)
  const drawn = new Map<string, Element[]>()
  for (const el of svg.querySelectorAll('.radarAxisLabel, .radarLegendText, .pele-axis-label, .pele-legend-item')) {
    const caption = (el.textContent ?? '').replace(/\s+/g, ' ').trim()
    if (caption) drawn.set(caption, [...drawn.get(caption) ?? [], el])
  }
  for (const target of targets) {
    const matches = drawn.get(target.caption)
    if (matches?.length !== 1) continue
    const el = matches[0]
    const prior = el.getAttribute('data-mw-entity')
    if (prior && prior !== target.entityId) continue
    el.setAttribute('data-mw-entity', target.entityId)
    if (target.secondary) el.setAttribute('data-mw-value', '')
    el.toggleAttribute('data-mw-radar-grouped', (counts.get(target.entityId) ?? 0) > 1)
    if (el instanceof SVGElement || el instanceof HTMLElement) el.style.pointerEvents = 'auto'
    if (!result.nodes.has(target.entityId)) result.nodes.set(target.entityId, el)
    result.failed = result.failed.filter(id => id !== target.entityId)
  }
  const rows = new Map(graph.items.map(item => [item.entityId, item.text]))
  for (const el of svg.querySelectorAll('[data-mw-entity]')) {
    const row = rows.get(el.getAttribute('data-mw-entity') ?? '')
    if (row !== undefined) el.setAttribute('data-mw-radar-row', row)
  }
  return result
}
