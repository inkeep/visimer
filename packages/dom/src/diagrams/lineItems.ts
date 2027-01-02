import type { PopoverAction } from '../popover'
import { ICONS } from '../icons'
import { gitBranch, gitCaptionItems, mainBranch, parseSankeyRow } from '@visimer/core/base'
import type { ParseResult } from '@visimer/core'
import * as engines from '@visimer/core/diagrams/lineItems'
import { astId, correlateLineItems, uniqueBy, type Correlation } from '../correlate'
import type { ActionContext, CanvasDiagram, DiagramActions } from '../diagram'
import { matching } from '../matching'
import { correlatePacket } from '../packet'
import type { RendererAdapter } from '../renderer'
import { correlateTreemap } from '../treemap'
import { correlateCynefin } from '../cynefin'
import { correlateZenUml } from '../zenuml'
import { correlateWardley } from '../wardley'
import { correlateRadarTargets } from '../radar-insert'
import { requestSankeyFlow } from '../sankey-prompt'
import { requestQuadrantPoint } from '../quadrant-prompt'
import { correlateBareGitCommits } from '../gitgraph-insert'

const ADD_TITLES: Record<string, { childOf?: string; after?: string }> = {
  architecture: { childOf: 'Add service in group', after: 'Add service beside' },
  block: { after: 'Add block beside' },
  journey: { childOf: 'Add task to section', after: 'Add task after' },
  treemap: { childOf: 'Add child', after: 'Add sibling' },
  wardley: { after: 'Add component nearby' },
  cynefin: { childOf: 'Add item in domain', after: 'Add item in domain' },
  venn: { childOf: 'Add overlap', after: 'Add set' },
  treeview: { childOf: 'Add child (Tab)', after: 'Add sibling (Shift+Enter)' },
  mindmap: { childOf: 'Add child (Tab)', after: 'Add sibling (Shift+Enter)' },
  kanban: { childOf: 'Add card', after: 'Add card below' },
  timeline: { after: 'Add event' },
  usecase: { childOf: 'Add use case', after: 'Add actor' },
  c4beta: { childOf: 'Add element inside', after: 'Add similar element' },
}

function sankeyAddAction(view: ActionContext, id: string): PopoverAction | null {
  const drawn = view.selectedElement(id)?.getAttribute('data-mw-sankey-name') ?? (id.startsWith('sankey-node:') ? normalize(id.slice('sankey-node:'.length)) : null)
  const candidates = [...new Set(view.editor.result.lineItems!.items.flatMap(row => {
    const parsed = parseSankeyRow(row.text)
    return parsed ? [parsed.source, parsed.target] : []
  }).filter(name => normalize(name) === drawn))]
  const source = candidates.length === 1 ? candidates[0] : null
  if (!source) return null
  const used = new Set(view.editor.result.lineItems!.items.flatMap(row => {
    const parsed = parseSankeyRow(row.text)
    return parsed ? [parsed.source, parsed.target] : []
  }))
  const firstWords = new Set([...used].map(name => normalize(name).split(' ')[0]))
  let probe = 'VisimerTarget'
  for (let n = 2; firstWords.has(probe); n++) probe = `VisimerTarget${n}`
  if (!view.editor.preview({ type: 'sankey.addFlow', source, target: probe, value: 1 })) return null
  return { icon: ICONS.branchPlus, title: 'Add flow from this node', onClick: () => {
    const original = view.editor.code
    const targets = [...new Set(view.editor.result.lineItems!.items.flatMap(row => {
      const parsed = parseSankeyRow(row.text)
      return parsed ? [parsed.source, parsed.target] : []
    }))].filter(name => name !== source && !!view.editor.preview({ type: 'sankey.addFlow', source, target: name, value: 1 }))
    view.openPrompt((host, closed) => requestSankeyFlow(host, source, targets, cancel => {
      const interrupted = () => { cancel(); view.discardPrompt('flow insertion') }
      const offChange = view.editor.on('change', interrupted)
      const offSelection = view.editor.on('selectionChange', event => { if (event.entityIds.length !== 1 || event.entityIds[0] !== id) interrupted() })
      return () => { offChange(); offSelection() }
    }, (target, value) => target !== target.trim() ? 'Remove leading or trailing spaces from the target.' : !view.isReadOnly() && original === view.editor.code && view.editor.preview({ type: 'sankey.addFlow', source, target, value }) ? null : 'Enter a valid target and positive value; duplicate flows and flows that create a cycle are not supported.',
    (target, value) => view.dispatch({ type: 'sankey.addFlow', source, target, value }, 'add this flow', () => view.editor.clearSelection('canvas')), closed))
  } }
}

