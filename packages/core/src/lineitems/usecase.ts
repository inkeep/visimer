import type { LineInfo, TextEdit } from '../types'
import type { LiOpContext, LineItem, LineItemsGraph, LineItemOp } from './index'

type Declaration = { id: string; label: string; start: number; end: number; quoted: boolean; bare: boolean; kind: 'actor' | 'goal' | 'boundary' }

function hasEncodedLabel(lines: LineInfo[]) {
  let quoted = false
  for (const line of lines) {
    if (line.kind !== 'statement') continue
    for (const char of line.text) {
      if (char === '"') quoted = !quoted
      else if (quoted && '<#&'.includes(char)) return true
    }
  }
  return false
}

function declaration(text: string): Declaration | null {
  const match = /^(?:(actor|systemBoundary)[ \t]+)?([A-Za-z0-9_]+)/.exec(text)
  if (!match) return null
  const kind = match[1] === 'actor' ? 'actor' : match[1] === 'systemBoundary' ? 'boundary' : 'goal'
  let at = match[0].length
  const idEnd = at
  const space = () => { while (text[at] === ' ' || text[at] === '\t' || text[at] === '\r') at++ }
  space()
  const open = text[at]
  let start = idEnd
  let end = idEnd
  let label = match[2]
  let quoted = false
  const bare = open !== '(' && open !== '['
  if (!bare) {
    const close = open === '(' ? ')' : ']'
    at++
    space()
    start = at
    quoted = text[at] === '"'
    if (quoted) {
      const closing = text.indexOf('"', at + 1)
      if (closing < 0) return null
      at = closing + 1
      end = at
      label = text.slice(start + 1, closing).trim()
    } else {
      while (at < text.length && text[at] !== close) {
        if ('()[]{}"\'\n'.includes(text[at])) return null
        at++
      }
      end = at
      while (end > start && /\s/.test(text[end - 1])) end--
      label = text.slice(start, end)
    }
    space()
    if (text[at] !== close) return null
    at++
  } else if (kind === 'goal' && /^(?:actor|systemBoundary|end|direction|style|class|classDef|json|note)$/i.test(match[2])) {
    return null
  }
  if (!label || label.includes('#') || label.includes('`')) return null
  space()
  if (bare && kind === 'goal' && at < text.length) return null
  while (at < text.length) {
    if (text.startsWith('@{', at)) {
      at += 2
      let quote = ''
      while (at < text.length && (quote || text[at] !== '}')) {
        const char = text[at++]
        if (quote && char === quote) quote = ''
        else if (!quote && (char === '"' || char === "'")) quote = char
        else if (!quote && char === '{') return null
      }
      if (text[at] !== '}') return null
      at++
    } else if (text.startsWith('<<', at)) {
      const closing = text.indexOf('>>', at + 2)
      if (closing < 0 || /[<>]/.test(text.slice(at + 2, closing))) return null
      at = closing + 2
    } else if (text.startsWith(':::', at)) {
      at += 3
      const begin = at
      while (at < text.length && /[\w-]/.test(text[at])) at++
      if (begin === at) return null
    } else return null
    space()
  }
  return { id: match[2], label, start, end, quoted, bare, kind }
}

