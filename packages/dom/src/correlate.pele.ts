import { labelDisplayText, parseSankeyRow } from '@visimer/core/base'
import type { LineItem, LineItemsGraph, ParseResult, SequenceGraph } from '@visimer/core'
import { isMarkdown, matchesLines, matchingCaption, svgLines, shownText, withoutEmphasis } from './label-content'
import { markdownRuns } from './markdown-label'
import type { SequenceCorrelation } from './correlate'
import {
  addEdgeHitOverlay, c4Relation, captionItems, collapsedRelations, correlateArchitectureLinks, correlateAxes, correlateDescriptions, correlateRequirements, correlateStateNotes, correlateTimelineRows,
  drawnName, esc, flowLinks, ownTasks, sourceKeys, stateLinks, uniqueBy, type Correlation,
} from './correlate'

export function peleCaption(text: string) {
  return text.replace(/fa[bdklrs]?:fa-[\w-]+/g, '').replace(/\s+/g, ' ').trim()
}

function textKey(value: string) {
  return value.replace(/<br\s*\/?\s*>/gi, ' ').replace(/[ \t\n\r]+/g, ' ').trim()
}

function captionKey(label: string) {
  const runs = isMarkdown(label) ? markdownRuns(label.slice(1, -1)) : null
  return textKey(runs ? runs.map(run => run.text).join('') : label)
}

function labelText(el: Element) {
  return textKey(svgLines(el).join(' '))
}

function memberKey(text: string) {
  return textKey(text).replace(/\)\s*:?\s*/, ')')
}

function dataId(el: Element) {
  return el.getAttribute('data-id')
}

function tag(el: Element, id: string) {
  el.setAttribute('data-mw-entity', id)
}

interface Target {
  entityId: string
  key: string
}

function matchNodes(svg: SVGSVGElement, result: Correlation<Element>, selector: string, targets: Target[]) {
  const groups = uniqueBy(svg.querySelectorAll(selector), dataId)
  const owners = uniqueBy(targets, t => t.key)
  for (const { key, entityId } of targets) {
    const group = owners.get(key) && groups.get(key)
    if (!group) {
      result.failed.push(entityId)
      continue
    }
    tag(group, entityId)
    result.nodes.set(entityId, group)
  }
}

function matchEdges(
  svg: SVGSVGElement,
  result: Correlation<Element>,
  selector: string,
  links: (Target & { label: string | null; labelOnly?: boolean })[],
  groupKey = dataId,
) {
  const groups = uniqueBy(svg.querySelectorAll(selector), groupKey)
  const owners = uniqueBy(links.filter(link => !link.labelOnly), t => t.key)
  const labelOwners = uniqueBy(links, t => t.key)
  const labels = uniqueBy(svg.querySelectorAll<SVGGElement>('g.pele-edge-label'), dataId)
  for (const { key, entityId, label, labelOnly } of links) {
    const group = !labelOnly && owners.get(key) ? groups.get(key) : null
    const id = group ? dataId(group) : labelOnly && labelOwners.get(key) ? key : null
    const paths = group?.querySelectorAll<SVGPathElement>(':scope > path:not(.pele-marker, [data-mw-hit-overlay])')
    if (paths?.length === 1 && id) {
      const path = paths[0]
      tag(path, entityId)
      result.edges.set(entityId, path)
      addEdgeHitOverlay(path, entityId)
    } else if (!labelOnly) {
      result.failed.push(entityId)
      continue
    }
    const text = id && label && labels.get(id)
    const lines = text && svgLines(text.querySelector('text') ?? text)
    if (text && lines && label && [label, withoutEmphasis(label), label.replaceAll('\\n', ' ')].some(label => matchesLines(lines, peleCaption(captionKey(label))))) {
      tag(text, entityId)
      result.edgeLabels.set(entityId, text)
    } else if (labelOnly) result.failed.push(entityId)
  }
}

