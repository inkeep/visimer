import type { LiOpContext, LineItem, LineItemsGraph, LineItemOp } from './index'
import type { LineInfo } from '../types'

type Frame = { keyword: string; number: string; kind: string; identifier: string; name: string; start: number; prefix: string }
export type EventModelingOp = { type: 'eventmodeling.addFrame'; after: string; kind?: 'cmd' | 'evt' | 'rmo' | 'ui' | 'pcr'; name?: string }

function validName(name: string, prefix: string) {
  return /^[A-Za-z_]\w*$/.test(name) && name !== 'eventmodeling' && (prefix !== '' || !name.startsWith('title')) &&
    !/^(?:tf|timeframe|rf|resetframe|ui|pcr|processor|cmd|command|rmo|readmodel|evt|event|data|entity|note|gwt|given|when|then|jsobj|figma|json|salt|html|text|uri|md)$/.test(name)
}

export function eventFrame(text: string): Frame | null {
  const match = /^(tf|timeframe|rf|resetframe)[ \t]+(\d{1,3})[ \t]+(ui|pcr|processor|cmd|command|rmo|readmodel|evt|event)[ \t]+([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?)(?=\s|$)/.exec(text)
  if (!match) return null
  const identifier = match[4]
  const dot = identifier.lastIndexOf('.')
  return { keyword: match[1], number: match[2], kind: match[3], identifier, name: identifier.slice(dot + 1), start: match[0].length - identifier.length + dot + 1, prefix: identifier.slice(0, dot + 1) }
}

export function eventGraph(lines: LineInfo[], header: number): LineItemsGraph {
  const items: LineItem[] = []
  let inData = false
  for (const line of lines.slice(header + 1)) {
    if (line.kind !== 'statement') continue
    const text = line.text.trim()
    if (inData) { if (text === '}') inData = false; continue }
    if (/^data\s/.test(text)) { if (text.includes('{') && !text.includes('}')) inData = true; continue }
    const frame = eventFrame(text)
    if (frame) items.push({ entityId: `item:${line.index}`, text, label: frame.name, matchText: frame.name, lineIndex: line.index })
  }
  return { typeId: 'eventmodeling', headerLine: header, items, lastContentLine: items.at(-1)?.lineIndex ?? header, addTemplate: '' }
}

export function eventOp(ctx: LiOpContext, op: LineItemOp | EventModelingOp) {
  const { graph, lines, code } = ctx
  const rows = graph.items.map(item => ({ item, frame: eventFrame(item.text)! }))
  const represented = new Set(graph.items.map(item => item.lineIndex))
  const safe = /^\s*eventmodeling\s*(?:%%[^\r\n]*)?$/.test(lines[graph.headerLine].text) &&
    lines.every(line => line.index <= graph.headerLine || (line.kind === 'comment' ? /^\s*%%(?!\{)/.test(line.text) : line.kind === 'blank' || (line.kind === 'statement' && represented.has(line.index)))) &&
    rows.every(({ item, frame }) => !/^\s/u.test(lines[item.lineIndex].text.slice(lines[item.lineIndex].indent.length)) && /^(?:\s*->>\s*\d{1,3}(?!\d))*\s*(?:%%.*)?$/.test(item.text.slice(frame.start + frame.name.length))) &&
    new Set(rows.map(row => Number(row.frame.number))).size === rows.length
  if (!safe) return null
  if (op.type === 'li.setLabel') {
    const row = rows.find(row => row.item.entityId === op.itemId)
    if (!row || !validName(op.label, row.frame.prefix) || rows.filter(other => other.frame.name === row.frame.name).length !== 1 || rows.some(other => other !== row && other.frame.name === op.label)) return null
    const line = lines[row.item.lineIndex]
    const start = line.start + line.indent.length + row.frame.start
    return { edits: [{ start, end: start + row.frame.name.length, text: op.label }] }
  }
  if (op.type !== 'eventmodeling.addFrame' || !op.after || (op.kind !== undefined && !['cmd', 'evt', 'rmo', 'ui', 'pcr'].includes(op.kind))) return null
  const row = rows.at(-1)
  if (!row || row.item.entityId !== op.after || rows.filter(other => other.frame.name === row.frame.name).length !== 1) return null
  const referenced = rows.flatMap(({ item }) => [...item.text.split('%%', 1)[0].matchAll(/->>\s*(\d{1,3})/g)].map(match => Number(match[1])))
  const max = Math.max(...rows.map(({ frame }) => Number(frame.number)), ...referenced)
  if (!Number.isSafeInteger(max) || max >= 999) return null
  const number = String(max + 1).padStart(row.frame.number.length, '0')
  const kind = op.kind ?? row.frame.kind
  const base = /^(cmd|command)$/.test(kind) ? 'NewCommand' : /^(evt|event)$/.test(kind) ? 'NewEvent' : /^(rmo|readmodel)$/.test(kind) ? 'NewView' : /^(pcr|processor)$/.test(kind) ? 'NewProcessor' : 'NewScreen'
  let name = op.name ?? base
  if (op.name === undefined) for (let n = 2; rows.some(other => other.frame.name === name); n++) name = `${base}${n}`
  if (!validName(name, row.frame.prefix) || rows.some(other => other.frame.name === name)) return null
  const line = lines[row.item.lineIndex]
  const newline = code.includes('\r\n') ? '\r\n' : '\n'
  const suffix = line.text.endsWith('\r') ? '\r' : ''
  return { edits: [{ start: line.end, end: line.end, text: `${suffix ? '\n' : newline}${line.indent}rf ${number} ${kind} ${row.frame.prefix}${name}${suffix}` }], created: [`item:${row.item.lineIndex + 1}`] }
}
