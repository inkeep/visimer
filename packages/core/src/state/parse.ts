import type { LineInfo, Span } from '../types'

export interface StTransitionStmt {
  kind: 'transition'
  lineIndex: number
  /** `[*]` allowed on either side */
  source: string
  sourceSpan: Span
  target: string
  targetSpan: Span
  label: string | null
  /** span of the label text after `:` */
  labelSpan: Span | null
}

export interface StDeclStmt {
  kind: 'decl'
  lineIndex: number
  id: string
  idSpan: Span
  /** display description, if declared */
  label: string | null
  labelSpan: Span | null
  /** `state "x" as id` | `state id` | `id: x` */
  form: 'quoted' | 'state' | 'desc' | 'bare'
  opensBlock: boolean
  stereotype: string | null
  detail?: { text: string; span: Span }
}

export interface StSimpleStmt {
  kind:
    | 'blockClose'
    | 'direction'
    | 'divider'
    | 'note'
    | 'noteBlockOpen'
    | 'noteBlockEnd'
    | 'classDef'
    | 'classAssign'
    | 'style'
    | 'click'
    | 'unknown'
  lineIndex: number
  parts: string[]
}

export type StStmt = StTransitionStmt | StDeclStmt | StSimpleStmt

const NAME = String.raw`[\p{L}\p{M}\p{N}_.-]+`
const ID = String.raw`(?:\[\*\]|${NAME})`
export const CLASS = String.raw`(?:\s*:::\s*([\w,-]*[\w,]))?`
const TRANSITION_RE = new RegExp(String.raw`^(${ID})${CLASS}\s*-->\s*(${ID})${CLASS}\s*(?::(.*)|%%.*)?$`, 'u')
const QUOTED_DECL_RE = new RegExp(String.raw`^state\s+"([^"]*)"\s+as\s+(${NAME})\s*(?:(\{)\s*|:\s*(\S.*))?$`, 'u')
const STATE_DECL_RE = new RegExp(String.raw`^state\s+(${NAME})\s*(?:(<<\w+>>|\[\[\w+\]\])\s*)?(?:(\{)\s*)?$`, 'u')
const IGNORED_TEXT_RE = new RegExp(String.raw`^state\s+(${NAME})${CLASS}\s*:(?!::)[^{<[]*$`, 'u')
const CLICK_RE = /^click\s+(\S+)\s+(?:href\s+)?"/
const BARE_DECL_RE = new RegExp(String.raw`^(${NAME})${CLASS}$`, 'u')
const DESC_DECL_RE = new RegExp(String.raw`^(${NAME})${CLASS}\s*:(?!::)\s*((?:\S.*)?)$`, 'u')
const NOTE_LINE_RE = new RegExp(String.raw`^note\s+(left|right)\s+of\s+(${NAME})\s*:`, 'iu')
const NOTE_BLOCK_RE = new RegExp(String.raw`^note\s+(left|right)\s+of\s+(${NAME})\s*$`, 'iu')
const LIST = String.raw`[\p{L}\p{M}\p{N}_.,-]+`
const CLASS_ASSIGN_RE = new RegExp(String.raw`^class\s+(${LIST}(?:\s+${LIST})*)\s+([\w-]+)$`, 'u')
const STYLE_RE = new RegExp(String.raw`^style\s+(${LIST})`, 'u')

function span(line: LineInfo, relStart: number, relEnd: number): Span {
  return { start: line.start + relStart, end: line.start + relEnd }
}