export function usecaseGraph(lines: LineInfo[], headerLine: number): LineItemsGraph {
  const unsafe = lines.some(line => {
    if (line.kind !== 'statement') return false
    const plain = line.text.replace(/"[^"\n]*"/g, '')
    return /^\s*json\b/.test(plain) || /^\s*(?:(?:actor|systemBoundary)\s+)?"/.test(line.text) || line.text.includes('`') ||
      (plain.includes('@{') && !/@\{[^{}]*\}/.test(plain)) || (line.text.match(/"/g)?.length ?? 0) % 2 !== 0
  })
  const entries = lines.flatMap(line => {
    if (unsafe || line.kind !== 'statement') return []
    const text = line.text.trim()
    const decl = declaration(text)
    return decl ? [{ line, text, decl }] : []
  })
  const declarations = lines.flatMap(line => {
    if (line.kind !== 'statement') return []
    const text = line.text.trim()
    const match = /^(?:actor|systemBoundary)\s+([A-Za-z0-9_]+)(?=\s*(?:[([]|@\{|<<|:::|$))/.exec(text)
      ?? /^([A-Za-z0-9_]+)(?=\s*(?:[([]|$))/.exec(text)
    return match && !/^(?:end|direction|style|class|classDef|json|note)$/i.test(match[1]) ? [match[1]] : []
  })
  const count = (values: string[]) => {
    const result = new Map<string, number>()
    for (const value of values) result.set(value, (result.get(value) ?? 0) + 1)
    return result
  }
  const ids = count(declarations)
  const labels = count(entries.map(entry => entry.decl.label))
  const actorMentions = count(lines.flatMap(line => {
    if (line.kind !== 'statement' || !/^\s*actor\s+/.test(line.text)) return []
    const declared = declaration(line.text.trim())
    if (declared) return [declared.id]
    const plain = line.text.replace(/"[^"\n]*"/g, '""').replace(/^\s*actor\s+/, '')
    const first = /^[A-Za-z0-9_]+/.exec(plain)?.[0]
    return [...first ? [first] : [], ...[...plain.matchAll(/,\s*([A-Za-z0-9_]+)/g)].map(match => match[1])]
  }))
  const labeled = count(lines.flatMap(line => {
    if (line.kind !== 'statement') return []
    const plain = line.text.replace(/"[^"\n]*"/g, '""')
    return [...plain.matchAll(/(?:^|[^A-Za-z0-9_])([A-Za-z0-9_]+)\s*(?:[([]|@\{|<<|:::)/g)].map(match => match[1])
  }))
  const items: LineItem[] = entries.filter(({ decl, text }) => ids.get(decl.id) === 1 && labels.get(decl.label) === 1 &&
    (decl.kind !== 'actor' || actorMentions.get(decl.id) === 1) &&
    (labeled.get(decl.id) ?? 0) === (decl.bare && !/[@<:]/.test(text) ? 0 : 1)).map(({ line, text, decl }) => ({
    entityId: `item:${line.index}`, text, label: decl.label, matchText: decl.label, lineIndex: line.index,
  }))
  return { typeId: 'usecase', headerLine, items, lastContentLine: lines.length - 1, addTemplate: '' }
}

export function usecaseOp(ctx: LiOpContext, op: LineItemOp): { edits: TextEdit[]; created?: string[] } | null {
  const itemFor = (id: string) => ctx.graph.items.find(row => row.entityId === id)
  const newline = ctx.code.includes('\r\n') ? '\r\n' : '\n'
  const fresh = (base: string) => {
    const used = new Set(ctx.code.match(/[A-Za-z0-9_]+/g) ?? [])
    let id = base
    for (let n = 2; used.has(id); n++) id = `${base}${n}`
    return id
  }
  const freshLabel = (base: string) => {
    const source = ctx.code.replace(/\s+/g, ' ')
    let label = base
    for (let n = 2; source.includes(label); n++) label = `${base} ${n}`
    return label
  }
  if (op.type === 'li.setLabel') {
    const item = ctx.graph.items.find(row => row.entityId === op.itemId)
    const decl = item && declaration(item.text)
    const label = op.label.trim()
    if (!item || !decl || !label || /["\r\n#`<>&]/.test(label)) return null
    if (decl.label === label) return { edits: [] }
    const line = ctx.lines[item.lineIndex]
    const text = decl.bare ? `("${label}")` : decl.quoted || /[()[\]{}']|--|:::|@\{|%%/.test(label) ? `"${label}"` : label
    const start = line.start + line.indent.length
    return { edits: [{ start: start + decl.start, end: start + decl.end, text }] }
  }
  if (op.type === 'li.connect') {
    const source = itemFor(op.source)
    const target = itemFor(op.target)
    const from = source && declaration(source.text)
    const to = target && declaration(target.text)
    if (!from || !to || from.kind === 'boundary' || to.kind === 'boundary' || from.id === to.id) return null
    const prefix = ctx.code.endsWith('\n') ? '' : newline
    const suffix = ctx.code.endsWith('\n') ? newline : ''
    return { edits: [{ start: ctx.code.length, end: ctx.code.length, text: `${prefix}${from.id} --> ${to.id}${suffix}` }] }
  }
  if (op.type !== 'li.addItem' || op.text !== undefined || hasEncodedLabel(ctx.lines)) return null
  if (op.after) {
    const actor = itemFor(op.after)
    if (!actor || declaration(actor.text)?.kind !== 'actor') return null
    const line = ctx.lines[actor.lineIndex]
    const at = line.end - (line.text.endsWith('\r') ? 1 : 0)
    return { edits: [{ start: at, end: at, text: `${newline}${line.indent}actor ${fresh('NewActor')}("${freshLabel('New actor')}")` }], created: [`item:${line.index + 1}`] }
  }
  if (!op.childOf) return null
  const item = ctx.graph.items.find(row => row.entityId === op.childOf)
  const decl = item && declaration(item.text)
  if (!item || decl?.kind !== 'boundary') return null
  const following = ctx.lines.slice(item.lineIndex + 1)
  const end = following.find(line => line.kind === 'statement' && line.text.trim() === 'end')
  const supported = new Set(ctx.graph.items.map(row => row.lineIndex))
  if (!end || following.slice(0, end.index - item.lineIndex - 1).some(line => line.kind === 'statement' &&
    (!declaration(line.text.trim()) || declaration(line.text.trim())?.kind === 'boundary' || !supported.has(line.index)))) return null
  const id = fresh('NewUseCase')
  const children = following.slice(0, end.index - item.lineIndex - 1).filter(line => line.kind === 'statement')
  const indent = children[0]?.indent ?? ctx.lines[item.lineIndex].indent + '  '
  return { edits: [{ start: end.start, end: end.start, text: `${indent}${id}("${freshLabel('New use case')}")${newline}` }], created: [`item:${end.index}`] }
}
