import type { TextEdit } from './types'

export interface RailroadTerminal { id: string; value: string; start: number; end: number; quote: string; expressionStart: number; expressionEnd: number; insertAt: number; count: number; needsWrapper: boolean }
export interface RailroadGraph { dialect: 'ir' | 'ebnf' | 'abnf' | 'peg'; terminals: RailroadTerminal[] }
const ENTITY = /#\w+;/

export function parseRailroad(code: string, headerEnd: number, header: string): RailroadGraph | null {
  const match = /^railroad(?:-(ebnf|abnf|peg))?(?:-beta)?\s*(?:%%.*)?$/.exec(header.trim())
  if (!match) return null
  const dialect = (match[1] ?? 'ir') as RailroadGraph['dialect']
  const terminals: RailroadTerminal[] = []
  const rules = new Set<string>()
  let closing: string | null = null
  let accBrace = false
  const linePattern = /[^\n]*(?:\n|$)/g
  for (const line of code.slice(headerEnd + 1).matchAll(linePattern)) {
    const text = line[0].replace(/\r?\n$/, '')
    const start = headerEnd + 1 + line.index!
    const trimmed = text.trimStart()
    if (trimmed.startsWith('%%{') && !closing) {
      const end = trimmed.indexOf('}%%')
      if (end < 0) closing = '}%%'
      else if (trimmed.slice(end + 3).trim()) return null
      continue
    }
    if (trimmed.startsWith('%%')) continue
    if (closing) {
      const end = text.indexOf(closing)
      if (end >= 0) {
        if (!/^(?:\s*%%.*)?\s*$/.test(text.slice(end + closing.length))) return null
        closing = null
      }
      continue
    }
    if (!text.trim()) continue
    if (accBrace && !trimmed.startsWith('{')) return null
    const opener = accBrace && trimmed.startsWith('{') ? '{' : /^accDescr\s*\{/.exec(trimmed)?.[0] ?? ((dialect === 'ebnf' || dialect === 'ir') && trimmed.startsWith('/*') ? '/*' : dialect === 'ebnf' && trimmed.startsWith('(*') ? '(*' : null)
    if (trimmed === 'accDescr') { accBrace = true; continue }
    if (opener) {
      const endMarker = opener === '{' || opener.startsWith('accDescr') ? '}' : opener === '/*' ? '*/' : '*)'
      accBrace = false
      const end = trimmed.indexOf(endMarker, opener.length)
      if (end < 0) closing = endMarker
      else if (!/^(?:\s*%%.*)?\s*$/.test(trimmed.slice(end + endMarker.length))) return null
      continue
    }
    if (dialect === 'peg' && trimmed.startsWith('#') || dialect === 'abnf' && trimmed.startsWith(';')) continue
    if (/^\s*acc(?:Title|Descr)\s*:/.test(text) || /^\s*title\s+/.test(text) && !/^\s*title\s*(?:=|<-|::=)/.test(text)) continue
    const end = text.trimEnd().length
    if (text[end - 1] !== ';') return null
    const prefix = /^\s*([A-Za-z_][\w-]*)\s*(::=|<-|=)/.exec(text)
    if (!prefix || rules.has(dialect === 'abnf' ? prefix[1].toLowerCase() : prefix[1]) || (dialect === 'peg' ? prefix[2] !== '<-' : prefix[2] === '<-')) return null
    rules.add(dialect === 'abnf' ? prefix[1].toLowerCase() : prefix[1])
    const body = text.slice(prefix[0].length, end - 1)
    const leading = body.length - body.trimStart().length
    const expression = body.trim()
    const offset = start + prefix[0].length + leading
    const atom = dialect === 'ir' ? /terminal\(\s*(["'])([^"'\\\r\n]+)\1\s*\)/g : /(["'])([^"'\\\r\n]+)\1/g
    const atoms = [...expression.matchAll(atom)]
    if (!atoms.length) return null
    const first = atoms[0]
    const last = atoms[atoms.length - 1]
    const before = expression.slice(0, first.index)
    const suffix = expression.slice(last.index! + last[0].length)
    const wrapped = dialect === 'ir' && /^choice\(\s*$/.test(before) && /^\s*\)$/.test(suffix)
    if (dialect === 'ir' ? !(wrapped || atoms.length === 1 && !before.trim() && !suffix.trim()) : !!before.trim() || !!suffix.trim()) return null
    const gap = dialect === 'ir' ? /^\s*,\s*$/ : dialect === 'ebnf' ? /^\s*\|\s*$/ : /^\s*\/\s*$/
    if (atoms.some((item, i) => i > 0 && !gap.test(expression.slice(atoms[i - 1].index! + atoms[i - 1][0].length, item.index)))) return null
    const insertAt = offset + last.index! + last[0].length
    for (const [index, atomMatch] of atoms.entries()) {
      if (ENTITY.test(atomMatch[2]) || /[\x00-\x1f\x7f-\x9f]/.test(atomMatch[2])) return null
      const content = atomMatch[0].indexOf(atomMatch[1]) + 1
      terminals.push({ id: `railroad:${prefix[1]}:${index}`, value: atomMatch[2], quote: atomMatch[1],
        start: offset + atomMatch.index! + content, end: offset + atomMatch.index! + content + atomMatch[2].length,
        expressionStart: offset, expressionEnd: offset + expression.length, insertAt, count: atoms.length, needsWrapper: dialect === 'ir' && !wrapped })
    }
  }
  return !closing && !accBrace && terminals.length ? { dialect, terminals } : null
}

export function editRailroad(code: string, graph: RailroadGraph, id: string, value: string, add: boolean): TextEdit[] | null {
  const item = graph.terminals.find(terminal => terminal.id === id)
  if (!item || graph.terminals.filter(terminal => terminal.value === item.value).length !== 1 || !value || /["'\\\x00-\x1f\x7f-\x9f]/.test(value) || ENTITY.test(value) || graph.terminals.some(terminal => terminal.id !== id && terminal.value === value)) return null
  if (!add) return [{ start: item.start, end: item.end, text: value }]
  if (graph.terminals.some(terminal => terminal.value === value)) return null
  if (item.needsWrapper) {
    const original = code.slice(item.expressionStart, item.expressionEnd)
    return [{ start: item.expressionStart, end: item.expressionEnd, text: `choice(${original}, terminal("${value}"))` }]
  }
  const addition = graph.dialect === 'ir' ? `, terminal("${value}")` : ` ${graph.dialect === 'ebnf' ? '|' : '/'} "${value}"`
  return [{ start: item.insertAt, end: item.insertAt, text: addition }]
}
