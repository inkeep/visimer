import type { LiOpContext, LineItem } from './index'
import { requirementEnds, requirementName } from './label'
import { hasMultilineQuote } from './classic-directive'

export function addRequirement(ctx: LiOpContext, item: LineItem | undefined, kind: 'requirement' | 'element') {
  if (hasMultilineQuote(ctx.lines)) return null
  if (item && !requirementName(item.text)) return null
  let depth = 0
  let end = item ? -1 : ctx.graph.headerLine
  const declarations = new Set<string>()
  let description = false
  for (const line of ctx.lines.slice(ctx.graph.headerLine + 1)) {
    if (line.kind === 'directive') continue
    const text = line.text.trim()
    if (!text || text.startsWith('%%') || text.startsWith('#')) continue
    if (description) {
      if (text === '}') description = false
      else if (/[{}]/.test(text)) return null
      continue
    }
    if (depth === 0 && /^accDescr\s*\{\s*$/.test(text)) { description = true; continue }
    const match = requirementName(text)
    if (match) {
      const name = match.label
      if (declarations.has(name)) return null
      declarations.add(name)
      if (depth++) return null
    } else if (text === '}') {
      if (--depth !== 0) return null
      if (!item || (end < 0 && line.index > item.lineIndex)) end = line.index
    } else if (depth === 0 && !requirementEnds(text) && !/^(?:(?:style|class|classDef|direction)\s|acc(?:Title|Descr)\s*:)/.test(text)) return null
    else if (depth === 1 && /[{}]/.test(text)) return null
  }
  if (depth || description || end < 0) return null
  const taken = new Set(ctx.code.match(/[A-Za-z_][\w-]*/g) ?? [])
  const base = kind === 'requirement' ? 'newRequirement' : 'new_element'
  let id = base
  for (let n = 2; taken.has(id); n++) id = `${base}${n}`
  const numeric = new Set((ctx.code.match(/\d+/g) ?? []).map(Number))
  let number = 1
  while (numeric.has(number)) number++
  const line = ctx.lines[end]
  const indent = item ? ctx.lines[item.lineIndex].indent : line.indent
  const nl = ctx.code.includes('\r\n') ? '\r\n' : '\n'
  const inner = kind === 'requirement' ? [`id: ${number}`, 'text: New requirement', 'risk: low', 'verifymethod: test'] : ['type: document']
  const text = [`${kind} ${id} {`, ...inner.map(row => `  ${row}`), '}'].join(nl + indent)
  const at = line.end - (line.text.endsWith('\r') ? 1 : 0)
  return { edits: [{ start: at, end: at, text: nl + indent + text }], created: [`item:${line.index + 1}`] }
}
