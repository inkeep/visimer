import { isAlias, isMap, isNode, isScalar, isSeq, parseAllDocuments, parseDocument, type Node } from 'yaml'
import { jsonKeyPath } from './json'
import { diffText } from './text'
import type { TextEdit } from './types'

export interface YamlNode {
  path: string
  kind: 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null'
  start: number
  end: number
  source: string
  value?: string
  style?: string
  editable: boolean
  keys?: string[]
  count?: number
  insert?: { at: number; indent: string; newline: string; prefix: string }
}

export interface YamlDocument { nodes: YamlNode[] }

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function mermaidPlainKind(raw: string): 'string' | 'number' | 'boolean' | 'null' {
  if (/^(?:~|null|Null|NULL)$/.test(raw)) return 'null'
  if (/^(?:true|True|TRUE|false|False|FALSE)$/.test(raw)) return 'boolean'
  if (/^[-+]?(?:0|[1-9][0-9]*|0x[0-9a-fA-F]+|0o[0-7]+|0b[01]+|(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][-+]?[0-9]+)?|\.(?:inf|Inf|INF))$/.test(raw) || /^\.(?:nan|NaN|NAN)$/.test(raw)) return 'number'
  return 'string'
}

const FOLD = /^(?:[A-Za-z_$][\w$]*|\[\d+\]|\["(?:[^"\\]|\\.)*"\])(?:\.[A-Za-z_$][\w$]*|\[\d+\]|\["(?:[^"\\]|\\.)*"\])*\s*@\{[^}]*\}(?:\s*%%.*)?$/

