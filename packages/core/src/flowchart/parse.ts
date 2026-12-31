import { attributeLabel } from './attribute-label'
import type { LineInfo, Span } from '../types'
import { metadataFields } from '../metadata'

/** Node shapes expressible with bracket syntax. */
export type ShapeId =
  | 'rect'
  | 'round'
  | 'stadium'
  | 'subroutine'
  | 'cylinder'
  | 'circle'
  | 'doublecircle'
  | 'diamond'
  | 'hexagon'
  | 'lean_r'
  | 'lean_l'
  | 'trap_t'
  | 'trap_b'
  | 'odd'
  | 'ellipse'

interface ShapeDef {
  open: string
  close: string[]
}

/** Ordered longest-open-first so matching is unambiguous. */
const SHAPE_OPENS: ShapeDef[] = [
  { open: '(((', close: [')))'] },
  { open: '([', close: ['])'] },
  { open: '[[', close: [']]'] },
  { open: '[(', close: [')]'] },
  { open: '[/', close: ['/]', '\\]'] },
  { open: '[\\', close: ['\\]', '/]'] },
  { open: '((', close: ['))'] },
  { open: '{{', close: ['}}'] },
  { open: '{', close: ['}'] },
  { open: '(-', close: ['-)'] },
  { open: '(', close: [')'] },
  { open: '[', close: [']'] },
  { open: '>', close: [']'] },
]

const SHAPE_BY_DELIMS: Record<string, ShapeId> = {
  '(((|)))': 'doublecircle',
  '((|))': 'circle',
  '([|])': 'stadium',
  '[[|]]': 'subroutine',
  '[(|)]': 'cylinder',
  '[/|/]': 'lean_r',
  '[/|\\]': 'trap_b',
  '[\\|\\]': 'lean_l',
  '[\\|/]': 'trap_t',
  '{{|}}': 'hexagon',
  '{|}': 'diamond',
  '(|)': 'round',
  '[|]': 'rect',
  '>|]': 'odd',
  '(-|-)': 'ellipse',
}

export const SHAPE_DELIMS: Record<ShapeId, { open: string; close: string }> = {
  rect: { open: '[', close: ']' },
  round: { open: '(', close: ')' },
  stadium: { open: '([', close: '])' },
  subroutine: { open: '[[', close: ']]' },
  cylinder: { open: '[(', close: ')]' },
  circle: { open: '((', close: '))' },
  doublecircle: { open: '(((', close: ')))' },
  diamond: { open: '{', close: '}' },
  hexagon: { open: '{{', close: '}}' },
  lean_r: { open: '[/', close: '/]' },
  lean_l: { open: '[\\', close: '\\]' },
  trap_t: { open: '[\\', close: '/]' },
  trap_b: { open: '[/', close: '\\]' },
  odd: { open: '>', close: ']' },
  ellipse: { open: '(-', close: '-)' },
}

export const SHAPE_NAMES: Record<ShapeId, string> = {
  rect: 'rect', round: 'rounded', stadium: 'stadium', subroutine: 'fr-rect',
  cylinder: 'cyl', circle: 'circle', doublecircle: 'dbl-circ', diamond: 'diam',
  hexagon: 'hex', lean_r: 'lean-r', lean_l: 'lean-l', trap_t: 'trap-t', trap_b: 'trap-b', odd: 'odd', ellipse: 'ellipse',
}

const shapesByName = new Map<string, ShapeId>()
for (const shape of Object.keys(SHAPE_NAMES) as ShapeId[]) {
  shapesByName.set(SHAPE_NAMES[shape], shape)
  shapesByName.set(shape, shape)
}

export interface NodeRef {
  shapeAttrSpan?: Span
  id: string
  /** full ref span (id + shape + attrs + :::classes), absolute offsets */
  span: Span
  idSpan: Span
  shape: ShapeId | null
  /** raw label text (between delimiters, excluding quotes) */
  label: string | null
  /** span of the label text (inside quotes if quoted) */
  labelSpan: Span | null
  quoted: boolean
  /** raw @{...} attribute blob, if present */
  attrsRaw: string | null
  attrLabel?: { text: string | null; span: Span }
  classNames: string[]
}

export type EdgeLine = 'solid' | 'thick' | 'dotted' | 'invisible'
export type EdgeArrow = 'arrow' | 'open' | 'circle' | 'cross'

