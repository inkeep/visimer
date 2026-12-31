import type { LiOpContext, LineItem } from './index'
import type { LineInfo } from '../types'

type Row = { kind: 'set' | 'union' | 'text'; ids: string[]; label: string | null; start: number; end: number }

export function unsafeVenn(lines: LineInfo[], header: number) {
  return lines.some(line => {
    if (line.index <= header || line.kind !== 'statement') return false
    if (line.text.trim().toLowerCase() === 'title') return true
    const content = line.text.split('%%', 1)[0]
    let quotes = 0
    for (const char of content) if (char === '"') quotes++
    return quotes % 2 !== 0
  })
}

export function vennRow(text: string): Row | null {
  const head = /^(set|union|text)[ \t]+/i.exec(text)
  if (!head) return null
  const kind = head[1].toLowerCase() as Row['kind']
  let at = head[0].length
  const ids: string[] = []
  while (at < text.length) {
    const match = /^[A-Za-z_][A-Za-z0-9_-]*/.exec(text.slice(at))
    if (!match) return null
    ids.push(match[0])
    if (ids.length > 3) return null
    at += match[0].length
    while (text[at] === ' ' || text[at] === '\t') at++
    if (kind !== 'union' || text[at] !== ',') break
    at++
    while (text[at] === ' ' || text[at] === '\t') at++
  }
  if ((kind === 'union' && ids.length < 2) || (kind !== 'union' && ids.length !== 1)) return null
  const start = at
  let end = at
  let label: string | null = kind === 'union' ? null : ids[0]
  if (text.startsWith('["', at)) {
    const close = text.indexOf('"]', at + 2)
    if (close < 0) return null
    label = text.slice(at + 2, close)
    end = close + 2
    at = end
  } else if (text[at] === '[') return null
  const rest = text.slice(at).trim()
  if (rest && !/^:[ \t]*[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(rest)) return null
  return label || kind === 'union' ? { kind, ids, label, start, end } : null
}

export function renameVenn(ctx: LiOpContext, item: LineItem, label: string) {
  const row = vennRow(item.text)
  if (!row || !label || /["\r\n<>#&]|%%/.test(label)) return null
  const normalized = (value: string) => value.replace(/\s+/g, ' ').trim()
  if (ctx.graph.items.some(other => other !== item && other.label && normalized(other.label) === normalized(label))) return null
  const line = ctx.lines[item.lineIndex]
  if (/^\s/u.test(line.text.slice(line.indent.length))) return null
  const start = line.start + line.indent.length + row.start
  return [{ start, end: line.start + line.indent.length + row.end, text: `["${label}"]` }]
}

export function addVenn(ctx: LiOpContext, item: LineItem, place: 'childOf' | 'after') {
  const { graph, lines } = ctx
  const rows = graph.items.map(row => ({ item: row, parsed: vennRow(row.text) }))
  const selected = rows.find(row => row.item === item)?.parsed
  if (!selected || selected.kind !== 'set' || rows.some(row => !row.parsed)) return null
  if (!/^\s*venn(?:-beta)?\s*(?:%%[^\r\n]*)?$/.test(lines[graph.headerLine].text)) return null
  const represented = new Set(graph.items.map(row => row.lineIndex))
  if (lines.some(line => (line.kind === 'statement' && !represented.has(line.index) && !/^\s*title(?:\s|$)/i.test(line.text)) ||
    (line.kind === 'comment' && !/^\s*%%/.test(line.text)))) return null
  const sets = rows.filter(row => row.parsed?.kind === 'set')
  const ids = sets.map(row => row.parsed!.ids[0])
  const used = new Set(rows.flatMap(row => row.parsed!.ids))
  if (new Set(ids).size !== ids.length || lines.some(line => line.indent.includes('\t')) ||
    graph.items.some(row => /^\s/u.test(lines[row.lineIndex].text.slice(lines[row.lineIndex].indent.length)))) return null
  let anchor = item
  let text: string
  const labels = new Set(graph.items.map(row => row.label?.replace(/\s+/g, ' ').trim()))
  const name = (base: string) => {
    let result = base
    for (let n = 2; labels.has(result); n++) result = `${base} ${n}`
    return result
  }
  if (place === 'childOf') {
    if (sets.length !== 2 || rows.some(row => row.parsed?.kind === 'union')) return null
    anchor = graph.items.at(-1)!
    text = `union ${ids.join(',')}["${name('New overlap')}"]`
  } else {
    const index = graph.items.indexOf(item)
    for (const row of graph.items.slice(index + 1)) {
      if (vennRow(row.text)?.kind !== 'text') break
      anchor = row
    }
    let n = 1
    while (used.has(`Set${n}`)) n++
    text = `set Set${n}["${name('New set')}"]`
  }
  const line = lines[anchor.lineIndex]
  const indent = lines[item.lineIndex].indent
  const newline = line.text.endsWith('\r') ? '\n' : ctx.code.includes('\r\n') ? '\r\n' : '\n'
  const suffix = line.text.endsWith('\r') ? '\r' : ''
  return { edits: [{ start: line.end, end: line.end, text: `${newline}${indent}${text}${suffix}` }], created: [`item:${anchor.lineIndex + 1}`] }
}