function bodyOffset(source: string, from: number, header: string) {
  if (/%%\{\s*[A-Za-z][\w-]*\s*:/.test(header) && !header.includes('}%%')) {
    const close = source.indexOf('}%%', from)
    if (close < 0) return -1
    from = close + 3
  }
  let offset = from
  const lines = source.slice(from).split('\n')
  let lastClose = -1
  let yamlComment = false
  for (let i = 0; i < lines.length; i++) if (lines[i].includes('}%%')) lastClose = i
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    const text = line.trim()
    if (text.startsWith('#')) {
      yamlComment = true
      offset += line.length + 1
      continue
    }
    if (/^%%\{\s*[A-Za-z][\w-]*\s*:/.test(text) && index <= lastClose) {
      if (yamlComment) return -1
      while (!lines[index].includes('}%%')) offset += lines[index++].length + 1
      offset += lines[index].length + 1
      continue
    }
    if (/^accDescr\s*\{/.test(text)) {
      if (yamlComment) return -1
      while (!lines[index].includes('}')) {
        offset += lines[index++].length + 1
        if (index >= lines.length) return -1
      }
      offset += lines[index].length + 1
      continue
    }
    const keyword = /^(?:direction|classDef|class|style)\s+/.exec(text)
    const statement = !!keyword && text[keyword[0].length] !== ':' || /^acc(?:Title|Descr)\s*:/.test(text) || FOLD.test(text)
    if (statement && yamlComment) return -1
    if (!text || text.startsWith('%%') || statement) {
      offset += line.length + 1
      continue
    }
    break
  }
  return offset
}

export function parseYamlDiagram(source: string, from: number, header: string): YamlDocument | null {
  const base = bodyOffset(source, from, header)
  if (base < 0) return null
  const body = source.slice(base)
  const docs = parseAllDocuments(body, { uniqueKeys: true, prettyErrors: false })
  if (docs.length !== 1 || docs[0].errors.length || docs[0].warnings.length || !docs[0].contents) return null
  const nodes: YamlNode[] = []
  const visit = (node: Node, path: string): boolean => {
    if (isAlias(node) || node.anchor || node.tag || !node.range) return false
    const [start, valueEnd, end] = node.range
    const common = { path, start: base + start, end: base + valueEnd, source }
    if (isScalar(node)) {
      const value = node.value
      const kind = value === null ? 'null' : typeof value
      if (kind !== 'string' && kind !== 'number' && kind !== 'boolean' && kind !== 'null') return false
      const raw = body.slice(start, valueEnd)
      const style = node.type ?? 'PLAIN'
      const editable = kind !== 'null' && !raw.includes('\n') && !raw.includes('\r') &&
        ['PLAIN', 'QUOTE_SINGLE', 'QUOTE_DOUBLE'].includes(style) && (style !== 'PLAIN' || mermaidPlainKind(raw) === kind)
      nodes.push({ ...common, kind, value: kind === 'number' ? raw : String(value ?? ''), style, editable })
      return true
    }
    if (!isMap(node) && !isSeq(node)) return false
    const map = isMap(node)
    const item: YamlNode = { ...common, kind: map ? 'object' : 'array', editable: false, ...(map ? { keys: [] } : { count: node.items.length }) }
    nodes.push(item)
    if (map) {
      const keys = new Set<string>()
      for (const pair of node.items) {
        if (!isScalar(pair.key) || pair.key.anchor || pair.key.tag || typeof pair.key.value !== 'string' || UNSAFE_KEYS.has(pair.key.value) || !isNode(pair.value) ||
          (pair.key.type === 'PLAIN' && mermaidPlainKind(pair.key.source ?? '') !== 'string')) return false
        if (keys.has(pair.key.value)) return false
        keys.add(pair.key.value)
        item.keys!.push(pair.key.value)
        if (!visit(pair.value, jsonKeyPath(path, pair.key.value))) return false
      }
    } else {
      for (const [index, child] of node.items.entries()) {
        if (!isNode(child) || !visit(child, `${path}[${index}]`)) return false
      }
    }
    if (!node.flow && node.items.length) {
      const lineStart = body.lastIndexOf('\n', start - 1) + 1
      const indent = body.slice(lineStart, start)
      const trailing = body.slice(valueEnd, end)
      const blockIndent = /^ *$/.test(indent) ? indent : map && /^ *- +$/.test(indent) ? ' '.repeat(indent.length) : null
      if (blockIndent !== null && !trailing.trim()) {
        const at = base + end
        const previous = source.lastIndexOf('\n', at - 1)
        const newline = previous > 0 && source[previous - 1] === '\r' ? '\r\n' : '\n'
        item.insert = { at, indent: blockIndent, newline, prefix: at > 0 && source[at - 1] !== '\n' ? newline : '' }
      }
    }
    return true
  }
  return visit(docs[0].contents, '$') ? { nodes } : null
}

export function editYamlScalar(source: string, node: YamlNode, value: string): TextEdit[] | null {
  if (source !== node.source || !node.editable || typeof value !== 'string') return null
  if (value === node.value) return []
  let text: string
  if (node.kind === 'number') {
    if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(value)) return null
    text = value
  } else if (node.kind === 'boolean') {
    if (!/^(?:true|false|True|False|TRUE|FALSE)$/.test(value)) return null
    text = value
  } else if (node.kind === 'string') {
    if (node.style === 'QUOTE_DOUBLE') {
      const raw = source.slice(node.start, node.end)
      const boundaries = [1]
      let decoded = ''
      for (let index = 1; index < raw.length - 1;) {
        if (raw[index] !== '\\') {
          decoded += raw[index++]
          boundaries.push(index)
          continue
        }
        const start = index
        index += raw[index + 1] === 'x' ? 4 : raw[index + 1] === 'u' ? 6 : raw[index + 1] === 'U' ? 10 : 2
        const part = parseDocument(`"${raw.slice(start, index)}"`, { prettyErrors: false })
        if (part.errors.length || !isScalar(part.contents) || typeof part.contents.value !== 'string') return null
        decoded += part.contents.value
        for (let n = 0; n < part.contents.value.length; n++) boundaries.push(index)
      }
      if (decoded !== node.value) return null
      const change = diffText(decoded, value)!
      const splitPair = (i: number) => i > 0 && i < decoded.length && /[\uD800-\uDBFF]/.test(decoded[i - 1]) && /[\uDC00-\uDFFF]/.test(decoded[i])
      const start = splitPair(change.start) ? change.start - 1 : change.start
      const end = splitPair(change.end) ? change.end + 1 : change.end
      const replacement = decoded.slice(start, change.start) + change.text + decoded.slice(change.end, end)
      return [{ start: node.start + boundaries[start], end: node.start + boundaries[end], text: JSON.stringify(replacement).slice(1, -1) }]
    }
    if (/[\x00-\x08\x0a-\x1f\x7f-\x9f]/.test(value)) return null
    if (node.style === 'QUOTE_SINGLE') text = `'${value.replaceAll("'", "''")}'`
    else {
      const parsed = parseDocument(value, { prettyErrors: false })
      if (parsed.errors.length || parsed.warnings.length || !isScalar(parsed.contents) || parsed.contents.type !== 'PLAIN' || parsed.contents.value !== value || parsed.contents.range?.[1] !== value.length) return null
      const rest = source.slice(node.end).split(/\r?\n/, 1)[0]
      if (/^\s+#/.test(rest)) {
        let quote = ''
        for (let i = 0; i < value.length; i++) {
          const char = value[i]
          if (quote === '"' && char === '\\') i++
          else if (quote === char) quote = ''
          else if (!quote && (char === '"' || char === "'")) quote = char
        }
        if (quote) return null
      }
      text = value
    }
  } else return null
  return [{ start: node.start, end: node.end, text }]
}

export function addYamlPart(source: string, node: YamlNode, key: string | null, value: string): TextEdit[] | null {
  if (source !== node.source || !node.insert || typeof value !== 'string') return null
  if (key !== null && (node.kind !== 'object' || !key || UNSAFE_KEYS.has(key) || node.keys?.includes(key))) return null
  if (key === null && node.kind !== 'array') return null
  const { at, indent, newline, prefix } = node.insert
  const name = key && /^[A-Za-z_][A-Za-z0-9_-]*$/.test(key) && mermaidPlainKind(key) === 'string' ? key : JSON.stringify(key)
  const part = key === null ? `- ${JSON.stringify(value)}` : `${name}: ${JSON.stringify(value)}`
  return [{ start: at, end: at, text: `${prefix}${indent}${part}${newline}` }]
}
