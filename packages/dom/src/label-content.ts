import { editLabelSource, labelDisplayText } from '@visimer/core/base'
import { hasInlineCaption } from './inline-caption'
import { decodeEntities, markdownRuns, sameRuns, writeMarkdown, type MarkdownChar } from './markdown-label'

const breakTag = /<br\s*\/?>/i

export function isMarkdown(source: string) {
  return source.startsWith('`') && source.endsWith('`') && source.length >= 2
}

export type LabelMode = 'flow' | 'markdown' | 'plain'

function appendRuns(label: HTMLElement, runs: MarkdownChar[]) {
  let start = 0
  while (start < runs.length) {
    const { text, bold, italic } = runs[start]
    if (text === '\n') {
      label.append(document.createElement('br'))
      start++
      continue
    }
    let end = start
    while (end < runs.length && runs[end].text !== '\n' && runs[end].bold === bold && runs[end].italic === italic) end++
    const node: Node = document.createTextNode(runs.slice(start, end).map(run => run.text).join(''))
    const inner = italic ? document.createElement('em') : null
    inner?.append(node)
    const outer = bold ? document.createElement('strong') : null
    outer?.append(inner ?? node)
    label.append(outer ?? inner ?? node)
    start = end
  }
}

export function markdownSource(mode: LabelMode, source: string) {
  return mode !== 'plain' && isMarkdown(source)
}

const drawnMarkdown = new WeakSet<Element>()

export function readsDrawnMarkdown(label: HTMLElement) {
  drawnMarkdown.add(label)
}

export interface MarkdownCheck {
  runs: MarkdownChar[]
  exact: boolean
}

export function markdownCheck(label: HTMLElement, mode: LabelMode, source: string): MarkdownCheck | undefined {
  return markdownSource(mode, source) ? { runs: labelRuns(label), exact: drawnMarkdown.has(label) } : undefined
}

export function populateFromDrawing(label: HTMLElement, drawn: HTMLElement) {
  appendRuns(label, labelRuns(drawn))
}

export function populateLabel(label: HTMLElement, source: string, mode: LabelMode = 'plain', rendered?: Element) {
  const flow = mode === 'flow'
  const markdown = markdownSource(mode, source)
  const runs = markdown && !drawnMarkdown.has(label) ? markdownRuns(source.slice(1, -1)) : null
  if (runs) return appendRuns(label, runs)
  if (flow && !markdown && rendered && /<(?:b|strong|i|em)>/i.test(source)) {
    const runs = [...rendered.querySelectorAll('tspan')]
    if (runs.length && runs.map(run => run.textContent).join('') === labelDisplayText(source)) {
      for (const run of runs) {
        const bold = run.hasAttribute('font-weight')
        const italic = run.getAttribute('font-style') === 'italic'
        const span = document.createElement(bold ? 'strong' : italic ? 'em' : 'span')
        if (bold && italic) span.style.fontStyle = 'italic'
        span.textContent = run.textContent
        label.append(span)
      }
      return
    }
  }
  const lines = markdown ? source.slice(1, -1).split(breakTag)
    : drawnSource(flow ? labelDisplayText(source) : source, rendered).split('\n')
  for (const [index, line] of lines.entries()) {
    if (index) label.append(document.createElement('br'))
    let offset = 0
    if (markdown) {
      for (const match of line.matchAll(/(\*\*|\*)([^*]+?)\1/g)) {
        const run = document.createElement(match[1] === '**' ? 'strong' : 'em')
        run.textContent = match[2]
        label.append(line.slice(offset, match.index), run)
        offset = match.index + match[0].length
      }
    }
    label.append(line.slice(offset))
  }
}

