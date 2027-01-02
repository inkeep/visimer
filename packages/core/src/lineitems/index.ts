import { addItemAt } from './add'
import { addArchitectureService } from './architecture-add'
import { addBlock, addInitialBlock } from './block-add'
import { addRequirement } from './requirement-add'
import { addClassicC4 } from './c4-add'
import { hasHiddenDirectiveStatement } from './classic-directive'
import { addPacketField } from './packet'
import { addRadarSeries } from './radar-insert'
import { addDecision, decision, domain, renameDecision, transition, unsafeCynefin } from './cynefin'
import { addVenn, renameVenn, unsafeVenn, vennRow } from './venn'
import { eventGraph, eventOp } from './eventmodeling'
import { addCause, renameCause } from './ishikawa'
import { itemLines, removeItem } from './delete'
import { editItemLabel, labelField, parseSankeyRow, sankeyNodeInventory, sankeyTargetField } from './label'
import { addLegacyItem } from './legacy-insert'
import { usecaseGraph, usecaseOp } from './usecase'
import { c4betaGraph, c4betaOp } from './c4beta'
import { zenumlGraph, zenumlOp } from './zenuml'
import { addTreeItem, renameTreeItem, treeLabel } from './treeview'
import { addWardley, connectWardley, positionWardley, renameWardley, wardleyGraph } from './wardley'
import type { LineInfo, Span, TextEdit } from '../types'

/**
 * Generic line-item editing for the long tail of chart-style diagram types.
 * Every statement line becomes an editable item; a per-type extractor derives
 * the text used to find the item's rendered element on the canvas.
 */

export interface LineItem {
  entityId: string
  label: string | null
  /** trimmed source line — the unit of editing */
  text: string
  /** rendered label used to correlate against SVG text (null = code-only) */
  matchText: string | null
  lineIndex: number
}

export interface LineItemsGraph {
  typeId: string
  headerLine: number
  items: LineItem[]
  lastContentLine: number
  /** Example insertion text; use `preview` for the actual operation and current scope. */
  addTemplate: string
  connectable?: boolean
  wardleyLinks?: readonly { source: string; target: string }[]
}

