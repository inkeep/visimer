import type { LineItem, LineItemsGraph } from '@visimer/core'
import { c4Group, c4Shape, captionItems, groupBy, ownId, sourceKeys, timelineHomes } from './correlate'

interface Place {
  role: string
  home?: Element | null
  stereotype?: string
}

function c4Stereotype(kind: string) {
  const name = kind.replace(/_Ext$/i, '').replace(/(?<=[a-z])(?=[A-Z])/g, '_').toLowerCase()
  return `<<${/_Ext$/i.test(kind) ? 'external_' : ''}${name}>>`
}

function quadrantPoints(svg: SVGSVGElement, items: LineItem[]) {
  const homes = new Map<string, Element>()
  const points = items.flatMap(({ entityId, text }) => {
    const at = /\[\s*([\d.]+)\s*,\s*([\d.]+)\s*\]/.exec(text)
    return at ? [{ entityId, text, x: Number(at[1]), y: Number(at[2]) }] : []
  })
  const drawn = [...svg.querySelectorAll('g.data-point')].map(el => {
    const circle = el.querySelector('circle')
    return { el, x: Number(circle?.getAttribute('cx')), y: -Number(circle?.getAttribute('cy')) }
  })
  if (points.length !== drawn.length) return homes
  const side = (a: number, b: number) => Math.abs(a - b) < 1e-6 ? 0 : Math.sign(a - b)
  const agrees = (order: typeof points) => order.every((a, i) => order.every((b, j) =>
    side(a.x, b.x) === side(drawn[i].x, drawn[j].x) && side(a.y, b.y) === side(drawn[i].y, drawn[j].y)))
  const order = [[...points].reverse(), points].find(agrees)
  order?.forEach(({ entityId }, i) => homes.set(entityId, drawn[i].el))
  return homes
}

function journeySections(svg: SVGSVGElement, items: LineItem[]) {
  const drawn = [...svg.querySelectorAll('switch')].filter(el => el.querySelector('text.journey-section'))
  const shown: string[] = []
  let section: LineItem | undefined
  let last: string | undefined
  for (const item of items) {
    if (/^section\s/i.test(item.text)) section = item
    else if (section && !/^title\s/i.test(item.text) && section.text !== last) {
      shown.push(section.entityId)
      last = section.text
    }
  }
  return new Map(shown.length === drawn.length ? shown.map((id, i) => [id, drawn[i]]) : [])
}

function mindmapNodes(items: LineItem[]) {
  const nodes: LineItem[] = []
  let open = false
  let bare = false
  for (const item of items) {
    if (open) {
      if (bare) nodes[nodes.length - 1] = item
      bare = false
      open = !/[)\]}]/.test(item.text)
    } else if (!/^::(?::|icon)/.test(item.text)) {
      nodes.push(item)
      open = /^[^()[\]{}]*[([{][^)\]}]*$/.test(item.text)
      bare = /[([{]$/.test(item.text)
    }
  }
  return nodes
}

function boundariesInSource(svg: SVGSVGElement) {
  const boxes = [...svg.querySelectorAll('g:not(.person-man, .label *) > rect + text')].map(text => {
    const [x, y, width, height] = ['x', 'y', 'width', 'height'].map(name => Number(text.previousElementSibling?.getAttribute(name)))
    return { text, x, y, right: x + width, bottom: y + height }
  })
  const order: typeof boxes = []
  for (const box of boxes) {
    const inside = order.findIndex(other => other.x >= box.x && other.y >= box.y && other.right <= box.right && other.bottom <= box.bottom)
    order.splice(inside < 0 ? order.length : inside, 0, box)
  }
  return order.map(({ text }) => text)
}

function counted<T>(ids: string[], elements: T[]) {
  return new Map(ids.length === elements.length ? ids.map((id, i) => [id, elements[i]]) : [])
}

function placesOf(svg: SVGSVGElement, graph: LineItemsGraph): ((item: LineItem) => Place | null) | null {
  const { typeId, items } = graph
  const keys = sourceKeys(graph)
  const all = (selector: string) => [...svg.querySelectorAll(selector)]
  const byId = (selector: string) => {
    const drawn = groupBy(all(selector), el => ownId(svg, el))
    const idOf = (item: LineItem) => /^\w+:([^@]*)/.exec(keys.get(item.entityId) ?? '')?.[1]
    const written = groupBy(items, idOf)
    return (item: LineItem) => {
      const id = idOf(item)
      const elements = id === undefined ? undefined : drawn.get(decodeURIComponent(id))
      const sharers = written.get(id)
      if (!elements || !sharers) return undefined
      return sharers.length === 1 || elements.length === 1 ? elements[0] : sharers.length === elements.length ? elements[sharers.indexOf(item)] : undefined
    }
  }
  switch (typeId) {
    case 'timeline': {
      const sections = counted(items.filter(item => /^section\s/i.test(item.text)).map(item => item.entityId),
        all('g.timeline-node').filter(el => !el.closest('.taskWrapper, .eventWrapper')))
      const homes = timelineHomes(svg, graph)
      return item => /^title\s/i.test(item.text) ? { role: 'title' }
        : /^section\s/i.test(item.text) ? { role: 'section', home: sections.get(item.entityId) }
          : { role: 'row', home: homes.get(item.entityId)?.label ?? null }
    }
    case 'quadrant': {
      const homes = quadrantPoints(svg, items)
      return item => ({ role: 'point', home: homes.get(item.entityId) })
    }
    case 'journey': {
      const sections = journeySections(svg, items)
      const tasks = counted(items.filter(item => keys.get(item.entityId)?.startsWith('t:')).map(item => item.entityId),
        all('switch').filter(el => el.querySelector('text.task')))
      return item => /^title\s/i.test(item.text) ? { role: 'title' }
        : /^section\s/i.test(item.text) ? { role: 'section', home: sections.get(item.entityId) } : { role: 'task', home: tasks.get(item.entityId) }
    }
    case 'kanban': {
      const home = byId('.sections > g.cluster, .items > g.node')
      return item => ({ role: 'card', home: home(item) })
    }
    case 'mindmap': {
      const homes = counted(mindmapNodes(items).map(item => item.entityId), all('g.mindmap-node'))
      return item => ({ role: 'node', home: homes.get(item.entityId) })
    }
    case 'block': {
      const home = byId('g.block > g.node')
      return item => ({ role: 'node', home: home(item) })
    }
    case 'c4': {
      const home = byId('g.c4-shape')
      return item => {
        const shape = c4Shape.exec(item.text)
        return !shape ? null : c4Group.test(shape[1]) ? { role: 'boundary' } : { role: 'shape', home: home(item), stereotype: c4Stereotype(shape[1]) }
      }
    }
    case 'gitgraph': {
      const owners = new Set(captionItems(graph))
      return item => !owners.has(item) ? { role: 'none', home: null }
        : !/^(?:commit|merge)\b/.test(item.text) || !/\b(?:id|tag)\s*:/.test(item.text) ? { role: 'branch' }
          : { role: /\bid\s*:\s*"[^"]/.test(item.text) ? 'commit' : 'tag' }
    }
    case 'radar':
      return item => ({ role: /^axis\b/.test(item.text) ? 'axis' : /^title\b/.test(item.text) ? 'title' : 'curve' })
    case 'xychart':
      return () => ({ role: 'title' })
    default:
      return null
  }
}