export interface EdgeSeg {
  id: string | null
  prefixSpan: Span | null
  /** span covering operator plus any label form, absolute offsets */
  span: Span
  raw: string
  line: EdgeLine
  arrowEnd: EdgeArrow
  arrowStart: EdgeArrow
  label: string | null
  labelSpan: Span | null
  labelQuoted: boolean
}

export interface ChainStmt {
  kind: 'chain'
  lineIndex: number
  /** groups of `&`-joined node refs; edges[i] connects groups[i] → groups[i+1] */
  groups: NodeRef[][]
  edges: EdgeSeg[]
}

export interface SubgraphOpenStmt {
  kind: 'subgraphOpen'
  lineIndex: number
  id: string
  title: string | null
  titleSpan: Span | null
}

export interface SimpleStmt {
  kind: 'end' | 'direction' | 'classDef' | 'classAssign' | 'style' | 'linkStyle' | 'click' | 'metadata' | 'unknown'
  lineIndex: number
  /** for 'classAssign': node id list; for 'style'/'click': [targetId]; for 'direction': [dir] */
  ids: string[]
  /** span of the id-list portion (classAssign) or full trimmed statement */
  idsSpan: Span | null
}

export type FlowStmt = (ChainStmt | SubgraphOpenStmt | SimpleStmt) & { endLine?: number }

