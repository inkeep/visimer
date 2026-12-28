import { applyEdits, mapOffset } from '../text'
import type { TextEdit } from '../types'

const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

function glyphs(source: string) {
  const padded = source.trim() !== source
  const tokens = /<br\s*\/?>|<\/?(?:b|strong|i|em)>|(?:&?#|&)(amp|lt|gt|quot|apos|nbsp|\d+|x[\da-f]+);|[ \t]+|./gisu
  const result = []
  for (const { 0: raw, 1: entity, index: start } of source.matchAll(tokens)) {
    let text = raw
    if (raw.startsWith('<') && raw.length > 1) {
      if (!/^<br/i.test(raw)) continue
      text = '\n'
    } else if (entity) {
      const value = Number(entity.replace(/^x/i, '0x'))
      text = named[entity] ?? (value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : raw)
    } else if (/^[ \t]/.test(raw)) {
      if (!padded) {
        for (let i = 0; i < raw.length; i++) result.push({ text: raw[i], start: start + i, end: start + i + 1 })
        continue
      }
      text = ' '
    }
    result.push({ text, start, end: start + raw.length })
  }
  if (result[0]?.text === ' ' && /^[ \t]/.test(source)) result.shift()
  if (result.at(-1)?.text === ' ' && /[ \t]$/.test(source)) result.pop()
  return result
}

export function labelDisplayText(source: string): string {
  return glyphs(source).map(glyph => glyph.text).join('')
}

const escapes: Record<string, string> = {
  '"': '#quot;', '|': '#124;', '\n': '<br/>', '<': '#lt;', '>': '#gt;', '#': '#35;', '&': '#38;',
}

export function editLabelSource(source: string, originalDisplay: string, editedDisplay: string): string {
  return edit(source, originalDisplay, editedDisplay, /["|\n<>#&`]/g, rawInFormulas(editedDisplay, false))
}

export type RawMarkup = 'formulas' | 'formulas and icons'

export function literalLabel(text: string, source = '', markup?: RawMarkup): string {
  const display = labelDisplayText(source)
  const raw = MARKUP.test(display) ? rawMarkup(text, markup) : undefined
  return edit(source, display, text, /["|\n<>#&:;{}[\]%*~`$]/g, raw)
}

const MARKUP = /\$\$[^\n]+?\$\$|fa[bdklrs]?:fa-[\w-]+/
const FORMULAS = /\$\$[^\n]+?\$\$/g
const ICONS = /fa[bdklrs]?:fa-[\w-]+/g
const UNSAFE_IN_FORMULA = /[;#&"`]/

function rawInFormulas(editedDisplay: string, whole: boolean) {
  const raw = new Set<number>()
  for (const { 0: run, index } of editedDisplay.matchAll(FORMULAS)) {
    const all = whole && !UNSAFE_IN_FORMULA.test(run)
    for (let i = 0; i < run.length; i++) {
      if (all || i < 2 || i >= run.length - 2 || run[i] === '>') raw.add(index + i)
    }
  }
  return raw
}

function rawMarkup(editedDisplay: string, markup?: RawMarkup) {
  const raw = rawInFormulas(editedDisplay, !!markup)
  if (markup === 'formulas and icons') {
    for (const { 0: run, index } of editedDisplay.matchAll(ICONS)) {
      for (let i = 0; i < run.length; i++) raw.add(index + i)
    }
  }
  return raw
}

const FORMULA_SPAN = /\$\$[^\n]*?\$\$/g
const ENTITY = /#\w+;|&#?\w+;/

function entitySpans(code: string) {
  const spans = new Map<string, number>()
  for (const [span] of code.matchAll(FORMULA_SPAN)) {
    if (ENTITY.test(span)) spans.set(span, (spans.get(span) ?? 0) + 1)
  }
  return spans
}

export function writesEntityInFormula(before: string, after: string) {
  const prior = entitySpans(before)
  for (const [span, count] of entitySpans(after)) {
    if (count > (prior.get(span) ?? 0)) return true
  }
  return false
}

export function memberField(text: string, source: string) {
  return edit(source, labelDisplayText(source), text, /["|\n<>#&:;{}()%*`$]/g)
}

const KEYWORD = /^(?:title|section|accTitle|accDescr)(?:\s+|(?=\{)|$)/i

export function eventLabel(text: string, source: string) {
  const written = edit(source, labelDisplayText(source), text, /["|\n<>#&:;%]/g)
  const keyword = KEYWORD.exec(written)?.[0]
  return !keyword || keyword === KEYWORD.exec(source)?.[0] ? written : '#' + written.charCodeAt(0) + ';' + written.slice(1)
}

export function itemLabel(source: string, display: string, text: string, bracketed: boolean) {
  const reserved = '"|\n<>#&`%=' + (source.includes('*') ? '' : '*') + (bracketed ? '\\]' : '')
  const written = edit(source, display, text, new RegExp(`[${reserved}]`, 'g'), rawInFormulas(text, false))
  return source.includes('](') ? written : written.replaceAll('](', '#93;(')
}

const NOTE_LINE_END = /(?<![ \t])[ \t]*\r?\n[ \t]*/g
const NOTE_BREAK = /<br( {3,})\/>/g

export function noteLines(text: string) {
  return text.replace(NOTE_LINE_END, '\n')
}

export function noteLabel(text: string, source: string) {
  const breaks: string[] = []
  const flat = source.replace(NOTE_LINE_END, line => '<br' + ' '.repeat(2 + breaks.push(line)) + '/>')
  return literalLabel(text, flat, 'formulas and icons')
    .replace(NOTE_BREAK, (_, spaces: string) => breaks[spaces.length - 3] ?? '<br/>')
}

export function quotedLabel(source: string, text: string) {
  return editLabelSource(source, labelDisplayText(source), text).replace(source.includes('*') ? /\](?=\()/g : /\*|\](?=\()/g, c => '#' + c.charCodeAt(0) + ';')
}

const ITALIC = /\b_(?=\S.*_\b)/

function protectKeywords(text: string, source: string) {
  const result = text.replace(/direction\s+(?=TB|BT|LR|RL)/gi, word => word.trimEnd() + '#32;')
  return ITALIC.test(source) ? result : result.replaceAll(new RegExp(ITALIC, 'g'), '#95;')
}

function edit(source: string, originalDisplay: string, editedDisplay: string, reserved: RegExp, raw = new Set<number>()) {
  const encode = (text: string, offset = 0) => text.replace(reserved, (char, at: number) =>
    raw.has(offset + at) ? char : escapes[char] ?? '#' + char.charCodeAt(0) + ';')
  const exact = () => protectKeywords(encode(editedDisplay).replace(/^ +| +$| {2,}/g, spaces => '#32;'.repeat(spaces.length)), source)
  if (editedDisplay === originalDisplay) return source
  if (!editedDisplay) return ''
  const chars = glyphs(source)
  if (chars.map(c => c.text).join('') !== originalDisplay) return exact()
  const edited = Array.from(editedDisplay)
  let first = 0
  while (first < chars.length && chars[first].text === edited[first]) first++
  let last = chars.length
  let end = edited.length
  while (last > first && end > first && chars[last - 1].text === edited[end - 1]) {
    last--
    end--
  }
  const changes: TextEdit[] = []
  let from = first
  let cursor = first
  for (let i = first; i <= last; i++) {
    const match = i === last ? end : edited.indexOf(chars[i].text, cursor)
    if (match < 0 || (i !== last && match >= end)) continue
    const text = encode(edited.slice(cursor, match).join(''), edited.slice(0, cursor).join('').length)
    if (i === from && text) {
      const left = i ? chars[i - 1].end : source.length - source.trimStart().length
      const gap = source.slice(left, chars[i]?.start)
      const at = left + (/^(?:<\/(?:b|strong|i|em)>)*/i.exec(gap)?.[0].length ?? 0)
      changes.push({ start: at, end: at, text })
    }
    for (let j = from; j < i; j++) {
      const char = chars[j]
      changes.push({ start: char.start, end: char.end, text: j === from ? text : '' })
    }
    from = i + 1
    cursor = match + 1
  }
  if (!raw.size) {
    const written = applyEdits(source, changes).text
    const word = (text: string, after: number) => /^(?:[\da-z#]+|\S?)/i.exec(text.slice(after + 1))?.[0]
    const joined = chars.filter(({ start, end }) => source.slice(start, end) === '&' && !changes.some(change => change.start <= start && change.end > start))
      .filter(({ start }) => {
        const next = word(written, mapOffset(start, changes))
        return next && next !== word(source, start)
      })
    changes.push(...joined.map(({ start, end }) => ({ start, end, text: escapes['&'] })))
  }
  const result = protectKeywords(applyEdits(source, changes).text, source)
  if (labelDisplayText(result) === editedDisplay) return result
  const spaced = changes.map(change => ({ ...change, text: change.text.replaceAll(' ', '#32;') }))
  const preserved = protectKeywords(applyEdits(source, spaced).text, source)
  return labelDisplayText(preserved) === editedDisplay ? preserved : exact()
}
