import { parseSankeyRow, requirementEnds, requirementName } from '@visimer/core/base'
import type {
  ClassGraph,
  ErGraph,
  FlowGraph,
  GanttGraph,
  LineItem,
  LineItemsGraph,
  PieGraph,
  SequenceGraph,
  StateGraph,
} from '@visimer/core'
import { legacyMatcher } from './legacy-items'
import { markDescriptions, moveLines } from './state-text'
import { renderedMermaidMajor } from './mermaid-version'
import { hasInlineCaption, matchesInlineCaption } from './inline-caption'
import { labelText as htmlLabelText, matchesLines, drawnSource, matchingCaption, shownText, svgLines } from './label-content'

export interface Correlation<NodeElement extends Element = SVGGElement> {
  nodes: Map<string, NodeElement>
  edges: Map<string, SVGElement>
  edgeLabels: Map<string, SVGGElement>
  /** entity ids that failed to correlate (degraded to view-only) */
  failed: string[]
}

function hasSourceIdentities(svg: SVGSVGElement) {
  return (renderedMermaidMajor(svg) ?? 0) >= 13
}

export function esc(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Widen a mermaid edge's click surface — clones the visible `<path>` as a
 * transparent 14px-stroke sibling that carries the same `data-mw-entity`, so
 * hit-testing walks up to it from within a ~7px radius on either side of the
 * visible line. `pointer-events: stroke` keeps the interior fill inert; the
 * overlay is painted BEFORE the visible path so the arrow head, cross, or
 * dot still visually wins overlap, and it inherits the same paint transform.
 */
export function addEdgeHitOverlay(path: SVGElement, entityId: string, layer?: Element | null): void {
  const doc = path.ownerDocument
  if (!doc || path.hasAttribute('data-mw-hit-overlay')) return
  const parent = layer ?? path.parentNode
  if (!parent) return
  // Skip if a prior render already added an overlay for this edge — mermaid
  // reuses group elements across re-renders, and dagre's dedupe pass will
  // otherwise stack overlays until the popover picker starts glitching.
  const prior = layer ? layer.querySelector(`[data-mw-hit-overlay="${CSS.escape(entityId)}"]`) : path.previousElementSibling
  if (prior?.getAttribute('data-mw-hit-overlay') === entityId) return
  const overlay = doc.createElementNS('http://www.w3.org/2000/svg', 'path')
  const d = path.getAttribute('d') ?? ''
  overlay.setAttribute('d', d)
  overlay.setAttribute('fill', 'none')
  overlay.setAttribute('stroke', 'transparent')
  overlay.setAttribute('stroke-width', '14')
  overlay.setAttribute('stroke-linecap', 'round')
  overlay.setAttribute('data-mw-entity', entityId)
  overlay.setAttribute('data-mw-hit-overlay', entityId)
  overlay.style.pointerEvents = 'stroke'
  overlay.style.cursor = 'pointer'
  parent.insertBefore(overlay, layer ? parent.firstChild : path)
}

const DRAWN_LABEL_PARTS = 'g.messageText > g[role="math"], g.messageText > g[transform^="scale("]'

function fillDrawnPartBox(drawing: SVGGElement) {
  const { x, y, width, height } = drawing.getBBox()
  if (!width || !height) return
  const box = drawing.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'rect')
  box.setAttribute('x', String(x))
  box.setAttribute('y', String(y))
  box.setAttribute('width', String(width))
  box.setAttribute('height', String(height))
  box.setAttribute('data-mw-hit-overlay', '')
  box.style.fill = 'transparent'
  box.style.stroke = 'none'
  drawing.append(box)
}

export function markHatching(svg: SVGSVGElement) {
  for (const outline of svg.querySelectorAll('g > path[fill="none"]:first-child + path[fill="none"]:not([data-mw-entity])')) {
    const owner = outline.parentElement?.closest('[data-mw-entity]')
    if (!owner) continue
    owner.setAttribute('data-mw-hatched', '')
    outline.setAttribute('data-mw-outline', '')
    const area = svg.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'polygon')
    area.setAttribute('points', convexHull(outline.getAttribute('d') ?? '').join(' '))
    area.setAttribute('data-mw-hit-overlay', '')
    area.style.fill = 'transparent'
    area.style.stroke = 'none'
    outline.after(area)
  }
}

type Point = [x: number, y: number]

function convexHull(path: string) {
  const points = [...path.matchAll(/(-?[\d.]+(?:e-?\d+)?)[ ,]+(-?[\d.]+(?:e-?\d+)?)/g)]
    .map(([, x, y]): Point => [Number(x), Number(y)]).sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const turnsLeft = ([ax, ay]: Point, [bx, by]: Point, [cx, cy]: Point) => (bx - ax) * (cy - by) - (by - ay) * (cx - bx) > 0
  const side = (ordered: Point[]) => {
    const hull: Point[] = []
    for (const point of ordered) {
      while (hull.length > 1 && !turnsLeft(hull[hull.length - 2], hull[hull.length - 1], point)) hull.pop()
      hull.push(point)
    }
    return hull.slice(0, -1)
  }
  return [...side(points), ...side(points.reverse())]
}

/**
 * Correlate mermaid's rendered flowchart SVG with the semantic graph.
 * Strategy: id conventions first (`flowchart-<id>-N`, `L_<src>_<tgt>_N`),
 * then order matching as a fallback. Anything unmatched degrades to view-only.
 */
export function correlateFlowchart(svg: SVGSVGElement, graph: FlowGraph): Correlation {
  if (hasSourceIdentities(svg)) {
    return correlateGraph(svg, [...graph.nodes, ...graph.subgraphs], graph.edges)
  }
  const nodes = new Map<string, SVGGElement>()
  const edges = new Map<string, SVGElement>()
  const edgeLabels = new Map<string, SVGGElement>()
  const failed: string[] = []

  tagByDrawnId(svg.querySelectorAll<SVGGElement>('g.node, g.rough-node'), svg, 'flowchart', graph.nodes, nodes, failed)

  legacyLinks(svg, { nodes, edges, edgeLabels, failed }, '.edgePaths > path, path.flowchart-link', flowLinks(graph))

  // subgraphs render as clusters; their ids embed the subgraph id
  const clusters = [...svg.querySelectorAll<SVGGElement>('g.cluster')]
  const byId = uniqueBy(clusters, el => ownId(svg, el))
  const byTitle = uniqueBy(clusters.filter(el => /^subGraph\d+$/.test(ownId(svg, el))), el => el.querySelector('.cluster-label')?.textContent?.trim() ?? null)
  const unnamed = uniqueBy(graph.subgraphs.filter(sg => !byId.has(sg.id)), sg => sg.title ?? sg.id)
  for (const sg of graph.subgraphs) {
    const title = sg.title ?? sg.id
    const cluster = byId.get(sg.id) ?? (unnamed.get(title) === sg ? byTitle.get(title) : null)
    if (cluster) {
      cluster.setAttribute('data-mw-entity', sg.entityId)
      nodes.set(sg.entityId, cluster)
    }
  }

  return { nodes, edges, edgeLabels, failed }
}

