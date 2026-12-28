import type { LineInfo, Span } from '../types'

/** left-side cardinality glyphs → meaning */
export const ER_CARDS_LEFT = ['|o', '||', '}o', '}|'] as const
export const ER_CARDS_RIGHT = ['o|', '||', 'o{', '|{'] as const

export interface ErRelationStmt {
  kind: 'relation'
  lineIndex: number
  source: string
  sourceSpan: Span
  target: string
  targetSpan: Span
  leftCard: string
  leftCardSpan: Span
  rightCard: string
  rightCardSpan: Span
  /** '--' identifying, '..' non-identifying */
  line: '--' | '..'
  lineSpan: Span
  label: string
  labelSpan: Span
}

export interface ErEntityDeclStmt {
  kind: 'entityDecl'
  lineIndex: number
  id: string
  idSpan: Span
  alias: string | null
  opensBlock: boolean
  attribute: { text: string; textSpan: Span } | null
}

export interface ErAttributeStmt {
  kind: 'attribute'
  lineIndex: number
  text: string
  textSpan: Span
}

export interface ErSimpleStmt {
  kind: 'blockClose' | 'passthrough' | 'unknown'
  lineIndex: number
  parts: string[]
}

export type ErStmt = ErRelationStmt | ErEntityDeclStmt | ErAttributeStmt | ErSimpleStmt

const ID = '(?:"[^"\\n]+"|[\\p{L}\\p{N}_-]+(?:\\.[\\p{L}\\p{N}_][\\p{L}\\p{N}_-]*)*)'
const CLASS = String.raw`(?::::[\w-]+(?:\s*,\s*[\w-]+)*)?`
const CARD_WORDS = ['only one', 'zero or one', 'one or zero', 'one or more', 'one or many', 'zero or more', 'zero or many', 'many\\(0\\)', 'many\\(1\\)', 'many', '1\\+', '0\\+', '1', 'one']
const CARD = String.raw`(?:\|o|o\||\|\||\}o|o\{|\}\||\|\{|u|${CARD_WORDS.join('|')})`
const RELATION_RE = new RegExp(
  String.raw`^(${ID})${CLASS}\s*(${CARD})\s*(--|\.\.|\.-|-\.|optionally to|to)\s*(${CARD})\s*(${ID})${CLASS}\s*:\s*((?:\S.*)?)$`,
  'du',
)
const DECL_RE = new RegExp(String.raw`^(${ID})(\[[^\]]*\])?${CLASS}\s*(?:(\{)(?:([^{}]*)(\}))?\s*)?$`, 'u')

const SOURCE_RUN_RE = new RegExp(`^${ID}`, 'u')
const SINGLE_RUN_RE = new RegExp(String.raw`^${ID}\s*:\s*(?:\S.*)?$`, 'u')
const OP_LENGTH = 6

function matchRelation(trimmed: string): { match: RegExpExecArray; shift: number } | null {
  const run = SOURCE_RUN_RE.exec(trimmed)
  if (!run) return null
  const settled = SINGLE_RUN_RE.test(trimmed) || run[0].startsWith('"') ? 0 : Math.max(0, run[0].length - OP_LENGTH - 1)
  const rel = RELATION_RE.exec(trimmed.slice(settled))
  if (rel) rel[1] = trimmed.slice(0, settled) + rel[1]
  return rel && { match: rel, shift: settled }
}

function span(line: LineInfo, relStart: number, relEnd: number): Span {
  return { start: line.start + relStart, end: line.start + relEnd }
}

const unquote = (name: string) => (name.startsWith('"') ? name.slice(1, -1) : name)
const quoteWidth = (name: string) => (name.startsWith('"') ? 1 : 0)

export function parseErStatement(line: LineInfo, inBlock: boolean): ErStmt {
  const raw = line.text
  const t = raw.trim()
  const lineIndex = line.index
  const indent = raw.length - raw.trimStart().length

  if (t === '}') return { kind: 'blockClose', lineIndex, parts: [] }
  if (inBlock) {
    return { kind: 'attribute', lineIndex, text: t, textSpan: span(line, indent, raw.length) }
  }
  if (/^direction\s+(?:TB|TD|BT|RL|LR)\s*$|^(?:style|classDef|class|subgraph|end)\b|^acc(?:Title|Descr)\s*(?::|\{)/.test(t)) return { kind: 'passthrough', lineIndex, parts: [] }

  const rel = matchRelation(t)
  if (rel) {
    const { match, shift } = rel
    const [, source, leftCard, lineStyle, rightCard, target] = match
    const at = (group: number) => indent + shift + match.indices![group]![0]
    const srcStart = indent + quoteWidth(source)
    const leftStart = at(2)
    const lineStart = at(3)
    const rightStart = at(4)
    const tgtStart = at(5) + quoteWidth(target)
    const labelAt = raw.lastIndexOf(':', at(6))
    return {
      kind: 'relation',
      lineIndex,
      source: unquote(source),
      sourceSpan: span(line, srcStart, srcStart + unquote(source).length),
      target: unquote(target),
      targetSpan: span(line, tgtStart, tgtStart + unquote(target).length),
      leftCard,
      leftCardSpan: span(line, leftStart, leftStart + leftCard.length),
      rightCard,
      rightCardSpan: span(line, rightStart, rightStart + rightCard.length),
      line: lineStyle === '--' || lineStyle === 'to' ? '--' : '..',
      lineSpan: span(line, lineStart, lineStart + lineStyle.length),
      label: raw.slice(labelAt + 1).trim().replace(/^"(.*)"$/, '$1'),
      labelSpan: span(line, labelAt + 1, raw.length),
    }
  }

  const decl = DECL_RE.exec(t)
  if (decl) {
    const id = unquote(decl[1])
    const idStart = indent + quoteWidth(decl[1])
    const row = decl[4]?.trim() ?? ''
    const brace = t.indexOf('{', decl[1].length + (decl[2]?.length ?? 0))
    const start = indent + brace + t.slice(brace).indexOf(row)
    return {
      kind: 'entityDecl',
      lineIndex,
      id,
      idSpan: span(line, idStart, idStart + id.length),
      alias: decl[2] ? decl[2].slice(1, -1).replace(/^"(.*)"$/, '$1') : null,
      opensBlock: !!decl[3] && !decl[5],
      attribute: row ? { text: row, textSpan: span(line, start, start + row.length) } : null,
    }
  }

  return { kind: 'unknown', lineIndex, parts: [] }
}
