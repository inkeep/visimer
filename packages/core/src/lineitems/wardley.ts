import type { LineInfo, TextEdit } from '../types'
import type { LineItem, LineItemsGraph, LiOpContext } from './index'

const word = '[A-Za-z](?:[A-Za-z0-9_]|-(?=[A-Za-z0-9_]))*'
const name = `(?:"${word}(?: ${word})*"|${word}(?:[ \\t]+${word})*)`
const declaration = new RegExp(`^(component|anchor)[ \\t]+(${name})[ \\t]*\\[[ \\t]*(\\d+\\.\\d+)[ \\t]*,[ \\t]*(\\d+\\.\\d+)[ \\t]*\\](?:[ \\t]+(?:label[ \\t]*\\[[ \\t]*-?\\d+[ \\t]*,[ \\t]*-?\\d+[ \\t]*\\]|\\((?:build|buy|outsource|market|inertia)\\)|inertia))*[ \\t]*$`)
const link = new RegExp(`^(${name})[ \\t]*(?:->|-->|-\\.->)[ \\t]*(${name})(?:[ \\t]*;[^\\r\\n]*)?$`)
const evolve = new RegExp(`^evolve[ \\t]+(${name})[ \\t]+(\\d+\\.\\d+)$`)
const plain = (value: string) => value.startsWith('"') ? value.slice(1, -1) : value
const reserved = ['wardley-beta', 'title', 'accTitle', 'accDescr', 'size', 'evolution', 'anchor', 'component', 'label', 'inertia', 'evolve', 'pipeline', 'note', 'annotations', 'annotation', 'accelerator', 'deaccelerator', 'build', 'buy', 'outsource', 'market']
const needsQuote = (value: string) => reserved.some(prefix => value.startsWith(prefix))
const validName = (value: string) => /^[A-Za-z](?:[A-Za-z0-9_]|-(?=[A-Za-z0-9_]))*(?: [A-Za-z](?:[A-Za-z0-9_]|-(?=[A-Za-z0-9_]))*)*$/.test(value) && !/_[^_]*_/.test(value)
const validToken = (token: string) => validName(plain(token)) && (token.startsWith('"') || !needsQuote(token))
const statement = (line: LineInfo) => line.text.trim().split('%%', 1)[0].trimEnd()
const metadata = (text: string) => /^(?:title\s+|size\s*\[|evolution\s+)/.test(text)
const nodeDeclaration = (text: string) => declaration.exec(text.split('%%', 1)[0].trimEnd())

export function wardleyGraph(lines: LineInfo[], header: number): LineItemsGraph | null {
  if (lines.some((line, index) => /\r(?!$)/.test(line.text) || (line.text.endsWith('\r') && index === lines.length - 1))) return null
  if (lines[header].text.includes('%%{') || !/^\s*wardley(?:-beta)?\s*(?:%%[^\r\n]*)?$/.test(lines[header].text)) return null
  const items: LineItem[] = []
  const names = new Set<string>()
  const positions = new Map<string, string>()
  const references: string[] = []
  const connections = new Set<string>()
  const links: { source: string; target: string }[] = []
  let lastContentLine = header
  for (const line of lines) {
    if (line.index > header && (line.kind === 'directive' || line.text.includes('%%{'))) return null
    if (line.index > header && line.kind === 'comment' && !/^\s*%%/.test(line.text)) return null
    if (line.index <= header || line.kind !== 'statement') continue
    if (/^\s/u.test(line.text.slice(line.indent.length))) return null
    lastContentLine = line.index
    const text = statement(line)
    const node = declaration.exec(text)
    if (node) {
      const label = plain(node[2])
      if (!validToken(node[2]) || Number(node[3]) > 1 || Number(node[4]) > 1 || names.has(label)) return null
      names.add(label)
      positions.set(label, `${Number(node[3])},${Number(node[4])}`)
      items.push({ entityId: `item:${line.index}`, lineIndex: line.index, text: line.text.trim(), label, matchText: label })
      continue
    }
    if (metadata(text)) continue
    const edge = link.exec(text)
    const move = evolve.exec(text)
    if (edge && validToken(edge[1]) && validToken(edge[2])) {
      if (!edge[1].startsWith('"') && /^(?:-->|-\.->)/.test(text.slice(edge[1].length))) return null
      const from = plain(edge[1]), to = plain(edge[2])
      references.push(from, to)
      const key = `${from}\0${to}`
      if (from !== to && !connections.has(key)) { connections.add(key); links.push({ source: from, target: to }) }
    }
    else if (move && validToken(move[1]) && Number(move[2]) <= 1) references.push(plain(move[1]))
    else return null
  }
  if (references.some(ref => !names.has(ref))) return null
  const counts = new Map<string, number>()
  for (const position of positions.values()) counts.set(position, (counts.get(position) ?? 0) + 1)
  let possible = names.size * (names.size - 1)
  for (const count of counts.values()) possible -= count * (count - 1)
  const existing = links.filter(edge => positions.get(edge.source) !== positions.get(edge.target)).length
  return { typeId: 'wardley', headerLine: header, items, lastContentLine, addTemplate: '', connectable: existing < possible, wardleyLinks: links }
}

export function renameWardley(ctx: LiOpContext, item: LineItem, label: string): TextEdit[] | null {
  if (!validName(label) || ctx.graph.items.some(row => row !== item && row.label === label)) return null
  const old = item.label
  if (!old) return null
  const edits: TextEdit[] = []
  for (const line of ctx.lines) {
    if (line.index <= ctx.graph.headerLine || line.kind !== 'statement') continue
    const text = statement(line)
    if (metadata(text)) continue
    const node = declaration.exec(text)
    const edge = link.exec(text)
    const move = evolve.exec(text)
    const tokens = node ? [node[2]] : edge ? [edge[1], edge[2]] : move ? [move[1]] : []
    let from = node ? node[1].length : move ? 'evolve'.length : 0
    for (const token of tokens) {
      const at = text.indexOf(token, from)
      from = at + token.length
      if (plain(token) !== old) continue
      const start = line.start + line.indent.length + at
      edits.push({ start, end: start + token.length, text: token.startsWith('"') || needsQuote(label) ? `"${label}"` : label })
    }
  }
  return edits.length ? edits : null
}

export function connectWardley(ctx: LiOpContext, source: LineItem, target: LineItem) {
  const from = nodeDeclaration(source.text), to = nodeDeclaration(target.text)
  if (!from || !to || source.entityId === target.entityId) return null
  if (Number(from[3]) === Number(to[3]) && Number(from[4]) === Number(to[4])) return null
  for (const line of ctx.lines) {
    if (line.index <= ctx.graph.headerLine || line.kind !== 'statement') continue
    const text = statement(line)
    if (metadata(text)) continue
    const edge = link.exec(text)
    if (edge && plain(edge[1]) === source.label && plain(edge[2]) === target.label) return null
  }
  const newline = ctx.code.includes('\r\n') ? '\r\n' : '\n'
  const prefix = ctx.code.endsWith('\n') ? '' : newline
  const suffix = ctx.code.endsWith('\n') ? newline : ''
  return { edits: [{ start: ctx.code.length, end: ctx.code.length, text: `${prefix}${from[2]} -> ${to[2]}${suffix}` }] }
}

export function positionWardley(ctx: LiOpContext, item: LineItem, axis: 'visibility' | 'evolution', value: string): TextEdit[] | null {
  const node = nodeDeclaration(item.text)
  if (typeof value !== 'string') return null
  const input = value.trim()
  if (!node || (axis !== 'visibility' && axis !== 'evolution') || !/^(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(input)) return null
  const visibility = axis === 'visibility' ? Number(input) : Number(node[3])
  const evolution = axis === 'evolution' ? Number(input) : Number(node[4])
  const linked = new Set(ctx.graph.wardleyLinks?.flatMap(edge => edge.source === item.label ? [edge.target] : edge.target === item.label ? [edge.source] : []))
  for (const row of ctx.graph.items) {
    if (!row.label || !linked.has(row.label)) continue
    const other = nodeDeclaration(row.text)
    if (other && Number(other[3]) === visibility && Number(other[4]) === evolution) return null
  }
  if (axis === 'evolution') {
    let target: number | null = null
    for (const line of ctx.lines) {
      if (line.index <= ctx.graph.headerLine || line.kind !== 'statement') continue
      const move = evolve.exec(statement(line))
      if (move && plain(move[1]) === item.label) target = Number(move[2])
    }
    if (target === evolution) return null
  }
  const first = item.text.indexOf('[', node[1].length + node[2].length)
  const current = axis === 'visibility' ? node[3] : node[4]
  const offset = item.text.indexOf(current, axis === 'visibility' ? first : item.text.indexOf(',', first) + 1)
  const line = ctx.lines[item.lineIndex]
  const start = line.start + line.indent.length + offset
  return [{ start, end: start + current.length, text: input.includes('.') ? input : `${input}.0` }]
}

export function addWardley(ctx: LiOpContext, item: LineItem) {
  const parsed = nodeDeclaration(item.text)
  if (!parsed) return null
  const used = new Set(ctx.graph.items.map(row => row.label))
  let label = 'New component'
  for (let n = 2; used.has(label); n++) label = `New component${n}`
  const byName = new Map(ctx.graph.items.map(row => [row.label, row]))
  const occupied = ctx.graph.items.map(row => {
    const node = nodeDeclaration(row.text)
    return node ? [Number(node[3]), Number(node[4])] : null
  })
  if (occupied.some(value => value === null)) return null
  const positionsUsed = occupied.filter((value): value is number[] => value !== null)
  const evolved = new Map<string, number>()
  for (const line of ctx.lines) {
    if (line.index <= ctx.graph.headerLine || line.kind !== 'statement') continue
    const move = evolve.exec(statement(line))
    if (move) evolved.set(plain(move[1]), Number(move[2]))
  }
  for (const [label, target] of evolved) {
    const row = byName.get(label)
    const node = row && nodeDeclaration(row.text)
    if (node) positionsUsed.push([Number(node[3]), target])
  }
  const v = Number(parsed[3]), e = Number(parsed[4])
  const positions = [[v + 0.15, e + 0.15], [v - 0.15, e + 0.15], [v + 0.15, e - 0.15], [v - 0.15, e - 0.15], [v, e + 0.15], [v, e - 0.15], [v + 0.15, e], [v - 0.15, e]]
  const position = positions.find(([a, b]) => a >= 0 && a <= 1 && b >= 0 && b <= 1 && positionsUsed.every(([x, y]) => Math.abs(a - x) >= 0.12 || Math.abs(b - y) >= 0.12))
  if (!position) return null
  const line = ctx.lines[item.lineIndex]
  const newline = ctx.code.includes('\r\n') ? '\r\n' : '\n'
  const at = line.text.endsWith('\r') ? line.end - 1 : line.end
  return { edits: [{ start: at, end: at, text: `${newline}${line.indent}component ${label} [${position[0].toFixed(2)}, ${position[1].toFixed(2)}]` }], created: [`item:${item.lineIndex + 1}`] }
}
