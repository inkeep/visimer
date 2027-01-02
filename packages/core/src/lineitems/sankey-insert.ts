import type { LiOpContext } from './index'
import { parseSankeyRow } from './label'

export type SankeyInsertOp = { type: 'sankey.addFlow'; source: string; target: string; value: number }

export function addSankeyFlow(ctx: LiOpContext, op: SankeyInsertOp, requireExistingSource = true) {
  if (ctx.graph.typeId !== 'sankey' || !/^\s*sankey(?:-beta)?\s*(?:%%[^\r\n]*)?$/.test(ctx.lines[ctx.graph.headerLine].text) || !Number.isFinite(op.value) || op.value <= 0) return null
  const valid = (name: string) => !!name && name === name.trim() && !/[^\x20-\x7e]|[<>&#]/.test(name) && !name.includes('%%')
  const validExisting = (name: string) => requireExistingSource ? valid(name) : !!name && name === name.trim() && !/[^\x20-\x7e]|[<>#]|&\w+;/.test(name) && !name.includes('%%')
  if (!valid(op.source) || !valid(op.target) || op.source === op.target) return null
  const rows = ctx.graph.items.map(item => ({ item, parsed: parseSankeyRow(item.text) }))
  const represented = new Set(rows.map(row => row.item.lineIndex))
  if (ctx.lines.some(line => line.index > ctx.graph.headerLine && (line.kind === 'directive' || (line.kind === 'comment' && !/^\s*%%(?!\{)/.test(line.text)) || (line.kind === 'statement' && !represented.has(line.index))))) return null
  if (!rows.length || rows.some(({ item, parsed }) => !parsed || !validExisting(parsed.source) || !validExisting(parsed.target) || /[\n#]/.test(item.text) || !/,\s*(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?\s*$/i.test(item.text))) return null
  const names = new Set(rows.flatMap(({ parsed }) => [parsed!.source, parsed!.target]))
  const normalize = (name: string) => name.replace(/\s+/g, ' ').trim()
  if ([...names].some(name => name !== op.target && normalize(name) === normalize(op.target))) return null
  if ([...names].some(name => name !== op.source && normalize(name) === normalize(op.source))) return null
  const prefixCollision = (a: string, b: string) => b.startsWith(a + ' ') && /\d/.test(b.slice(a.length))
  if ([...names].some(name => name !== op.target && (prefixCollision(normalize(name), normalize(op.target)) || prefixCollision(normalize(op.target), normalize(name))))) return null
  if ([...names].some(name => name !== op.source && (prefixCollision(normalize(name), normalize(op.source)) || prefixCollision(normalize(op.source), normalize(name))))) return null
  if (rows.some(({ parsed }) => parsed!.source === op.source && parsed!.target === op.target)) return null
  if (requireExistingSource && !rows.some(({ parsed }) => parsed!.source === op.source || parsed!.target === op.source)) return null
  const edges = new Map<string, string[]>()
  for (const { parsed } of rows) {
    const targets = edges.get(parsed!.source)
    if (targets) targets.push(parsed!.target)
    else edges.set(parsed!.source, [parsed!.target])
  }
  const seen = new Set<string>()
  const queue = [op.target]
  while (queue.length) {
    const current = queue.pop()!
    if (current === op.source) return null
    if (seen.has(current)) continue
    seen.add(current)
    for (const target of edges.get(current) ?? []) queue.push(target)
  }
  const csv = (text: string) => /[,\"]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
  const row = rows.at(-1)!.item
  const line = ctx.lines[row.lineIndex]
  const suffix = line.text.endsWith('\r') ? '\r' : ''
  const newline = suffix ? '\n' : ctx.code.includes('\r\n') ? '\r\n' : '\n'
  return { edits: [{ start: line.end, end: line.end, text: `${newline}${csv(op.source)},${csv(op.target)},${op.value}${suffix}` }], created: [`item:${row.lineIndex + 1}`] }
}