export function correlateStateNotes(svg: SVGSVGElement, graph: StateGraph, result: Correlation<Element>) {
  const groups = [...svg.querySelectorAll<SVGGElement>('g.statediagram-note, g.pele-note')]
  const modern = hasSourceIdentities(svg)
  const text = (value: string) => value.replace(/\s+/g, ' ').trim()
  const captions = graph.notes.map(note => text(note.text))
  const plain = (value: string) => shownText(value).replace(/fa[bdklrs]?:fa-[\w-]+|[*_`"\s\u200b]/g, '')
  const caption = (group: SVGGElement) => {
    const html = group.querySelector<HTMLElement>('foreignObject p, foreignObject .html-label')
    if (html) return plain(htmlLabelText(html))
    const lines = svgLines(group.querySelector('text') ?? group)
    return plain(matchingCaption(lines, captions) ?? lines.join(''))
  }
  const mapped = uniqueBy(groups, group => {
    if (modern) return group.getAttribute('data-ast')
    const id = group.getAttribute('data-id') ?? group.id.replace(/^(?:.*?-)?state-/, '')
    const owner = id.match(/^(.*)----note-\d+$/)?.[1]
    return owner ? owner + ':' + caption(group) : null
  })
  const notes = uniqueBy(graph.notes, note => note.owner + ':' + plain(note.text))
  graph.notes.forEach((note, i) => {
    const key = note.owner + ':' + plain(note.text)
    const group = modern ? mapped.get('note:' + (i + 1)) : notes.get(key) && mapped.get(key)
    if (!group || plain(note.text) !== caption(group)) {
      result.failed.push(note.entityId)
      return
    }
    group.setAttribute('data-mw-entity', note.entityId)
    result.nodes.set(note.entityId, group)
  })
}

export function flowLinks(graph: FlowGraph) {
  const counts = new Map<string, number>()
  return graph.edges.map(edge => {
    const pair = edge.source + '>' + edge.target
    const occurrence = (counts.get(pair) ?? 0) + 1
    counts.set(pair, occurrence)
    const key = edge.id ?? `L_${edge.source}_${edge.target}_${occurrence === 1 ? 0 : occurrence}`
    return { ...edge, key }
  })
}

export function stateLinks(graph: StateGraph) {
  let index = 0
  const keys: string[] = []
  for (const stmt of graph.statements.values()) {
    if (stmt.kind === 'transition') keys.push('edge' + index++)
    if (stmt.kind === 'note' || stmt.kind === 'noteBlockOpen') index++
  }
  return graph.transitions.map(t => ({ ...t, key: keys[t.order] }))
}

function transitionMatches(caption: SVGGElement | null | undefined, label: string | null) {
  if (label && shownText(label) !== label && transitionMatches(caption, shownText(label))) return true
  const expected = label?.replace(/\s+/g, ' ').trim() ?? ''
  if (caption && matchesInlineCaption(caption, expected)) return true
  if (!caption?.textContent?.trim()) return !expected
  const html = caption.querySelector<HTMLElement>('foreignObject p, foreignObject .edgeLabel')
  if (html) return htmlLabelText(html).replace(/\s+/g, ' ') === expected
  return matchesLines(svgLines(caption.querySelector('text') ?? caption), expected)
}

function legacyLinks(svg: SVGSVGElement, result: Correlation, selector: string,
  links: { key: string; entityId: string; source: string; target: string; label: string | null }[]) {
  const paths = uniqueBy(svg.querySelectorAll<SVGElement>(selector), el =>
    el.hasAttribute('data-mw-hit-overlay') ? null : el.getAttribute('data-id') ?? el.id)
  const labels = uniqueBy(svg.querySelectorAll<SVGGElement>('.edgeLabels > .edgeLabel, .relationshipLabel'), el =>
    el.getAttribute('data-id') ?? el.querySelector('[data-id]')?.getAttribute('data-id') ?? null)
  const owners = uniqueBy(links, link => link.key)
  const loops = uniqueBy(links.filter(link => link.source === link.target), link => link.source)
  const tag = (path: SVGElement, id: string) => {
    path.setAttribute('data-mw-entity', id)
    addEdgeHitOverlay(path, id)
  }
  for (const link of links) {
    const { entityId, source, target, label } = link
    const cycle = source + '-cyclic-special-'
    const split = source === target && paths.has(cycle + 'mid')
    const key = split ? cycle + 'mid' : link.key
    const path = paths.get(key)
    const caption = labels.get(key)
    if (!path || owners.get(link.key) !== link ||
      (entityId.startsWith('trans:') && !transitionMatches(caption, label))) {
      result.failed.push(entityId)
      continue
    }
    if (split) {
      const start = paths.get(cycle + '1')
      const end = paths.get(cycle + '2')
      if (!start || !end || loops.get(source) !== link) {
        result.failed.push(entityId)
        continue
      }
      tag(start, entityId)
      tag(end, entityId)
    }
    tag(path, entityId)
    result.edges.set(entityId, path)
    if (label && caption && (caption.textContent?.trim() || matchesInlineCaption(caption, label))) {
      caption.setAttribute('data-mw-entity', entityId)
      result.edgeLabels.set(entityId, caption)
    }
  }
}

/**
 * Correlate mermaid's state-diagram SVG (v2 renders through the same
 * dagre wrapper as flowcharts). Returns the flowchart-shaped Correlation so
 * the same canvas interactions apply; `[*]` pseudo-states stay view-only.
 */
export function correlateDescriptions(graph: StateGraph, { nodes }: Correlation<Element>) {
  for (const state of graph.states) {
    const group = nodes.get(state.entityId)
    if (group) markDescriptions(group, state)
  }
}

export function correlateState(svg: SVGSVGElement, graph: StateGraph): Correlation {
  if (hasSourceIdentities(svg)) {
    const links = graph.transitions.map(t => {
      const scope = t.parent ? `${t.parent}/` : ''
      return {
        ...t,
        source: t.source === '[*]' ? `${scope}[*]start` : t.source,
        target: t.target === '[*]' ? `${scope}[*]end` : t.target,
      }
    })
    const result = correlateGraph(svg, graph.states, links)
    correlateStateNotes(svg, graph, result)
    correlateDescriptions(graph, result)
    return result
  }
  const nodes = new Map<string, SVGGElement>()
  const edges = new Map<string, SVGElement>()
  const edgeLabels = new Map<string, SVGGElement>()
  const failed: string[] = []

  const nodeEls = [...svg.querySelectorAll<SVGGElement>('g:is(.node, .rough-node):not(.statediagram-note)')].filter(
    (el) => el.classList.contains('statediagram-state') || !/_(start|end)-\d+$/.test(el.id),
  )
  tagByDrawnId(nodeEls, svg, 'state', graph.states.filter(s => !s.isComposite), nodes, failed)

  const clusters = uniqueBy(svg.querySelectorAll<SVGGElement>('g.cluster, g.statediagram-cluster'),
    el => el.getAttribute('data-id') || el.id)
  for (const state of graph.states.filter((s) => s.isComposite)) {
    const cluster = clusters.get(state.id)
    if (cluster && !cluster.hasAttribute('data-mw-entity')) {
      cluster.setAttribute('data-mw-entity', state.entityId)
      nodes.set(state.entityId, cluster)
    } else failed.push(state.entityId)
  }

  const result = { nodes, edges, edgeLabels, failed }
  legacyLinks(svg, result, '.edgePaths > path, path.transition', stateLinks(graph))
  correlateStateNotes(svg, graph, result)
  correlateDescriptions(graph, result)
  return result
}

/** Correlate mermaid's class-diagram SVG (dagre wrapper, like flowcharts). */
export function correlateClass(svg: SVGSVGElement, graph: ClassGraph): Correlation {
  if (hasSourceIdentities(svg)) {
    const result = correlateGraph(svg, graph.classes, graph.relations)
    for (const cls of graph.classes) {
      const node = result.nodes.get(cls.entityId)
      if (!node) continue
      const rows = uniqueBy(node.querySelectorAll('.member'), el => {
        const ast = el.getAttribute('data-ast')
        if (ast !== null) return ast
        const id = el.getAttribute('data-id')
        return id && el.querySelector('.mermaid-html-label') ? `m:${id}` : null
      })
      const keys = cls.members.map((_, index) => `m:${astId(cls.id)}#${index + 1}`)
      const match = matchedGroups(rows, keys)
      cls.members.forEach((member, index) => {
        const row = match(keys[index])
        if (!row) {
          result.failed.push(`member:${cls.id}:${member.lineIndex}`)
          return
        }
        const id = row.getAttribute('data-id')
        const pieces = id ? node.querySelectorAll(`.member[data-id="${CSS.escape(id)}"]`) : []
        for (const piece of [row, ...pieces]) {
          piece.setAttribute('data-mw-member-class', cls.id)
          piece.setAttribute('data-mw-member-line', String(member.lineIndex))
        }
      })
    }
    return result
  }
  const nodes = new Map<string, SVGGElement>()
  const edges = new Map<string, SVGElement>()
  const edgeLabels = new Map<string, SVGGElement>()
  const failed: string[] = []

  const nodeEls = [...svg.querySelectorAll<SVGGElement>('g.node, g.rough-node')]
  const lollipops = uniqueBy(nodeEls.filter(el => /^interface\d+$/.test(ownId(svg, el))), el => el.textContent?.trim() ?? null)
  tagByDrawnId(nodeEls, svg, 'classId', graph.classes, nodes, failed, lollipops)

  for (const cls of graph.classes) {
    const node = nodes.get(cls.entityId)
    for (const [kind, group] of [['attribute', '.members-group'], ['method', '.methods-group']] as const) {
      const rows = node?.querySelectorAll(`${group} > g.label`) ?? []
      const members = cls.members.filter(member => member.kind === kind)
      if (rows.length !== members.length) continue
      members.forEach((member, i) => {
        const row = rows[i].querySelector('.nodeLabel') ?? rows[i].querySelector('text') ?? rows[i]
        row.setAttribute('data-mw-member-class', cls.id)
        row.setAttribute('data-mw-member-line', String(member.lineIndex))
      })
    }
  }

  const owners = uniqueBy(nodeEls, el => /(?:^|-)classId-(.+)-\d+$/.exec(el.id)?.[1] ?? null)
  const links = graph.relations.map(r => {
    const key = `id_${r.source}_${r.target}_${r.order + 1}`
    if (r.source !== r.target) return { ...r, key }
    const owner = owners.get(r.source)
    return { ...r, key: owner && owner === nodes.get('class:' + r.source) ? key : '' }
  })
  legacyLinks(svg, { nodes, edges, edgeLabels, failed }, '.edgePaths > path, path.relation', links)

  return { nodes, edges, edgeLabels, failed }
}

