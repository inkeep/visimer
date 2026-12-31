import type { TextEdit } from './types'
import { diffText } from './text'

export interface JsonNode {
  path: string
  kind: 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null'
  start: number
  end: number
  source: string
  keys?: string[]
}

export interface JsonDocument {
  nodes: JsonNode[]
}

export function jsonKeyPath(path: string, key: string): string {
  const base = path === '$' ? '' : path
  if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) && !(base === '' && key === '$')) return base ? `${base}.${key}` : key
  return `${base}[${JSON.stringify(key)}]`
}

export function parseJsonDocument(source: string): JsonDocument | null {
  try {
    JSON.parse(source)
    let at = 0
    const nodes: JsonNode[] = []
    const whitespace = () => { while (/\s/.test(source[at] ?? '') && at < source.length) at++ }
    const string = () => {
      const start = at++
      while (at < source.length) {
        if (source[at] === '\\') at += 2
        else if (source[at++] === '"') return JSON.parse(source.slice(start, at)) as string
      }
      throw new Error('Unterminated string')
    }
    const value = (path: string): void => {
      whitespace()
      const start = at
      const char = source[at]
      if (char === '{' || char === '[') {
        const object = char === '{'
        const node: JsonNode = { path, kind: object ? 'object' : 'array', start, end: 0, source, ...(object ? { keys: [] } : {}) }
        nodes.push(node)
        at++
        whitespace()
        let index = 0
        while (source[at] !== (object ? '}' : ']')) {
          let part = String(index++)
          if (object) {
            part = string()
            if (node.keys!.includes(part)) throw new Error('Duplicate key')
            node.keys!.push(part)
            whitespace()
            at++
          }
          const child = object
            ? jsonKeyPath(path, part)
            : `${path}[${part}]`
          value(child)
          whitespace()
          if (source[at] !== ',') break
          at++
          whitespace()
        }
        at++
        node.end = at
        return
      }
      if (char === '"') string()
      else while (at < source.length && !/[\s,\]}]/.test(source[at])) at++
      const raw = source.slice(start, at)
      const parsed: unknown = JSON.parse(raw)
      const kind = parsed === null ? 'null' : typeof parsed
      if (kind !== 'string' && kind !== 'number' && kind !== 'boolean' && kind !== 'null') throw new Error('Not scalar')
      nodes.push({ path, kind, start, end: at, source })
    }
    value('$')
    return { nodes }
  } catch {
    return null
  }
}

