import { labelDisplayText } from '../flowchart/label'
import type { LineInfo, Span } from '../types'

/** mermaid class relation operators, longest-first for unambiguous matching */
export const RELATION_OPS = [
  '<|--',
  '--|>',
  '<|..',
  '..|>',
  '*--',
  '--*',
  'o--',
  '--o',
  '<--',
  '-->',
  '<..',
  '..>',
  '--',
  '..',
] as const

export type RelationOp = (typeof RELATION_OPS)[number]
export type RelationArrow = `${'' | '<|' | '*' | 'o' | '<' | '()'}${'--' | '..'}${'' | '|>' | '*' | 'o' | '>' | '()'}`

export interface ClRelationStmt {
  kind: 'relation'
  lineIndex: number
  source: string
  sourceSpan: Span
  target: string
  targetSpan: Span
  op: RelationArrow
  opSpan: Span
  label: string | null
  labelSpan: Span | null
  /** `"1"`-style cardinality strings; spans cover the inner text */
  sourceCard: string | null
  sourceCardSpan: Span | null
  targetCard: string | null
  targetCardSpan: Span | null
}

export interface ClClassDeclStmt {
  kind: 'classDecl'
  lineIndex: number
  id: string
  idSpan: Span
  /** `class A["Label"]` display label */
  label: string | null
  labelSpan: Span | null
  opensBlock: boolean
  body: Span | null
}

export interface ClMemberStmt {
  kind: 'member'
  lineIndex: number
  /** `A : +int age` one-liner form; null when inside a class block */
  classId: string | null
  text: string
  textSpan: Span
}

export interface ClSimpleStmt {
  kind: 'blockClose' | 'annotation' | 'note' | 'direction' | 'passthrough' | 'unknown'
  lineIndex: number
  parts: string[]
}

export type ClStmt = ClRelationStmt | ClClassDeclStmt | ClMemberStmt | ClSimpleStmt

const CIRCLE = String.raw`(?<!\w)o(?!\w)`
const PLAIN = String.raw`(?:(?!${CIRCLE})[\p{L}\p{N}_.]|-(?![-.]))+`
export const CLASS_NAME = '(?:`[^`\\n]+`|' + PLAIN + ')(?:~[^~\\n]*~)?'
const ID = CLASS_NAME
const OP_ALT = String.raw`(?:<\||\*|${CIRCLE}|<|\(\))?(?:--|\.\.)(?:\|>|\*|${CIRCLE}|>|\(\))?`
const RELATION_RE = new RegExp(
  String.raw`(${ID})\s*(?:"([^"]*)"\s*)?(${OP_ALT})\s*(?:"([^"]*)"\s*)?(${ID})\s*(?::\s*((?:\S.*)?))?$`,
  'uy',
)
const CLASS_DECL_RE = new RegExp(String.raw`^class\s+(${ID})(?:\["([^"]*)"\])?(?::::[\w-]+)?(?:\s*<<[^<>]+>>)?\s*(?:(\{)(?:([^{}]*)(\}))?\s*)?$`, 'u')
const MEMBER_ONELINE_RE = new RegExp(String.raw`^(${ID})\s*:\s*(\S.*)$`, 'u')
const ANNOTATION_RE = new RegExp(String.raw`^<<\s*(\w+)\s*>>\s*(${ID})$`, 'u')
const NOTE_FOR_RE = new RegExp(String.raw`^note\s+for\s+(${ID})\s+(?:"([^"]*)")?`, 'iu')

const PLAIN_RUN_RE = new RegExp('^' + PLAIN, 'u')
const SINGLE_RUN_RE = new RegExp(String.raw`^${ID}\s*(?::.*)?$`, 'u')
const MAX_OP_LENGTH = 6

function matchRelation(trimmed: string): RegExpExecArray | null {
  const run = PLAIN_RUN_RE.exec(trimmed)
  const settled = !run || SINGLE_RUN_RE.test(trimmed) ? 0 : Math.max(0, run[0].length - MAX_OP_LENGTH)
  RELATION_RE.lastIndex = settled
  const rel = RELATION_RE.exec(trimmed)
  if (rel) rel[1] = trimmed.slice(0, settled) + rel[1]
  return rel
}

function span(line: LineInfo, relStart: number, relEnd: number): Span {
  return { start: line.start + relStart, end: line.start + relEnd }
}

export function className(token: string) {
  const name = token.startsWith('`') ? token.slice(1, token.indexOf('`', 1)) : token
  const generic = name.indexOf('~')
  return generic > 0 ? name.slice(0, generic) : name
}

const nameStart = (token: string) => (token.startsWith('`') ? 1 : 0)

export const closesBlock = (text: string) => text.trimEnd().endsWith('}')

