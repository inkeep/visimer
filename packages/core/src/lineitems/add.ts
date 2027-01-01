import type { LineInfo } from '../types'
import type { LineItem, LiOpContext } from './index'
import { contextualSlot } from './contextual'
import { labelField } from './label'

export type Place = 'childOf' | 'after'

interface Slot {
  above: number
  indent: string
  name: string
}

interface Node {
  item: LineItem
  indent: string
  last: number
}

const LABEL_START = /^[^()[\]{}]*(?:\(\(|\)\)|\{\{|[[()])\s*/

function isComplete(text: string) {
  let after = text
  const start = LABEL_START.exec(text)?.[0]
  if (start) {
    const label = text.slice(start.length)
    const end = label.startsWith('"') ? label.indexOf('"', 1) : label.search(/[()\]}]/)
    if (end < 0) return false
    after = label.slice(end + 1)
  }
  const details = after.indexOf('@{')
  return details < 0 || after.slice(details + 2).replace(/"[^"]*"|'[^']*'/g, '').includes('}')
}

function lastLine(lines: LineInfo[], first: number) {
  let text = lines[first].text
  for (let index = first; index < lines.length; text += '\n' + lines[++index]?.text) {
    if (isComplete(text)) return index
  }
  return null
}

function nodesOf({ graph, lines }: LiOpContext) {
  const nodes: Node[] = []
  for (const item of graph.items) {
    const previous = nodes.at(-1)
    if (previous && item.lineIndex <= previous.last) continue
    if (previous && item.text.startsWith('::')) {
      previous.last = item.lineIndex
      continue
    }
    const last = lastLine(lines, item.lineIndex)
    if (last === null) return null
    nodes.push({ item, indent: lines[item.lineIndex].indent, last })
  }
  return nodes
}

function mindmapSlot(nodes: Node[], index: number, place: Place): Slot | null {
  const { indent, last } = nodes[index]
  const parent = nodes.slice(0, index).reverse().find(node => node.indent.length < indent.length)
  if (place === 'after' && !parent) return null
  const rest = nodes.slice(index + 1)
  const next = rest.findIndex(node => node.indent.length <= indent.length)
  const branch = next < 0 ? rest : rest.slice(0, next)
  const step = indent.slice(parent?.indent.length ?? 0) || '  '
  const child = branch.map(node => node.indent).sort((a, b) => a.length - b.length)[0]
  return { above: branch.at(-1)?.last ?? last, indent: place === 'after' ? indent : child ?? indent + step, name: 'New idea' }
}

function kanbanSlot(nodes: Node[], index: number, place: Place): Slot | null {
  const { indent, last } = nodes[index]
  const isColumn = (node: Node) => node.indent.length === nodes[0].indent.length
  if (isColumn(nodes[index]) !== (place === 'childOf')) return null
  if (place === 'after') return { above: last, indent, name: 'New card' }
  const rest = nodes.slice(index + 1)
  const next = rest.findIndex(isColumn)
  const cards = next < 0 ? rest : rest.slice(0, next)
  return { above: cards.at(-1)?.last ?? last, indent: cards[0]?.indent ?? indent + (indent || '  '), name: 'New card' }
}

function timelineSlot({ graph, lines }: LiOpContext, item: LineItem): Slot | null {
  if (/^(?:title|section)\s/i.test(item.text)) return null
  const isEvent = (row: LineItem) => row.text.startsWith(':')
  const rest = isEvent(item) ? [] : graph.items.slice(graph.items.indexOf(item) + 1)
  const next = rest.findIndex(row => !isEvent(row))
  const above = ((next < 0 ? rest : rest.slice(0, next)).at(-1) ?? item).lineIndex
  const { indent, text } = lines[above]
  const colon = text.indexOf(':')
  return { above, indent: colon < 0 ? indent + '  ' : text.slice(0, colon).replace(/\S/g, ' '), name: 'New event' }
}

function slotOf(ctx: LiOpContext, place: Place, item: LineItem) {
  const { typeId } = ctx.graph
  if (typeId === 'journey' || typeId === 'treemap') return contextualSlot(ctx, place, item)
  if (typeId === 'timeline') return place === 'after' ? timelineSlot(ctx, item) : null
  if (typeId !== 'mindmap' && typeId !== 'kanban') return null
  const nodes = nodesOf(ctx)
  const index = nodes?.findIndex(node => node.item === item) ?? -1
  if (!nodes || index < 0) return null
  return typeId === 'mindmap' ? mindmapSlot(nodes, index, place) : kanbanSlot(nodes, index, place)
}

function firstName({ items, typeId }: LiOpContext['graph'], name: string) {
  const taken = new Set(items.map(item => item.label))
  if (typeId === 'journey' || typeId === 'treemap') {
    const base = typeId === 'journey' ? 'New task' : 'New item'
    let label = base
    for (let i = 2; taken.has(label); i++) label = `${base} ${i}`
    return typeId === 'journey' ? `${label}: 3` : `"${label}": 10`
  }
  let unused = name
  for (let i = 2; taken.has(unused); i++) unused = `${name} ${i}`
  return typeId === 'kanban' ? `[${unused}]` : unused
}

export function addItemAt(ctx: LiOpContext, place: Place, id: string, text?: string) {
  const { graph, lines } = ctx
  const item = graph.items.find(row => row.entityId === id)
  const slot = item && slotOf(ctx, place, item)
  if (!slot) return null
  const lineEnd = lines[slot.above].end
  const scoped = graph.typeId === 'journey' || graph.typeId === 'treemap'
  const trailingCR = scoped && ctx.code[lineEnd - 1] === '\r'
  const crlf = trailingCR || (scoped && lineEnd === ctx.code.length && ctx.code.lastIndexOf('\r\n') === ctx.code.lastIndexOf('\n') - 1 && ctx.code.includes('\n'))
  const end = trailingCR ? lineEnd - 1 : lineEnd
  const written = (text ?? firstName(graph, slot.name)).replace(/\n/g, ' ').trim()
  if (!written || written.startsWith('%%')) return null
  if (scoped && written.includes('%%{')) return null
  if (graph.typeId === 'treemap' && written.includes('%%')) return null
  if (scoped && /[\r\n]/.test(text ?? '')) return null
  if (graph.typeId === 'journey' && !/^(?!journey\b|title\b|section\b|accTitle\b|accDescr\b)[^:;#<>\r\n]+:[ \t]*[1-5](?:[ \t]*:[^:;#<>\r\n]+)?$/i.test(written)) return null
  if (graph.typeId === 'treemap' && !/^"[^"\r\n]+"[ \t]*[:,][ \t]*\d+(?:\.\d+)?$/.test(written)) return null
  if (graph.typeId === 'treemap') {
    const value = Number(/[:,]\s*(\d+(?:\.\d+)?)$/.exec(written)?.[1])
    if (!Number.isFinite(value) || value <= 0) return null
  }
  if (scoped) {
    const label = labelField(graph.typeId, written)?.label
    if (!label || graph.items.some(row => row.label === label)) return null
  }
  return {
    edits: [{ start: end, end, text: `${crlf ? '\r\n' : '\n'}${slot.indent}${graph.typeId === 'timeline' ? ': ' + written.replace(/^:\s+/, '') : written}` }],
    created: [`item:${slot.above + 1}`],
  }
}