const actions: DiagramActions = (view, id, rename, del) => {
  if (view.editor.result.lineItems?.typeId === 'sankey' && id.startsWith('sankey-node:')) {
    const add = sankeyAddAction(view, id)
    return add ? [add] : []
  }
  if (view.editor.result.lineItems && id.startsWith('item:')) {
    const item = view.editor.result.lineItems.items.find(item => item.entityId === id)
    if (!item) return [del]
    const typeId = view.editor.result.lineItems.typeId
    const protectedHierarchy = ['treeview', 'ishikawa', 'usecase', 'c4beta', 'venn', 'cynefin', 'zenuml', 'wardley'].includes(typeId)
    const editLine: PopoverAction = { icon: ICONS.code, title: 'Edit line', onClick: () => view.editLine() }
    const titles = typeId === 'ishikawa'
      ? item === view.editor.result.lineItems.items[0]
        ? { childOf: 'Add cause (Tab)' }
        : { childOf: 'Add subcause (Tab)', after: 'Add sibling cause (Shift+Enter)' }
      : typeId === 'zenuml' ? { after: item.text.includes('->') ? 'Add message after' : 'Add participant after' } : ADD_TITLES[typeId]
    const adds: PopoverAction[] = []
    if (typeId === 'sankey') {
      const add = sankeyAddAction(view, id)
      if (add) adds.push(add)
    }
    if (typeId === 'quadrant') {
      const op = { type: 'quadrant.addPoint' as const, after: id }
      const preview = view.editor.preview(op)
      const coordinate = preview && /\[\s*(\d*\.?\d+)\s*,\s*(\d*\.?\d+)\s*\]/.exec(preview.split('\n')[item.lineIndex + 1] ?? '')
      if (coordinate) adds.push({ icon: ICONS.listPlus, title: 'Add point nearby', onClick: () => {
        const original = view.editor.code
        view.openPrompt((host, closed) => requestQuadrantPoint(host, Number(coordinate[1]), Number(coordinate[2]), cancel => {
          const interrupted = () => { cancel(); view.discardPrompt('point insertion') }
          const offChange = view.editor.on('change', interrupted)
          const offSelection = view.editor.on('selectionChange', event => { if (event.entityIds.length !== 1 || event.entityIds[0] !== id) interrupted() })
          return () => { offChange(); offSelection() }
        }, (x, y) => !view.isReadOnly() && original === view.editor.code && view.editor.preview({ ...op, x, y }) ? null : 'Choose coordinates from 0 to 1 that do not overlap an existing point.',
        (x, y) => view.addAndType(after => ({ ...op, after, x, y })), closed))
      } })
    }
    if (typeId === 'gitgraph') {
      const captionMerge = /^merge\s/.test(item.text) && !/\b(?:id|tag)\s*:\s*"/.test(item.text) && gitCaptionItems(view.editor.result.lineItems).some(row => row.entityId === id)
      const branch = captionMerge && view.selectedElement(id) ? gitBranch(item.text)?.label : undefined
      const op = { type: 'gitgraph.addCommit' as const, after: id, ...(branch ? { branch } : {}) }
      const config = view.mermaidConfig.gitGraph
      const configured = config && typeof config === 'object' && 'mainBranchName' in config ? config.mainBranchName : undefined
      const sourceMain = mainBranch({ code: view.editor.code, lines: view.editor.result.lines, graph: view.editor.result.lineItems })?.name ?? 'main'
      if ((!captionMerge || branch) && (typeof configured !== 'string' || configured === sourceMain) && view.editor.preview(op)) adds.push({ icon: ICONS.listPlus, title: 'Commit on this branch', onClick: () => view.addAndType(after => ({ ...op, after })) })
    }
    if (typeId === 'c4') {
      for (const kind of ['person', 'system'] as const) {
        const op = { type: 'li.addC4', anchor: id, kind } as const
        if (view.editor.preview(op)) adds.push({ scopeSensitiveInsertion: true, glyph: kind === 'person' ? '+ Person' : '+ System', title: `Add ${kind}`, onClick: () => view.addAndType(anchor => ({ type: 'li.addC4', anchor, kind })) })
      }
    }
    if (typeId === 'requirement') {
      for (const kind of ['requirement', 'element'] as const) {
        const op = { type: 'li.addRequirement', after: id, kind } as const
        if (view.editor.preview(op)) adds.push({ scopeSensitiveInsertion: true, glyph: kind === 'requirement' ? '+ Requirement' : '+ Element', title: `Add ${kind}`, onClick: () => view.addAndType(after => ({ type: 'li.addRequirement', after, kind })) })
      }
    }
    if (typeId === 'packet' && view.editor.preview({ type: 'li.addPacketField', itemId: id, width: 8 })) {
      const source = view.editor.code
      const guard = JSON.stringify(view.editor.result.lineItems.items.map(row => row.text))
      adds.push({ icon: ICONS.listPlus, title: 'Next field', panel: { title: 'Bits', belowToolbar: true, items: [1, 8, 16, 32].map(width => ({
        glyph: `${width}`, title: `${width} bit${width === 1 ? '' : 's'}`, guard,
        onClick: () => { if (!view.isReadOnly() && view.editor.code === source && view.editor.selection.length === 1 && view.editor.selection[0] === id) view.addPacketField(id, width) },
      })) } })
    }
    if (typeId === 'radar' && view.editor.preview({ type: 'li.addRadarSeries', itemId: id })) {
      const guard = item.text
      adds.push({ icon: ICONS.listPlus, title: 'Add series', guard, onClick: () => view.addRadarSeries(id) })
    }
    if (typeId === 'wardley') {
      const position = /\[\s*(\d+\.\d+)\s*,\s*(\d+\.\d+)\s*\]/.exec(item.text)
      if (position) {
        for (const [axis, current] of [['visibility', position[1]], ['evolution', position[2]]] as const) {
          adds.push({ glyph: axis === 'visibility' ? 'V' : 'E', title: `Edit ${axis}`, ariaLabel: `Edit ${axis}`, onClick: () => view.editValue(current, {
            entityId: id, structural: true, operation: value => ({ type: 'li.setPosition', itemId: id, axis, value }),
            row: { line: item.lineIndex, read: (result, line) => {
              const text = result.lineItems?.items.find(row => row.lineIndex === line)?.text ?? ''
              const values = /\[\s*(\d+\.\d+)\s*,\s*(\d+\.\d+)\s*\]/.exec(text)
              return values?.[axis === 'visibility' ? 1 : 2] ?? null
            } },
          }, `Edit ${axis} (0 to 1)`) })
        }
      }
    }
    if (titles?.childOf && view.editor.preview({ type: 'li.addItem', childOf: id })) {
      adds.push({ scopeSensitiveInsertion: typeId === 'architecture' || typeId === 'block', icon: ICONS.branchPlus, title: titles.childOf, onClick: () => view.addItem('childOf') })
    }
    if (titles?.after && view.editor.preview({ type: 'li.addItem', after: id })) {
      adds.push({ scopeSensitiveInsertion: typeId === 'architecture' || typeId === 'block', icon: ICONS.listPlus, title: titles.after, onClick: () => view.addItem('after') })
    }
    if (typeId === 'wardley' && item.label) {
      const graph = view.editor.result.lineItems
      const linked = new Set(graph.wardleyLinks?.filter(edge => edge.source === item.label).map(edge => edge.target))
      const coordinates = (text: string) => /\[\s*(\d+\.\d+)\s*,\s*(\d+\.\d+)\s*\]/.exec(text)?.slice(1).map(Number)
      const source = coordinates(item.text)
      const targets = graph.items.filter(row => {
        const target = coordinates(row.text)
        return row.entityId !== id && !view.isChanging(row.entityId) && !!row.label && !linked.has(row.label) && source && target && (source[0] !== target[0] || source[1] !== target[1])
      })
      if (targets.length) adds.push({ icon: ICONS.arrowRight, title: 'Connect to', panel: {
        title: 'Connect to', sections: [{ columns: 1, items: targets.map(row => ({
          title: `Connect to ${row.label}`, label: row.label!, targetId: row.entityId, onClick: () => view.dispatch({ type: 'li.connect', source: id, target: row.entityId }, 'connect these'),
        })) }],
      } })
    }
    const labels = new Set(view.editor.result.lineItems.items.map(row => row.label?.replace(/\s+/g, ' ').trim()))
    const base = typeId === 'wardley' ? 'NewComponent' : 'New cause'
    let probe = base
    for (let n = 2; labels.has(probe); n++) probe = `${base}${typeId === 'wardley' ? '' : ' '}${n}`
    const canRename = item.label !== null && (!['ishikawa', 'venn', 'cynefin', 'wardley'].includes(typeId) ||
      !!view.editor.preview({ type: 'li.setLabel', itemId: id, label: probe }))
    if (typeId === 'radar' && view.isSecondary(id)) return adds
    return [...canRename ? [rename] : [], ...adds, ...protectedHierarchy ? [] : [editLine, del]]
  }
  return []
}

