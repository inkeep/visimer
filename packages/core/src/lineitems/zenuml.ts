import type { LineInfo, TextEdit } from '../types'
import type { LiOpContext, LineItem, LineItemOp, LineItemsGraph } from './index'

const name = '[A-Za-z_][A-Za-z0-9_]*'
const participant = new RegExp(`^(?:@[A-Za-z]+\\s+)?(${name})(?:\\s+as\\s+(?:"([A-Za-z0-9_ .-]+)"|(${name})))?$`)
const message = new RegExp(`^(${name})\\s*->\\s*(${name})\\s*:([\\s\\S]*)$`)
const reserved = /^(?:as|group|new|return|if|else|while|for|forEach|foreach|loop|opt|par|try|catch|finally|critical|section|frame|ref|const|readonly|static|await|true|false|null|nil|title|participant)$/i
const safeMessage = (text: string) => !!text.trim() && !/[\x00-\x1f\x7f-\x9f\u2028\u2029<>&#{}\\`]/.test(text) &&
  !text.includes('//') && !text.includes('%%') && (text.match(/"/g)?.length ?? 0) % 2 === 0

export function zenumlGraph(lines: LineInfo[], headerLine: number): LineItemsGraph {
  const items: LineItem[] = []
  const ids = new Set<string>()
  const labels = new Set<string>()
  let messages = false
  let unsafe = false
  for (const line of lines.slice(headerLine + 1)) {
    const raw = line.text.endsWith('\r') ? line.text.slice(0, -1) : line.text
    if (/[\x00-\x08\x0a-\x1f\x7f-\x9f\u2028\u2029]/.test(raw)) { unsafe = true; break }
    const text = raw.trim()
    if (!text || line.kind === 'comment' || text.startsWith('//')) continue
    const p = participant.exec(text)
    const m = message.exec(text)
    if (p && !messages && !reserved.test(p[1]) && (!p[3] || !reserved.test(p[3]))) {
      const label = (p[2] ?? p[3] ?? p[1]).trim()
      if (!label || ids.has(p[1]) || labels.has(label)) { unsafe = true; break }
      ids.add(p[1]); labels.add(label)
      items.push({ entityId: `item:${line.index}`, text, label, matchText: label, lineIndex: line.index })
    } else if (m && safeMessage(m[3].trim()) && ids.has(m[1]) && ids.has(m[2])) {
      messages = true
      const label = m[3].trim()
      if (!label || labels.has(label)) { unsafe = true; break }
      labels.add(label)
      items.push({ entityId: `item:${line.index}`, text, label, matchText: label, lineIndex: line.index })
    } else { unsafe = true; break }
  }
  return { typeId: 'zenuml', headerLine, items: unsafe ? [] : items, lastContentLine: lines.length - 1, addTemplate: '' }
}

export function zenumlOp(ctx: LiOpContext, op: LineItemOp): { edits: TextEdit[]; created?: string[] } | null {
  if (op.type !== 'li.setLabel' && op.type !== 'li.addItem') return null
  const item = ctx.graph.items.find(row => row.entityId === (op.type === 'li.setLabel' ? op.itemId : op.after))
  if (!item) return null
  const p = participant.exec(item.text); const m = message.exec(item.text)
  const line = ctx.lines[item.lineIndex]
  const at = line.start + line.indent.length
  if (op.type === 'li.setLabel') {
    const label = op.label.trim()
    if (!label || ctx.graph.items.some(row => row !== item && row.label === label)) return null
    if (label === item.label) return { edits: [] }
    if (p) {
      if (!/^[A-Za-z0-9_ .-]+$/.test(label) || (p[3] && (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(label) || reserved.test(label)))) return null
      if (p[2] || p[3]) {
        const start = item.text.lastIndexOf(item.label!)
        return { edits: [{ start: at + start, end: at + start + item.label!.length, text: label }] }
      }
      return { edits: [{ start: at + item.text.length, end: at + item.text.length, text: ` as "${label}"` }] }
    }
    if (m) {
      if (!safeMessage(label)) return null
      const start = item.text.lastIndexOf(item.label!)
      return { edits: [{ start: at + start, end: at + start + item.label!.length, text: label }] }
    }
    return null
  }
  if (!op.after || op.text !== undefined) return null
  const newline = ctx.code.includes('\r\n') ? '\r\n' : '\n'
  let value: string
  if (p) {
    const taken = new Set(ctx.code.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? [])
    value = 'NewParticipant'
    for (let n = 2; taken.has(value); n++) value = `NewParticipant${n}`
  } else if (m) {
    let label = 'New message'
    for (let n = 2; ctx.graph.items.some(row => row.label === label); n++) label = `New message ${n}`
    value = `${m[1]}->${m[2]}: ${label}`
  } else return null
  const end = line.end - (line.text.endsWith('\r') ? 1 : 0)
  return { edits: [{ start: end, end, text: `${newline}${line.indent}${value}` }], created: [`item:${line.index + 1}`] }
}
