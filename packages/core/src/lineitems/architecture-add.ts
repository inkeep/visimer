import type { LiOpContext, LineItem } from './index'

export function addArchitectureService(ctx: LiOpContext, item: LineItem | undefined, place: 'childOf' | 'after') {
  const group = /^group\s+([\w-]+)(?:\([^)]*\))?\[[^\]]+\](?:\s+in\s+[\w-]+)?$/.exec(item?.text ?? '')
  const service = /^service\s+([\w-]+)(?:\([^)]*\))?\[[^\]]+\](?:\s+in\s+([\w-]+))?$/.exec(item?.text ?? '')
  const parent = place === 'childOf' ? group?.[1] : service?.[2]
  if (item && ((place === 'childOf' && !group) || (place === 'after' && !service))) return null
  const anchor = group?.[1] ?? service?.[1]
  if (anchor && ctx.lines.filter(line => /^\s*(?:group|service|junction)\s+([\w-]+)/.exec(line.text)?.[1] === anchor).length !== 1) return null
  if (parent && (ctx.lines.filter(line => /^\s*group\s+([\w-]+)/.exec(line.text)?.[1] === parent).length !== 1 || ctx.lines.filter(line => /^\s*(?:group|service|junction)\s+([\w-]+)/.exec(line.text)?.[1] === parent).length !== 1)) return null
  const taken = new Set(ctx.code.match(/[A-Za-z_][\w-]*/g) ?? [])
  let id = 'newService'
  for (let n = 2; taken.has(id); n++) id = `newService${n}`
  const labels = new Set(ctx.graph.items.map(row => row.label?.replace(/\s+/g, ' ').trim()))
  let label = 'New service'
  for (let n = 2; labels.has(label); n++) label = `New service ${n}`
  const line = item ? ctx.lines[item.lineIndex] : ctx.lines[ctx.graph.lastContentLine]
  const newline = ctx.code.includes('\r\n') ? '\r\n' : '\n'
  const end = line.end - (line.text.endsWith('\r') ? 1 : 0)
  return { edits: [{ start: end, end, text: `${newline}${line.indent}service ${id}(server)[${label}]${parent ? ` in ${parent}` : ''}` }], created: [`item:${line.index + 1}`] }
}