const carriers: Record<string, string> = {
  'timeline title': ':scope > text',
  'timeline section': 'g.timeline-node text',
  'journey title': ':scope > text',
  'quadrant point': 'g.data-point text',
  'journey section': 'text.journey-section, switch:has(> text.journey-section) foreignObject *',
  'journey task': 'text.task, switch:has(> text.task) foreignObject *',
  'kanban card': '.sections > g.cluster .cluster-label *, .items > g.node > g.label:not(g.label ~ g.label) *',
  'mindmap node': 'g.mindmap-node *',
  'block node': 'g.block > g.node *',
  'c4 shape': 'g.person-man > text:not([font-style], text:not([font-style]) ~ text)',
  'gitgraph commit': '.commit-label',
  'gitgraph tag': '.tag-label',
  'gitgraph branch': '.branchLabel text',
  'radar curve': '.radarLegendText',
  'radar axis': '.radarAxisLabel',
  'radar title': '.radarTitle',
  'xychart title': '.chart-title text',
}

const inSourceOrder = new Set(['radar curve', 'radar axis', 'c4 boundary'])

function firstOfTwins(found: Element[]) {
  const seen = new Set<Element>()
  return found.filter(el => {
    const twins = el.closest('switch')
    if (!twins) return true
    if (seen.has(twins)) return false
    seen.add(twins)
    return true
  })
}

export function legacyMatcher(
  svg: SVGSVGElement, graph: LineItemsGraph, captions: ReadonlyMap<Element, string>, textsOf: (item: LineItem, within?: Element) => string[],
): ((item: LineItem) => Element | null) | null {
  const placeOf = placesOf(svg, graph)
  if (!placeOf) return null
  const places = new Map(graph.items.map(item => [item, placeOf(item)]))
  const homes = [...places.values()].flatMap(place => place?.home ?? [])
  return item => {
    const texts = textsOf(item)
    const place = places.get(item)
    if (!place || place.home === null) return null
    const { role, home, stereotype } = place
    if (home) {
      const own = textsOf(item, home)
      const shared = graph.items.some(other => other !== item && places.get(other)?.home === home && textsOf(other, home).some(text => own.includes(text)))
      return shared ? null : [...captions].find(([el, caption]) => own.includes(caption) && home.contains(el))?.[0] ?? null
    }
    const carrier = `${graph.typeId} ${role}`
    const drawn = carrier === 'c4 boundary' ? boundariesInSource(svg) : [...svg.querySelectorAll(carriers[carrier] ?? ':not(*)')]
    const found = firstOfTwins(drawn.filter(el => texts.some(text => text === captions.get(el)) && !homes.some(home => home.contains(el)) &&
      (!stereotype || el.closest('g.person-man')?.textContent?.includes(stereotype))))
    const rivals = graph.items.filter(other => {
      const at = places.get(other)
      return at?.role === role && at.stereotype === stereotype && at.home === undefined && textsOf(other).some(text => texts.includes(text))
    })
    return found.length === rivals.length && (found.length === 1 || inSourceOrder.has(carrier)) ? found[rivals.indexOf(item)] : null
  }
}