function normalize(value: string) {
  return value.replace(/\s+/g, ' ').trim()
}

function correlate(svg: SVGSVGElement, parsed: ParseResult, renderer: RendererAdapter) {
  const drawing = renderer[matching]
  const { lineItems } = parsed
  if (lineItems?.typeId === 'gitgraph' && renderer.id === 'mermaid') {
    return correlateBareGitCommits(svg, lineItems, drawing ? drawing.correlate(svg, parsed) : correlateLineItems(svg, lineItems))
  }
  if (lineItems?.typeId === 'wardley') return renderer.id === 'mermaid' ? correlateWardley(svg, lineItems) : null
  if (lineItems?.typeId === 'cynefin') return correlateCynefin(svg, lineItems)
  if (lineItems?.typeId === 'zenuml') return renderer.id === 'mermaid' ? correlateZenUml(svg, parsed) : null
  if (lineItems?.typeId === 'venn' && lineItems.items.some(item => /^text\s/i.test(item.text))) {
    return { nodes: new Map(), edges: new Map(), edgeLabels: new Map(), failed: lineItems.items.map(item => item.entityId) }
  }
  if (lineItems?.typeId === 'treemap' && renderer.id === 'mermaid') {
    return correlateTreemap(svg, lineItems, parsed.lines)
  }
  if (lineItems?.typeId === 'packet') return correlatePacket(svg, lineItems)
  if (lineItems?.typeId === 'radar') {
    const result = drawing ? drawing.correlate(svg, parsed) : correlateLineItems(svg, lineItems)
    return correlateRadarTargets(svg, parsed, result)
  }
  if (lineItems?.typeId === 'sankey') {
    const result: Correlation<Element> = drawing ? drawing.correlate(svg, parsed) : correlateLineItems(svg, lineItems)
    const layer = svg.querySelector('.node-labels, .pele-labels')
    if (layer) {
      layer.parentElement?.append(layer)
      const rows = lineItems.items.flatMap(item => {
        const row = parseSankeyRow(item.text)
        return row ? [{ entityId: item.entityId, source: normalize(row.source), target: normalize(row.target), rawSource: row.source, rawTarget: row.target, multiline: item.text.includes('\n') }] : []
      })
      const rawByName = new Map<string, Set<string>>()
      const sourcesByName = new Map<string, typeof rows>()
      const allSources = new Set(rows.map(row => row.source))
      const targetByName = new Map<string, typeof rows[number]>()
      const targetCount = new Map<string, number>()
      const countByName = new Map<string, number>()
      for (const row of rows) {
        for (const [name, raw] of [[row.source, row.rawSource], [row.target, row.rawTarget]]) {
          const values = rawByName.get(name) ?? new Set<string>()
          values.add(raw); rawByName.set(name, values)
        }
        if (result.nodes.has(row.entityId)) {
          const values = sourcesByName.get(row.source) ?? []
          values.push(row); sourcesByName.set(row.source, values)
        }
        if (!targetByName.has(row.target)) targetByName.set(row.target, row)
        targetCount.set(row.target, (targetCount.get(row.target) ?? 0) + 1)
        for (const name of new Set([row.source, row.target])) countByName.set(name, (countByName.get(name) ?? 0) + 1)
      }
      const names = [...new Set(rows.flatMap(row => [row.source, row.target]))].sort((a, b) => b.length - a.length)
      const byRenderedId = new Map<string, string>()
      for (const row of rows) { byRenderedId.set(`node:${row.rawSource}`, row.source); byRenderedId.set(`node:${row.rawTarget}`, row.target) }
      const labels = [...layer.querySelectorAll<SVGElement | HTMLElement>('text, .html-label')]
      const entities = new Map<string, string>()
      for (const el of labels) {
        const contents = el.textContent ?? ''
        const text = normalize(contents)
        const matches = names.filter(name => text === name || (text.startsWith(name + ' ') && /\d/.test(text.slice(name.length))))
        const identified = byRenderedId.get(el.getAttribute('data-id') ?? '')
        const lines = contents.split('\n')
        const legacyName = lines.length === 2 && /\d/.test(lines[1]) ? normalize(lines[0]) : undefined
        const name = identified && matches.includes(identified) ? identified : legacyName && matches.includes(legacyName) ? legacyName : matches.length === 1 ? matches[0] : undefined
        const rawNames = name === undefined ? [] : [...rawByName.get(name) ?? []]
        const sources = name === undefined ? [] : sourcesByName.get(name) ?? []
        const owner = sources[0] ?? (name === undefined ? undefined : targetByName.get(name))
        if (name === undefined || !owner || rawNames.length !== 1 || (allSources.has(name) && !sources.length)) { el.removeAttribute('data-mw-entity'); continue }
        const virtual = !sources.length && !owner.multiline && (targetCount.get(name) ?? 0) > 1
        const entityId = virtual ? `sankey-node:${rawNames[0]}` : owner.entityId
        entities.set(name, entityId)
        if (virtual && result.nodes.get(owner.entityId) === el) result.nodes.delete(owner.entityId)
        if (!result.nodes.has(entityId)) result.nodes.set(entityId, el)
        el.setAttribute('data-mw-entity', entityId)
        el.setAttribute('data-mw-sankey-name', name)
        el.toggleAttribute('data-mw-value', !sources.length)
        if (sources.length) el.setAttribute('data-mw-source', name)
        el.toggleAttribute('data-mw-shared-name', (countByName.get(name) ?? 0) > 1)
        el.style.pointerEvents = 'auto'
      }
      const bodies = [...svg.querySelectorAll<SVGGElement>('g.node')]
      const rawOrder = [...new Set(rows.flatMap(row => [row.rawSource, row.rawTarget]))]
      const modern = uniqueBy(bodies, body => body.getAttribute('data-ast'))
      const named = rawOrder.map(raw => ({ raw, name: normalize(raw) }))
      const legacy = bodies.length === named.length && labels.length === named.length && new Set(named.map(row => row.name)).size === named.length &&
        bodies.every((body, index) => {
          const n = /^node-(\d+)$/.exec(body.id)
          const first = /^node-(\d+)$/.exec(bodies[0]?.id ?? '')
          const text = normalize(labels[index].textContent ?? '')
          return !!n && !!first && Number(n[1]) === Number(first[1]) + index && (text === named[index].name || (text.startsWith(named[index].name + ' ') && /\d/.test(text.slice(named[index].name.length))))
        })
      for (const [index, { raw, name }] of named.entries()) {
        if (rawByName.get(name)?.size !== 1) continue
        const body = modern.get(`node:${astId(raw)}`) ?? (legacy ? bodies[index] : null)
        const id = entities.get(name)
        if (!body) continue
        if (!id) {
          body.removeAttribute('data-mw-entity')
          body.removeAttribute('data-mw-sankey-name')
          continue
        }
        body.setAttribute('data-mw-entity', id)
        body.setAttribute('data-mw-sankey-name', name)
        body.toggleAttribute('data-mw-value', !sourcesByName.has(name))
        if (sourcesByName.has(name)) body.setAttribute('data-mw-source', name)
        body.toggleAttribute('data-mw-shared-name', (countByName.get(name) ?? 0) > 1)
      }
    }
    return result
  }
  if (drawing) return drawing.correlate(svg, parsed)
  return lineItems ? correlateLineItems(svg, lineItems) : null
}