function foldStatement(line: string): boolean {
  let quoted = false
  let escape = false
  let fold = -1
  for (let i = 0; i < line.length - 1; i++) {
    const char = line[i]
    if (quoted) {
      if (escape) escape = false
      else if (char === '\\') escape = true
      else if (char === '"') quoted = false
    } else if (char === '"') quoted = true
    else if (char === '%' && line[i + 1] === '%') return false
    else if (char === '@' && line[i + 1] === '{') { fold = i; break }
  }
  if (fold <= 0) return false
  const path = line.slice(0, fold).trim()
  if (!path || /^[{]/.test(path)) return false
  const close = line.indexOf('}', fold + 2)
  if (close < 0) return false
  const after = line.slice(close + 1).trim()
  return !after || after.startsWith('%%')
}

function statementLines(lines: string[]): number {
  let index = 0
  let lastDirectiveClose = -1
  for (let i = 0; i < lines.length; i++) if (lines[i].includes('}%%')) lastDirectiveClose = i
  for (; index < lines.length; index++) {
    const line = lines[index].trim()
    if (/^%%\{\s*[A-Za-z][\w-]*\s*:/.test(line) && index <= lastDirectiveClose) {
      while (!lines[index].includes('}%%')) {
        if (++index >= lines.length) return index
      }
      continue
    }
    if (/^accDescr\s*\{/.test(line)) {
      while (!lines[index].includes('}')) {
        if (++index >= lines.length) return index
      }
      continue
    }
    if (/^(?:|%%.*|(?:direction|classDef|class|style)\b.*|acc(?:Title|Descr)\s*:.*)$/.test(line) || foldStatement(line)) continue
    break
  }
  return index
}

export function parseJsonDiagram(source: string, bodyStart: number, header: string): JsonDocument | null {
  if (/%%\{\s*[A-Za-z][\w-]*\s*:/.test(header) && !header.includes('}%%')) {
    const close = source.indexOf('}%%', bodyStart)
    if (close < 0) return null
    bodyStart = close + 3
  }
  const rest = source.slice(bodyStart)
  const lines = rest.split('\n')
  let start = bodyStart
  const count = statementLines(lines)
  for (let index = 0; index < count; index++) {
    start += lines.shift()!.length + 1
  }
  start += /^[ \t]*/.exec(source.slice(start))![0].length
  const text = source.slice(start)
  let end = 0
  let depth = 0
  let quoted = false
  let escaped = false
  for (; end < text.length; end++) {
    const char = text[end]
    if (quoted) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') quoted = false
    } else if (char === '"') quoted = true
    else if (char === '{' || char === '[') depth++
    else if (char === '}' || char === ']') {
      if (--depth === 0) { end++; break }
    } else if (depth === 0 && /\s/.test(char)) break
  }
  const document = parseJsonDocument(text.slice(0, end))
  if (!document) return null
  const tail = text.slice(end).split('\n')
  if (statementLines(tail) !== tail.length) return null
  for (const node of document.nodes) {
    node.start += start
    node.end += start
    node.source = source
  }
  return document
}

export function editJsonScalar(source: string, node: JsonNode, value: string): TextEdit[] | null {
  if (typeof value !== 'string' || source !== node.source || node.kind === 'object' || node.kind === 'array' || node.kind === 'null') return null
  let text: string
  if (node.kind === 'string') text = JSON.stringify(value)
  else if (node.kind === 'boolean') {
    if (value !== 'true' && value !== 'false') return null
    text = value
  } else {
    if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(value)) return null
    text = value
  }
  const raw = source.slice(node.start, node.end)
  const before: unknown = JSON.parse(raw)
  if (node.kind === 'number' ? raw === text : Object.is(before, JSON.parse(text))) return []
  if (node.kind === 'string' && typeof before === 'string') {
    const change = diffText(before, value)!
    const boundaries = [1]
    for (let index = 1; index < raw.length - 1;) {
      if (raw[index] === '\\') index += raw[index + 1] === 'u' ? 6 : 2
      else index++
      boundaries.push(index)
    }
    const splitPair = (i: number) => i > 0 && i < before.length && /[\uD800-\uDBFF]/.test(before[i - 1]) && /[\uDC00-\uDFFF]/.test(before[i])
    const start = splitPair(change.start) ? change.start - 1 : change.start
    const end = splitPair(change.end) ? change.end + 1 : change.end
    const replacement = before.slice(start, change.start) + change.text + before.slice(change.end, end)
    return [{ start: node.start + boundaries[start], end: node.start + boundaries[end], text: JSON.stringify(replacement).slice(1, -1) }]
  }
  return [{ start: node.start, end: node.end, text }]
}

export function addJsonProperty(source: string, node: JsonNode, key: string, value: string): TextEdit[] | null {
  if (typeof key !== 'string' || typeof value !== 'string' || source !== node.source || node.kind !== 'object' || !key || node.keys!.includes(key)) return null
  const body = source.slice(node.start + 1, node.end - 1)
  const property = `${JSON.stringify(key)}: ${JSON.stringify(value)}`
  if (!body.trim()) return body.includes('\n') ? null : [{ start: node.start + 1, end: node.start + 1, text: property }]
  let last = body.length
  while (last > 0 && /\s/.test(body[last - 1])) last--
  if (!body.includes('\n')) return [{ start: node.start + 1 + last, end: node.start + 1 + last, text: `, ${property}` }]
  const indent = /\n([ \t]*)\S/.exec(body)?.[1]
  if (indent === undefined) return null
  const newline = body.includes('\r\n') ? '\r\n' : '\n'
  return [{ start: node.start + 1 + last, end: node.start + 1 + last, text: `,${newline}${indent}${property}` }]
}
