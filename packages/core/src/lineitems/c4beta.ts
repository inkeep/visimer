import type { LineInfo, TextEdit } from '../types'
import type { LiOpContext, LineItem, LineItemsGraph, LineItemOp } from './index'

const HEAD = /^(person|softwareSystem|container|component|group|deploymentNode|infrastructureNode)\s+([A-Za-z0-9_]+(?:-[A-Za-z0-9_]+)*)\s*/d
type Element = { kind: string; id: string; label: string; start: number; end: number; quote: string; opens: boolean; emptyBody?: { start: number; end: number } }

function element(text: string): Element | null {
  const head = HEAD.exec(text)
  if (!head) return null
  const start = head[0].length
  const quote = text[start]
  if (quote !== '"' && quote !== "'") return null
  let end = start + 1
  while (end < text.length && text[end] !== quote) {
    if (text[end] === '\\' || text[end] === '`' || text[end] === '#' || text[end] === '&' || text[end] === '<') return null
    end++
  }
  if (text[end] !== quote || end === start + 1) return null
  const label = text.slice(start + 1, end)
  let at = end + 1
  let opens = false
  let emptyBody: Element['emptyBody']
  while (at < text.length) {
    while (text[at] === ' ' || text[at] === '\t' || text[at] === '\r') at++
    if (at >= text.length || text.startsWith('%%', at)) break
    if (text[at] === '"' || text[at] === "'") {
      const delimiter = text[at++]
      while (at < text.length && text[at] !== delimiter) {
        if (text[at] === '\\') return null
        at++
      }
      if (text[at++] !== delimiter) return null
    } else if (text.startsWith('instances', at) && !/[\w-]/.test(text[at + 9] ?? '')) at += 9
    else if (text.startsWith(':::', at)) {
      at += 3
      const begin = at
      while (/[\w-]/.test(text[at] ?? '') && at < text.length) at++
      if (at === begin) return null
    } else if (text[at] === '{') {
      at++
      const bodyStart = at
      while (text[at] === ' ' || text[at] === '\t') at++
      opens = text[at] !== '}'
      if (!opens) { emptyBody = { start: bodyStart, end: at }; at++ }
      while (text[at] === ' ' || text[at] === '\t' || text[at] === '\r') at++
      if (at < text.length && !text.startsWith('%%', at)) return null
      break
    } else return null
  }
  return { kind: head[1], id: head[2], label, start: start + 1, end, quote, opens, emptyBody }
}

export function c4betaGraph(lines: LineInfo[], headerLine: number): LineItemsGraph {
  const entries = lines.flatMap(line => {
    if (line.kind !== 'statement') return []
    const text = line.text.trim()
    const value = element(text)
    return value ? [{ line, text, value }] : []
  })
  const counts = (values: string[]) => {
    const out = new Map<string, number>()
    for (const value of values) out.set(value, (out.get(value) ?? 0) + 1)
    return out
  }
  const ids = counts(lines.flatMap(line => line.kind === 'statement' ? [HEAD.exec(line.text.trim())?.[2]].filter((v): v is string => !!v) : []))
  const labels = counts(entries.map(row => row.value.label.trim().replace(/\s+/g, ' ')))
  const items: LineItem[] = entries.filter(row => ids.get(row.value.id) === 1 && labels.get(row.value.label.trim().replace(/\s+/g, ' ')) === 1).map(({ line, text, value }) => ({
    entityId: `item:${line.index}`, text, label: value.label, matchText: value.label, lineIndex: line.index,
  }))
  return { typeId: 'c4beta', headerLine, items, lastContentLine: lines.length - 1, addTemplate: '' }
}