/** Correlate mermaid's ER SVG: entity groups carry `entity-<id>` prefixed ids. */
export function correlateEr(svg: SVGSVGElement, graph: ErGraph): Correlation {
  if (hasSourceIdentities(svg)) {
    const result = correlateGraph(svg, graph.entities, graph.relations)
    for (const entity of graph.entities) {
      const node = result.nodes.get(entity.entityId)
      if (!node) continue
      const rows = uniqueBy(node.querySelectorAll('g[data-ast]'), el => el.getAttribute('data-ast'))
      const next = numberedIds()
      for (const attr of entity.attributes) {
        const name = attr.cells?.name.replace(/^`(.*)`$/, '$1')
        const row = name && rows.get(next(`a:${entity.id}.${astId(name).replaceAll('.', '%2E')}`))
        if (!row) {
          result.failed.push(`attribute:${entity.id}:${attr.lineIndex}`)
          continue
        }
        row.setAttribute('data-mw-attr-entity', entity.id)
        row.setAttribute('data-mw-attr-line', String(attr.lineIndex))
      }
    }
    return result
  }
  const nodes = new Map<string, SVGGElement>()
  const edges = new Map<string, SVGElement>()
  const edgeLabels = new Map<string, SVGGElement>()
  const failed: string[] = []

  const nodeEls = [...svg.querySelectorAll<SVGGElement>('g.node, g.rough-node')]
  tagByDrawnId(nodeEls, svg, 'entity', graph.entities, nodes, failed)
  for (const [entityId, node] of nodes) nodeEls.find(el => el.id === node.id + '-background')?.setAttribute('data-mw-entity', entityId)

  for (const entity of graph.entities) {
    const cells = [...nodes.get(entity.entityId)?.querySelectorAll('g.label:not(.name)') ?? []]
    if (cells.length !== entity.attributes.length * 4) continue
    for (const [i, cell] of cells.entries()) {
      cell.setAttribute('data-mw-attr-entity', entity.id)
      cell.setAttribute('data-mw-attr-line', String(entity.attributes[Math.floor(i / 4)].lineIndex))
    }
  }

  const selector = 'path.relationshipLine, .er.relationshipLine, .edgePaths > path'
  const result = { nodes, edges, edgeLabels, failed }
  const rendererId = (id: string) => {
    const key = nodes.get('entity:' + id)?.id ?? id
    return (key.startsWith(svg.id + '-') ? key.slice(svg.id.length + 1) : key).replace(/-background$/, '')
  }
  const links = graph.relations.map(r => {
    const source = rendererId(r.source)
    const target = rendererId(r.target)
    return { ...r, source, target, key: source && target ? `id_${source}_${target}_${r.order}` : '' }
  })
  legacyLinks(svg, result, selector, links)
  return result
}

/**
 * Correlate mermaid's pie SVG. Mermaid sorts slices by value before drawing,
 * so index matching against the document fails — but the legend rows and the
 * slice paths share d3's draw order, and legend text carries the label.
 */
export function correlatePie(svg: SVGSVGElement, graph: PieGraph): Correlation {
  const nodes = new Map<string, SVGGElement>()
  const edges = new Map<string, SVGElement>()
  const edgeLabels = new Map<string, SVGGElement>()
  const failed: string[] = []

  const paths = [...svg.querySelectorAll<SVGGElement>('.pieCircle')]
  const legends = [...svg.querySelectorAll<SVGGElement>('g.legend')]
  if (hasSourceIdentities(svg)) {
    const arcs = uniqueBy(paths, el => el.getAttribute('data-id'))
    const keys = uniqueBy(legends, el => el.getAttribute('data-ast'))
    const values = uniqueBy(svg.querySelectorAll('.slice'), el => el.getAttribute('data-id'))
    const slices = uniqueBy(graph.slices, slice => slice.label)
    for (const { entityId, label, source } of graph.slices) {
      const key = [label, source].map(name => `slice:${astId(name)}`).find(key => keys.has(key)) ?? ''
      const path = arcs.get(key)
      const legend = keys.get(key)
      if (!legend || !slices.get(label)) {
        failed.push(entityId)
        continue
      }
      nodes.set(entityId, path ?? legend)
      path?.setAttribute('data-mw-entity', entityId)
      legend.setAttribute('data-mw-entity', entityId)
      values.get(key)?.setAttribute('data-mw-entity', entityId)
    }
    return { nodes, edges, edgeLabels, failed }
  }
  const captions = uniqueBy(legends, el => el.querySelector('text')?.textContent?.trim() ?? null)
  const owned = new Map(graph.slices.flatMap(slice => {
    const legend = [slice.label, slice.source].flatMap(name => [name, `${name} [${slice.value}]`])
      .map(name => captions.get(name)).find(Boolean)
    return legend ? [[slice, legend] as const] : []
  }))
  const color = (value: string | null | undefined) => {
    const probe = document.createElement('i')
    probe.style.color = value ?? ''
    return probe.style.color
  }
  const percents = [...svg.querySelectorAll('.slice')].map(el => el.textContent?.trim())
  const total = graph.slices.reduce((sum, slice) => sum + slice.value, 0)
  const wide = graph.slices.filter(slice => slice.value / total >= 0.01)
  const orders = [wide, [...wide].sort((a, b) => b.value - a.value)]
  const arcs = orders.find(order => order.length === paths.length && order.every((slice, i) =>
    percents[i] === (slice.value / total * 100).toFixed(0) + '%' &&
    color(paths[i].getAttribute('fill')) === color(owned.get(slice)?.querySelector('rect')?.style.fill)))
  for (const [slice, legend] of owned) {
    const path = paths[arcs?.indexOf(slice) ?? -1]
    nodes.set(slice.entityId, path ?? legend)
    path?.setAttribute('data-mw-entity', slice.entityId)
    legend.setAttribute('data-mw-entity', slice.entityId)
  }
  for (const s of graph.slices) if (!nodes.has(s.entityId)) failed.push(s.entityId)

  return { nodes, edges, edgeLabels, failed }
}

export function ownId(svg: SVGSVGElement, el: Element) {
  return el.id.startsWith(svg.id + '-') ? el.id.slice(svg.id.length + 1) : el.id
}