const firstQuoted = (t: string): string | null => /"([^"]+)"/.exec(t)?.[1] ?? null
function forwardIndexOf(text: string, char: string): (from: number) => number {
  let at = text.indexOf(char)
  return (from) => {
    if (at !== -1 && at < from) at = text.indexOf(char, from)
    return at
  }
}
function bracketedContent(t: string): string | null {
  const nextSquare = forwardIndexOf(t, ']')
  const nextRound = forwardIndexOf(t, ')')
  const nextCurly = forwardIndexOf(t, '}')
  for (const { index: i } of t.matchAll(/[[({]/g)) {
    if (t[i] === '[') {
      const end = nextSquare(i + 1)
      if (end > i + 1) return t.slice(i + 1, end)
    } else if (t[i] === '(') {
      const end = nextRound(i + 1)
      if (t[i + 1] === '(' && end > i + 2 && t[end + 1] === ')') return t.slice(i + 2, end)
      if (end > i + 1) return t.slice(i + 1, end)
    } else if (t[i] === '{' && t[i + 1] === '{') {
      const end = nextCurly(i + 2)
      if (end > i + 2 && t[end + 1] === '}') return t.slice(i + 2, end)
    }
  }
  return null
}
const firstBracketed = (t: string): string | null => bracketedContent(t)?.replace(/^"|"$/g, '') ?? null
const beforeColon = (t: string): string | null => {
  const i = t.indexOf(':')
  return i > 0 ? t.slice(0, i).trim() : null
}
const afterKeyword = (t: string, re: RegExp): string | null => {
  const m = re.exec(t)
  return m ? t.slice(m[0].length).trim() || null : null
}

interface LineTypeConfig {
  match(trimmed: string): string | null
  addTemplate: string
}

export const LINE_ITEM_CONFIGS: Record<string, LineTypeConfig> = {
  wardley: { match: () => null, addTemplate: '' },
  eventmodeling: { match: () => null, addTemplate: '' },
  cynefin: { match: t => domain(t) ? t[0].toUpperCase() + t.slice(1) : decision(t), addTemplate: '' },
  venn: { match: t => vennRow(t)?.label ?? null, addTemplate: '' },
  c4beta: { match: () => null, addTemplate: '' },
  zenuml: { match: () => null, addTemplate: '' },
  ishikawa: { match: t => t || null, addTemplate: '' },
  usecase: { match: () => null, addTemplate: '' },
  treeview: { match: t => treeLabel(t)?.label ?? null, addTemplate: '' },
  journey: {
    match: (t) =>
      afterKeyword(t, /^(title|section)\s+/) ?? beforeColon(t),
    addTemplate: 'New task: 3: Me',
  },
  timeline: {
    match: (t) => {
      const kw = afterKeyword(t, /^title\s+/)
      if (kw) return kw
      const parts = t.split(':').map((s) => s.trim()).filter(Boolean)
      return parts.length ? parts[parts.length - 1] : null
    },
    addTemplate: '2030 : New event',
  },
  quadrant: {
    match: (t) => (/^(title|x-axis|y-axis|quadrant-\d)/.test(t) ? null : beforeColon(t)),
    addTemplate: 'New point: [0.5, 0.5]',
  },
  kanban: {
    match: (t) => firstBracketed(t) ?? (/^\S/.test(t) ? t : null),
    addTemplate: '  [New card]',
  },
  mindmap: {
    match: (t) => firstBracketed(t) ?? (t.replace(/^::icon.*$/, '') || null),
    addTemplate: '    New idea',
  },
  treemap: {
    match: (t) => firstQuoted(t),
    addTemplate: '"New item": 10',
  },
  packet: {
    match: (t) => firstQuoted(t),
    addTemplate: '',
  },
  sankey: {
    match: (t) => t.split(',')[0]?.trim().replace(/^"|"$/g, '') || null,
    addTemplate: 'Source,Target,10',
  },
  radar: {
    match: (t) => firstQuoted(t),
    addTemplate: '',
  },
  gitgraph: {
    match: (t) =>
      firstQuoted(t) ?? afterKeyword(t, /^(branch|checkout|merge)\s+/),
    addTemplate: 'commit',
  },
  xychart: {
    match: (t) => (/^title\b/.test(t) ? firstQuoted(t) : null),
    addTemplate: 'bar [10, 20, 30]',
  },
  architecture: {
    match: (t) => firstBracketed(t),
    addTemplate: 'service new1(server)[New Service]',
  },
  requirement: {
    match: (t) => /^(requirement|element|functionalRequirement|interface|performanceRequirement|physicalRequirement|designConstraint)\s+(\w+)/.exec(t)?.[2] ?? null,
    addTemplate: 'element new_element {\n  type: document\n}',
  },
  c4: {
    match: (t) => firstQuoted(t),
    addTemplate: 'Person(newPerson, "New Person", "Description")',
  },
  block: {
    match: (t) => firstBracketed(t) ?? (/^[\w]+$/.test(t) ? t : null),
    addTemplate: 'newBlock["New Block"]',
  },
}

function closingQuoteLine(lines: LineInfo[], first: number): number {
  let quotes = 0
  for (let index = first; index < lines.length; index++) {
    quotes += lines[index].text.split('"').length - 1
    if (quotes % 2 === 0) return index
  }
  return first
}

function itemEnd(lines: LineInfo[], item: LineItem): number {
  return lines[itemLines(item).at(-1)!].end
}

export function buildLineItemsGraph(
  lines: LineInfo[],
  headerIndex: number,
  typeId: string,
): LineItemsGraph | null {
  if (typeId === 'wardley') return wardleyGraph(lines, headerIndex)
  if (typeId === 'eventmodeling') return eventGraph(lines, headerIndex)
  if (typeId === 'usecase') return usecaseGraph(lines, headerIndex)
  if (typeId === 'venn' && unsafeVenn(lines, headerIndex)) return null
  if (typeId === 'cynefin' && unsafeCynefin(lines, headerIndex)) return null
  if (typeId === 'c4beta') return c4betaGraph(lines, headerIndex)
  if (typeId === 'zenuml') return zenumlGraph(lines, headerIndex)
  const config = LINE_ITEM_CONFIGS[typeId]
  if (!config) return null
  const items: LineItem[] = []
  let lastContentLine = headerIndex
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    if (line.kind !== 'statement' || line.index === headerIndex) {
      if (line.index === headerIndex) lastContentLine = line.index
      continue
    }
    const last = typeId === 'sankey' ? closingQuoteLine(lines, index) : index
    index = last
    lastContentLine = last
    if (/^\s*acc(?:Title|Descr)\s*[:{]/.test(line.text)) continue
    if (typeId === 'venn' && /^\s*title(?:\s|$)/i.test(line.text)) continue
    if (typeId === 'cynefin' && (/^\s*title\s/.test(line.text) || transition(line.text.trim()))) continue
    if (typeId === 'treeview' && items.length === 0 && /^\s*title(?:\s|$)/.test(line.text)) continue
    const t = lines.slice(line.index, last + 1).map(row => row.text).join('\n').trim()
    if (t === '}' || (typeId === 'block' && t === 'end')) continue
    const label = typeId === 'cynefin' ? decision(t) : typeId === 'venn' ? vennRow(t)?.label ?? null : typeId === 'ishikawa' ? t : typeId === 'treeview' ? treeLabel(t)?.label ?? null : labelField(typeId, t)?.label ?? null
    items.push({
      entityId: `item:${line.index}`,
      text: t,
      label,
      matchText: typeId === 'architecture' ? config.match(t) : label ?? config.match(t),
      lineIndex: line.index,
    })
  }
  const graph = { typeId, headerLine: headerIndex, items, lastContentLine, addTemplate: config.addTemplate }
  if (typeId === 'packet') {
    const first = items.find(item => /^(?:\d|\+)/.test(item.text))
    const code = lines.map(line => line.text).join('\n')
    const preview = addPacketField({ code, lines, graph }, first)
    graph.addTemplate = preview?.edits[0].text.trim() ?? ''
  } else if (typeId === 'radar') {
    const code = lines.map(line => line.text).join('\n')
    graph.addTemplate = addRadarSeries({ code, lines, graph })?.edits[0].text.trim() ?? ''
  }
  return graph
}

export type LineItemOp =
  | { type: 'li.addC4'; anchor?: string; kind: 'person' | 'system' }
  | { type: 'li.addRequirement'; after?: string; kind: 'requirement' | 'element' }
  | { type: 'li.setLabel'; itemId: string; label: string }
  | { type: 'li.setJourneyLabel'; itemId: string; label: string }
  | { type: 'li.setLine'; itemId: string; text: string }
  | { type: 'li.connect'; source: string; target: string }
  | { type: 'li.setPosition'; itemId: string; axis: 'visibility' | 'evolution'; value: string }
  | { type: 'li.addPacketField'; itemId: string; width: number }
  | { type: 'li.addRadarSeries'; itemId: string }
  | ({ type: 'li.addItem'; text?: string } & ({ childOf?: string; after?: never } | { after: string; childOf?: never }))
  | { type: 'li.deleteItem'; itemId: string }

export interface LiOpContext {
  code: string
  lines: LineInfo[]
  graph: LineItemsGraph
}

function keepsSankeyNames(before: string, after: string) {
  const row = parseSankeyRow(after)
  if (!row || !/,\s*"?\d*\.?\d+"?$/.test(after) || after.replace(/"[^"]*"/g, '').includes('\n')) return false
  const joined = (name: string) => name.replace(/\s+/g, '')
  const names = Object.values(parseSankeyRow(before) ?? {}).filter(name => name.includes('\n'))
  return Object.values(row).every(name => names.includes(name) || !names.some(old => joined(old) === joined(name)))
}

export function compileLineItemOp(
  ctx: LiOpContext,
  op: LineItemOp,
): { edits: TextEdit[]; created?: string[] } | null {
  const { graph, lines } = ctx
  if (((op.type === 'li.addItem' && op.text === undefined) || op.type === 'li.addC4' || op.type === 'li.addRequirement') &&
    ['architecture', 'block', 'c4', 'requirement'].includes(graph.typeId) && hasHiddenDirectiveStatement(lines)) return null
  if (op.type === 'li.addItem' && ['journey', 'treemap'].includes(graph.typeId) && (op.after === '' || op.childOf === '')) return null
  if (graph.typeId === 'eventmodeling') return eventOp(ctx, op)
  if (graph.typeId === 'usecase') return usecaseOp(ctx, op)
  if (graph.typeId === 'c4beta') return c4betaOp(ctx, op)
  if (graph.typeId === 'zenuml') return zenumlOp(ctx, op)
  const find = (id: string) => graph.items.find((i) => i.entityId === id) ?? null

  switch (op.type) {
    case 'li.addC4': {
      if (graph.typeId !== 'c4' || (op.kind !== 'person' && op.kind !== 'system')) return null
      const item = op.anchor === undefined ? undefined : find(op.anchor)
      return op.anchor !== undefined && !item ? null : addClassicC4(ctx, item ?? undefined, op.kind)
    }
    case 'li.addRequirement': {
      if (graph.typeId !== 'requirement' || (op.kind !== 'requirement' && op.kind !== 'element')) return null
      const item = op.after === undefined ? undefined : find(op.after)
      return op.after !== undefined && !item ? null : addRequirement(ctx, item ?? undefined, op.kind)
    }
    case 'li.setPosition': {
      if (graph.typeId !== 'wardley') return null
      const item = find(op.itemId)
      const edits = item && positionWardley(ctx, item, op.axis, op.value)
      return edits && { edits }
    }
    case 'li.setJourneyLabel':
    case 'li.setLabel': {
      const item = find(op.itemId)
      if (!item) return null
      const label = op.label.trim()
      if (graph.typeId === 'wardley') {
        if (op.type !== 'li.setLabel') return null
        const edits = renameWardley(ctx, item, label)
        return edits && { edits }
      }
      if (graph.typeId === 'cynefin') {
        if (op.type !== 'li.setLabel') return null
        const edits = renameDecision(ctx, item, label)
        return edits && { edits }
      }
      if (graph.typeId === 'venn') {
        if (op.type !== 'li.setLabel') return null
        const edits = renameVenn(ctx, item, label)
        return edits && { edits }
      }
      if (graph.typeId === 'ishikawa') {
        if (op.type !== 'li.setLabel') return null
        const edits = renameCause(ctx, item, label)
        return edits && { edits }
      }
      if (graph.typeId === 'treeview') {
        if (op.type !== 'li.setLabel') return null
        const edits = renameTreeItem(ctx, item, label)
        return edits && { edits }
      }
      if (op.type === 'li.setJourneyLabel') {
        if (graph.typeId !== 'journey' || /[:;#<>\r\n]|%%/.test(label)) return null
        if (!/^(title|section)\s+/i.test(item.text) && /^(title|section)\b/i.test(label)) return null
      }
      const edits = editItemLabel(ctx, item, label)
      return edits && { edits }
    }
    case 'li.setLine': {
      if (graph.typeId === 'wardley') return null
      if (graph.typeId === 'cynefin') return null
      if (graph.typeId === 'venn') return null
      if (graph.typeId === 'ishikawa') return null
      if (graph.typeId === 'treeview') return null
      const item = find(op.itemId)
      if (!item) return null
      const sankey = graph.typeId === 'sankey'
      const text = (sankey ? op.text : op.text.replace(/\n/g, ' ')).trim()
      const line = lines[item.lineIndex]
      if (!text) return compileLineItemOp(ctx, { type: 'li.deleteItem', itemId: op.itemId })
      if (sankey && !keepsSankeyNames(item.text, text)) return null
      return { edits: [{ start: line.start, end: itemEnd(lines, item), text: `${line.indent}${text}` }] }
    }
    case 'li.addPacketField': {
      const item = find(op.itemId)
      return graph.typeId === 'packet' && item ? addPacketField(ctx, item, op.width) : null
    }
    case 'li.addRadarSeries': {
      const item = find(op.itemId)
      return graph.typeId === 'radar' && item ? addRadarSeries(ctx, item) : null
    }
    case 'li.addItem': {
      if (['architecture', 'block', 'packet', 'radar'].includes(graph.typeId) && (op.after === '' || op.childOf === '')) return null
      const place = op.childOf ? 'childOf' : 'after'
      const id = op[place]
      if (['quadrant', 'sankey', 'gitgraph'].includes(graph.typeId) && op.text === undefined) return op.after !== undefined || op.childOf !== undefined ? null : addLegacyItem(ctx)
      if (graph.typeId === 'c4' && !id && op.text === undefined) return addClassicC4(ctx, undefined, 'person')
      if (graph.typeId === 'requirement' && !id && op.text === undefined) return addRequirement(ctx, undefined, 'element')
      if (graph.typeId === 'block' && op.text === undefined) {
        if (place !== 'after') return null
        if (id) {
          const item = find(id)
          return item ? addBlock(ctx, item) : null
        }
        return addBlock(ctx) ?? addInitialBlock(ctx)
      }
      if (graph.typeId === 'architecture' && op.text === undefined) {
        const item = id ? find(id) : null
        return id && !item ? null : addArchitectureService(ctx, item ?? undefined, place)
      }
      if (graph.typeId === 'packet' && op.text === undefined) {
        const item = id ? find(id) : graph.items.find(row => /^(?:\d|\+)/.test(row.text))
        return place === 'after' && (!id || item) ? addPacketField(ctx, item ?? undefined) : null
      }
      if (graph.typeId === 'radar' && op.text === undefined) {
        const item = id ? find(id) : undefined
        return place === 'after' && (!id || item) ? addRadarSeries(ctx, item ?? undefined) : null
      }
      if (graph.typeId === 'wardley') {
        const item = id && find(id)
        return item && place === 'after' && op.text === undefined ? addWardley(ctx, item) : null
      }
      if (graph.typeId === 'cynefin') {
        const item = id && find(id)
        return item && op.text === undefined ? addDecision(ctx, item, place) : null
      }
      if (graph.typeId === 'venn') {
        const item = id && find(id)
        return item && op.text === undefined ? addVenn(ctx, item, place) : null
      }
      if (graph.typeId === 'ishikawa') {
        const item = id && find(id)
        return item ? addCause(ctx, item, place, op.text) : null
      }
      if (graph.typeId === 'treeview') {
        const item = id && find(id)
        return item ? addTreeItem(ctx, item, place, op.text) : null
      }
      if (id) return addItemAt(ctx, place, id, op.text)
      const anchorIndex = graph.items.length && graph.typeId !== 'requirement'
        ? itemLines(graph.items[graph.items.length - 1]).at(-1)!
        : graph.lastContentLine
      const anchor = lines[anchorIndex]
      const indent = graph.items.length ? anchor.indent : '  '
      const text = op.text === undefined
        ? graph.addTemplate.replace(/\n/g, `\n${indent}`)
        : op.text.replace(/\n/g, ' ')
      return {
        edits: [{ start: anchor.end, end: anchor.end, text: `\n${indent}${text.trim()}` }],
        created: [`item:${anchorIndex + 1}`],
      }
    }
    case 'li.deleteItem': {
      if (graph.typeId === 'wardley') return null
      if (graph.typeId === 'cynefin') return null
      if (graph.typeId === 'venn') return null
      if (graph.typeId === 'ishikawa') return null
      if (graph.typeId === 'treeview') return null
      const item = find(op.itemId)
      const edits = item && removeItem(ctx, item)
      return edits && { edits }
    }
    case 'li.connect': {
      if (graph.typeId !== 'wardley') return null
      const source = find(op.source), target = find(op.target)
      return source && target ? connectWardley(ctx, source, target) : null
    }
  }
}

export function lineItemSpans(graph: LineItemsGraph, lines: LineInfo[], entityId: string): Span[] {
  if (graph.typeId === 'sankey' && entityId.startsWith('sankey-node:')) {
    const name = entityId.slice('sankey-node:'.length)
    return graph.items.filter(item => parseSankeyRow(item.text)?.target === name).map(item => {
      const line = lines[item.lineIndex]
      const field = sankeyTargetField(item.text)
      const start = line.start + line.indent.length + (field?.start ?? 0)
      return { start, end: field ? start + field.raw.length : itemEnd(lines, item) }
    })
  }
  const item = graph.items.find((i) => i.entityId === entityId)
  if (!item) return []
  const line = lines[item.lineIndex]
  return [{ start: line.start + line.indent.length, end: itemEnd(lines, item) }]
}

export function lineItemAt(graph: LineItemsGraph, lines: LineInfo[], offset: number): string | null {
  if (graph.typeId === 'sankey') {
    const { shared } = sankeyNodeInventory(graph.items)
    for (const item of graph.items) {
      if (item.text.includes('\n')) continue
      const line = lines[item.lineIndex]
      const field = sankeyTargetField(item.text)
      if (!field) continue
      const start = line.start + line.indent.length + field.start
      if (offset >= start && offset < start + field.raw.length && shared.has(field.label)) return `sankey-node:${field.label}`
    }
  }
  for (const item of graph.items) {
    const line = lines[item.lineIndex]
    if (offset >= line.start && offset <= itemEnd(lines, item)) return item.entityId
  }
  return null
}
