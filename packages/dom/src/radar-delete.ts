export function isSingleRadarRow(text: string): boolean {
  if (!/^(?:axis|curve)\s/.test(text)) return true
  if (!/^(?:axis|curve)\s+[A-Za-z_][A-Za-z0-9_-]*\s*\[/.test(text)) return false
  let depth = 0
  let quoted = false
  for (const ch of text) {
    if (ch === '\\') return false
    if (ch === '"') quoted = !quoted
    else if (!quoted && (ch === '[' || ch === '{')) depth++
    else if (!quoted && (ch === ']' || ch === '}')) { if (--depth < 0) return false }
    else if (!quoted && depth === 0 && ch === ',') return false
  }
  return !quoted && depth === 0
}
