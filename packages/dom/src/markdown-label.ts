export interface MarkdownChar {
  text: string
  bold: boolean
  italic: boolean
}

interface SourceChar extends MarkdownChar {
  start: number
  end: number
}

interface ParsedMarkdown {
  chars: SourceChar[]
  cuts: Set<number>
}

const LINE_BREAK = /^<br\s*\/?>/i
const ENTITY = /^(?:&(?:#\d+|#x[\da-f]+|[a-z]\w*);|#(?:\d+|[a-z]\w*);)/i

function decodeEntity(entity: string) {
  const decoder = document.createElement('textarea')
  decoder.innerHTML = entity.startsWith('#') ? '&' + (/^#\d/.test(entity) ? entity : entity.slice(1)) : entity
  const text = decoder.value
  return [...text].length === 1 ? text : null
}

export function decodeEntities(text: string) {
  return text.replace(new RegExp(ENTITY.source.slice(1), 'gi'), entity => decodeEntity(entity) ?? entity)
}

const isSpace = (char: string) => /\s/.test(char)
const isPunctuation = (char: string) => /[\p{P}\p{S}]/u.test(char)

interface Delimiter {
  char: string
  first: number
  last: number
  start: number
  end: number
  original: number
  canOpen: boolean
  canClose: boolean
  active: boolean
}

interface Tag {
  tag: 'b' | 'i'
  closing: boolean
  start: number
  end: number
  matched: boolean
}

type Item = { text: string; start: number; end: number } | Delimiter | Tag

const HTML_TAG = /^<(\/?)(b|strong|i|em)>/i
const ESCAPABLE = /^\\[!-/:-@[-`{-~]/

function pointBefore(source: string, at: number) {
  if (at <= 0) return ' '
  const low = source.charCodeAt(at - 1)
  return low >= 0xdc00 && low <= 0xdfff && at >= 2 ? source.slice(at - 2, at) : source[at - 1]
}

function pointAt(source: string, at: number) {
  return at < source.length ? String.fromCodePoint(source.codePointAt(at)!) : ' '
}

function flanking(source: string, start: number, end: number, char: string) {
  const before = pointBefore(source, start)
  const after = pointAt(source, end)
  const left = !isSpace(after) && (!isPunctuation(after) || isSpace(before) || isPunctuation(before))
  const right = !isSpace(before) && (!isPunctuation(before) || isSpace(after) || isPunctuation(after))
  if (char === '*') return { canOpen: left, canClose: right }
  return { canOpen: left && (!right || isPunctuation(before)), canClose: right && (!left || isPunctuation(after)) }
}

function tokens(source: string) {
  const items: Item[] = []
  let index = 0
  while (index < source.length) {
    const rest = source.slice(index)
    const lineBreak = LINE_BREAK.exec(rest)?.[0]
    if (lineBreak) {
      items.push({ text: '\n', start: index, end: index + lineBreak.length })
      index += lineBreak.length
      continue
    }
    const tag = HTML_TAG.exec(rest)
    if (tag) {
      const name = tag[2].toLowerCase()
      items.push({ tag: name === 'b' || name === 'strong' ? 'b' : 'i', closing: !!tag[1], start: index, end: index + tag[0].length, matched: false })
      index += tag[0].length
      continue
    }
    if (ESCAPABLE.test(rest)) {
      items.push({ text: source[index + 1], start: index, end: index + 2 })
      index += 2
      continue
    }
    const entity = ENTITY.exec(rest)?.[0]
    const decoded = entity ? decodeEntity(entity) : null
    if (entity && decoded) {
      items.push({ text: decoded, start: index, end: index + entity.length })
      index += entity.length
      continue
    }
    if (entity?.startsWith('#') && !/^#\d/.test(entity)) {
      items.push({ text: '&', start: index, end: index + 1 })
      index++
      continue
    }
    const char = pointAt(source, index)
    if (char !== '*' && char !== '_') {
      items.push({ text: char, start: index, end: index + char.length })
      index += char.length
      continue
    }
    let end = index
    while (source[end] === char) end++
    items.push({ char, first: index, last: end, start: index, end, original: end - index, ...flanking(source, index, end, char), active: true })
    index = end
  }
  return items
}

export function parseMarkdown(source: string): ParsedMarkdown | null {
  if (source.includes('`')) return null
  const items = tokens(source)
  const delimiters = items.filter((item): item is Delimiter => 'char' in item)
  const used = new Set<number>()
  const spans: { from: number; to: number; bold: boolean }[] = []
  const open: Tag[] = []
  for (const item of items) {
    if (!('tag' in item)) continue
    if (!item.closing) open.push(item)
    else if (open.at(-1)?.tag === item.tag) {
      const opener = open.pop()!
      opener.matched = item.matched = true
      spans.push({ from: opener.end, to: item.start, bold: item.tag === 'b' })
    }
  }
  for (const [at, closer] of delimiters.entries()) {
    if (!closer.canClose) continue
    while (closer.start < closer.end) {
      let found = -1
      for (let back = at - 1; back >= 0; back--) {
        const opener = delimiters[back]
        if (!opener.active || opener.char !== closer.char || !opener.canOpen || opener.start === opener.end) continue
        const both = opener.canClose || closer.canOpen
        if (both && (opener.original + closer.original) % 3 === 0 && (opener.original % 3 || closer.original % 3)) continue
        found = back
        break
      }
      if (found < 0) break
      const opener = delimiters[found]
      for (let between = found + 1; between < at; between++) delimiters[between].active = false
      const use = opener.end - opener.start >= 2 && closer.end - closer.start >= 2 ? 2 : 1
      spans.push({ from: opener.end, to: closer.start, bold: use === 2 })
      for (let i = 0; i < use; i++) used.add(opener.end - 1 - i).add(closer.start + i)
      opener.end -= use
      closer.start += use
    }
  }
  const chars: SourceChar[] = []
  const flags = (at: number) => ({
    bold: spans.some(span => span.bold && span.from <= at && at < span.to),
    italic: spans.some(span => !span.bold && span.from <= at && at < span.to),
  })
  for (const item of items) {
    if ('tag' in item) {
      if (item.matched) continue
      for (let i = item.start; i < item.end; i++) chars.push({ text: source[i], ...flags(i), start: i, end: i + 1 })
      continue
    }
    if (!('char' in item)) {
      chars.push({ text: item.text, ...flags(item.start), start: item.start, end: item.end })
      continue
    }
    for (let i = item.first; i < item.last; i++) {
      if (!used.has(i)) chars.push({ text: item.char, ...flags(i), start: i, end: i + 1 })
    }
  }
  return { chars, cuts: new Set(Array.from({ length: source.length + 1 }, (_, i) => i)) }
}

function sameChar(a: MarkdownChar, b: MarkdownChar) {
  return a.text === b.text && (/\s/.test(a.text) || (a.bold === b.bold && a.italic === b.italic))
}

export function sameRuns(a: MarkdownChar[], b: MarkdownChar[]) {
  return a.length === b.length && a.every((char, i) => sameChar(char, b[i]))
}

function cutsBetween(parsed: ParsedMarkdown, length: number, index: number) {
  const from = index ? parsed.chars[index - 1].end : 0
  const to = index < parsed.chars.length ? parsed.chars[index].start : length
  return [...parsed.cuts].filter(cut => cut >= from && cut <= to).sort((a, b) => a - b)
}

interface Spelled extends MarkdownChar {
  spelling: string
}

function marked(chars: Spelled[]) {
  let result = ''
  let start = 0
  while (start < chars.length) {
    let end = start
    while (end < chars.length && chars[end].bold === chars[start].bold && chars[end].italic === chars[start].italic) end++
    const text = chars.slice(start, end).map(char => char.spelling).join('')
    const marker = (chars[start].bold ? '**' : '') + (chars[start].italic ? '*' : '')
    const lead = text.match(/^\s*/)![0]
    const trail = text.slice(lead.length).match(/\s*$/)![0]
    const body = text.slice(lead.length, text.length - trail.length)
    result += marker && body ? lead + marker + body + [...marker].reverse().join('') + trail : text
    start = end
  }
  return result
}

function runStarts(chars: MarkdownChar[]) {
  const starts = [0]
  for (let i = 1; i < chars.length; i++) {
    if (chars[i].bold !== chars[i - 1].bold || chars[i].italic !== chars[i - 1].italic || chars[i].text === '\n' || chars[i - 1].text === '\n') starts.push(i)
  }
  starts.push(chars.length)
  return starts
}

export function writeMarkdown(source: string, next: MarkdownChar[], lineBreak: string) {
  const parsed = parseMarkdown(source)
  if (!parsed) return null
  const old = parsed.chars
  let prefix = 0
  while (prefix < old.length && prefix < next.length && sameChar(old[prefix], next[prefix])) prefix++
  let suffix = 0
  while (suffix < old.length - prefix && suffix < next.length - prefix &&
    sameChar(old[old.length - 1 - suffix], next[next.length - 1 - suffix])) suffix++
  if (prefix === old.length && prefix === next.length) return source
  const spell = (index: number): Spelled => {
    const char = next[index]
    if (index < prefix) return { ...char, spelling: source.slice(old[index].start, old[index].end) }
    if (index >= next.length - suffix) {
      const from = old[index - next.length + old.length]
      return { ...char, spelling: source.slice(from.start, from.end) }
    }
    return { ...char, spelling: char.text === '\n' ? lineBreak : char.text }
  }
  const window = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => spell(from + i))
  const inserted = window(prefix, next.length - suffix)
  const splits = (at: number) => /[*_]/.test(source[at] ?? '') && source[at - 1] === source[at]
  const attempt = (from: number, to: number, middles: string[]) => {
    let best: string | null = null
    let cost = Infinity
    for (const left of cutsBetween(parsed, source.length, from)) {
      for (const right of cutsBetween(parsed, source.length, to)) {
        if (right < left) continue
        for (const middle of middles) {
          const change = right - left + middle.length + (splits(left) || splits(right) ? 0.5 : 0)
          if (change >= cost) continue
          const candidate = source.slice(0, left) + middle + source.slice(right)
          const reparsed = parseMarkdown(candidate)
          if (!reparsed || !sameRuns(reparsed.chars, next)) continue
          best = candidate
          cost = change
        }
      }
    }
    return best
  }
  const first = attempt(prefix, old.length - suffix,
    [...new Set([inserted.map(char => char.spelling).join(''), marked(inserted)])])
  if (first !== null) return first
  const starts = runStarts(old)
  for (let level = 1; level <= starts.length; level++) {
    const from = starts.filter(start => start <= prefix).at(-level) ?? 0
    const to = starts.filter(start => start >= old.length - suffix).at(level - 1) ?? old.length
    const widened = attempt(from, to, [marked(window(from, next.length - (old.length - to)))])
    if (widened !== null) return widened
    if (from === 0 && to === old.length) break
  }
  return null
}

export function markdownRuns(source: string) {
  return parseMarkdown(source)?.chars.map(({ text, bold, italic }) => ({ text, bold, italic })) ?? null
}