const namedEntity = /[&#]([a-z][a-z\d]*);/gi
const emphasis = /\*+|(?<!\w)_+|_+(?!\w)/g
const beside = /`[^`]*`|\*+|(?<!\w)_+|_+(?!\w)/g
const markup = [null, emphasis, /`+/g, beside, /\*+|(?<!\w)_+|_+(?!\w)|`+/g]

const tight = (text: string) => text.replace(/[\s\u200b]/g, '')

interface WrittenPart {
  shown: string
  written: string
}

function writtenParts(source: string, hidden: RegExp | null) {
  const decoder = document.createElement('textarea')
  const tokens = new Map<number, WrittenPart>()
  for (const { 0: written, 1: name, index } of source.matchAll(namedEntity)) {
    decoder.innerHTML = `&${name};`
    if (decoder.value !== `&${name};`) tokens.set(index, { shown: decoder.value, written })
  }
  if (hidden) for (const { 0: written, index } of source.matchAll(hidden)) {
    if (/^`[^`]*`$/.test(written)) {
      for (const at of [index, index + written.length - 1]) tokens.set(at, { shown: '', written: '`' })
    } else tokens.set(index, { shown: '', written })
  }
  const parts: WrittenPart[] = []
  for (let at = 0; at < source.length;) {
    const part = tokens.get(at) ?? { shown: source[at], written: source[at] }
    parts.push(part)
    at += part.written.length
  }
  return parts
}

function shownWith(source: string, hidden: RegExp | null) {
  return writtenParts(source, hidden).map(part => part.shown).join('')
}

