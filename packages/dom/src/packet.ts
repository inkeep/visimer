import type { LineItemsGraph } from '@visimer/core'
import type { Correlation } from './correlate'

function bitRanges(graph: LineItemsGraph) {
  let next = 0
  return graph.items.flatMap(({ entityId, label, text }) => {
    const bits = /^(?:(\d+)(?:\s*-\s*(\d+))?|\+(\d+))\s*:/.exec(text)
    if (!bits) return []
    const start = bits[1] ? Number(bits[1]) : next
    next = bits[3] ? start + Number(bits[3]) : Number(bits[2] ?? start) + 1
    return { entityId, label, start, end: next }
  })
}

function drawnFields(svg: SVGSVGElement) {
  const fields = [...svg.querySelectorAll<SVGGElement>('g.pele-node')].map(group => ({
    group, label: group.querySelector<Element>('text'), start: Number.parseInt(group.getAttribute('data-id') ?? ''),
  }))
  for (const label of svg.querySelectorAll('.packetLabel')) {
    const row = label.parentElement
    if (!row) continue
    const parts = [label.previousElementSibling, label]
    let bit = label.nextElementSibling
    const start = bit?.matches('.packetByte') ? Number(bit.textContent) : NaN
    for (; bit?.matches('.packetByte'); bit = bit.nextElementSibling) parts.push(bit)
    let group: Element = row
    if (row.querySelectorAll('.packetLabel').length > 1) {
      group = document.createElementNS('http://www.w3.org/2000/svg', 'g')
      label.before(group)
      group.append(...parts.filter(part => part !== null))
    }
    if (group instanceof SVGGElement) fields.push({ group, label, start })
  }
  return fields
}

export function correlatePacket(svg: SVGSVGElement, graph: LineItemsGraph): Correlation {
  const nodes = new Map<string, SVGGElement>()
  const ranges = bitRanges(graph)
  const drawn = drawnFields(svg)
  const caption = (field: (typeof drawn)[number]) => field.label?.textContent?.trim()
  for (const field of drawn) {
    const owner = Number.isNaN(field.start)
      ? ranges.filter(({ label }) => label === caption(field))
      : ranges.filter(({ start, end }) => field.start >= start && field.start < end)
    if (owner.length !== 1) continue
    const [{ entityId }] = owner
    field.group.setAttribute('data-mw-entity', entityId)
    field.group.style.pointerEvents = 'auto'
    if (!nodes.has(entityId)) nodes.set(entityId, field.group)
  }
  const failed = graph.items.map(item => item.entityId).filter(id => !nodes.has(id))
  return { nodes, failed, edges: new Map(), edgeLabels: new Map() }
}
