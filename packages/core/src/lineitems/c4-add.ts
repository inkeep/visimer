import type { LiOpContext, LineItem } from './index'
import { hasMultilineQuote } from './classic-directive'

export function addClassicC4(ctx: LiOpContext, item: LineItem | undefined, kind: 'person' | 'system') {
  if (hasMultilineQuote(ctx.lines)) return null
  if (!/^C4Context\s*$/.test(ctx.lines[ctx.graph.headerLine].text.trim())) return null
  if (item?.label && ctx.graph.items.filter(row => row.label?.replace(/\s+/g, ' ').trim() === item.label?.replace(/\s+/g, ' ').trim()).length !== 1) return null
  if (item && !/^(?:(?:Enterprise|System|Container)_)?Boundary\s*\([^{}]*\)\s*\{$/i.test(item.text) &&
    !/^(?:Person|System(?:Db|Queue)?)(?:_Ext)?\s*\([^{}]*\)\s*$/i.test(item.text)) return null
  let depth = 0
  let end = item ? -1 : ctx.graph.headerLine
  const boundary = !!item && item.text.endsWith('{')
  let targetDepth = -1
  const declarations = new Set<string>()
  for (const line of ctx.lines.slice(ctx.graph.headerLine + 1)) {
    if (line.kind === 'directive') continue
    const text = line.text.trim()
    if (!text || text.startsWith('%%')) continue
    const declared = /^(?:Person(?:_Ext)?|System(?:Db|Queue)?(?:_Ext)?|(?:(?:Enterprise|System|Container)_)?Boundary)\s*\(\s*([\w.-]+)\s*,/i.exec(text)
    if (declared) {
      if (declarations.has(declared[1])) return null
      declarations.add(declared[1])
    }
    if (/^(?:(?:Enterprise|System|Container)_)?Boundary\s*\([^{}]*\)\s*\{$/i.test(text)) {
      depth++
      if (item?.lineIndex === line.index) targetDepth = depth
    } else if (text === '}') {
      if (boundary && depth === targetDepth && end < 0) end = line.index
      if (--depth < 0) return null
      if (!item && depth === 0) end = line.index
    } else if (/^[\w]+\s*\([^{}]*\)\s*$/.test(text) || /^(?:title|accTitle|accDescr)\b/.test(text)) {
      if (!item && depth === 0) end = line.index
      if (item && !boundary && line.index === item.lineIndex) end = line.index
    } else return null
  }
  if (depth || end < 0) return null
  const taken = new Set(ctx.code.match(/[A-Za-z_][\w-]*/g) ?? [])
  const base = kind === 'person' ? 'newPerson' : 'newSystem'
  let id = base
  for (let n = 2; taken.has(id); n++) id = `${base}${n}`
  const labels = new Set(ctx.graph.items.map(row => row.label?.replace(/\s+/g, ' ').trim()))
  const labelBase = kind === 'person' ? 'New Person' : 'New System'
  let label = labelBase
  for (let n = 2; labels.has(label); n++) label = `${labelBase} ${n}`
  const nl = ctx.code.includes('\r\n') ? '\r\n' : '\n'
  const target = ctx.lines[end]
  const indent = boundary ? (ctx.lines.slice(item!.lineIndex + 1, end).find(line => line.text.trim())?.indent ?? ctx.lines[item!.lineIndex].indent + '  ') : item ? ctx.lines[item.lineIndex].indent : '  '
  const text = `${kind === 'person' ? 'Person' : 'System'}(${id}, "${label}")`
  if (boundary) return { edits: [{ start: target.start, end: target.start, text: indent + text + nl }], created: [`item:${end}`] }
  const at = target.end - (target.text.endsWith('\r') ? 1 : 0)
  return { edits: [{ start: at, end: at, text: nl + indent + text }], created: [`item:${end + 1}`] }
}