export function correlatePele(svg: SVGSVGElement, parsed: ParseResult): Correlation<Element> {
  const result: Correlation<Element> = { nodes: new Map(), edges: new Map(), edgeLabels: new Map(), failed: [] }
  const { flowchart, state, classGraph, er, pie, gantt } = parsed
  if (flowchart) {
    matchNodes(svg, result, 'g.pele-node', flowchart.nodes.map(n => ({ entityId: n.entityId, key: n.id })))
    matchNodes(svg, result, 'g.pele-cluster', flowchart.subgraphs.map(n => ({ entityId: n.entityId, key: n.id })))
    const titles = uniqueBy(svg.querySelectorAll('g.pele-cluster-title'), dataId)
    for (const sg of flowchart.subgraphs) {
      const title = titles.get(sg.id)
      if (title && result.nodes.has(sg.entityId)) tag(title, sg.entityId)
    }
    const links = flowLinks(flowchart).map(edge => ({
      key: edge.key, entityId: edge.entityId, label: edge.label && labelDisplayText(edge.label), labelOnly: edge.seg.line === 'invisible',
    }))
    matchEdges(svg, result, 'g.pele-edge', links)
  } else if (state) {
    correlateStateNotes(svg, state, result)
    matchNodes(svg, result, 'g.pele-node:not(.pele-state-start, .pele-state-end), g.pele-state-composite',
      state.states.map(n => ({ entityId: n.entityId, key: n.id })))
    correlateDescriptions(state, result)
    if (svg.querySelectorAll('g.pele-transition').length === state.transitions.length) {
      matchEdges(svg, result, 'g.pele-transition', stateLinks(state))
    } else {
      result.failed.push(...state.transitions.map(t => t.entityId))
    }
  } else if (classGraph) {
    matchNodes(svg, result, 'g.pele-node.pele-class', classGraph.classes.map(n => ({ entityId: n.entityId, key: n.id })))
    for (const cls of classGraph.classes) {
      const group = result.nodes.get(cls.entityId)
      if (!group) continue
      const rows = group.querySelectorAll('text.pele-member')
      const byText = uniqueBy(rows, row => memberKey(labelText(row)))
      const members = uniqueBy(cls.members, member => memberKey(member.displayText))
      if (rows.length !== cls.members.length) continue
      for (const member of cls.members) {
        const key = memberKey(member.displayText)
        const row = members.get(key) && byText.get(key)
        if (!row || !row.classList.contains('pele-' + member.kind)) continue
        row.setAttribute('data-mw-member-class', cls.id)
        row.setAttribute('data-mw-member-line', String(member.lineIndex))
      }
    }
    const relations = classGraph.relations
    const keys = relations.map(r => 'id_' + r.source + '_' + r.target)
    const pairs = new Map<string, string>()
    for (const [index, rel] of relations.entries()) {
      const pair = rel.source + '>' + rel.target
      const key = keys[index]
      pairs.set(key, (pairs.get(key) ?? pair) === pair ? pair : '')
    }
    const selector = 'g.pele-edge.pele-relation'
    if (svg.querySelectorAll(selector).length === relations.length) {
      matchEdges(svg, result, selector, relations.map((rel, i) => ({
        ...rel, key: pairs.get(keys[i]) ? keys[i] + '_' + (rel.order + 1) : '',
      })))
    } else result.failed.push(...relations.map(rel => rel.entityId))
  } else if (er) {
    matchNodes(svg, result, 'g.pele-node.pele-entity', er.entities.map(n => ({ entityId: n.entityId, key: n.id })))
    for (const entity of er.entities) {
      const group = result.nodes.get(entity.entityId)
      if (!group) continue
      const cells = [...group.querySelectorAll('g.pele-er-attributes > text')]
      const rowOf = (cell: Element) => cell.getAttribute('y') ?? cell.querySelector('tspan')?.getAttribute('y') ?? null
      const names = cells.filter(cell => cell.classList.contains('pele-er-name'))
      if (names.length !== entity.attributes.length) continue
      const byName = uniqueBy(names, labelText)
      const byY = uniqueBy(names, rowOf)
      const attributes = uniqueBy(entity.attributes, attr => attr.cells?.name.replace(/^`(.*)`$/, '$1') ?? null)
      for (const [name, attr] of attributes) {
        const row = byName.get(name) ?? byName.get(withoutEmphasis(name))
        const y = row && rowOf(row)
        if (!attr || !y || !byY.get(y)) continue
        for (const cell of cells.filter(cell => rowOf(cell) === y)) {
          cell.setAttribute('data-mw-attr-entity', entity.id)
          cell.setAttribute('data-mw-attr-line', String(attr.lineIndex))
        }
      }
    }
    const end = (name: string) => `(?:entity-${esc(name)}-\\d+|${esc(name)})`
    matchEdges(svg, result, 'g.pele-er-identifying, g.pele-er-non-identifying', er.relations.map(r => ({ ...r, key: r.entityId })), el => {
      const id = dataId(el) ?? ''
      const relation = er.relations.find(r => id.endsWith('_' + r.order))
      return relation && new RegExp(`^id_${end(relation.source)}_${end(relation.target)}_${relation.order}$`).test(id) ? relation.entityId : null
    })
  } else if (pie) {
    matchNodes(svg, result, 'path.pele-slice', pie.slices.map(s => ({ entityId: s.entityId, key: s.label })))
    const legends = uniqueBy(svg.querySelectorAll('g.pele-legend-item'), dataId)
    const names = uniqueBy(pie.slices, slice => slice.label)
    for (const { entityId, label } of pie.slices) {
      const legend = names.get(label) && legends.get(label)
      if (!legend) continue
      tag(legend, entityId)
      if (result.nodes.has(entityId)) continue
      result.nodes.set(entityId, legend)
      result.failed = result.failed.filter(id => id !== entityId)
    }
  } else if (gantt) {
    const drawn = [...svg.querySelectorAll('g.pele-task')].flatMap(group => {
      const label = group.querySelector('.pele-label')
      return label ? [{ group, id: dataId(group) ?? '', name: labelText(label) }] : []
    })
    for (const { task, bar } of ownTasks(gantt, drawn, (text, name) => drawnName(text) === drawnName(name))) {
      if (!bar) {
        result.failed.push(task.entityId)
        continue
      }
      tag(bar.group, task.entityId)
      result.nodes.set(task.entityId, bar.group)
    }
  } else if (parsed.lineItems) {
    matchItems(svg, result, parsed.lineItems)
    if (parsed.lineItems.typeId === 'timeline') correlateTimelineRows(svg, parsed.lineItems, result)
    if (parsed.lineItems.typeId === 'radar') correlateAxes(svg, parsed.lineItems, result)
    if (parsed.lineItems.typeId === 'requirement') correlateRequirements(svg, parsed.lineItems, result)
    if (parsed.lineItems.typeId === 'architecture') correlateArchitectureLinks(svg, parsed.lineItems, result)
  }
  return result
}