function tagByDrawnId(
  elements: Iterable<SVGGElement>, svg: SVGSVGElement, kind: string, items: { id: string; entityId: string }[],
  nodes: Map<string, SVGGElement>, failed: string[], others?: Map<string, SVGGElement | null>,
) {
  const drawnId = new RegExp(`^${kind}-(.+)-\\d+$`)
  const drawn = uniqueBy(elements, el => drawnId.exec(ownId(svg, el))?.[1] ?? null)
  for (const { id, entityId } of items) {
    const el = drawn.get(id) ?? others?.get(id)
    if (!el) {
      failed.push(entityId)
      continue
    }
    nodes.set(entityId, el)
    el.setAttribute('data-mw-entity', entityId)
  }
}

export function groupBy<T, K>(values: Iterable<T>, key: (value: T) => K) {
  const groups = new Map<K, T[]>()
  for (const value of values) groups.set(key(value), [...groups.get(key(value)) ?? [], value])
  return groups
}

export function uniqueBy<T>(values: Iterable<T>, key: (value: T) => string | null) {
  const index = new Map<string, T | null>()
  for (const value of values) {
    const id = key(value)
    if (id) index.set(id, index.has(id) ? null : value)
  }
  return index
}

export function astId(id: string) {
  return id.replace(/[%>@#]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())
}

function numberedIds(separator = '#') {
  const counts = new Map<string, number>()
  return (key: string) => {
    const count = (counts.get(key) ?? 0) + 1
    counts.set(key, count)
    return count === 1 ? key : key + separator + count
  }
}

function matchedGroups<T>(groups: Map<string, T | null>, keys: string[]) {
  const expected = new Set(keys)
  const incomplete = new Set<string>()
  const family = (key: string) => key.startsWith('note:') ? 'note:' : key.replace(/#\d+$/, '')
  for (const key of keys) {
    if (!groups.get(key)) incomplete.add(family(key))
  }
  for (const key of groups.keys()) {
    if (!expected.has(key)) incomplete.add(family(key))
  }
  return (key: string) => incomplete.has(family(key)) ? null : groups.get(key)
}

function correlateGraph(
  svg: SVGSVGElement,
  vertices: { id: string; entityId: string; isComposite?: boolean }[],
  links: { source: string; target: string; entityId: string; seg?: { line: string } }[],
): Correlation {
  const nodes = new Map<string, SVGGElement>()
  const edges = new Map<string, SVGElement>()
  const edgeLabels = new Map<string, SVGGElement>()
  const failed: string[] = []
  const groups = uniqueBy(svg.querySelectorAll<SVGGElement>('g[data-ast]'), el => {
    const key = el.getAttribute('data-ast')
    if (!key || !el.classList.contains('statediagram-state')) return key
    const id = el.getAttribute('data-id')
    const first = key.replace(/@(?:[2-9]|[1-9]\d+)$/, '')
    return id && first === `n:${astId(id)}` ? first : key
  })
  const labels = uniqueBy(svg.querySelectorAll<SVGGElement>('g.edgeLabel[data-id]'), el => el.getAttribute('data-id'))
  const owners = uniqueBy(svg.querySelectorAll('g[data-ast^="e:"]'), el => el.getAttribute('data-id'))
  for (const vertex of vertices) {
    const prefix = vertex.isComposite || vertex.entityId.startsWith('subgraph:') ? 's' : 'n'
    const group = groups.get(`${prefix}:${astId(vertex.id)}`)
    if (!group) {
      failed.push(vertex.entityId)
      continue
    }
    group.setAttribute('data-mw-entity', vertex.entityId)
    nodes.set(vertex.entityId, group)
  }
  const next = numberedIds()
  const keys = links.map(link => next(`e:${astId(link.source)}>${astId(link.target)}`))
  const match = matchedGroups(groups, keys)
  for (const [index, { entityId }] of links.entries()) {
    const group = match(keys[index])
    const path = group?.querySelector<SVGPathElement>(':scope > path:not(.marker, [data-mw-hit-overlay])')
    const id = group?.getAttribute('data-id')
    const text = id && owners.get(id) === group && labels.get(id)
    if (path) {
      path.setAttribute('data-mw-entity', entityId)
      edges.set(entityId, path)
      addEdgeHitOverlay(path, entityId)
    } else if (!text || links[index].seg?.line !== 'invisible') {
      failed.push(entityId)
      continue
    }
    if (text) {
      text.setAttribute('data-mw-entity', entityId)
      edgeLabels.set(entityId, text)
    }
  }
  return { nodes, edges, edgeLabels, failed }
}

export function ganttTasks(graph: GanttGraph) {
  let implicit = 0
  return graph.tasks.map(task => {
    const fields = task.meta.split(',').map(s => s.trim())
    while (/^(active|done|crit|milestone|vert)$/.test(fields[0])) fields.shift()
    const implicitId = fields.length === 1 || fields.length === 2
    const id = implicitId ? `task${++implicit}` : fields.length === 3 ? fields[0] : ''
    return { id, task }
  })
}

export function drawnName(text: string) {
  return shownText(text).replace(/<[^>]*>|\\n|\s/g, '')
}

interface DrawnTask {
  id: string
  name?: string
  ast?: string | null
}

export function ownTasks<T extends DrawnTask>(graph: GanttGraph, drawn: T[], same: (drawn: string, written: string) => boolean) {
  const tasks = ganttTasks(graph)
  const shown = groupBy(drawn, bar => bar.id)
  const written = groupBy(tasks, task => task.id)
  const next = numberedIds('@')
  return tasks.map(({ id, task }) => {
    const bars = shown.get(id) ?? []
    const sharers = written.get(id) ?? []
    const ast = next(`t:${astId(id)}`)
    const names = (bar: T, name: string) => bar.name === undefined ? sharers.length === 1 : same(bar.name, name)
    const own = bars.filter(bar => (bar.ast === undefined || bar.ast === ast) && names(bar, task.name))
    const certain = bars.length === sharers.length && own.length === 1 &&
      (own[0].ast !== undefined || sharers.filter(sharer => names(own[0], sharer.task.name)).length === 1)
    return { task, bar: certain ? own[0] : null }
  })
}

export function correlateGantt(svg: SVGSVGElement, graph: GanttGraph): Correlation {
  const nodes = new Map<string, SVGGElement>()
  const failed: string[] = []
  const modern = hasSourceIdentities(svg)
  const idOf = (el: Element) => (modern ? el.getAttribute('data-id') : el.id) ?? ''
  const bars = groupBy(svg.querySelectorAll<SVGGElement>('rect.task'), idOf)
  const labels = groupBy(svg.querySelectorAll('.taskText, .taskTextOutsideLeft, .taskTextOutsideRight'), idOf)
  const prefix = modern || ganttTasks(graph).every(({ id }) => bars.has(id)) ? '' : svg.id + '-'
  const drawn = [...bars].filter(([id]) => id.startsWith(prefix)).flatMap(([id, els]) => {
    const texts = labels.get(modern ? id : id + '-text')
    return els.map((el, i) => {
      const label = texts?.length === els.length ? texts[i] : null
      return { el, label, id: id.slice(prefix.length), name: label?.textContent?.trim(), ast: modern ? el.getAttribute('data-ast') : undefined }
    })
  })
  const same = (text: string, name: string) => modern ? drawnName(text) === drawnName(name) : text === name
  for (const { task, bar } of ownTasks(graph, drawn, same)) {
    if (!bar) {
      failed.push(task.entityId)
      continue
    }
    nodes.set(task.entityId, bar.el)
    bar.el.setAttribute('data-mw-entity', task.entityId)
    bar.label?.setAttribute('data-mw-entity', task.entityId)
  }
  return { nodes, edges: new Map(), edgeLabels: new Map(), failed }
}

export function captionItems(graph: LineItemsGraph) {
  if (graph.typeId !== 'gitgraph') return graph.items
  const branches = new Set(graph.items.filter(item => /^branch\s/.test(item.text)).map(item => item.label))
  return graph.items.filter(item => {
    if (item.text.startsWith('cherry-pick')) return false
    if (!/^(checkout|switch|merge)\s/.test(item.text) || /\b(id|tag)\s*:\s*"/.test(item.text)) return true
    if (branches.has(item.label)) return false
    branches.add(item.label)
    return true
  })
}

export function c4Relation(text: string) {
  const rel = /^(?:Bi)?Rel\w*\s*\(\s*(?:\d+\s*,\s*)?([\w.-]+)\s*,\s*([\w.-]+)\s*,/.exec(text)
  return rel ? rel[1] + '->' + rel[2] : null
}

export function collapsedRelations(graph: LineItemsGraph) {
  const last = new Map<string, LineItemsGraph['items'][number]>()
  for (const item of graph.items) {
    const pair = c4Relation(item.text)
    if (pair) last.set(pair, item)
  }
  return last
}

export interface TimelineHome {
  label: Element | null
  rest: (Element | null)[]
}

export function timelineHomes(svg: SVGSVGElement, graph: LineItemsGraph) {
  const rows = timelineRows(graph)
  const homes = new Map<string, TimelineHome>()
  const place = (row: typeof rows[number], period: Element | null, events: Element[]) => {
    const own = [...row.starts ? [period] : [], ...events]
    const known = homes.get(row.entityId)
    homes.set(row.entityId, known ? { ...known, rest: [...known.rest, ...own] } : { label: own.at(-1) ?? null, rest: own.slice(0, -1) })
  }
  if (hasSourceIdentities(svg)) {
    const identities = uniqueBy(svg.querySelectorAll('[data-ast]'), el => el.getAttribute('data-ast'))
    for (const row of rows) {
      const events = Array.from({ length: row.events.length }, (_, i) => identities.get(`ev:${row.period}.${row.within + i + 1}`))
      if (events.every(el => !!el)) place(row, identities.get(`per:${row.period}`) ?? null, events)
    }
    return homes
  }
  const pele = [...svg.querySelectorAll('g.pele-period')]
  const drawn = pele.length ? pele.flatMap(el => [el.querySelector(':scope > text'), ...el.querySelectorAll('g.pele-event')])
    : [...svg.querySelectorAll('.taskWrapper, .eventWrapper')]
  const sections = graph.items.flatMap(({ text }) => /^section\s+(.*)$/i.exec(text)?.[1].trim() ?? [])
  const bySection = sections.flatMap(name => rows.filter(row => row.section === name))
  const plain = (text: string | null | undefined) => (text ?? '').replace(/<[^>]*>|\\n|[\s*_`"]/g, '')
  const textsOf = (order: typeof rows) => order.flatMap(row => [...row.starts ? [row.name] : [], ...row.events]).map(text => plain(shownText(text)))
  const expected = new Set(textsOf(rows))
  const read = (order: typeof rows, elements: (Element | null)[]) => {
    let at = 0
    for (const row of order) {
      const period = row.starts ? elements[at++] : null
      place(row, period, elements.slice(at, at += row.events.length).filter(el => !!el))
    }
    return homes
  }
  const listed = drawn.filter(el => expected.has(plain(el?.textContent)))
  for (const order of [bySection, rows]) {
    const texts = textsOf(order)
    if (order.length && texts.length === listed.length && texts.every((text, i) => text === plain(listed[i]?.textContent))) return read(order, listed)
  }
  const repeats = new Set(sections).size < sections.length
  return !repeats && textsOf(rows).length === drawn.length ? read(rows, drawn) : homes
}

export function correlateTimelineRows(svg: SVGSVGElement, graph: LineItemsGraph, result: Correlation<Element>) {
  for (const [entityId, { rest }] of timelineHomes(svg, graph)) {
    if (!result.nodes.has(entityId)) continue
    for (const el of rest) {
      el?.setAttribute('data-mw-line-of', entityId)
      if (el instanceof SVGElement) el.style.pointerEvents = 'auto'
    }
  }
}

export function correlateAxes(svg: SVGSVGElement, graph: LineItemsGraph, result: Correlation<Element>) {
  const labels = uniqueBy(svg.querySelectorAll<SVGElement>('.radarAxisLabel, .pele-axis-label'), el => el.textContent?.trim())
  const axes = graph.items.flatMap(({ entityId, text, label }) => {
    const names = /^axis\s+(.+)/.exec(text)?.[1].matchAll(/([\w-]+)(?:\["([^"]*)"\])?/g) ?? []
    return [...names].map(([, id, name = id]) => ({ entityId, name, value: name !== label }))
  })
  const names = uniqueBy(axes, axis => axis.name)
  for (const axis of axes) {
    const el = names.get(axis.name) && labels.get(axis.name)
    if (!el || el.querySelector('[data-mw-entity]')) continue
    el.setAttribute('data-mw-entity', axis.entityId)
    el.toggleAttribute('data-mw-value', axis.value)
    el.style.pointerEvents = 'auto'
    if (result.nodes.has(axis.entityId)) continue
    result.nodes.set(axis.entityId, el)
    result.failed = result.failed.filter(id => id !== axis.entityId)
  }
}

export function correlateArchitectureLinks(svg: SVGSVGElement, graph: LineItemsGraph, result: Correlation<Element>) {
  const links = graph.items.filter(isArchitectureLink)
  const pele = links.filter(link => link.label !== null)
  const mermaid = svg.querySelectorAll('.architecture-edges > g')
  const drawn = mermaid.length ? mermaid : svg.querySelectorAll('g.pele-edge-label')
  const items = mermaid.length ? links : pele
  if (items.length !== drawn.length) return
  items.forEach(({ entityId, label }, i) => {
    const el = drawn[i].querySelector<SVGElement | HTMLElement>('text, .html-label')
    if (!el || label === null || el.textContent?.replace(/\s/g, '') !== label.replace(/\s/g, '')) return
    el.setAttribute('data-mw-entity', entityId)
    el.style.pointerEvents = 'auto'
    result.nodes.set(entityId, el)
    result.failed = result.failed.filter(id => id !== entityId)
  })
}

const requirementFields: Record<string, string> = {
  ID: 'id', Text: 'text', Risk: 'risk', Verification: 'verifymethod', Type: 'type', 'Doc Ref': 'docref',
}

export function correlateRequirements(svg: SVGSVGElement, graph: LineItemsGraph, result: Correlation<Element>) {
  const own = (el: Element, id: string) => {
    el.setAttribute('data-mw-entity', id)
    if (el instanceof SVGElement) el.style.pointerEvents = 'auto'
    result.nodes.set(id, el)
    result.failed = result.failed.filter(other => other !== id)
  }
  const fields = new Map<string, Map<string, string>>()
  let rows: Map<string, string> | undefined
  for (const { entityId, text, label } of graph.items) {
    if (label !== null) fields.set(entityId, rows = new Map())
    else {
      const field = /^(\w+)\s*:/.exec(text)?.[1].toLowerCase()
      if (field) rows?.set(field, entityId)
    }
  }
  const kind = (element: boolean) => element ? 'element:' : 'requirement:'
  const kindOf = (box: Element) => kind(/^\s*(?:<<|«)Element/.test(box.textContent ?? ''))
  const boxes = uniqueBy(svg.querySelectorAll('g.node, g.rough-node, g.pele-node'), box =>
    kindOf(box) + (box.getAttribute('data-id') ?? box.id.replace(svg.id + '-', '')))
  const taken = new Set<Element>()
  for (const { entityId, text, label } of graph.items) {
    const rows = fields.get(entityId)
    if (!rows) continue
    const wanted = kind(/^element\b/i.test(text))
    const found = result.nodes.get(entityId)?.closest('g.node, g.rough-node, g.pele-node')
    const box = boxes.get(wanted + label) ?? (found && kindOf(found) === wanted ? found : null)
    if (found && found !== box) {
      for (const el of found.querySelectorAll(`[data-mw-entity="${entityId}"]`)) el.removeAttribute('data-mw-entity')
      result.nodes.delete(entityId)
      result.failed.push(entityId)
    }
    if (!box || taken.has(box)) continue
    taken.add(box)
    own(box, entityId)
    let row: string | undefined
    for (const [i, part] of box.querySelectorAll(':scope > g.label, :scope > text, .pele-fields > text').entries()) {
      if (i === 1) continue
      if (!i) {
        part.setAttribute('data-mw-entity', entityId)
        part.setAttribute('data-mw-value', '')
        continue
      }
      if (!part.matches('.pele-value')) {
        const caption = /^(ID|Text|Risk|Verification|Type|Doc Ref)(?::|$)/.exec(part.textContent?.trim() ?? '')?.[1]
        row = caption && rows.get(requirementFields[caption])
      }
      if (row) own(part, row)
    }
  }
  const links = graph.items.flatMap(({ entityId, text }) => {
    const ends = requirementEnds(text)?.map(end => end.label)
    return ends ? [{ entityId, pair: (/<-\s+\w+\s+-/.test(text) ? ends.reverse() : ends).join('-') }] : []
  })
  const pairs = uniqueBy(links, link => link.pair)
  const labels = uniqueBy(svg.querySelectorAll('g.edgeLabel, g.pele-edge-label'), el =>
    (el.matches('[data-id]') ? el : el.querySelector('[data-id]'))?.getAttribute('data-id') ?? null)
  for (const [i, link] of links.entries()) {
    const label = labels.get(link.pair + '-' + i) ?? (pairs.get(link.pair) ? labels.get(link.pair + '-0') : null)
    if (label) own(label, link.entityId)
  }
}

function isArchitectureLink({ text }: LineItemsGraph['items'][number]) {
  return /^[\w-]+(?:\{group\})?\s*:\s*[LRTB]\b/.test(text)
}

function lineIdentity(type: string, text: string) {
  if (type === 'architecture') {
    const match = /^(service|group)\s+([\w-]+)/.exec(text)
    if (match) return `${match[1]}:${match[2]}`
  }
  if (type === 'sankey') {
    const row = parseSankeyRow(text)
    if (row) return `link:${astId(row.source)}->${astId(row.target)}`
  }
  if (type === 'gitgraph') {
    const branch = /^branch\s+(?:"([^"]+)"|(\S+))/.exec(text)
    if (branch) {
      const name = (branch[1] ?? branch[2]).replace(/#(\d+|[a-z]+);/gi, (_, entity: string) =>
        /^\d/.test(entity) ? `&#${entity};` : `&${entity};`)
      return `b:${astId(name)}`
    }
  }
  return null
}

export const c4Shape = /^(?!Rel|BiRel|Update)(\w+)\s*\(\s*([\w.-]+)\s*,/
export const c4Group = /Boundary$|^(?:Deployment_)?Node/

export function timelineRows({ items }: LineItemsGraph) {
  let section = ''
  let period = 0
  let within = 0
  return items.flatMap(({ entityId, text }) => {
    const named = /^section\s+(.*)$/i.exec(text)
    if (named) section = named[1].trim()
    if (named || /^(?:title\s|acc(?:Title|Descr)\b)/i.test(text)) return []
    const [name, ...events] = text.split(/:(?=\s)/).map(part => part.trim())
    const starts = !text.startsWith(':')
    if (starts) {
      period++
      within = 0
    }
    const row = { entityId, section, starts, name, events, period, within }
    within += events.length
    return [row]
  })
}

export function sourceKeys(graph: LineItemsGraph) {
  const { typeId, items } = graph
  const next = numberedIds('@')
  const keys = new Map<string, string>()
  const total = { section: 0, task: 0 }
  const rows = new Map(typeId === 'timeline' ? timelineRows(graph).map(row => [row.entityId, row]) : [])
  for (const { entityId, text } of items) {
    let key: string | null = null
    if (typeId === 'c4') {
      const shape = c4Shape.exec(text)
      if (shape) key = `${c4Group.test(shape[1]) ? 'boundary' : 'element'}:${astId(shape[2])}`
    } else if (typeId === 'kanban' || typeId === 'mindmap') {
      const id = /^(?!::)[^()[\]{}@]+/.exec(text)?.[0].trim()
      if (id) key = `n:${astId(id)}`
    } else if (typeId === 'requirement') {
      const name = requirementName(text)?.label
      if (name) key = `${/^element\b/i.test(text) ? 'element' : 'requirement'}:${astId(name)}`
    } else if (typeId === 'block') {
      const id = /^(?:block:)?(?!(?:block|space|columns|end|style|class|classDef)\b)(\w[\w.-]*)(?!\s*(?:<?--|==|-\.|~~~))/.exec(text)?.[1]
      if (id) key = `block:${astId(id)}`
    } else if (typeId === 'quadrant') {
      const name = /^("[^"]*"|[^:"]+?)\s*(?::::[\w-]+\s*)?:\s*\[/.exec(text)?.[1]
      if (name) key = `pt:${astId(name.replace(/^"|"$/g, ''))}`
    } else if (typeId === 'journey') {
      const section = /^section\s+(.+)$/i.exec(text)?.[1]
      if (section) key = `s:${astId(section)}`
      else if (/^[^:]+:/.test(text)) key = `t:${++total.task}`
    } else if (typeId === 'timeline') {
      const row = rows.get(entityId)
      if (/^section\s/i.test(text)) key = `sec:${++total.section}`
      else if (row) key = row.events.length ? `ev:${row.period}.${row.within + row.events.length}` : `per:${row.period}`
    }
    if (key) keys.set(entityId, next(key))
  }
  return keys
}

function splitTechnology(label: Element) {
  const lines = [...label.querySelectorAll(':scope > tspan[font-style="italic"]')]
  if (!lines.length || lines.length === label.childElementCount) return
  label.after(moveLines(label, lines))
}

/**
 * Generic correlation for line-item chart types: match each item's rendered
 * label by text content against the SVG's text-bearing elements. Diagram-type
 * agnostic — items whose label can't be found stay code-only.
 */
export function correlateLineItems(svg: SVGSVGElement, graph: LineItemsGraph): Correlation {
  const nodes = new Map<string, SVGGElement>()
  const edges = new Map<string, SVGElement>()
  const edgeLabels = new Map<string, SVGGElement>()
  const failed: string[] = []

  if (graph.typeId === 'venn' && graph.items.some(item => /^text\s/i.test(item.text))) {
    return { nodes, edges, edgeLabels, failed: graph.items.map(item => item.entityId) }
  }

  // leaf text carriers: svg <text>/<tspan-parents> and html label spans
  const candidates = [...svg.querySelectorAll<Element>('text, span, p, div')].filter(
    (el) => !(graph.typeId === 'venn' && el.closest('.venn-title')) &&
      (el.tagName === 'text' || [...el.children].every(child => child.matches('br, strong, em, b, i, code'))),
  )
  const claimed = new Set<Element>()
  const modern = hasSourceIdentities(svg)
  const identities = uniqueBy(svg.querySelectorAll('[data-ast]'), el => el.getAttribute('data-ast'))
  const normalize = (text: string) => text.trim().replace(/\s+/g, ' ')
  const shown = new Map<string, string>()
  const written = (text: string) => {
    const known = shown.get(text) ?? normalize(drawnSource(text, svg))
    shown.set(text, known)
    return known
  }
  const captions = graph.items.map(item => written(item.label ?? item.matchText ?? ''))
  const caption = (el: Element) => {
    const numbered = graph.typeId === 'c4' && !!el.closest('.c4-relation, g:has(> line, > path)')
    const text = (line: string) => numbered ? line.replace(/^\d+: /, '') : line
    if (!el.matches('text')) return text(normalize(el instanceof HTMLElement ? htmlLabelText(el) : el.textContent ?? ''))
    const [first = '', ...rest] = svgLines(el)
    return matchingCaption([text(first), ...rest], captions) ?? ''
  }
  const drawnAs = new Map(candidates.map(el => [el, caption(el)]))
  const byText = uniqueBy(candidates, el => drawnAs.get(el) ?? null)
  const treeLabels = uniqueBy(candidates.filter(el => el.classList.contains('treeView-node-label')), el => drawnAs.get(el) ?? null)
  const items = uniqueBy(captionItems(graph), item => item.matchText ? written(item.matchText) : null)
  const byIdentity = uniqueBy(graph.items, item => lineIdentity(graph.typeId, item.text))
  const rich = [...svg.querySelectorAll<SVGGElement>('g.mindmap-node, g.block > g.node, g.task, g.timeline-node')]
  const relations = new Map<string, Element>()
  if (graph.typeId === 'c4' && !modern) {
    const links = [...collapsedRelations(graph).values()]
    const drawn = svg.querySelectorAll('g:not(.person-man) > :is(line, path) + text')
    if (links.length === drawn.length) {
      links.forEach((link, i) => {
        if (caption(drawn[i]) === written(link.label ?? '')) relations.set(link.entityId, drawn[i])
      })
    }
  }
  const nextRelation = numberedIds('@')
  const legacy = modern ? null : legacyMatcher(svg, graph, drawnAs, (item, within) => {
    const source = item.label ?? item.matchText ?? ''
    const text = within ? normalize(drawnSource(source, within)) : written(source)
    return graph.typeId === 'journey' ? [text, normalize(/^(?:(?:title|section)\s+)?([^:]+)/i.exec(item.text)?.[1] ?? '')] : [text]
  })
  const keys = modern ? sourceKeys(graph) : null
  const carriers = new Set(candidates)
  let previous: Element | null | undefined

  for (const item of graph.items) {
    if (!item.matchText?.trim() || (graph.typeId === 'architecture' && (item.label === null || isArchitectureLink(item)))) {
      failed.push(item.entityId)
      continue
    }
    const target = written(item.label ?? item.matchText)
    if (['treeview', 'ishikawa', 'venn', 'cynefin'].includes(graph.typeId) && items.get(target) !== item) {
      failed.push(item.entityId)
      continue
    }
    let el: Element | null | undefined
    const pair = graph.typeId === 'c4' && c4Relation(item.text)
    if (hasInlineCaption(target) && ['mindmap', 'block', 'journey', 'timeline'].includes(graph.typeId)) {
      const matches = rich.filter(group => matchesInlineCaption(group, target))
      if (matches.length === 1 && graph.items.filter(i => i.label && matchesInlineCaption(matches[0], i.label)).length === 1) {
        const group = matches[0]
        group.setAttribute('data-mw-entity', item.entityId)
        nodes.set(item.entityId, group)
        continue
      }
    }
    if (graph.typeId === 'c4beta') {
      const id = /^(?:person|softwareSystem|container|component|group|deploymentNode|infrastructureNode)\s+([\w-]+)/.exec(item.text)?.[1]
      const owners = [...svg.querySelectorAll('g.c4-boundary[data-id], g.c4-shape[data-id]')].filter(owner => owner.getAttribute('data-id') === id)
      const matches = owners.length === 1 ? candidates.filter(candidate => owners[0].contains(candidate) && candidate.matches('.c4-name, .c4-boundary-label') && drawnAs.get(candidate) === target) : []
      el = items.get(target) === item && matches.length === 1 ? matches[0] : null
    } else if (graph.typeId === 'usecase') {
      const decl = /^(?:(actor|systemBoundary)\s+)?([A-Za-z0-9_]+)/.exec(item.text)
      const kind = decl?.[1] === 'actor' ? 'actor' : decl?.[1] === 'systemBoundary' ? 'boundary' : 'usecase'
      const owners = [...svg.querySelectorAll(modern ? '[data-ast][data-id]' : '[data-usecase-id][data-usecase-kind]')].filter(owner => modern
        ? owner.getAttribute('data-id') === decl?.[2] && owner.getAttribute('data-ast')?.startsWith(kind + ':')
        : owner.getAttribute('data-usecase-id') === decl?.[2] && owner.getAttribute('data-usecase-kind') === kind)
      const matches = owners.length === 1 ? candidates.filter(candidate => owners[0].contains(candidate) && drawnAs.get(candidate) === target) : []
      el = items.get(target) === item && matches.length === 1 ? matches[0] : null
    } else if (pair && modern) {
      const group = identities.get(nextRelation('rel:' + pair))?.closest('.c4-relation')
      const labels = candidates.filter(c => group?.contains(c))
      el = labels.find(c => caption(c) === target)
      if (!el && labels.length === 1) {
        splitTechnology(labels[0])
        if (caption(labels[0]) === target) el = labels[0]
      }
    } else if (pair) {
      el = relations.get(item.entityId)
    } else if (!modern && graph.typeId === 'architecture') {
      const key = lineIdentity(graph.typeId, item.text)
      const matches = candidates.filter(candidate => {
        if (drawnAs.get(candidate) !== target || !key || !byIdentity.get(key)) return false
        const service = candidate.closest('g.architecture-service')
        if (key.startsWith('group:')) return !service
        const serviceId = key.replace(':', '-')
        return service?.id === serviceId || service?.id === `${svg.id}-${serviceId}`
      })
      if (matches.length === 1) el = matches[0]
    } else if (graph.typeId === 'treeview') {
      el = treeLabels.get(target)
    } else if (graph.typeId === 'ishikawa') {
      el = byText.get(target)
    } else if (graph.typeId === 'venn') {
      el = byText.get(target)
    } else if (modern) {
      const key = lineIdentity(graph.typeId, item.text)
      const group = identities.get(keys?.get(item.entityId) ?? '')
      if (group) previous = group
      if (key) {
        el = byIdentity.get(key) && identities.get(key)
      } else if (graph.typeId === 'mindmap' && item.text.startsWith('::')) {
        el = previous?.querySelector('.mindmap-icon')
      } else {
        el = [...group?.querySelectorAll('text, span, p, div') ?? []].find(el => carriers.has(el) && caption(el) === target) ??
          (items.get(target) === item ? byText.get(target) : null)
      }
    } else {
      el = legacy ? legacy(item) : candidates.find(c => !claimed.has(c) && caption(c) === target) ??
        candidates.find(c => !claimed.has(c) && c.children.length < 2 && caption(c).startsWith(target) && !captions.includes(caption(c)))
    }
    if (!el) {
      failed.push(item.entityId)
      continue
    }
    claimed.add(el)
    const twin = el.closest('switch')
    if (twin) for (const other of candidates) if (twin.contains(other)) claimed.add(other)
    // tag a small ancestor group when available so hit areas include shapes
    let anchor: Element = el
    const parent = el.closest('g') ?? el.parentElement
    const shared = modern ? parent?.textContent !== el.textContent : graph.typeId !== 'c4' &&
      candidates.some(other => parent?.contains(other) && other.textContent?.trim() && caption(other) !== target)
    if (!pair && parent && parent !== svg && !shared &&
      (parent.textContent?.trim().length ?? 0) <= target.length + 24) {
      anchor = parent
    }
    if (graph.typeId === 'kanban') anchor = el.closest('.items > g.node') ?? anchor
    if (graph.typeId === 'c4beta') anchor = el.closest('g.c4-shape, g.c4-boundary') ?? anchor
    if (graph.typeId === 'c4') {
      const shape = el.closest('g.c4-boundary, g.person-man, g.c4-shape, g[data-ast^="element:"]')
      const link = el.closest('g.edgeLabel')
      const technology = el.nextElementSibling
      anchor = shape ?? anchor
      const drawn = shape ?? link
      const others = drawn ? [...drawn.querySelectorAll('text, .html-label')].filter(text => text !== el)
        : technology?.matches('text') && (pair || anchor === el.parentElement) ? [technology] : []
      for (const other of others) {
        other.setAttribute('data-mw-entity', item.entityId)
        other.setAttribute('data-mw-value', '')
      }
    }
    anchor.setAttribute('data-mw-entity', item.entityId)
    if (anchor !== el) el.setAttribute('data-mw-entity', item.entityId)
    // several chart renderers disable pointer events on labels — re-enable so
    // the item is clickable (an explicit 'auto' wins over an ancestor 'none')
    for (const target of new Set([anchor, el])) {
      const style = (target as HTMLElement | SVGElement).style
      if (style) style.pointerEvents = 'auto'
    }
    if (modern && graph.typeId === 'sankey') {
      const path = el.querySelector<SVGPathElement>(':scope > path')
      if (path && Number(path.getAttribute('stroke-width')) < 14) {
        addEdgeHitOverlay(path, item.entityId, el.parentElement)
      }
    }
    nodes.set(item.entityId, anchor as SVGGElement)
  }

  const result: Correlation<Element> = { nodes, edges, edgeLabels, failed }
  if (graph.typeId === 'timeline') correlateTimelineRows(svg, graph, result)
  if (graph.typeId === 'radar') correlateAxes(svg, graph, result)
  if (graph.typeId === 'architecture') correlateArchitectureLinks(svg, graph, result)
  if (graph.typeId === 'requirement') correlateRequirements(svg, graph, result)
  return { nodes, edges, edgeLabels, failed: result.failed }
}

export interface SequenceCorrelation<Line extends SVGGeometryElement = SVGLineElement> {
  /** participant entity id → every SVG element belonging to it (top + bottom boxes) */
  participants: Map<string, Element[]>
  /** participant entity id → lifeline <line> element */
  lifelines: Map<string, Line>
  /** event entity id → primary element (message line / note rect) */
  events: Map<string, Element>
  /** event entity id → its text element */
  eventTexts: Map<string, Element>
  failed: string[]
}

/**
 * Correlate mermaid's sequence-diagram SVG. Mermaid renders messages, notes and
 * actors in document order, so index matching is reliable; actor elements also
 * carry a `name` attribute we can key on.
 */
export function correlateSequence(svg: SVGSVGElement, graph: SequenceGraph): SequenceCorrelation {
  const participants = new Map<string, Element[]>()
  const lifelines = new Map<string, SVGLineElement>()
  const events = new Map<string, Element>()
  const eventTexts = new Map<string, Element>()
  const failed: string[] = []

  if (hasSourceIdentities(svg)) {
    const groups = uniqueBy(svg.querySelectorAll('g[data-ast]'), el => el.getAttribute('data-ast'))
    for (const { id, entityId } of graph.participants) {
      const group = groups.get(`p:${astId(id)}`)
      const boxes = [...(group?.querySelectorAll('.actor-top, .actor-bottom') ?? [])]
      const line = group?.querySelector<SVGLineElement>('line.actor-line')
      if (!boxes.length || !line) failed.push(entityId)
      if (boxes.length) participants.set(entityId, boxes)
      for (const box of boxes) box.setAttribute('data-mw-entity', entityId)
      if (line) {
        lifelines.set(entityId, line)
        line.setAttribute('data-mw-entity', entityId)
      }
    }
    const next = numberedIds()
    let note = 0
    const keys = graph.events.map(({ stmt }) => stmt.kind === 'message'
      ? next(`m:${astId(stmt.source)}>${astId(stmt.target)}`)
      : `note:${++note}`)
    const match = matchedGroups(groups, keys)
    const laidOut = svg.getBoundingClientRect().width !== 0
    for (const [index, { entityId }] of graph.events.entries()) {
      const group = match(keys[index])
      const shape = group?.querySelector('.messageLine0, .messageLine1, rect.note')
      const text = group?.querySelector('.messageText, .noteText')
      if (!group || !shape) {
        failed.push(entityId)
        continue
      }
      events.set(entityId, shape)
      group.setAttribute('data-mw-entity', entityId)
      shape.setAttribute('data-mw-entity', entityId)
      if (text) {
        eventTexts.set(entityId, text)
        text.setAttribute('data-mw-entity', entityId)
      }
      if (laidOut) for (const drawing of group.querySelectorAll<SVGGElement>(DRAWN_LABEL_PARTS)) fillDrawnPartBox(drawing)
    }
    return { participants, lifelines, events, eventTexts, failed }
  }

  // --- participants: mermaid stamps `name="<id>"` on actor rects/paths/lines
  for (const p of graph.participants) {
    const els = [...svg.querySelectorAll(`[name="${CSS.escape(p.id)}"]`)]
    if (els.length) {
      participants.set(p.entityId, els)
      for (const el of els) el.setAttribute('data-mw-entity', p.entityId)
      // also tag the text label drawn next to each actor element
      for (const el of els) {
        const g = el.parentElement
        if (g && (g as Element).tagName === 'g') (g as Element).setAttribute('data-mw-entity', p.entityId)
      }
    } else {
      failed.push(p.entityId)
    }
  }

  // --- lifelines: match by x proximity to each participant's box (DOM order
  // of `line.actor-line` is NOT guaranteed to follow declaration order).
  // Skip only the lifeline matching when the SVG isn't laid out yet (mounted
  // under a `display:none` ancestor): every `getBoundingClientRect()`
  // returns all-zero rects, so every participant would collapse onto
  // whichever lifeline appears first in DOM order. Leaving `lifelines` empty
  // degrades to no lifeline hover on this pass; messages and notes
  // (index-based) still correlate below.
  if (svg.getBoundingClientRect().width !== 0) {
    const lifelineEls = [...svg.querySelectorAll<SVGLineElement>('line.actor-line, .actor-line')]
    for (const p of graph.participants) {
      const els = participants.get(p.entityId)
      if (!els?.length) continue
      const box = (els[0] as SVGGraphicsElement).getBoundingClientRect()
      const cx = box.left + box.width / 2
      let best: SVGLineElement | null = null
      let bestDist = Infinity
      for (const l of lifelineEls) {
        const r = l.getBoundingClientRect()
        const d = Math.abs(r.left + r.width / 2 - cx)
        if (d < bestDist) {
          bestDist = d
          best = l as SVGLineElement
        }
      }
      if (best && bestDist < 40) lifelines.set(p.entityId, best)
    }
  }

  const named = [...svg.querySelectorAll('line.actor-line[name]')]
  for (const box of svg.querySelectorAll('.actor-bottom')) {
    if (box.closest('[data-mw-entity]')) continue
    const group = [...svg.children].find(child => child.contains(box))
    const x = Number(group?.querySelector('text.actor')?.getAttribute('x'))
    const line = named.find(el => Math.abs(Number(el.getAttribute('x1')) - x) < 1)
    const p = line && graph.participantById.get(line.getAttribute('name') ?? '')
    if (!group || !p) continue
    group.setAttribute('data-mw-entity', p.entityId)
    participants.get(p.entityId)?.push(box)
  }

  // --- messages: text.messageText + messageLine paths, both in message order
  const messages = graph.events.filter((e) => e.kind === 'message')
  const msgTexts = [...svg.querySelectorAll('text.messageText, :scope > foreignObject:has(.katex)')].filter(el =>
    el.localName === 'text' || el.nextElementSibling?.matches('.messageLine0, .messageLine1'))
  const msgLines = [...svg.querySelectorAll('.messageLine0, .messageLine1')]
  let nextText = 0
  messages.forEach((ev, i) => {
    const line = msgLines[i]
    if (line) {
      events.set(ev.entityId, line)
      line.setAttribute('data-mw-entity', ev.entityId)
    } else {
      failed.push(ev.entityId)
    }
    while (nextText < msgTexts.length) {
      const text = msgTexts[nextText]
      if (msgTexts.length !== messages.length &&
        (!line || !(text.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING))) break
      if (!eventTexts.has(ev.entityId)) eventTexts.set(ev.entityId, text)
      text.setAttribute('data-mw-entity', ev.entityId)
      nextText++
      if (msgTexts.length === messages.length) break
    }
  })

  const notes = graph.events.filter((e) => e.kind === 'note')
  const noteRects = [...svg.querySelectorAll('.note')]
  notes.forEach((ev, i) => {
    const rect = noteRects[i]
    if (!rect) {
      failed.push(ev.entityId)
      return
    }
    events.set(ev.entityId, rect)
    rect.setAttribute('data-mw-entity', ev.entityId)
    const group = rect.parentElement
    if (group?.tagName !== 'g') return
    group.setAttribute('data-mw-entity', ev.entityId)
    const lines = group.querySelectorAll('.noteText')
    if (lines[0]) eventTexts.set(ev.entityId, lines[0])
    for (const line of lines) line.setAttribute('data-mw-entity', ev.entityId)
  })

  return { participants, lifelines, events, eventTexts, failed }
}
