import type { PopoverAction } from '../popover'
import { ICONS } from '../icons'
import { parseSankeyRow } from '@visimer/core/base'
import type { ParseResult } from '@visimer/core'
import * as engines from '@visimer/core/diagrams/lineItems'
import { correlateLineItems, type Correlation } from '../correlate'
import type { CanvasDiagram, DiagramActions } from '../diagram'
import { matching } from '../matching'
import { correlatePacket } from '../packet'
import type { RendererAdapter } from '../renderer'
import { correlateTreemap } from '../treemap'
import { correlateCynefin } from '../cynefin'
import { correlateZenUml } from '../zenuml'
import { correlateWardley } from '../wardley'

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

const actions: DiagramActions = (view, id, rename, del) => {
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
  if (lineItems?.typeId === 'sankey') {
    const result: Correlation<Element> = drawing ? drawing.correlate(svg, parsed) : correlateLineItems(svg, lineItems)
    const layer = svg.querySelector('.node-labels, .pele-labels')
    if (layer) {
      layer.parentElement?.append(layer)
      const rows = lineItems.items.flatMap(item => {
        const row = parseSankeyRow(item.text)
        return row ? [{ entityId: item.entityId, source: normalize(row.source), target: normalize(row.target) }] : []
      })
      const names = [...new Set(rows.flatMap(row => [row.source, row.target]))].sort((a, b) => b.length - a.length)
      for (const el of layer.querySelectorAll<SVGElement | HTMLElement>('text, .html-label')) {
        const text = normalize(el.textContent ?? '')
        const name = names.find(name => text === name || (text.startsWith(name + ' ') && /\d/.test(text.slice(name.length))))
        const sources = rows.filter(row => row.source === name && result.nodes.has(row.entityId))
        const owner = sources[0] ?? rows.find(row => row.target === name)
        if (name === undefined || !owner) continue
        if (!result.nodes.has(owner.entityId)) result.nodes.set(owner.entityId, el)
        el.setAttribute('data-mw-entity', owner.entityId)
        el.toggleAttribute('data-mw-value', !sources.length)
        if (sources.length) el.setAttribute('data-mw-source', name)
        el.toggleAttribute('data-mw-shared-name', rows.filter(row => row.source === name || row.target === name).length > 1)
        el.style.pointerEvents = 'auto'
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
