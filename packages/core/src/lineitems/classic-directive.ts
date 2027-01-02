import type { LineInfo } from '../types'

export function hasHiddenDirectiveStatement(lines: readonly LineInfo[]) {
  let directive = false
  for (const line of lines) {
    const text = line.text.trim()
    if (directive || text.startsWith('%%{')) {
      const end = text.indexOf('}%%', directive ? 0 : 3)
      if (end < 0) { directive = true; continue }
      directive = false
      if (text.slice(end + 3).trim()) return true
      continue
    }
    if (!text.startsWith('%%') && text.includes('%%{')) return true
  }
  return directive
}

export function hasMultilineQuote(lines: readonly LineInfo[]) {
  for (const line of lines) {
    if (line.kind !== 'statement' || /^\s*(?:#|title\b|accTitle\s*:|accDescr\s*:)/i.test(line.text)) continue
    let quoted = false
    for (const char of line.text) {
      if (char === '"') quoted = !quoted
    }
    if (quoted) return true
  }
  return false
}
