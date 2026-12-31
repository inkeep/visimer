import type { LineInfo } from '../types'
import type { LiOpContext, LineItem } from './index'

export const domain = (text: string) => /^(?:complex|complicated|clear|chaotic|confusion)$/.test(text)
export const decision = (text: string) => /^"[^"\\\r\n]+"$/.test(text) ? text.slice(1, -1) : null
export const transition = (text: string) => /^(?:complex|complicated|clear|chaotic|confusion)\s*-->\s*(?:complex|complicated|clear|chaotic|confusion)(?:\s*:\s*"[^"\\\r\n]*")?$/.test(text)
const safe = (label: string) => !!label && !/["\\\r\n<>#&*`]/.test(label) && !/_[^_]*_/.test(label) && !label.includes('%%')

export function unsafeCynefin(lines: LineInfo[], header: number) {
  if (!/^\s*cynefin(?:-beta)?:?\s*(?:%%[^\r\n]*)?$/.test(lines[header].text)) return true
  const seen = new Set<string>()
  let current = false
  for (const line of lines) {
    if (line.index > header && line.kind === 'comment' && !/^\s*%%/.test(line.text)) return true
    if (line.index <= header || line.kind !== 'statement') continue
    const text = line.text.trim()
    if (/^title\s+\S/.test(text)) { current = false; continue }
    if (domain(text)) {
      if (seen.has(text)) return true
      seen.add(text)
      current = true
    } else if (transition(text)) current = false
    else if (!current || !decision(text)) return true
  }
  return false
}

export function renameDecision(ctx: LiOpContext, item: LineItem, label: string) {
  if (!decision(item.text) || !safe(label)) return null
  const normalized = (value: string) => value.replace(/\s+/g, ' ').trim()
  if (ctx.graph.items.some(row => row !== item && row.matchText && normalized(row.matchText) === normalized(label))) return null
  const line = ctx.lines[item.lineIndex]
  if (/^\s/u.test(line.text.slice(line.indent.length))) return null
  return [{ start: line.start + line.indent.length + 1, end: line.start + line.indent.length + item.text.length - 1, text: label }]
}

export function addDecision(ctx: LiOpContext, item: LineItem, place: 'childOf' | 'after') {
  const { graph, lines } = ctx
  if (lines.some(line => line.indent.includes('\t')) || graph.items.some(row => /[#&]/.test(row.text) ||
    /^\s/u.test(lines[row.lineIndex].text.slice(lines[row.lineIndex].indent.length)))) return null
  const index = graph.items.indexOf(item)
  if (index < 0 || (place === 'childOf' ? !domain(item.text) : !decision(item.text))) return null
  let owner = index
  if (place === 'after') {
    owner--
    while (owner >= 0 && !domain(graph.items[owner].text)) owner--
  }
  if (owner < 0) return null
  const next = graph.items.slice(owner + 1).findIndex(row => domain(row.text) || !decision(row.text))
  const block = next < 0 ? graph.items.slice(owner + 1) : graph.items.slice(owner + 1, owner + 1 + next)
  if (graph.items[owner].text === 'confusion' && block.length >= 3) return null
  const last = block.at(-1) ?? graph.items[owner]
  const anchor = lines[last.lineIndex]
  const indent = block.length ? lines[block[0].lineIndex].indent : lines[graph.items[owner].lineIndex].indent + '  '
  const names = new Set(graph.items.map(row => row.matchText?.replace(/\s+/g, ' ').trim()))
  for (const line of lines) {
    const text = line.text.trim()
    if (!/^title\s/.test(text)) continue
    const title = text.slice(5).trim().replace(/^"|"$/g, '').replace(/\s+/g, ' ')
    if (title) names.add(title)
  }
  let name = 'New item'
  for (let n = 2; names.has(name); n++) name = `New item ${n}`
  const newline = anchor.text.endsWith('\r') ? '\n' : ctx.code.includes('\r\n') ? '\r\n' : '\n'
  const suffix = anchor.text.endsWith('\r') ? '\r' : ''
  return { edits: [{ start: anchor.end, end: anchor.end, text: `${newline}${indent}"${name}"${suffix}` }], created: [`item:${last.lineIndex + 1}`] }
}
