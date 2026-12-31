import type { ParseResult } from '@visimer/core'
import type { Correlation } from './correlate'

export function correlateZenUml(svg: SVGSVGElement, parsed: ParseResult): Correlation<Element> {
  const items = parsed.lineItems?.items ?? []
  const nodes = new Map<string, Element>()
  const failed = items.map(item => item.entityId)
  const native = svg.classList.contains('mermaid-zenuml')
  const participants = [...svg.querySelectorAll(native ? 'g.zenuml-participant[data-id]' : 'g.participant[data-participant]')]
  const messages = [...svg.querySelectorAll(native ? 'g.zenuml-message' : 'g.message')]
  if (!items.length || participants.length + messages.length !== items.length) return { nodes, edges: new Map(), edgeLabels: new Map(), failed }
  const matches: Array<{ id: string; label: Element }> = []
  const pairs = new Map<string, number>()
  const messageLabels = new Map<string, Element[]>()
  for (const group of messages) {
    const label = group.querySelector(native ? '.zenuml-message-label' : '.message-label')
    const text = label?.textContent?.trim()
    if (text) {
      const matches = messageLabels.get(text) ?? []
      matches.push(group)
      messageLabels.set(text, matches)
    }
  }
  const claimed = new Set<Element>()
  let participantIndex = 0
  for (const item of items) {
    const message = /^([A-Za-z_]\w*)\s*->\s*([A-Za-z_]\w*)\s*:/.exec(item.text)
    const participant = /^(?:@[A-Za-z]+\s+)?([A-Za-z_]\w*)/.exec(item.text)
    const groups = message ? messageLabels.get(item.label ?? '') ?? [] : [participants[participantIndex++]]
    const pair = message ? `m:${message[1]}>${message[2]}` : ''
    const occurrence = message ? (pairs.get(pair) ?? 0) + 1 : 0
    if (message) pairs.set(pair, occurrence)
    const candidates = groups.flatMap(group => {
      if (!group) return []
      const id = native ? group.getAttribute('data-id') : group.getAttribute('data-participant')
      if (message && native && id !== pair + (occurrence > 1 ? `#${occurrence}` : '')) return []
      if (!message && id !== participant?.[1]) return []
      const label = group.querySelector(native ? message ? '.zenuml-message-label' : '.zenuml-actor-label' : message ? '.message-label' : '.participant-label')
      return label?.textContent?.trim() === item.label ? [label] : []
    })
    if (candidates.length !== 1 || claimed.has(candidates[0])) return { nodes, edges: new Map(), edgeLabels: new Map(), failed }
    claimed.add(candidates[0])
    matches.push({ id: item.entityId, label: candidates[0] })
  }
  for (const match of matches) {
    match.label.setAttribute('data-mw-entity', match.id)
    ;(match.label as SVGElement).style.pointerEvents = 'auto'
    nodes.set(match.id, match.label)
  }
  return { nodes, edges: new Map(), edgeLabels: new Map(), failed: [] }
}
