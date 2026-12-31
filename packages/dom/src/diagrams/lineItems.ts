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

const ADD_TITLES: Record<string, { childOf?: string; after?: string }> = {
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
    const protectedHierarchy = ['treeview', 'ishikawa', 'usecase', 'c4beta', 'venn', 'cynefin', 'zenuml'].includes(typeId)
    const editLine: PopoverAction = { icon: ICONS.code, title: 'Edit line', onClick: () => view.editLine() }
    const titles = typeId === 'ishikawa'
      ? item === view.editor.result.lineItems.items[0]
        ? { childOf: 'Add cause (Tab)' }
        : { childOf: 'Add subcause (Tab)', after: 'Add sibling cause (Shift+Enter)' }
      : typeId === 'zenuml' ? { after: item.text.includes('->') ? 'Add message after' : 'Add participant after' } : ADD_TITLES[typeId]
    const adds: PopoverAction[] = []
    if (titles?.childOf && view.editor.preview({ type: 'li.addItem', childOf: id })) {
      adds.push({ icon: ICONS.branchPlus, title: titles.childOf, onClick: () => view.addItem('childOf') })
    }
    if (titles?.after && view.editor.preview({ type: 'li.addItem', after: id })) {
      adds.push({ icon: ICONS.listPlus, title: titles.after, onClick: () => view.addItem('after') })
    }
    const labels = new Set(view.editor.result.lineItems.items.map(row => row.label?.replace(/\s+/g, ' ').trim()))
    let probe = 'New cause'
    for (let n = 2; labels.has(probe); n++) probe = `New cause ${n}`
    const canRename = item.label !== null && (!['ishikawa', 'venn', 'cynefin'].includes(typeId) ||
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
export const usecase: CanvasDiagram = { engine: engines.usecase, correlate, actions }