export function parseClassStatement(line: LineInfo, inBlockOf: string | null): ClStmt {
  const raw = line.text
  const t = raw.trim()
  const lineIndex = line.index
  const indent = raw.length - raw.trimStart().length

  if (inBlockOf !== null) {
    if (t === '}') return { kind: 'blockClose', lineIndex, parts: [] }
    // any other line inside a class block is a member (annotations included)
    const text = closesBlock(raw) ? t.slice(0, -1).trimEnd() : t
    if (/^<<[^<>]+>>$/.test(text)) return { kind: 'annotation', lineIndex, parts: [text] }
    return { kind: 'member', lineIndex, classId: null, text, textSpan: span(line, indent, closesBlock(raw) ? indent + text.length : raw.length) }
  }

  if (t === '}') return { kind: 'blockClose', lineIndex, parts: [] }
  if (/^direction\s+(TB|TD|BT|RL|LR)\s*$/.test(t)) return { kind: 'direction', lineIndex, parts: [t.split(/\s+/)[1]] }
  if (/^note\b/i.test(t)) {
    const owner = NOTE_FOR_RE.exec(t)
    return { kind: 'note', lineIndex, parts: owner ? [className(owner[1]), labelDisplayText(owner[2] ?? '')] : [] }
  }
  if (/^(classDef|style|cssClass|click|callback|link|namespace)\b|^acc(?:Title|Descr)\s*(?::|\{)/.test(t)) {
    return { kind: 'passthrough', lineIndex, parts: [] }
  }
  const anno = ANNOTATION_RE.exec(t)
  if (anno) return { kind: 'annotation', lineIndex, parts: [anno[1], className(anno[2])] }

  const decl = CLASS_DECL_RE.exec(t)
  if (decl) {
    const id = className(decl[1])
    const idStart = raw.indexOf(decl[1], indent + 5) + nameStart(decl[1])
    const bodyEnd = raw.lastIndexOf('}')
    let label: string | null = null
    let labelSpan: Span | null = null
    if (decl[2] !== undefined) {
      const lStart = raw.indexOf('"', idStart - nameStart(decl[1]) + decl[1].length) + 1
      label = decl[2]
      labelSpan = span(line, lStart, lStart + decl[2].length)
    }
    return {
      kind: 'classDecl',
      lineIndex,
      id,
      idSpan: span(line, idStart, idStart + id.length),
      label,
      labelSpan,
      opensBlock: !!decl[3] && !decl[5],
      body: decl[5] ? span(line, bodyEnd - decl[4].length, bodyEnd) : null,
    }
  }

  const rel = matchRelation(t)
  if (rel) {
    const [, sourceToken, srcCard, opRaw, tgtCard, targetToken, labelRaw] = rel
    const source = className(sourceToken)
    const target = className(targetToken)
    const srcStart = indent + t.indexOf(sourceToken) + nameStart(sourceToken)
    let sourceCardSpan: Span | null = null
    let searchFrom = srcStart - nameStart(sourceToken) + sourceToken.length
    if (srcCard !== undefined) {
      const q = raw.indexOf(`"${srcCard}"`, searchFrom)
      sourceCardSpan = span(line, q + 1, q + 1 + srcCard.length)
      searchFrom = q + srcCard.length + 2
    }
    const opStart = raw.indexOf(opRaw, searchFrom)
    let targetCardSpan: Span | null = null
    searchFrom = opStart + opRaw.length
    if (tgtCard !== undefined) {
      const q = raw.indexOf(`"${tgtCard}"`, searchFrom)
      targetCardSpan = span(line, q + 1, q + 1 + tgtCard.length)
      searchFrom = q + tgtCard.length + 2
    }
    const tgtStart = raw.indexOf(targetToken, searchFrom) + nameStart(targetToken)
    let label: string | null = null
    let labelSpan: Span | null = null
    if (labelRaw !== undefined) {
      const colon = raw.indexOf(':', tgtStart - nameStart(targetToken) + targetToken.length)
      label = raw.slice(colon + 1).trim()
      labelSpan = span(line, colon + 1, raw.length)
    }
    return {
      kind: 'relation',
      lineIndex,
      source,
      sourceSpan: span(line, srcStart, srcStart + source.length),
      target,
      targetSpan: span(line, tgtStart, tgtStart + target.length),
      op: opRaw as RelationArrow,
      opSpan: span(line, opStart, opStart + opRaw.length),
      label,
      labelSpan,
      sourceCard: srcCard === undefined ? null : labelDisplayText(srcCard),
      sourceCardSpan,
      targetCard: tgtCard === undefined ? null : labelDisplayText(tgtCard),
      targetCardSpan,
    }
  }

  const member = MEMBER_ONELINE_RE.exec(t)
  if (member) {
    const colon = raw.indexOf(':', indent + member[1].length)
    return {
      kind: 'member',
      lineIndex,
      classId: className(member[1]),
      text: member[2].trim(),
      textSpan: span(line, colon + 1, raw.length),
    }
  }

  return { kind: 'unknown', lineIndex, parts: [] }
}
