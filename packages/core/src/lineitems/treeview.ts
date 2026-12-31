import type { LiOpContext, LineItem } from './index'

const safeName = /^[\p{L}\p{N}_. -]+$/u
const needsQuotes = (name: string) => /\s/.test(name) || /^(?:title|treeView(?:-beta)?)(?:\s|$)/.test(name)

export function treeLabel(text: string) {
  if (text.includes('\r') || text.includes('\n')) return null
  let start = 0
  while ('│┃ '.includes(text[start] ?? '\0')) start++
  const boxed = '├└┣┗'.includes(text[start] ?? '\0')
  if (boxed) {
    start++
    while ('─━'.includes(text[start] ?? '\0')) start++
    while (text[start] === ' ' || text[start] === '\t') start++
  } else start = 0
  const quote = text[start] === '"' || text[start] === "'" ? text[start++] : ''
  let end = start
  if (quote) {
    end = text.indexOf(quote, start)
    if (end < 0) return null
  } else {
    if (text.startsWith(':::', start) || text.startsWith('icon(', start) || text.startsWith('##', start)) return null
    while (end < text.length) {
      if ((text[end] === ' ' || text[end] === '\t') &&
        (text.startsWith(':::', end + 1) || text.startsWith('icon(', end + 1) || text.startsWith('##', end + 1) || text.startsWith('%%', end + 1))) break
      end++
    }
    while (end > start && (text[end - 1] === ' ' || text[end - 1] === '\t')) end--
  }
  const raw = text.slice(start, end)
  const directory = raw.endsWith('/')
  const label = raw.endsWith('/') ? raw.slice(0, -1) : raw
  const rest = text.slice(end + (quote ? 1 : 0))
  if (quote && rest.startsWith('/')) return null
  if (rest.trim() && !/^[ \t]+(?::::|icon\(|##|%%)/.test(rest)) return null
  return label ? { start, end: end - (directory ? 1 : 0), label, directory, quoted: !!quote, boxed } : null
}

export function renameTreeItem(ctx: LiOpContext, item: LineItem, label: string) {
  const target = treeLabel(item.text)
  if (!target || !safeName.test(label)) return null
  const line = ctx.lines[item.lineIndex]
  const quote = !target.quoted && needsQuotes(label)
  if (quote && /[ \t]+\r?$/.test(line.text)) return null
  const start = line.start + line.indent.length + target.start
  const end = line.start + line.indent.length + target.end + (quote && target.directory ? 1 : 0)
  return [{ start, end, text: quote ? `"${label}${target.directory ? '/' : ''}"` : label }]
}

export function addTreeItem(ctx: LiOpContext, item: LineItem, place: 'childOf' | 'after', text?: string) {
  const { lines, graph } = ctx
  if (graph.items.some(row => !treeLabel(row.text) || treeLabel(row.text)?.boxed) ||
      lines.some(line => line.kind === 'statement' && /[ \t]+\r?$/.test(line.text))) return null
  const target = treeLabel(item.text)
  if (!target) return null
  const labels = new Set(graph.items.map(row => row.label))
  let name = text ?? 'New-item'
  if (text === undefined) {
    for (let suffix = 2; labels.has(name); suffix++) name = `New-item-${suffix}`
  }
  if (!safeName.test(name) || name.trim() !== name) return null
  const index = graph.items.indexOf(item)
  const indent = lines[item.lineIndex].indent
  if (lines.some(line => line.indent.includes('\t'))) return null
  const rest = graph.items.slice(index + 1)
  const end = rest.findIndex(row => lines[row.lineIndex].indent.length <= indent.length)
  const descendants = end < 0 ? rest : rest.slice(0, end)
  if (place === 'childOf' && !target.directory && !descendants.length) return null
  const childIndents = descendants.map(row => lines[row.lineIndex].indent).filter(value => value.length > indent.length)
  const childIndent = childIndents.sort((a, b) => a.length - b.length)[0] ?? indent + '  '
  const last = descendants.at(-1) ?? item
  const anchor = lines[last.lineIndex]
  const written = needsQuotes(name) ? `"${name}"` : name
  const prefix = anchor.text.endsWith('\r') ? '\n' : ctx.code.includes('\r\n') ? '\r\n' : '\n'
  const suffix = anchor.text.endsWith('\r') ? '\r' : ''
  return { edits: [{ start: anchor.end, end: anchor.end, text: `${prefix}${place === 'after' ? indent : childIndent}${written}${suffix}` }], created: [`item:${last.lineIndex + 1}`] }
}
