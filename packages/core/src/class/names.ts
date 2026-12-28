import type { LineInfo, Span } from '../types'
import type { ClassGraph } from './graph'
import { CLASS_NAME, className } from './parse'

export interface ClassNameSite {
  id: string
  lineIndex: number
  role: 'declares' | 'describes' | 'refers'
  span: Span
  inner: Span
  quoted: boolean
  generic: string
}

const TOKEN = new RegExp(CLASS_NAME, 'uy')
const REFERENCE = /^\s*(?:style|click|link|callback)\s+/
const RESERVED = 'class|namespace|note|style|click|link|callback|cssClass|classDef|href|call|o|classDiagram|accTitle|accDescr|_self|_blank|_parent|_top'
const NEEDS_BACKTICKS = new RegExp(`^(?:${RESERVED})$`)
const NEEDS_ALIAS = new RegExp(`^(?:${RESERVED}|direction|end)$`, 'i')

export function plainClassName(name: string) {
  return /^[A-Za-z_][\w.]*$/.test(name) && !name.split('.').some(part => NEEDS_ALIAS.test(part))
}

export function cssClassList(line: LineInfo) {
  const match = /^(\s*cssClass\s+")([^"]*)"/.exec(line.text)
  return match && { start: line.start + match[1].length, text: match[2] }
}

function siteAt(line: LineInfo, offset: number, id: string, role: ClassNameSite['role']): ClassNameSite {
  const quoted = line.text[offset] === '`'
  const start = line.start + offset
  const inner = start + (quoted ? 1 : 0)
  const idEnd = offset + (quoted ? 1 : 0) + id.length
  const close = quoted ? line.text.indexOf('`', idEnd) + 1 : idEnd
  const generic = /^~[^~\n]*~/.exec(line.text.slice(close))?.[0] ?? ''
  return {
    id, role, quoted, lineIndex: line.index,
    span: { start, end: line.start + close + generic.length },
    inner: { start: inner, end: inner + id.length },
    generic: generic || /~.*~/.exec(line.text.slice(idEnd, close))?.[0] || '',
  }
}

export function classNameAt(lines: LineInfo[], lineIndex: number, inner: Span) {
  const line = lines[lineIndex]
  const at = inner.start - line.start
  const id = line.text.slice(at, inner.end - line.start)
  return siteAt(line, line.text[at - 1] === '`' ? at - 1 : at, id, 'declares')
}

export function classNames(graph: ClassGraph, lines: LineInfo[]): ClassNameSite[] {
  const sites: ClassNameSite[] = []
  for (const stmt of graph.statements.values()) {
    const line = lines[stmt.lineIndex]
    const after = (head: RegExp) => head.exec(line.text)?.[0].length
    switch (stmt.kind) {
      case 'classDecl':
        sites.push(classNameAt(lines, line.index, stmt.idSpan))
        break
      case 'relation':
        sites.push(classNameAt(lines, line.index, stmt.sourceSpan), classNameAt(lines, line.index, stmt.targetSpan))
        break
      case 'member':
        if (stmt.classId !== null) sites.push(siteAt(line, line.indent.length, stmt.classId, 'declares'))
        break
      case 'annotation':
        if (stmt.parts.length === 2) sites.push(siteAt(line, after(/^\s*<<\s*\w+\s*>>\s*/) ?? 0, stmt.parts[1], 'describes'))
        break
      case 'note':
        if (stmt.parts.length) sites.push(siteAt(line, after(/^\s*note\s+for\s+/i) ?? 0, stmt.parts[0], 'refers'))
        break
      case 'passthrough': {
        const at = after(REFERENCE)
        if (at !== undefined) {
          TOKEN.lastIndex = at
          const token = TOKEN.exec(line.text)?.[0]
          if (token) sites.push(siteAt(line, at, className(token), 'refers'))
        }
        const list = cssClassList(line)
        if (!list) break
        let from = list.start - line.start
        for (const part of list.text.split(',')) {
          const id = className(part.trim())
          const start = line.start + from + part.length - part.trimStart().length
          const inner = { start, end: start + id.length }
          sites.push({ id, role: 'refers', quoted: false, lineIndex: line.index, span: inner, inner, generic: '' })
          from += part.length + 1
        }
      }
    }
  }
  return sites
}

export function writtenClass(sites: ClassNameSite[], id: string) {
  const quoted = NEEDS_BACKTICKS.test(id) || !new RegExp(`^${CLASS_NAME}$`, 'u').test(id) || sites.some((site) => site.id === id && site.quoted)
  return quoted ? '`' + id + '`' : id
}
