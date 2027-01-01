import type { LineItem, LiOpContext } from './index'

export function addPacketField({ code, graph, lines }: LiOpContext, anchor?: LineItem, width = 32) {
  if (!Number.isSafeInteger(width) || width < 1 || width > 1024) return null
  if (anchor && !graph.items.includes(anchor)) return null
  if (code.includes('%%{') || !/^\s*packet(?:-beta)?\s*(?:%%[^\r\n]*)?$/.test(lines[graph.headerLine].text)) return null
  for (let i = 0; i < code.length; i++) if (code[i] === '\r' && code[i + 1] !== '\n') return null
  let next = 0
  let last: LineItem | undefined
  let selectedField = false
  const names = new Set<string>()
  for (const item of graph.items) {
    if (/^title[ \t]/.test(item.text)) continue
    const field = /^(?:(\d+)(?:\s*-\s*(\d+))?|\+(\d+))\s*:\s*"([^"\\\r\n]*)"\s*(?:%%.*)?$/.exec(item.text)
    if (!field) return null
    if (field.slice(1, 4).some(value => value && value.length > 1 && value[0] === '0')) return null
    const start = field[3] ? next : Number(field[1])
    const end = field[3] ? start + Number(field[3]) - 1 : Number(field[2] ?? field[1])
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start !== next || end < start || !Number.isSafeInteger(end + width)) return null
    names.add(field[4].replace(/\s+/g, ' ').trim())
    next = end + 1
    last = item
    if (item === anchor) selectedField = true
  }
  if (anchor && !selectedField) return null
  const line = lines[last?.lineIndex ?? graph.headerLine]
  const previous = code.lastIndexOf('\n', line.end - 1)
  const newline = code[line.end - 1] === '\r' || (line.end === code.length && previous > 0 && code[previous - 1] === '\r') ? '\r\n' : '\n'
  let name = 'New Field'
  for (let n = 2; names.has(name); n++) name = `New Field ${n}`
  const at = line.end > 0 && code[line.end - 1] === '\r' ? line.end - 1 : line.end
  const range = width === 1 ? `${next}` : `${next}-${next + width - 1}`
  return { edits: [{ start: at, end: at, text: `${newline}${line.indent}${range}: "${name}"` }], created: [`item:${line.index + 1}`] }
}