export function c4betaOp(ctx: LiOpContext, op: LineItemOp): { edits: TextEdit[]; created?: string[] } | null {
  const get = (id: string) => ctx.graph.items.find(item => item.entityId === id)
  const newline = ctx.code.includes('\r\n') ? '\r\n' : '\n'
  if (op.type === 'li.setLabel') {
    const item = get(op.itemId)
    const value = item && element(item.text)
    const label = op.label.trim()
    if (!item || !value || !label || label.includes(value.quote) || /[\\\r\n`#&<>]/.test(label)) return null
    if (label === value.label) return { edits: [] }
    if (ctx.graph.items.some(other => other !== item && other.label?.replace(/\s+/g, ' ') === label.replace(/\s+/g, ' '))) return null
    const at = ctx.lines[item.lineIndex].start + ctx.lines[item.lineIndex].indent.length
    return { edits: [{ start: at + value.start, end: at + value.end, text: label }] }
  }
  if (op.type === 'li.connect') {
    const a = get(op.source); const b = get(op.target)
    const source = a && element(a.text); const target = b && element(b.text)
    if (!source || !target || source.id === target.id) return null
    const pair = new RegExp(`^\\s*(?:\\d+\\s*:\\s*)?(?:${source.id}\\s*(?:-->|<-->|---)\\s*${target.id}|${target.id}\\s*(?:<--|<-->|---)\\s*${source.id})(?=\\s|:|$)`)
    const dynamic = /^c4-beta\s+dynamic(?:\s|$)/.test(ctx.lines[ctx.graph.headerLine].text.trim())
    if (!dynamic && ctx.lines.some(line => line.kind === 'statement' && pair.test(line.text))) return null
    const prefix = ctx.code.endsWith('\n') ? '' : newline
    const suffix = ctx.code.endsWith('\n') ? newline : ''
    return { edits: [{ start: ctx.code.length, end: ctx.code.length, text: `${prefix}${source.id} --> ${target.id}${suffix}` }] }
  }
  if (op.type !== 'li.addItem' || op.text !== undefined) return null
  const [keyword, view = 'context', ...extra] = ctx.lines[ctx.graph.headerLine].text.split('%%', 1)[0].trim().split(/\s+/)
  if (keyword !== 'c4-beta' || extra.length || !['context', 'container', 'component', 'dynamic', 'deployment'].includes(view)) return null
  const item = get(op.childOf ?? op.after ?? ''); const parent = item && element(item.text)
  if (!item || !parent || (op.after && parent.opens)) return null
  if (op.childOf && !parent.opens && !['group', 'deploymentNode'].includes(parent.kind)) return null
  if (op.childOf && !['group', 'softwareSystem', 'container', 'deploymentNode'].includes(parent.kind)) return null
  const kind = op.after ? parent.kind : parent.kind === 'softwareSystem' ? 'container' : parent.kind === 'container' ? 'component'
    : parent.kind === 'deploymentNode' ? 'infrastructureNode' : view === 'component' ? 'component' : view === 'deployment' ? 'infrastructureNode' : view === 'container' ? 'container' : 'softwareSystem'
  let end: LineInfo | undefined
  if (op.childOf && parent.opens) {
    let depth = 1
    for (const line of ctx.lines.slice(item.lineIndex + 1)) {
      if (line.kind !== 'statement') continue
      const text = line.text.trim()
      if (/^}\s*(?:%%.*)?$/.test(text)) { if (--depth === 0) { end = line; break } }
      else { const child = element(text); if (!child) return null; if (child.opens) depth++ }
    }
    if (!end) return null
  }
  const taken = new Set(ctx.code.match(/[A-Za-z0-9_]+/g) ?? [])
  const base = 'new' + kind[0].toUpperCase() + kind.slice(1)
  let id = base
  for (let n = 2; taken.has(id); n++) id = `${base}${n}`
  const labelBase = kind === 'softwareSystem' ? 'New system' : kind === 'infrastructureNode' ? 'New infrastructure' : kind === 'deploymentNode' ? 'New deployment node' : `New ${kind}`
  let label = labelBase
  const sourceText = ctx.code.replace(/\s+/g, ' ')
  for (let n = 2; sourceText.includes(label); n++) label = `${labelBase} ${n}`
  const line = ctx.lines[item.lineIndex]
  if (op.childOf && !parent.opens) {
    const indent = line.indent + '  '
    const content = `${newline}${indent}${kind} ${id} "${label}"${newline}${line.indent}`
    if (parent.emptyBody) {
      const at = line.start + line.indent.length
      return { edits: [{ start: at + parent.emptyBody.start, end: at + parent.emptyBody.end, text: content }], created: [`item:${line.index + 1}`] }
    }
    if (item.text.includes('%%')) return null
    const at = line.start + line.indent.length + item.text.length
    return { edits: [{ start: at, end: at, text: ` {${content}}` }], created: [`item:${line.index + 1}`] }
  }
  if (end) {
    const child = ctx.lines.slice(item.lineIndex + 1, end.index).find(row => row.kind === 'statement' && element(row.text.trim()))
    const indent = child?.indent ?? line.indent + '  '
    return { edits: [{ start: end.start, end: end.start, text: `${indent}${kind} ${id} "${label}"${newline}` }], created: [`item:${end.index}`] }
  }
  const at = line.end - (line.text.endsWith('\r') ? 1 : 0)
  return { edits: [{ start: at, end: at, text: `${newline}${line.indent}${kind} ${id} "${label}"` }], created: [`item:${line.index + 1}`] }
}
