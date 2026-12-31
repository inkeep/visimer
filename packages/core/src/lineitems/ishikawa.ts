import type { LiOpContext, LineItem } from './index'

const safeLabel = (value: string) => !!value && !/[\r\n<>]/.test(value) && !value.includes('%%') &&
  !/^ishikawa/i.test(value) && !/^acc(?:Title|Descr)\s*[:{]/.test(value) && value !== '}'

export function renameCause(ctx: LiOpContext, item: LineItem, label: string) {
  if (!safeLabel(item.text) || !safeLabel(label)) return null
  const line = ctx.lines[item.lineIndex]
  if (/^\s/u.test(line.text.slice(line.indent.length))) return null
  return [{ start: line.start + line.indent.length, end: line.start + line.indent.length + item.text.length, text: label }]
}

export function addCause(ctx: LiOpContext, item: LineItem, place: 'childOf' | 'after', text?: string) {
  const { graph, lines } = ctx
  const index = graph.items.indexOf(item)
  if (index < 0 || lines.some(line => line.indent.includes('\t')) || graph.items.some(row => !safeLabel(row.text))) return null
  if (!/^\s*ishikawa(?:-beta)?\s*(?:%%[^\r\n]*)?$/i.test(lines[graph.headerLine].text) ||
    graph.items.some(row => /^\s/u.test(lines[row.lineIndex].text.slice(lines[row.lineIndex].indent.length)))) return null
  const represented = new Set(graph.items.map(row => row.lineIndex))
  if (lines.some(line => (line.kind === 'statement' && !represented.has(line.index)) ||
    (line.kind === 'comment' && !/^\s*%%/.test(line.text)))) return null
  if (index === 0 && place === 'after') return null
  const indent = lines[item.lineIndex].indent
  const rest = graph.items.slice(index + 1)
  const base = lines[graph.items[1]?.lineIndex ?? item.lineIndex].indent.length
  const level = (row: LineItem) => Math.max(1, lines[row.lineIndex].indent.length - base + 1)
  const stop = index === 0 ? -1 : rest.findIndex(row => level(row) <= level(item))
  const descendants = stop < 0 ? rest : rest.slice(0, stop)
  const last = descendants.at(-1) ?? item
  const child = index === 0 ? (rest[0] ? lines[rest[0].lineIndex].indent : indent) :
    descendants.map(row => lines[row.lineIndex].indent).sort((a, b) => a.length - b.length)[0] ?? ' '.repeat(Math.max(indent.length, base) + 2)
  const names = new Set(graph.items.map(row => row.label?.replace(/\s+/g, ' ')))
  if (text === undefined && graph.items.some(row => row.text.includes('#'))) return null
  let name = text ?? 'New cause'
  if (text === undefined) for (let n = 2; names.has(name); n++) name = `New cause ${n}`
  if (!safeLabel(name) || name.trim() !== name) return null
  const line = lines[last.lineIndex]
  const newline = line.text.endsWith('\r') ? '\n' : ctx.code.includes('\r\n') ? '\r\n' : '\n'
  const suffix = line.text.endsWith('\r') ? '\r' : ''
  return { edits: [{ start: line.end, end: line.end, text: `${newline}${place === 'after' ? indent : child}${name}${suffix}` }], created: [`item:${last.lineIndex + 1}`] }
}