const surfaces: Record<string, string> = {
  kanban: 'g.pele-card, g.pele-column',
  gitgraph: 'g.pele-commit, g.pele-branch',
  journey: 'g.pele-task, g.pele-section, text.pele-title',
  timeline: 'g.pele-event, text.pele-title',
  sankey: 'path.pele-sankey-link',
  mindmap: 'g.pele-node',
  treemap: 'g.pele-node',
  radar: 'g.pele-axis-label, g.pele-legend-item',
  xychart: 'text.pele-title',
  architecture: 'g.pele-service, g.pele-cluster',
  requirement: 'g.pele-node',
  c4: 'g.pele-node, g.pele-edge-label, g.pele-c4-boundary, g.pele-c4-node',
  block: 'g.pele-node, g.pele-cluster',
  quadrant: 'circle.pele-point',
}

function itemKey(type: string, item: LineItem) {
  if (type === 'architecture') return /^(?:service|group)\s+([\w-]+)/.exec(item.text)?.[1] ?? null
  if (type === 'c4') {
    const pair = c4Relation(item.text)
    if (pair) return 'rel:' + pair.replace('->', '-')
    const node = /^\w+\(\s*([\w-]+)\s*,/.exec(item.text)
    return node ? 'node:' + node[1] : null
  }
  if (type === 'sankey') {
    const row = parseSankeyRow(item.text)
    return row ? row.source + '->' + row.target : null
  }
  if (type === 'block') return /^(?!space$)([\w-]+)(?:$|[({[<])/.exec(item.text)?.[1] ?? null
  return item.matchText && textKey(item.matchText)
}

function groupsByKey(svg: SVGSVGElement, graph: LineItemsGraph) {
  const nodes = uniqueBy(svg.querySelectorAll<SVGElement>('g.pele-node, g.pele-column'), dataId)
  const tasks = svg.querySelectorAll<SVGElement>('g.pele-task')
  const periods = svg.querySelectorAll('g.pele-period')
  const sections = uniqueBy(svg.querySelectorAll<SVGElement>('g.pele-section'), dataId)
  const groups = new Map<string, SVGElement>()
  for (const [id, key] of sourceKeys(graph)) {
    const [, kind, name] = /^(n|t|ev|s):(.+)$/.exec(key) ?? []
    const [first, second] = (name ?? '').split('.').map(Number)
    const group = kind === 'n' ? nodes.get(decodeURIComponent(name))
      : kind === 's' ? sections.get(decodeURIComponent(name))
      : kind === 't' ? tasks[first - 1]
      : kind === 'ev' ? periods[first - 1]?.querySelectorAll<SVGElement>('g.pele-event')[second - 1] : null
    if (group) groups.set(id, group)
  }
  return groups
}

function matchItems(svg: SVGSVGElement, result: Correlation<Element>, graph: LineItemsGraph) {
  const type = graph.typeId
  const selector = surfaces[type]
  if (!selector) return
  const captions = graph.items.map(item => textKey(item.label ?? ''))
  const candidates = uniqueBy(svg.querySelectorAll<SVGElement>(selector), el => {
    if (type === 'c4') {
      const id = dataId(el)
      return id && (el.matches('.pele-edge-label') ? 'rel:' : 'node:') + id
    }
    if (el.matches('text')) return matchingCaption(svgLines(el), captions)
    if (['kanban', 'timeline', 'mindmap', 'radar'].includes(type)) {
      const lines = [...el.querySelectorAll('text:not(.pele-count, .pele-assigned, .pele-ticket)')].filter(t => t.closest(selector) === el).flatMap(svgLines)
      return matchingCaption(lines, captions)
    }
    return dataId(el)
  })
  const last = type === 'c4' ? collapsedRelations(graph) : null
  const items = uniqueBy(captionItems(graph), item => {
    const pair = last && c4Relation(item.text)
    return pair && last.get(pair) !== item ? null : itemKey(type, item)
  })
  const points = uniqueBy(svg.querySelectorAll('.pele-point-labels text'), labelText)
  const owned = groupsByKey(svg, graph)
  for (const item of graph.items) {
    const key = itemKey(type, item)
    const own = owned.get(item.entityId)
    const lines = [...own?.querySelectorAll('text:not(.pele-count, .pele-assigned, .pele-ticket)') ?? []]
      .filter(text => text.closest('.pele-node, .pele-column, .pele-section') === own).flatMap(svgLines)
    const drawn = [textKey, captionKey].some(shown => matchesLines(lines, shown(item.label ?? '')))
    const group = key && lines.length && drawn ? own : key && items.get(key) === item && candidates.get(key)
    if (!key || !group) {
      result.failed.push(item.entityId)
      continue
    }
    tag(group, item.entityId)
    group.style.pointerEvents = 'auto'
    result.nodes.set(item.entityId, group)
    if (type === 'sankey') addEdgeHitOverlay(group, item.entityId, group.parentElement)
    const point = points.get(key)
    if (point) tag(point, item.entityId)
  }
}

export function peleDecoration(text: Element) {
  return text.matches('.pele-cluster-title > text:not(.pele-cluster-label), .pele-column > text.pele-count')
}

export function correlatePeleSequence(svg: SVGSVGElement, graph: SequenceGraph): SequenceCorrelation<SVGPathElement> {
  const participants = new Map<string, Element[]>()
  const lifelines = new Map<string, SVGPathElement>()
  const events = new Map<string, Element>()
  const eventTexts = new Map<string, Element>()
  const failed: string[] = []
  const tops = uniqueBy(svg.querySelectorAll('.pele-actor:not(.pele-actor-footer)'), dataId)
  const bottoms = uniqueBy(svg.querySelectorAll('.pele-actor-footer'), dataId)
  const lines = uniqueBy(svg.querySelectorAll<SVGPathElement>('path.pele-lifeline'), dataId)
  const visible = svg.getBoundingClientRect().width !== 0
  for (const { id, entityId } of graph.participants) {
    const top = tops.get(id)
    const bottom = bottoms.get(id)
    if (!top) {
      failed.push(entityId)
      continue
    }
    const twins = bottom ? [top, bottom] : [top]
    participants.set(entityId, twins)
    for (const el of twins) tag(el, entityId)
    const line = lines.get(id)
    if (line && visible) lifelines.set(entityId, line)
  }
  const labels = uniqueBy(svg.querySelectorAll('g.pele-edge-label'), dataId)
  const captions = {
    note: graph.events.filter(ev => ev.kind === 'note').map(ev => textKey(ev.stmt.text)),
    message: graph.events.filter(ev => ev.kind === 'message').map(ev => textKey(ev.stmt.text)),
  }
  const drawnCaption = (group: Element) => {
    const note = group.matches('.pele-note')
    const label = note ? group : labels.get(dataId(group) ?? '')
    const text = label?.querySelector('text')
    if (!text) return null
    const kind = note ? 'note' : 'message'
    const caption = matchingCaption(svgLines(text), captions[kind])
    return caption ? kind + ':' + caption : null
  }
  const order = (group: Element) => Number(/\d+/.exec(dataId(group) ?? '')?.[0] ?? NaN)
  const rendered = new Map<string, Element[]>()
  for (const group of svg.querySelectorAll('g.pele-message, g.pele-note')) {
    const caption = drawnCaption(group)
    if (caption) rendered.set(caption, [...rendered.get(caption) ?? [], group])
  }
  const key = (ev: SequenceGraph['events'][number]) => {
    const written = ev.kind + ':' + textKey(ev.stmt.text)
    return rendered.has(written) ? written : ev.kind + ':' + textKey(shownText(ev.stmt.text))
  }
  const owned = new Map<string, Element>()
  const byKey = new Map<string, SequenceGraph['events']>()
  for (const ev of graph.events) byKey.set(key(ev), [...byKey.get(key(ev)) ?? [], ev])
  for (const [caption, evs] of byKey) {
    const drawnGroups = rendered.get(caption) ?? []
    if (drawnGroups.length !== evs.length || drawnGroups.some(group => Number.isNaN(order(group))) ||
      new Set(drawnGroups.map(dataId)).size !== drawnGroups.length) continue
    const sorted = [...drawnGroups].sort((a, b) => order(a) - order(b))
    evs.forEach((ev, i) => owned.set(ev.entityId, sorted[i]))
  }
  const messages = graph.events.filter(ev => ev.kind === 'message')
  const drawn = [...svg.querySelectorAll('g.pele-message')]
  for (const ev of graph.events) {
    const id = ev.entityId
    const group = owned.get(id)
    const message = ev.kind === 'message'
    const shape = group?.querySelector(message ? 'path:not(.pele-marker, [data-mw-hit-overlay])' : 'rect')
    const label = message ? labels.get(group?.getAttribute('data-id') ?? '') : group
    const text = label?.querySelector('text')
    if (!group || !shape || !label || !text) {
      const unlabelled = message && !textKey(ev.stmt.text) && drawn.length === messages.length ? drawn[messages.indexOf(ev)] : null
      const line = unlabelled?.querySelector('path:not(.pele-marker, [data-mw-hit-overlay])')
      if (unlabelled && !labels.has(dataId(unlabelled) ?? '') && line instanceof SVGPathElement) {
        events.set(id, line)
        for (const el of [unlabelled, line]) tag(el, id)
        addEdgeHitOverlay(line, id)
      } else failed.push(id)
      continue
    }
    events.set(id, shape)
    eventTexts.set(id, text)
    for (const el of [group, shape, label, text]) tag(el, id)
    if (shape instanceof SVGElement && message) addEdgeHitOverlay(shape, id)
  }
  return { participants, lifelines, events, eventTexts, failed }
}