export function parseStateStatement(line: LineInfo): StStmt {
  const raw = line.text
  const t = raw.trim()
  const lineIndex = line.index
  const indent = raw.length - raw.trimStart().length

  if (t === '}') return { kind: 'blockClose', lineIndex, parts: [] }
  if (t === '--') return { kind: 'divider', lineIndex, parts: [] }
  const dir = /^direction\s+(TB|TD|BT|RL|LR)\s*$/.exec(t)
  if (dir) return { kind: 'direction', lineIndex, parts: [dir[1]] }
  if (/^end\s+note$/i.test(t)) return { kind: 'noteBlockEnd', lineIndex, parts: [] }
  const note = NOTE_LINE_RE.exec(t)
  if (note) return { kind: 'note', lineIndex, parts: [note[2], note[1].toLowerCase()] }
  const block = NOTE_BLOCK_RE.exec(t)
  if (block) return { kind: 'noteBlockOpen', lineIndex, parts: [block[2], block[1].toLowerCase()] }
  if (/^classDef\b/.test(t)) return { kind: 'classDef', lineIndex, parts: [] }
  if (/^style\b/.test(t)) return { kind: 'style', lineIndex, parts: STYLE_RE.exec(t)?.[1].split(',') ?? [] }
  const click = CLICK_RE.exec(t)
  if (click) return { kind: 'click', lineIndex, parts: [click[1]] }
  const ignored = IGNORED_TEXT_RE.exec(t)
  if (ignored) return { kind: 'unknown', lineIndex, parts: [ignored[1]] }
  const cls = CLASS_ASSIGN_RE.exec(t)
  if (cls) return { kind: 'classAssign', lineIndex, parts: cls[1].split(',').map((s) => s.trim()) }

  const trans = TRANSITION_RE.exec(t)
  if (trans) {
    const [, source, , target, , labelRaw] = trans
    const srcStart = indent + t.indexOf(source)
    const arrowStart = raw.indexOf('-->', srcStart + source.length)
    const tgtStart = raw.indexOf(target, arrowStart + 3)
    let label: string | null = null
    let labelSpan: Span | null = null
    if (labelRaw !== undefined) {
      const colon = indent + t.length - labelRaw.length - 1
      label = raw.slice(colon + 1).trim()
      labelSpan = span(line, colon + 1, raw.length)
    }
    return {
      kind: 'transition',
      lineIndex,
      source,
      sourceSpan: span(line, srcStart, srcStart + source.length),
      target,
      targetSpan: span(line, tgtStart, tgtStart + target.length),
      label,
      labelSpan,
    }
  }

  const quoted = QUOTED_DECL_RE.exec(t)
  if (quoted) {
    const label = quoted[1]
    const id = quoted[2]
    const labelStart = raw.indexOf('"') + 1
    const idStart = raw.indexOf(id, labelStart + label.length + 1)
    const colon = quoted[4] === undefined ? -1 : raw.indexOf(':', idStart + id.length)
    return {
      kind: 'decl',
      lineIndex,
      id,
      idSpan: span(line, idStart, idStart + id.length),
      label,
      labelSpan: span(line, labelStart, labelStart + label.length),
      form: 'quoted',
      opensBlock: !!quoted[3],
      stereotype: null,
      ...(colon >= 0 ? { detail: { text: quoted[4].trim(), span: span(line, colon + 1, raw.length) } } : {}),
    }
  }

  const stateDecl = STATE_DECL_RE.exec(t)
  if (stateDecl) {
    const id = stateDecl[1]
    const idStart = raw.indexOf(id, indent + 5)
    return {
      kind: 'decl',
      lineIndex,
      id,
      idSpan: span(line, idStart, idStart + id.length),
      label: null,
      labelSpan: null,
      form: 'state',
      opensBlock: !!stateDecl[3],
      stereotype: stateDecl[2] ?? null,
    }
  }

  if (/^acc(?:Title|Descr)\s*(?::|\{)/.test(t)) return { kind: 'unknown', lineIndex, parts: [] }

  const bare = BARE_DECL_RE.exec(t)
  if (bare) {
    const id = bare[1]
    return {
      kind: 'decl', lineIndex, id, idSpan: span(line, indent, indent + id.length),
      label: null, labelSpan: null, form: 'bare', opensBlock: false, stereotype: null,
    }
  }

  const desc = DESC_DECL_RE.exec(t)
  if (desc) {
    const id = desc[1]
    const idStart = indent
    const colon = raw.lastIndexOf(':', indent + t.length - desc[3].length - 1)
    return {
      kind: 'decl',
      lineIndex,
      id,
      idSpan: span(line, idStart, idStart + id.length),
      label: desc[3].trim(),
      labelSpan: span(line, colon + 1, raw.length),
      form: 'desc',
      opensBlock: false,
      stereotype: null,
    }
  }

  return { kind: 'unknown', lineIndex, parts: [] }
}
