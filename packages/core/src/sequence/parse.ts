import type { LineInfo, Span } from '../types'
import { metadataFields } from '../metadata'

export type ParticipantType =
  | 'participant'
  | 'actor'
  | 'boundary'
  | 'control'
  | 'entity'
  | 'database'
  | 'collections'
  | 'queue'

export const PARTICIPANT_TYPES: ParticipantType[] = [
  'participant',
  'actor',
  'boundary',
  'control',
  'entity',
  'database',
  'collections',
  'queue',
]

/** The eight mermaid sequence message operators. */
export type MessageOp = '->' | '-->' | '->>' | '-->>' | '-x' | '--x' | '-)' | '--)'

export const MESSAGE_OPS: Array<{ op: MessageOp; label: string }> = [
  { op: '->', label: 'solid line' },
  { op: '->>', label: 'solid arrow' },
  { op: '-->', label: 'dotted line' },
  { op: '-->>', label: 'dotted arrow' },
  { op: '-x', label: 'solid cross' },
  { op: '--x', label: 'dotted cross' },
  { op: '-)', label: 'solid async' },
  { op: '--)', label: 'dotted async' },
]

export const MESSAGE_ARROWS = [
  '<<-->>', '<<->>', '-->>', '->>', '-->', '->', '--x', '-x', '--)', '-)',
  '--|\\', '--|/', '-|\\', '-|/', '/|--', '\\|--', '/|-', '\\|-',
  '--\\\\', '--//', '-\\\\', '-//', '\\\\--', '//--', '\\\\-', '//-',
] as const

export type MessageArrow = (typeof MESSAGE_ARROWS)[number]

export type NotePlacement = 'over' | 'left of' | 'right of'

export interface SeqParticipantStmt {
  kind: 'participant'
  lineIndex: number
  keyword: 'participant' | 'actor'
  keywordSpan: Span
  id: string
  idSpan: Span
  alias: string | null
  aliasSpan: Span | null
  /** raw `@{ ... }` blob, if present */
  attrsRaw: string | null
  attrsSpan: Span | null
  ptype: ParticipantType
  created: boolean
}

export interface SeqMessageStmt {
  kind: 'message'
  lineIndex: number
  source: string
  sourceSpan: Span
  op: MessageArrow
  opSpan: Span
  /** `+` / `-` activation shorthand after the operator */
  activation: string | null
  target: string
  targetSpan: Span
  text: string
  textSpan: Span
}

export interface SeqNoteStmt {
  kind: 'note'
  lineIndex: number
  placement: NotePlacement
  targets: string[]
  targetsSpan: Span
  text: string
  textSpan: Span
}

export interface SeqSimpleStmt {
  kind: 'autonumber' | 'blockOpen' | 'blockMid' | 'end' | 'activation' | 'other' | 'unknown'
  lineIndex: number
  /** for 'activation': [keyword, id]; for blocks: [keyword] */
  parts: string[]
}

export type SeqStmt = SeqParticipantStmt | SeqMessageStmt | SeqNoteStmt | SeqSimpleStmt

const ARROW_ALT = MESSAGE_ARROWS.map(arrow => arrow.replace(/[|\\/()]/g, c => '\\' + c)).join('|')
const MESSAGE_HEAD_RE = new RegExp(String.raw`^(.+?)(\(\)\s*)?(${ARROW_ALT})(\s*\(\))?(\s*[+-])?([^:+-][^:]*):`)
const ACTOR_RE = /[^/\\+()<>:\n,;-]+(?:(?!-x|--x|-\)|--\)|-\|\\|-\\|-\/|-\|\/|\/\|-|\\\|-|\/\/-|\\\\-|--\||--|\(\))-*[^+<>:\n,;-]+)*/iy
const PARTICIPANT_KEYWORD_RE = /^(?:create\s+)?(participant|actor)\s+/
const NOTE_HEAD_RE = /^[Nn]ote\s+(over|left of|right of)\s+([^:\s][^:]*):/
const BLOCK_OPEN_RE = /^(alt|opt|loop|par_over|par|critical|break|rect|box)\b/
const BLOCK_MID_RE = /^(else|and|option)\b/
const ACTIVATION_KEYWORD_RE = /^(activate|deactivate)\s+/
const OTHER_RE = /^(title|accTitle|accDescr|links?|properties|details|create|destroy)\b/
const LINE_TERMINATOR_RE = /[\r\u2028\u2029]/