export function shownText(source: string) {
  return /[&#][a-z][a-z\d]*;/i.test(source) ? shownWith(source, null) : source
}

export function withoutEmphasis(source: string) {
  return source.replace(emphasis, '')
}

export function drawsEmphasis(source: string, drawn: Element | null) {
  const plain = withoutEmphasis(source)
  if (!drawn || isMarkdown(source) || plain === source || source.includes('`')) return false
  const text = tight(drawn.textContent ?? '')
  return !text.includes(tight(source)) && text.includes(tight(plain))
}

export function drawnForm(source: string, drawn: Element): 'text' | 'markdown' | 'other' {
  if (!/[<*_`]/.test(source) || hasInlineCaption(source)) return 'text'
  const text = tight(drawn.textContent ?? '')
  if (!text || /…|\.{3}$/.test(text) || text.includes(tight(shownText(source))) || text.includes(tight(source))) return 'text'
  return isMarkdown(source) && !text.includes('`') && text.includes(tight(withoutEmphasis(source.slice(1, -1)))) ? 'markdown' : 'other'
}

const formatTag = /<(\/?(?:b|strong|i|em))>/gi
const shownTag = /&lt;(\/?(?:b|strong|i|em))&gt;/gi
const writesShownTag = /&lt;\/?(?:b|strong|i|em)&gt;/i

export function drawnTags(source: string, drawn: string) {
  const shown = labelDisplayText(source.replace(formatTag, '&lt;$1&gt;'))
  return !writesShownTag.test(source) && shown !== labelDisplayText(source) && tight(drawn).includes(tight(shown)) ? shown : null
}

export function editShownTags(source: string, text: string) {
  const shown = source.replace(formatTag, '&lt;$1&gt;')
  return editLabelSource(shown, labelDisplayText(shown), text).replace(shownTag, '<$1>')
}

export function withoutTags(text: string) {
  return text.replace(formatTag, '')
}

export function drawnSource(source: string, rendered?: Element) {
  if (!rendered || !/[&#*_`]/.test(source)) return source
  const drawn = tight(rendered.textContent ?? '')
  if (drawn.includes(tight(source))) return source
  return markup.map(hidden => shownWith(source, hidden)).find(shown => drawn.includes(tight(shown))) ?? source
}

function keepWritten(source: string, original: string, text: string) {
  if (original === source.trim()) return text
  const parts = markup.map(hidden => writtenParts(source, hidden))
    .find(parts => parts.map(part => part.shown).join('').trim() === original)
  if (!parts) return text
  let start = 0
  let from = 0
  while (start < parts.length && text.startsWith(parts[start].shown, from)) from += parts[start++].shown.length
  let end = parts.length
  let to = text.length
  const closing = parts[start - 1]
  if (closing && !closing.shown && closing.written.startsWith('_') && /^\w/.test(text.slice(from)) && !/^\w/.test(parts[start]?.shown ?? '')) end = --start
  while (end > start && to - parts[end - 1].shown.length >= from && text.slice(0, to).endsWith(parts[end - 1].shown)) {
    to -= parts[--end].shown.length
  }
  const written = (kept: typeof parts) => kept.map(part => part.written).join('')
  return written(parts.slice(0, start)) + text.slice(from, to) + written(parts.slice(end))
}

function content(label: HTMLElement): string {
  let result = ''
  for (const node of label.childNodes) {
    if (node instanceof Text) result += node.data
    if (!(node instanceof HTMLElement)) continue
    if (node.matches('br')) result += '\n'
    if (node.matches('div, p') && result && !result.endsWith('\n')) result += '\n'
    result += content(node)
  }
  return result
}

export function literalLabelText(label: HTMLElement) {
  if (label.childNodes.length === 1 && label.firstChild instanceof HTMLBRElement) return ''
  return content(label)
}

export function labelRuns(label: HTMLElement) {
  const runs: MarkdownChar[] = []
  const style = (element: Element) => {
    const computed = label.isConnected ? getComputedStyle(element) : null
    return computed && { weight: Number.parseInt(computed.fontWeight, 10) || 400, italic: computed.fontStyle !== 'normal' }
  }
  const base = style(label)
  const walk = (parent: HTMLElement, bold: boolean, italic: boolean) => {
    for (const node of parent.childNodes) {
      if (node instanceof Text) {
        for (const text of node.data.replace(/\u00a0/g, ' ')) runs.push({ text, bold, italic })
      } else if (node instanceof HTMLElement) {
        if (node.matches('br')) runs.push({ text: '\n', bold, italic })
        else {
          if (node.matches('div, p') && runs.length && runs.at(-1)!.text !== '\n') runs.push({ text: '\n', bold, italic })
          const own = base && style(node)
          walk(node, own ? own.weight > base.weight : bold || node.matches('strong, b'),
            own ? own.italic && !base.italic : italic || node.matches('em, i'))
        }
      }
    }
  }
  walk(label, false, false)
  const blank = (run?: MarkdownChar) => !!run && /\s/.test(run.text)
  while (blank(runs[0])) runs.shift()
  while (blank(runs.at(-1))) runs.pop()
  return runs
}

function svgRuns(text: Element) {
  const styled = (run: Element, name: string, value: RegExp) => value.test(run.closest(`[${name}]`)?.getAttribute(name) ?? '')
  const leaves = [...text.querySelectorAll('tspan')].filter(run => !run.querySelector('tspan'))
  return (leaves.length ? leaves : [text]).flatMap(run =>
    [...run.textContent ?? ''].filter(char => /\S/.test(char)).map(char => ({
      text: char, bold: styled(run, 'font-weight', /bold|[6-9]00/), italic: styled(run, 'font-style', /italic/),
    })))
}

const visible = (runs: MarkdownChar[]) => runs.filter(run => /\S/.test(run.text))

export function drawnMarkdownAgrees(source: string, drawn: Element | null) {
  const runs = markdownRuns(source.slice(1, -1))
  if (!runs) return false
  if (drawn instanceof HTMLElement) return sameRuns(labelRuns(drawn), runs)
  if (!drawn) return true
  const display = runs.map(run => run.text === '\n' ? ' ' : run.text).join('').replace(/\s+/g, ' ').trim()
  if (!matchesLines(svgLines(drawn), display)) return false
  const drawnRuns = svgRuns(drawn)
  const parsed = visible(runs)
  return drawnRuns.length === parsed.length &&
    drawnRuns.every((run, i) => (!run.bold || parsed[i].bold) && (!run.italic || parsed[i].italic))
}

export function drawsRuns(drawn: Element, { runs, exact }: MarkdownCheck) {
  if (drawn instanceof HTMLElement) return sameRuns(visible(labelRuns(drawn)), visible(runs))
  const drawnRuns = svgRuns(drawn)
  const shown = visible(runs)
  if (exact) return sameRuns(drawnRuns, shown)
  return drawnRuns.length === shown.length && drawnRuns.every((run, i) =>
    run.text === shown[i].text && (!run.bold || shown[i].bold) && (!run.italic || shown[i].italic))
}

function markedContent(label: HTMLElement): string {
  let result = ''
  for (const node of label.childNodes) {
    if (node instanceof Text) result += node.data
    if (!(node instanceof HTMLElement)) continue
    if (node.matches('br')) result += '\n'
    if (node.matches('div, p') && result && !result.endsWith('\n')) result += '\n'
    const inner = markedContent(node)
    const marker = node.matches('strong, b') ? '**' : node.matches('em, i') ? '*' : ''
    result += marker && inner.trim()
      ? inner.replace(/^(\s*)([\s\S]*?)(\s*)$/, (_, start, body, end) => start + marker + body + marker + end)
      : inner
  }
  return result
}

export function svgLines(text: Element) {
  const links = [...text.children].filter(run => run.matches('a'))
  const runs = [...text.children].flatMap(run => run.matches('a') ? [...run.children] : [run])
  const normalize = (value: string) => value.replace(/\s+/g, ' ').trim()
  const rows: string[] = []
  if (runs[0]?.matches('tspan[x]') && runs.every(run => run.matches('tspan')) &&
    [text, ...links].every(parent => [...parent.childNodes].every(node => node instanceof Element || !node.textContent?.trim()))) {
    for (const run of runs) {
      if (run.hasAttribute('x')) rows.push('')
      rows[rows.length - 1] += run.textContent ?? ''
    }
  }
  return rows.length > 1 ? rows.map(normalize) : [normalize(text.textContent ?? '')]
}

export function matchingCaption(lines: string[], candidates: Iterable<string>) {
  if (lines.length === 1) return lines[0]
  let found: string | null = null
  for (const caption of candidates) {
    if (!matchesLines(lines, caption)) continue
    if (found !== null && found !== caption) return null
    found = caption
  }
  return found
}

export function matchesLines(lines: string[], expected: string) {
  let rest = expected
  for (const line of lines) {
    if (!rest.startsWith(line)) return false
    rest = rest.slice(line.length).trimStart()
  }
  return rest === ''
}

export function labelText(label: HTMLElement) {
  return content(label).replace(/\u00a0/g, ' ').trim()
}

interface LabelRead {
  text: string
  runs: () => MarkdownChar[]
  marked: () => string
  drawn: boolean
}

function readOf(label: HTMLElement): LabelRead {
  return {
    text: labelText(label),
    runs: () => labelRuns(label),
    marked: () => markedContent(label).replace(/\u00a0/g, ' ').trim(),
    drawn: drawnMarkdown.has(label),
  }
}

export function readLabel(label: HTMLElement, source: string, originalText: string, mode: LabelMode = 'plain'): string | null {
  return readFrom(readOf(label), source, originalText, mode)
}

function readFrom({ text, runs, marked, drawn }: LabelRead, source: string, originalText: string, mode: LabelMode): string | null {
  if (text === originalText) return source
  if (!text) return ''
  if (markdownSource(mode, source)) {
    const lineBreak = breakTag.exec(source)?.[0] ?? '<br>'
    if (drawn) return '`' + marked().replaceAll('\n', lineBreak) + '`'
    const written = writeMarkdown(source.slice(1, -1), runs(), lineBreak)
    return written === null ? null : '`' + written + '`'
  }
  if (mode !== 'flow') return keepWritten(source, originalText, text)
  const display = labelDisplayText(source)
  if (display !== originalText && shownText(display) === originalText) {
    return editLabelSource(source, display, keepWritten(display, originalText, text))
  }
  if (display !== originalText && originalText.replace(/[ \t]+/g, ' ') === display) {
    return editLabelSource(source, display, text.replace(/[ \t]+/g, ' '))
  }
  return editLabelSource(source, originalText, text)
}

const PROBE = '\ue000'
function sameSource(text: string) {
  return decodeEntities(text.replace(/<br\s*\/?>|\\n/gi, '\n')).replace(/\s+/g, ' ').trim()
}

function withProbe(runs: MarkdownChar[]) {
  let end = runs.length
  while (end > 0 && !runs[end - 1].text.trim()) end--
  const last = runs[end - 1] ?? { bold: false, italic: false }
  return [...runs.slice(0, end), { text: PROBE, bold: last.bold, italic: last.italic }, ...runs.slice(end)]
}

export function holdsWhole(label: HTMLElement, source: string, mode: LabelMode) {
  const read = readOf(label)
  if (!read.text) return true
  const typed = { ...read, text: read.text + PROBE, runs: () => withProbe(read.runs()), marked: () => read.marked() + PROBE }
  const back = readFrom(typed, source, read.text, mode)
  return back !== null && back.includes(PROBE) && sameSource(back.replace(PROBE, '')) === sameSource(source)
}

export function visibleText(text: string, dropsHidden = true) {
  const shown = dropsHidden ? text.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '').replace(/<(?:script|style)\b[\s\S]*$/i, '') : text
  const plain = shown.replace(/<\/?[a-z][^<>]*>/gi, '')
  return markdownRuns(plain)?.map(char => char.text).join('') ?? plain
}
