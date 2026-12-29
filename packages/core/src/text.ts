import type { LineInfo, LineKind, Span, TextEdit } from './types'

/** Split code into lines with absolute offsets. Lossless: joining `text` with '\n' at recorded offsets reproduces input. */
export function scanLines(code: string): LineInfo[] {
  const lines: LineInfo[] = []
  let start = 0
  let index = 0
  while (start <= code.length) {
    let nl = code.indexOf('\n', start)
    if (nl === -1) nl = code.length
    const text = code.slice(start, nl)
    const indent = /^[ \t]*/.exec(text)![0]
    lines.push({ index, kind: 'statement', text, start, end: nl, indent })
    index++
    if (nl === code.length) break
    start = nl + 1
  }
  return lines
}

/** Classify lines generically (frontmatter, comments, directives, header). Mutates `kind` in place. */
export function classifyLines(lines: LineInfo[]): { headerIndex: number } {
  let headerIndex = -1
  let directive = false
  let inFrontmatter = false
  let frontmatterDone = false
  let sawContent = false

  let description = false
  let lastClose = -1
  let lastBrace = -1
  for (const [index, line] of lines.entries()) {
    if (line.text.includes('}%%')) lastClose = index
    if (line.text.includes('}')) lastBrace = index
  }
  for (const [index, line] of lines.entries()) {
    const t = line.text.trim()
    if (directive || (!inFrontmatter && t.startsWith('%%{') && (t.includes('}%%') || index < lastClose))) {
      line.kind = 'directive'
      directive = !t.includes('}%%')
      continue
    }
    if (!sawContent && !frontmatterDone && t === '---') {
      if (!inFrontmatter) {
        inFrontmatter = true
        line.kind = 'frontmatter'
        continue
      } else {
        inFrontmatter = false
        frontmatterDone = true
        line.kind = 'frontmatter'
        continue
      }
    }
    if (inFrontmatter) {
      line.kind = 'frontmatter'
      continue
    }
    if (!description && t === '') {
      line.kind = 'blank'
      continue
    }
    if (t.startsWith('%%')) {
      line.kind = 'comment'
      continue
    }
    if (headerIndex === -1) {
      line.kind = 'header'
      headerIndex = line.index
      sawContent = true
      continue
    }
    if (description || (/^accDescr\s*\{/.test(t) && index <= lastBrace)) {
      line.kind = 'comment'
      description = !t.includes('}')
      continue
    }
    line.kind = 'statement'
    sawContent = true
  }
  return { headerIndex }
}

/** Apply edits (non-overlapping) and return new text plus the inverse edits (for undo). */
export function applyEdits(code: string, edits: TextEdit[]): { text: string; inverse: TextEdit[] } {
  const sorted = [...edits].sort((a, b) => a.start - b.start)
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].start < sorted[i - 1].end) {
      throw new Error('Overlapping text edits')
    }
  }
  let out = ''
  let pos = 0
  const inverse: TextEdit[] = []
  let delta = 0
  for (const e of sorted) {
    out += code.slice(pos, e.start)
    out += e.text
    inverse.push({ start: e.start + delta, end: e.start + delta + e.text.length, text: code.slice(e.start, e.end) })
    delta += e.text.length - (e.end - e.start)
    pos = e.end
  }
  out += code.slice(pos)
  return { text: out, inverse }
}

const inWord = (text = '') => /^[\p{L}\p{N}_]/u.test(text)

export function touchesWord(code: string, own: TextEdit, other: TextEdit) {
  const text = code.slice(own.start, own.end) || own.text
  let { start, end } = own
  if (inWord(text[0])) while (inWord(code[start - 1])) start--
  if (inWord(text.at(-1))) while (inWord(code[end])) end++
  if (other.start < end && other.end > start) return true
  return (other.start === end && inWord(text.at(-1)) && inWord(other.text[0])) ||
    (other.end === start && inWord(other.text.at(-1)) && inWord(text[0]))
}

export function slideClear(code: string, edit: TextEdit, own: TextEdit[]): TextEdit {
  const removed = code.slice(edit.start, edit.end)
  const movable = edit.text ? !removed
    : removed.includes('\n') && !own.some(o => code.slice(o.start, o.end).trim() === removed.trim())
  const clear = (at: TextEdit) => !own.some(o => touchesWord(code, o, at))
  if (!movable) return edit
  for (const left of [true, false]) {
    let at = edit
    while (!clear(at)) {
      const turning = at.text || code.slice(at.start, at.end)
      const turned = left ? turning[turning.length - 1] : turning[0]
      if ((left ? code[at.start - 1] : code[at.end]) !== turned) break
      const step = left ? -1 : 1
      const text = at.text && (left ? turned + at.text.slice(0, -1) : at.text.slice(1) + turned)
      at = { start: at.start + step, end: at.end + step, text }
    }
    if (clear(at)) return at
  }
  return edit
}