const CONTINUED_CHAIN = /^\s*(?:<?(?:-{2,}|={2,}|-\.+-)|~{3,})/
const ENDS_IN_LINK = /(?:-{2,}[>xo]?|={2,}[>xo]?|-\.+-[>xo]?|~{3,})\s*$/
const OPENS_PIPE = /(?:(?<!-)-{2,}[>xo]?|(?<!=)={2,}[>xo]?|(?<!\.)\.+-[>xo]?|(?<!~)~{3,})$/
const MAY_STAY_OPEN = /(?<!-)--(?![->xo])|(?<!=)==(?![=>xo])|-\.(?!\.*-)|[[({][^[\](){}]*$|[\p{L}\p{N}_]>[^\]>]*$/u
export const ACCESSIBLE_TEXT = /^\s*acc(?:Title|Descr)\s*:/
const KEYWORD_STATEMENT = /^\s*(?:style|classDef|class|linkStyle|click|subgraph|end|direction)\b/

const between = (line: LineInfo) => line.kind === 'blank' || line.kind === 'comment' || line.kind === 'directive'

function nextStatement(lines: LineInfo[], after: number): number {
  let next = after + 1
  while (next < lines.length && between(lines[next])) next++
  return next < lines.length && lines[next].kind === 'statement' ? next : -1
}

export interface Unclosed {
  brace: number
  quote: Set<number>
  attributeQuote: Set<number>
  ahead: Map<RegExp, number>
}

export const nothingUnclosed = (): Unclosed => ({ brace: Infinity, quote: new Set(), attributeQuote: new Set(), ahead: new Map() })

class QuoteReader {
  quoted = false
  private attributes = false
  private failed = false
  private read: number

  constructor(private readonly lines: LineInfo[], first: number, private readonly unclosed: Unclosed) {
    this.read = first - 1
  }

  private next() {
    for (const [token] of this.lines[++this.read].text.matchAll(/@\{|\}|\\.|"/g)) {
      if (token === '@{' || token === '}') this.attributes = this.quoted ? this.attributes : token === '@{'
      else if (token === '"' || (token === '\\"' && !(this.attributes && this.quoted))) this.quoted = !this.quoted
    }
  }

  closesAt(last: number): number {
    if (this.failed) return last
    while (this.read < last) this.next()
    const passed: Array<[Set<number>, number]> = []
    while (this.quoted) {
      const unclosed = this.attributes ? this.unclosed.attributeQuote : this.unclosed.quote
      passed.push([unclosed, this.read])
      if (this.read + 1 < this.lines.length && !unclosed.has(this.read)) {
        this.next()
        continue
      }
      this.failed = true
      for (const [set, index] of passed) set.add(index)
      return last
    }
    return this.read
  }
}

function pipeOpen(lines: LineInfo[], first: number, pipe: number): boolean {
  let text = lines[pipe].text.slice(0, lines[pipe].text.lastIndexOf('|')).trimEnd()
  for (let index = pipe - 1; !text && index >= first; index--) text = lines[index].text.trimEnd()
  return OPENS_PIPE.test(text)
}

export interface UnreadStatement {
  start: number
  end: number
  text: string
  statement: FlowStmt
}

const blank = (part: string) => '_'.repeat(part.length)
export const outside = (text: string) => text.replace(/"[^"]*"/g, blank).replace(/\[[^\[\]]*\]|\([^()]*\)|\{[^{}]*\}|\|[^|]*\|/g, blank)

export function statementsFrom(line: LineInfo, text: string, skipFirst: boolean): UnreadStatement[] {
  const outline = outside(text)
  const read = (from: number, to: number) => {
    const own = { text: text.slice(from, to), start: line.start + from, end: line.start + to }
    return { ...own, statement: parseFlowStatement({ ...line, ...own, kind: 'statement' }) }
  }
  const stopAfter = (from: number) => {
    const stop = outline.indexOf(';', from)
    return stop === -1 ? text.length : stop
  }
  const next = (from: number): UnreadStatement => {
    const to = stopAfter(from)
    const first = read(from, to)
    if (ACCESSIBLE_TEXT.test(first.text)) {
      return { ...read(from, text.length), statement: { kind: 'metadata', lineIndex: line.index, ids: [], idsSpan: null } }
    }
    if (first.statement.kind !== 'unknown' || to === text.length) return first
    const end = flowChainEnd({ ...line, text: text.slice(from), start: line.start + from })
    return read(from, end === null ? text.length : from + end)
  }
  const found: UnreadStatement[] = []
  let at = skipFirst ? stopAfter(0) + 1 : 0
  while (at < text.length) {
    if (!text.slice(at, stopAfter(at)).trim()) {
      at = stopAfter(at) + 1
      continue
    }
    const statement = next(at)
    found.push(statement)
    at = statement.end - line.start + 1
  }
  return found
}

const SHARED_DIRECTION = /^[^\n]*direction[ \t]+(TB|TD|BT|RL|LR)/

export function flowStatementLine(lines: LineInfo[], first: LineInfo, unclosed: Unclosed): LineInfo {
  if (ACCESSIBLE_TEXT.test(first.text)) return first
  if (first.text.includes(';')) {
    if (SHARED_DIRECTION.test(first.text)) return first
    if (first.text.includes('acc') && statementsFrom(first, first.text, first.kind === 'header').some(part => ACCESSIBLE_TEXT.test(part.text))) return first
  }
  const chain = !CONTINUED_CHAIN.test(first.text) && (!KEYWORD_STATEMENT.test(first.text) || first.text.includes(';'))
  const quotes = new QuoteReader(lines, first.index, unclosed)
  const pipeAfter = (after: number) => {
    let index = after + 1
    while (index < lines.length && !lines[index].text.includes('|')) index++
    return index
  }
  const written = (index: number) => (between(lines[index]) && lines[index] !== first ? ' '.repeat(lines[index].text.length) : lines[index].text)
  const nextWith = (part: RegExp, after: number) => {
    let index = unclosed.ahead.get(part) ?? 0
    if (index <= after) {
      index = after + 1
      while (index < lines.length && (between(lines[index]) || !part.test(lines[index].text))) index++
      unclosed.ahead.set(part, index)
    }
    return index
  }
  let tail = ''
  let copied = first.index
  let checked = first.index - 1
  let last = first.index
  let open = false
  let seen = first.index - 1
  let ahead = -1
  for (;;) {
    while (/@\{\s*$/.test(lines[last].text) && last < unclosed.brace) {
      let next = last + 1
      while (next < lines.length && !/^\s*\}/.test(lines[next].text)) next++
      if (next === lines.length) {
        unclosed.brace = last
        break
      }
      last = next
    }
    const closed = quotes.closesAt(last)
    if (closed !== last) {
      last = closed
      continue
    }
    while (seen < last) if (lines[++seen].text.includes('|')) open = pipeOpen(lines, first.index, seen)
    if (chain && open) {
      if (ahead <= last) ahead = pipeAfter(last)
      if (ahead < lines.length) {
        last++
        continue
      }
    }
    const from = checked
    checked = last
    if (chain && lines.slice(from + 1, last + 1).some((line) => !between(line) && MAY_STAY_OPEN.test(line.text))) {
      const header = copied === first.index && first.kind === 'header'
      while (copied <= last) tail += (copied === first.index ? '' : '\n') + written(copied++)
      if (tail.includes(';')) tail = statementsFrom(first, tail, header).at(-1)?.text ?? ''
      const parser = new LineParser({ ...first, text: tail })
      if (!parser.parseChain() && parser.closer) {
        const end = nextWith(parser.closer, last)
        if (end < lines.length) {
          last = end
          tail = tail.slice(parser.groupStart)
          continue
        }
      }
      tail = tail.slice(parser.groupStart)
    }
    const next = chain ? nextStatement(lines, last) : -1
    if (next >= 0 && (ENDS_IN_LINK.test(lines[last].text) || CONTINUED_CHAIN.test(lines[next].text))) last = next
    else break
  }
  if (last === first.index) return first
  const text = lines.slice(first.index, last + 1).map((line) => written(line.index)).join('\n')
  return { ...first, text, end: lines[last].end }
}

const NODE_ID = /^(?:(?![xo](?=-[-.]|==)(?<=(?:^|[^\w.+-])\d*[xo]))[\p{L}\p{N}_.+]|:(?!:)|-(?![-.]))+/u
const BRACKET = /[[\](){}|"]/
const LINK_CLOSERS: Record<string, RegExp> = { '--': /--/, '==': /==/, '.-': /\.-/ }
const DIRECTIONS = ['TB', 'TD', 'BT', 'RL', 'LR']

class LineParser {
  text: string
  pos = 0
  end: number
  base: number
  groupStart = 0
  closer: RegExp | null = null
  private readonly nextCloser = new Map<string, number>()

  constructor(line: LineInfo) {
    this.text = line.text
    this.base = line.start
    // trim trailing semicolons/whitespace (mermaid allows optional `;`)
    let e = this.text.length
    while (e > 0 && /[;\s]/.test(this.text[e - 1])) e--
    this.end = e
    // skip indent
    let p = 0
    while (p < e && /[ \t]/.test(this.text[p])) p++
    this.pos = p
  }

  private indexOfCloser(closer: string, from: number): number {
    const known = this.nextCloser.get(closer)
    if (known !== undefined && (known === -1 || known >= from)) return known
    const next = this.text.indexOf(closer, from)
    this.nextCloser.set(closer, next)
    return next
  }

  skipWs() {
    while (this.pos < this.end && /[ \t\r\n]/.test(this.text[this.pos])) this.pos++
  }

  atEnd() {
    return this.pos >= this.end
  }

  abs(rel: number): number {
    return this.base + rel
  }

  parseNodeRef(): NodeRef | null {
    const start = this.pos
    const idStart = this.pos
    const id = NODE_ID.exec(this.text.slice(start, this.end))?.[0]
    if (!id) return null
    this.pos += id.length
    const idSpan: Span = { start: this.abs(idStart), end: this.abs(this.pos) }

    let shape: ShapeId | null = null
    let label: string | null = null
    let labelSpan: Span | null = null
    let quoted = false

    for (const def of SHAPE_OPENS) {
      if (this.text.startsWith(def.open, this.pos)) {
        const openEnd = this.pos + def.open.length
        let closeStr: string | null = null
        let labelStart: number
        let labelEnd: number
        let afterLabel: number
        if (this.text[openEnd] === '"') {
          const q = this.text.indexOf('"', openEnd + 1)
          if (q === -1 || q >= this.end) return null
          labelStart = openEnd + 1
          labelEnd = q
          afterLabel = q + 1
          quoted = true
          for (const c of def.close) {
            if (this.text.startsWith(c, afterLabel)) {
              closeStr = c
              break
            }
          }
          if (!closeStr) return null
          this.pos = afterLabel + closeStr.length
        } else {
          let best = -1
          for (const c of def.close) {
            const i = this.indexOfCloser(c, openEnd)
            if (i !== -1 && i < this.end && (best === -1 || i < best)) {
              best = i
              closeStr = c
            }
          }
          if (best === -1 || !closeStr) {
            if (!BRACKET.test(this.text.slice(openEnd, this.end))) this.closer = BRACKET
            return null
          }
          labelStart = openEnd
          labelEnd = best
          this.pos = best + closeStr.length
        }
        shape = SHAPE_BY_DELIMS[`${def.open}|${closeStr}`] ?? 'rect'
        label = this.text.slice(labelStart, labelEnd)
        labelSpan = { start: this.abs(labelStart), end: this.abs(labelEnd) }
        break
      }
    }

    // v11 `@{ shape: ..., label: ... }` attribute object — preserved raw
    let attrsRaw: string | null = null
    let shapeAttrSpan: Span | undefined
    let attrLabel: NodeRef['attrLabel']
    const attrs = /^[ \t]*(@\{(?:[^"{}]|"(?:\\.|[^"\\])*")*\})/.exec(this.text.slice(this.pos, this.end))
    if (attrs) {
      attrsRaw = attrs[1]
      this.pos += attrs[0].length
      const at = this.abs(this.pos - attrsRaw.length)
      const named = attributeLabel(attrsRaw)
      if (named) attrLabel = { text: named.text, span: { start: at + named.start, end: at + named.end } }
      const field = metadataFields(attrsRaw).find((f) => f.key === 'shape')
      if (field?.value) {
        const end = this.abs(this.pos - attrsRaw.length + 2 + field.end)
        shapeAttrSpan = { start: end - field.value.length, end }
        shape = shapesByName.get(field.value) ?? shape
      }
    }

    const classNames: string[] = []
    while (this.text.startsWith(':::', this.pos)) {
      let p = this.pos + 3
      const cStart = p
      while (p < this.end && (/[A-Za-z0-9_]/.test(this.text[p]) || (this.text[p] === '-' && !/[-.]/.test(this.text[p + 1] ?? '')))) p++
      if (p === cStart) return null
      classNames.push(this.text.slice(cStart, p))
      this.pos = p
    }

    return {
      id,
      span: { start: this.abs(start), end: this.abs(this.pos) },
      idSpan,
      shape,
      shapeAttrSpan,
      label,
      labelSpan,
      quoted,
      attrsRaw,
      attrLabel,
      classNames,
    }
  }

  parseGroup(): NodeRef[] | null {
    const first = this.parseNodeRef()
    if (!first) return null
    const refs = [first]
    while (true) {
      const save = this.pos
      this.skipWs()
      if (this.text[this.pos] === '&') {
        this.pos++
        this.skipWs()
        const next = this.parseNodeRef()
        if (!next) return null
        refs.push(next)
      } else {
        this.pos = save
        break
      }
    }
    return refs
  }

  parseChain(stopAtSeparator = false): { groups: NodeRef[][]; edges: EdgeSeg[] } | null {
    const groups: NodeRef[][] = []
    const edges: EdgeSeg[] = []
    for (;;) {
      this.skipWs()
      this.groupStart = this.pos
      const group = this.parseGroup()
      if (!group) return null
      groups.push(group)
      this.skipWs()
      if (this.atEnd() || (stopAtSeparator && this.text[this.pos] === ';')) return { groups, edges }
      const edge = this.parseEdge()
      if (!edge) return null
      edges.push(edge)
    }
  }

  parseEdge(): EdgeSeg | null {
    const prefix = /^([^\s"[\](){}|]+)@(?=[^{"])/.exec(this.text.slice(this.pos, this.end))
    let prefixSpan: Span | null = null
    if (prefix) {
      const start = this.abs(this.pos)
      this.pos += prefix[0].length
      prefixSpan = { start, end: this.abs(this.pos) }
      this.skipWs()
    }
    const start = this.pos
    const rest = this.text.slice(this.pos, this.end)
    const m = /^(?:(x|o|<)(?=[-=.~]))?(-{2,}|={2,}|-\.+-+|-\.+|\.{1,16}-+|~{3,}(?![>xo]?~))((?<!~)[>xo])?/.exec(rest)
    if (!m) return null
    let raw = m[0]
    this.pos += raw.length
    let startDec: string | null = m[1] ?? null
    let endDec: string | null = m[3] ?? null
    const body = m[2]

    let label: string | null = null
    let labelSpan: Span | null = null
    let labelQuoted = false

    const setParsedLabel = (startPos: number, endPos: number) => {
      const rawLabel = this.text.slice(startPos, endPos)
      const leadWs = rawLabel.length - rawLabel.trimStart().length
      const trimmed = rawLabel.trim()
      if (trimmed.length >= 2 && trimmed[0] === '"' && trimmed[trimmed.length - 1] === '"') {
        labelQuoted = true
        label = trimmed.slice(1, -1)
        labelSpan = {
          start: this.abs(startPos + leadWs + 1),
          end: this.abs(startPos + leadWs + trimmed.length - 1),
        }
      } else {
        label = rawLabel
        labelSpan = { start: this.abs(startPos), end: this.abs(endPos) }
      }
    }

    // mid-label form: `-- text -->`, `== text ==>`, `-. text .->`
    if (!endDec && /^(?:--|==|-\.+)$/.test(body)) {
      this.skipWs()
      const textEnd = this.text[this.pos] === '"' ? this.text.indexOf('"', this.pos + 1) : this.pos
      if (textEnd < 0) return null
      const mark = body[1] === '.' ? '.-' : body
      let close = this.text.indexOf(mark, textEnd)
      if (close < 0 || close >= this.end) {
        this.closer = LINK_CLOSERS[mark]
        return null
      }
      while (mark === '.-' && this.text[close - 1] === '.') close--
      const closing = /^(?:-{2,}[>xo-]|={2,}[>xo=]|\.+-[>xo]?)/.exec(this.text.slice(close, this.end))?.[0]
      if (!closing) return null
      let labelEnd = close
      if (mark === '.-' && this.text[labelEnd - 1] === '-') labelEnd--
      const head = /[<xo]/.exec(this.text[labelEnd - 1])?.[0]
      if (head) labelEnd--
      while (labelEnd > this.pos && /\s/.test(this.text[labelEnd - 1])) labelEnd--
      if (labelEnd <= this.pos) return null
      setParsedLabel(this.pos, labelEnd)
      startDec ??= head ?? null
      this.pos = close + closing.length
      endDec = /[>xo]$/.exec(closing)?.[0] ?? null
    }

    // pipe label form: `-->|text|`
    const savePos = this.pos
    this.skipWs()
    if (this.text[this.pos] === '|') {
      const close = this.text.indexOf('|', this.pos + 1)
      if (close !== -1 && close < this.end) {
        setParsedLabel(this.pos + 1, close)
        this.pos = close + 1
      } else {
        this.pos = savePos
      }
    } else {
      this.pos = savePos
    }

    raw = this.text.slice(start, this.pos)
    const line: EdgeLine =
      body[0] === '=' ? 'thick' : body.includes('.') ? 'dotted' : body[0] === '~' ? 'invisible' : 'solid'
    const dec = (d: string | null): EdgeArrow =>
      d === '>' ? 'arrow' : d === 'x' ? 'cross' : d === 'o' ? 'circle' : 'open'

    return {
      id: prefix?.[1] ?? null,
      prefixSpan,
      span: { start: this.abs(start), end: this.abs(this.pos) },
      raw,
      line,
      arrowEnd: dec(endDec),
      arrowStart: startDec === (endDec === '>' ? '<' : endDec) ? dec(endDec) : 'open',
      label,
      labelSpan,
      labelQuoted,
    }
  }
}

function flowChainEnd(line: LineInfo): number | null {
  const parser = new LineParser(line)
  return parser.parseChain(true) ? parser.pos : null
}

export function parseFlowStatement(line: LineInfo, agentflow = false): FlowStmt {
  const t = line.text.trim()
  const lineIndex = line.index

  if (agentflow && /^flow\b/.test(t)) {
    const match = /^(\s*)flow[ \t]+([A-Za-z_][\w-]*)(?:[ \t]*\[(?:"([^"\n]*)"|([^\]\n]*))\])?(?:[ \t]*@\{[^\n]*\})?[ \t]*$/.exec(line.text.replace(/\r$/, ''))
    if (!match) return { kind: 'unknown', lineIndex, ids: [], idsSpan: null }
    const title = match[3] ?? match[4] ?? null
    const titleStart = title === null ? -1 : line.text.indexOf('[', match[1].length) + 1 + (match[3] !== undefined ? 1 : 0)
    return { kind: 'subgraphOpen', lineIndex, id: match[2], title, titleSpan: titleStart < 0 ? null : { start: line.start + titleStart, end: line.start + titleStart + title!.length } }
  }
  if (agentflow && /^connector\s+/.test(t)) {
    const text = line.text.replace(/^(\s*)connector(?=\s)/, (_, indent: string) => indent + ' '.repeat(9))
    return parseFlowStatement({ ...line, text })
  }

  if (ACCESSIBLE_TEXT.test(t)) return { kind: 'metadata', lineIndex, ids: [], idsSpan: null }
  if (/^end\s*(?:;\s*)?$/.test(t)) return { kind: 'end', lineIndex, ids: [], idsSpan: null }

  const dirM = t.includes(';') ? SHARED_DIRECTION.exec(t) : /^direction\s+(TB|TD|BT|RL|LR)$/.exec(t)
  if (dirM) return { kind: 'direction', lineIndex, ids: [dirM[1]], idsSpan: null }

  if (/^subgraph\s*(?:;\s*)?$/.test(t)) return { kind: 'unknown', lineIndex, ids: [], idsSpan: null }

  if (/^subgraph\s+\S/.test(t) && (!t.includes('\n') || outside(t).split('\n', 1)[0].includes(';'))) {
    const p = new LineParser(line)
    p.pos = line.text.indexOf('subgraph') + 'subgraph'.length
    p.skipWs()
    const idStart = p.pos
    const quoteEnd = line.text[idStart] === '"' ? line.text.indexOf('"', idStart + 1) : -1
    const bracket = line.text.indexOf('[', Math.max(idStart, quoteEnd))
    const stop = line.text.indexOf(';', Math.max(idStart, quoteEnd))
    if (stop !== -1 && (bracket === -1 || stop < bracket)) p.end = Math.min(p.end, stop)
    p.pos = bracket === -1 ? p.end : Math.min(bracket, p.end)
    const id = line.text.slice(idStart, p.pos).trimEnd()
    let title: string | null = null
    let titleSpan: Span | null = null
    p.skipWs()
    if (line.text[p.pos] === '[') {
      const quote = line.text[p.pos + 1] === '"' ? line.text.indexOf('"', p.pos + 2) : -1
      const from = Math.max(p.pos, quote)
      const beside = line.text.slice(from).search(/\]\s*;/)
      const close = beside === -1 ? line.text.lastIndexOf(']') : from + beside
      if (close > p.pos) {
        let s = p.pos + 1
        let e = close
        if (line.text[s] === '"' && line.text[e - 1] === '"') {
          s++
          e--
        }
        title = line.text.slice(s, e)
        titleSpan = { start: line.start + s, end: line.start + e }
      }
    }
    return { kind: 'subgraphOpen', lineIndex, id, title, titleSpan }
  }

  if (/^classDef\b/.test(t)) return { kind: 'classDef', lineIndex, ids: [], idsSpan: null }
  if (/^linkStyle\b/.test(t)) return { kind: 'linkStyle', lineIndex, ids: [], idsSpan: null }

  const classM = /^class\s+([^\s;]+(?:\s+[^\s;]+)*?)\s+([A-Za-z0-9_-]+)\s*(?:;\s*)?$/.exec(t)
  if (classM) {
    const ids = classM[1].split(',').map((s) => s.trim()).filter(Boolean)
    const listStart = line.text.indexOf(classM[1])
    return {
      kind: 'classAssign',
      lineIndex,
      ids,
      idsSpan: { start: line.start + listStart, end: line.start + listStart + classM[1].length },
    }
  }

  const styleM = /^style\s+([^\s;]+)/.exec(t)
  if (styleM) return { kind: 'style', lineIndex, ids: [styleM[1]], idsSpan: null }

  const clickM = /^click\s+([^\s;]+)/.exec(t)
  if (clickM) return { kind: 'click', lineIndex, ids: [clickM[1]], idsSpan: null }

  // chain (nodes and edges)
  const chain = new LineParser(line).parseChain()
  if (chain) return { kind: 'chain', lineIndex, ...chain }

  return { kind: 'unknown', lineIndex, ids: [], idsSpan: null }
}

/** Parse the flowchart header, returning direction info. */
export function parseFlowHeader(line: LineInfo): { keyword: string; direction: string | null; directionSpan: Span | null } {
  const m = /^(\s*)(flowchart(?:-elk)?|graph|swimlane(?:-beta)?|agentflow(?:-beta)?)(\s+)?(TB|TD|BT|RL|LR)?/.exec(line.text)
  if (!m) return { keyword: 'flowchart', direction: null, directionSpan: null }
  const keyword = m[2]
  const direction = m[4] ?? null
  let directionSpan: Span | null = null
  if (direction) {
    const dirStart = line.start + m[1].length + keyword.length + (m[3]?.length ?? 0)
    directionSpan = { start: dirStart, end: dirStart + direction.length }
  }
  return { keyword, direction, directionSpan }
}

export { DIRECTIONS }