function stripOptionalSemicolon(text: string): string {
  if (!text.endsWith(';')) return text
  return text.slice(0, -1).trimEnd() || text
}

function attrsThenAlias(declaration: string, attrsStart: number) {
  for (let close = declaration.indexOf('}', attrsStart); close !== -1; close = declaration.indexOf('}', close + 1)) {
    const rest = declaration.slice(close + 1)
    const attrsRaw = declaration.slice(attrsStart, close + 1)
    if (!rest.trim()) return { attrsRaw, alias: null }
    const separator = /^\s+as\s+/i.exec(rest)
    const alias = separator ? rest.slice(separator[0].length).trimEnd() : ''
    if (alias) return { attrsRaw, alias }
  }
  return null
}

function matchParticipant(
  trimmed: string,
): { keyword: 'participant' | 'actor'; id: string; alias: string | null; attrsRaw: string | null } | null {
  const head = PARTICIPANT_KEYWORD_RE.exec(trimmed)
  if (!head) return null
  const keyword = head[1] as 'participant' | 'actor'
  const declaration = stripOptionalSemicolon(trimmed.slice(head[0].length))
  const named = /\sas\s/i.exec(declaration)
  const separator = named && !/\S\s+\S/.test(declaration.slice(0, named.index)) ? named : null
  const attrsStart = declaration.indexOf('@{', 1)
  const attrs = attrsStart !== -1 && (!separator || attrsStart <= separator.index)
    ? attrsThenAlias(declaration, attrsStart) : null
  const id = attrs ? declaration.slice(0, attrsStart).trimEnd()
    : separator ? declaration.slice(0, separator.index).trimEnd() : declaration
  const alias = attrs ? attrs.alias : separator ? declaration.slice(separator.index + separator[0].length).trim() || null : null
  const attrsRaw = attrs?.attrsRaw ?? null
  if (!id || [id, alias ?? '', attrsRaw ?? ''].some(part => LINE_TERMINATOR_RE.test(part))) return null
  return { keyword, id, alias, attrsRaw }
}

function matchActivation(trimmed: string): { keyword: string; id: string } | null {
  const head = ACTIVATION_KEYWORD_RE.exec(trimmed)
  if (!head) return null
  const id = stripOptionalSemicolon(trimmed.slice(head[0].length))
  return LINE_TERMINATOR_RE.test(id) ? null : { keyword: head[1], id }
}

function matchMessage(trimmed: string): RegExpExecArray | null {
  const lastColon = trimmed.lastIndexOf(':')
  if (lastColon === -1) return null
  const head = MESSAGE_HEAD_RE.exec(trimmed.slice(0, lastColon + 1))
  if (!head || LINE_TERMINATOR_RE.test(trimmed.slice(head[0].length))) return null
  const colon = head[0].length - 1
  return actorEnd(trimmed, 0) === head[1].length && actorEnd(trimmed, colon - head[6].length) === colon ? head : null
}

function actorEnd(text: string, from: number): number {
  ACTOR_RE.lastIndex = from
  return ACTOR_RE.test(text) ? ACTOR_RE.lastIndex : from
}

function matchNote(trimmed: string): RegExpExecArray | null {
  const head = NOTE_HEAD_RE.exec(trimmed)
  return head && !LINE_TERMINATOR_RE.test(trimmed.slice(head[0].length)) ? head : null
}

function span(line: LineInfo, relStart: number, relEnd: number): Span {
  return { start: line.start + relStart, end: line.start + relEnd }
}

function textAfter(line: LineInfo, raw: string, start: number) {
  const flag = /^\s*(?:no)?wrap:/.exec(raw.slice(start))
  const at = flag ? start + flag[0].length : start
  return { text: raw.slice(at).trim(), textSpan: span(line, at, raw.length) }
}