export function moveEdits(edits: TextEdit[], past: TextEdit[], ties: 'after' | 'before'): TextEdit[] | null {
  const moved: TextEdit[] = []
  for (const edit of edits) {
    let shift = 0
    for (const other of past) {
      if (other.end <= edit.start && (ties === 'after' || edit.end > other.start)) shift += other.text.length - (other.end - other.start)
      else if (other.start < edit.end) return null
    }
    moved.push({ ...edit, start: edit.start + shift, end: edit.end + shift })
  }
  return moved.sort((a, b) => a.start - b.start || a.end - b.end)
}

/** Minimal single-edit diff between two versions (common prefix/suffix trim). */
export function diffText(oldText: string, newText: string): TextEdit | null {
  if (oldText === newText) return null
  let p = 0
  const oLen = oldText.length
  const nLen = newText.length
  const min = Math.min(oLen, nLen)
  while (p < min && oldText[p] === newText[p]) p++
  let so = oLen
  let sn = nLen
  while (so > p && sn > p && oldText[so - 1] === newText[sn - 1]) {
    so--
    sn--
  }
  return { start: p, end: so, text: newText.slice(p, sn) }
}

export function spanContains(span: Span, offset: number): boolean {
  return offset >= span.start && offset <= span.end
}

/** Map a position through a set of edits (for keeping selections stable). */
export function mapOffset(offset: number, edits: TextEdit[]): number {
  let result = offset
  for (const e of [...edits].sort((a, b) => a.start - b.start)) {
    if (e.end <= offset) {
      result += e.text.length - (e.end - e.start)
    } else if (e.start < offset) {
      result = e.start + e.text.length
    }
  }
  return result
}

export function withoutSemicolon(text: string) {
  return text.trimEnd().replace(/;$/, '').trimEnd()
}

export function mentions(texts: string[], name: string) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const word = new RegExp(`(?<![\\p{L}\\p{N}_-])${escaped}(?![\\p{L}\\p{N}_-])`, 'u')
  return texts.some(text => word.test(text))
}

export function survivingDeclarations(
  doomed: Set<number>,
  entities: { id: string; refLines: number[] }[],
  prefix: string,
) {
  const replacements = new Map<number, string[]>()
  for (const { id, refLines } of entities) {
    if (!refLines.length || !refLines.every(index => doomed.has(index))) continue
    const first = refLines[0]
    const names = replacements.get(first) ?? []
    names.push(prefix + id)
    replacements.set(first, names)
  }
  return replacements
}

export function deleteLines(lines: LineInfo[], doomed: Set<number>, replacements?: Map<number, string[]>): TextEdit[] {
  const edits: TextEdit[] = []
  for (let i = 0; i < lines.length; i++) {
    if (!doomed.has(i)) continue
    const first = lines[i]
    const names = replacements?.get(i)
    if (names) {
      const newline = first.text.endsWith('\r') ? '\r\n' : '\n'
      const end = first.end - (newline.length - 1)
      edits.push({ start: first.start + first.indent.length, end, text: names.join(newline + first.indent) })
      continue
    }
    while (doomed.has(i + 1) && !replacements?.has(i + 1)) i++
    const next = lines[i + 1]
    edits.push(next
      ? { start: first.start, end: next.start, text: '' }
      : { start: Math.max(0, first.start - 1), end: lines[i].end, text: '' })
  }
  return edits
}

export function composeEdits(before: string, after: string, steps: readonly TextEdit[][]): TextEdit[] {
  if (steps.length === 1) return steps[0]
  let kept = [{ start: 0, end: before.length, original: 0 }]
  for (const edits of steps) {
    for (const edit of [...edits].sort((a, b) => a.start - b.start).reverse()) {
      const delta = edit.text.length - (edit.end - edit.start)
      kept = kept.flatMap(({ start, end, original }) => {
        const spans = []
        if (start < edit.start) spans.push({ start, end: Math.min(end, edit.start), original })
        if (end > edit.end) {
          const from = Math.max(start, edit.end)
          spans.push({ start: from + delta, end: end + delta, original: original + from - start })
        }
        return spans
      })
    }
  }
  const edits: TextEdit[] = []
  let source = 0
  let target = 0
  kept.push({ start: after.length, end: after.length, original: before.length })
  for (const { start, end, original } of kept) {
    const text = after.slice(target, start)
    if (before.slice(source, original) !== text) edits.push({ start: source, end: original, text })
    source = original + end - start
    target = end
  }
  return edits
}