export const journey: CanvasDiagram = { engine: engines.journey, correlate, actions }
export const quadrant: CanvasDiagram = { engine: engines.quadrant, correlate, actions }
export const requirement: CanvasDiagram = { engine: engines.requirement, correlate, actions }
export const gitgraph: CanvasDiagram = { engine: engines.gitgraph, correlate, actions }
export const c4: CanvasDiagram = { engine: engines.c4, correlate, actions }
export const c4beta: CanvasDiagram = { engine: engines.c4beta, correlate, actions }
export const zenuml: CanvasDiagram = { engine: engines.zenuml, correlate, actions }
export const mindmap: CanvasDiagram = { engine: engines.mindmap, correlate, actions }
export const timeline: CanvasDiagram = { engine: engines.timeline, correlate, actions }
export const sankey: CanvasDiagram = { engine: engines.sankey, correlate, actions }
export const xychart: CanvasDiagram = { engine: engines.xychart, correlate, actions }
export const block: CanvasDiagram = { engine: engines.block, correlate, actions }
export const packet: CanvasDiagram = { engine: engines.packet, correlate, actions }
export const kanban: CanvasDiagram = { engine: engines.kanban, correlate, actions }
export const architecture: CanvasDiagram = { engine: engines.architecture, correlate, actions }
export const radar: CanvasDiagram = { engine: engines.radar, correlate, actions }
export const treemap: CanvasDiagram = { engine: engines.treemap, correlate, actions }
export const treeview: CanvasDiagram = { engine: engines.treeview, correlate, actions }
export const ishikawa: CanvasDiagram = { engine: engines.ishikawa, correlate, actions }
export const venn: CanvasDiagram = { engine: engines.venn, correlate, actions }
export const cynefin: CanvasDiagram = { engine: engines.cynefin, correlate, actions }
export const wardley: CanvasDiagram = { engine: engines.wardley, correlate, actions }
export const usecase: CanvasDiagram = { engine: engines.usecase, correlate, actions }