export function parseSequenceStatement(line: LineInfo): SeqStmt {
  const raw = line.text
  const t = raw.trim()
  const lineIndex = line.index
  const indentLen = raw.length - raw.trimStart().length

  if (t === 'end') return { kind: 'end', lineIndex, parts: [] }
  if (/^autonumber\b/.test(t)) return { kind: 'autonumber', lineIndex, parts: [] }

  const block = BLOCK_OPEN_RE.exec(t)
  if (block) return { kind: 'blockOpen', lineIndex, parts: [block[1]] }
  const mid = BLOCK_MID_RE.exec(t)
  if (mid) return { kind: 'blockMid', lineIndex, parts: [mid[1]] }

  const act = matchActivation(t)
  if (act) return { kind: 'activation', lineIndex, parts: [act.keyword, act.id] }

  const part = matchParticipant(t)
  if (part) {
    const { keyword, id, attrsRaw } = part
    const fields = attrsRaw ? metadataFields(attrsRaw) : []
    const inline = fields.find((f) => f.key === 'alias')
    const type = fields.find((f) => f.key === 'type')
    let alias = part.alias
    const createWidth = /^create\s+/.exec(t)?.[0].length ?? 0
    const kwStart = indentLen + createWidth
    const idStart = raw.indexOf(id, kwStart + keyword.length)
    const attrsStart = attrsRaw ? raw.indexOf(attrsRaw, idStart + id.length) : -1
    if (alias && /#\w+$/.test(alias) && t.endsWith(alias + ';')) alias += ';'
    let aliasSpan = alias ? span(line, raw.lastIndexOf(alias), raw.lastIndexOf(alias) + alias.length) : null
    const flag = alias && aliasSpan ? /^(?:no)?wrap:\s*/.exec(alias) : null
    if (flag && alias && aliasSpan && alias.length > flag[0].length) {
      alias = alias.slice(flag[0].length)
      aliasSpan = { start: aliasSpan.start + flag[0].length, end: aliasSpan.end }
    }
    if (!alias && inline) {
      const base = attrsStart + 2
      aliasSpan = span(line, base + inline.start - inline.quote.length, base + inline.end + inline.quote.length)
      alias = inline.quote === '"' ? inline.value.replace(/\\(["\\])/g, '$1') : inline.value.replace(/''/g, "'")
    }
    return {
      kind: 'participant',
      lineIndex,
      keyword,
      keywordSpan: span(line, kwStart, kwStart + keyword.length),
      id,
      idSpan: span(line, idStart, idStart + id.length),
      alias,
      aliasSpan,
      attrsRaw,
      attrsSpan: attrsRaw ? span(line, attrsStart, attrsStart + attrsRaw.length) : null,
      ptype: PARTICIPANT_TYPES.find((p) => p === type?.value) ?? keyword,
      created: createWidth > 0,
    }
  }

  const note = matchNote(t)
  if (note) {
    const placement = note[1] as NotePlacement
    const targetsRaw = note[2]
    const targetsStart = indentLen + t.indexOf(targetsRaw, 5)
    const colon = raw.indexOf(':', targetsStart + targetsRaw.length - 1)
    const textStart = colon + 1
    return {
      kind: 'note',
      lineIndex,
      placement,
      targets: targetsRaw.split(',').map((s) => s.trim()).filter(Boolean),
      targetsSpan: span(line, targetsStart, targetsStart + targetsRaw.trimEnd().length),
      ...textAfter(line, raw, textStart),
    }
  }

  const msg = matchMessage(t)
  if (msg) {
    const [, srcRaw, before = '', op, after = '', activation, tgtRaw] = msg
    const source = srcRaw.trim()
    const target = tgtRaw.trim()
    if (source && target) {
      const srcStart = indentLen + srcRaw.indexOf(source)
      const opStart = indentLen + srcRaw.length + before.length
      const tgtRel = opStart + op.length + after.length + (activation?.length ?? 0)
      const tgtStart = tgtRel + tgtRaw.indexOf(target)
      const colon = raw.indexOf(':', tgtStart + target.length)
      return {
        kind: 'message',
        lineIndex,
        source,
        sourceSpan: span(line, srcStart, srcStart + source.length),
        op: op as MessageArrow,
        opSpan: span(line, opStart, opStart + op.length),
        activation: activation?.trim() ?? null,
        target,
        targetSpan: span(line, tgtStart, tgtStart + target.length),
        ...textAfter(line, raw, colon + 1),
      }
    }
  }

  if (OTHER_RE.test(t)) return { kind: 'other', lineIndex, parts: [] }
  return { kind: 'unknown', lineIndex, parts: [] }
}
