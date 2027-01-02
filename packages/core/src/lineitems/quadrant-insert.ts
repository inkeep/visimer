import type { LiOpContext } from './index'

export type QuadrantInsertOp = { type: 'quadrant.addPoint'; after: string; x?: number; y?: number }

export const quadrantPoint = /^([^:\r\n]*[^:\s])(?::::[\w-]+)?[ \t]*:[ \t]*\[[ \t]*(\d+(?:\.\d+)?|\.\d+)[ \t]*,[ \t]*(\d+(?:\.\d+)?|\.\d+)[ \t]*\][ \t]*(?:%%[^\r\n]*)?$/
export const quadrantMetadata = /^(?:title\s|[xy]-axis\s|quadrant-[1-4]\s|classDef\s|acc(?:Title|Descr)\s*:)/i

export function quadrantInventory(ctx: LiOpContext, allowMetadata = false) {
  if (ctx.graph.typeId !== 'quadrant' || !/^\s*quadrantChart\s*(?:%%[^\r\n]*)?$/.test(ctx.lines[ctx.graph.headerLine].text)) return null
  if (ctx.lines.some(line => (!allowMetadata && (line.kind === 'frontmatter' || line.kind === 'directive')) || ((line.kind === 'frontmatter' || line.kind === 'directive' || /^\s*classDef\s/i.test(line.text)) && /\b(?:point)?radius\s*:/i.test(line.text)))) return null
  const occupied: [number, number][] = []
  for (const line of ctx.lines) {
    if (line.index <= ctx.graph.headerLine || line.kind === 'blank') continue
    if (line.kind === 'comment') { if (!/^\s*%%(?!\{)/.test(line.text)) return null; continue }
    if (line.kind !== 'statement') return null
    const text = line.text.trim()
    if (text.includes(';')) return null
    if (quadrantMetadata.test(text)) continue
    const match = quadrantPoint.exec(text)
    if (!match || Number(match[2]) > 1 || Number(match[3]) > 1 || /^\s/u.test(line.text.slice(line.indent.length))) return null
    occupied.push([Number(match[2]), Number(match[3])])
  }
  return occupied
}

export function addQuadrantPoint(ctx: LiOpContext, op: QuadrantInsertOp, allowMetadata = false) {
  const occupied = quadrantInventory(ctx, allowMetadata)
  if (!occupied) return null
  const row = ctx.graph.items.find(item => item.entityId === op.after)
  if (!row || quadrantMetadata.test(row.text) || !row.label || ctx.graph.items.filter(item => item.label === row.label).length !== 1) return null
  const anchor = quadrantPoint.exec(row.text)
  if (!anchor || Number(anchor[2]) > 1 || Number(anchor[3]) > 1) return null
  const x = Number(anchor[2]), y = Number(anchor[3])
  const candidates = [[0.2, 0], [-0.2, 0], [0, 0.2], [0, -0.2]]
    .map(([dx, dy]) => [Math.round((x + dx) * 1000) / 1000, Math.round((y + dy) * 1000) / 1000])
    .sort(([a, b], [c, d]) => Number((c < 0.5) === (x < 0.5) && (d < 0.5) === (y < 0.5)) - Number((a < 0.5) === (x < 0.5) && (b < 0.5) === (y < 0.5)))
  if ((op.x === undefined) !== (op.y === undefined)) return null
  const positions = op.x === undefined || op.y === undefined ? candidates : [[op.x, op.y]]
  const chosen = positions.find(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && a >= 0 && a <= 1 && b >= 0 && b <= 1 && !/[eE]/.test(String(a) + String(b)) && occupied.every(([c, d]) => Math.hypot(a - c, b - d) >= 0.16))
  if (!chosen) return null
  const names = new Set(ctx.graph.items.map(item => item.label))
  let name = 'New point'
  for (let n = 2; names.has(name); n++) name = `New point ${n}`
  const line = ctx.lines[row.lineIndex]
  const suffix = line.text.endsWith('\r') ? '\r' : ''
  const newline = suffix ? '\n' : ctx.code.includes('\r\n') ? '\r\n' : '\n'
  return { edits: [{ start: line.end, end: line.end, text: `${newline}${line.indent}${name}: [${chosen[0]}, ${chosen[1]}]${suffix}` }], created: [`item:${row.lineIndex + 1}`] }
}
