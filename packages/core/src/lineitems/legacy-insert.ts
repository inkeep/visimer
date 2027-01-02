import type { LiOpContext } from './index'
import { parseSankeyRow } from './label'
import { addQuadrantPoint, quadrantInventory, quadrantMetadata, quadrantPoint } from './quadrant-insert'
import { addSankeyFlow } from './sankey-insert'
import { addGitGraphCommit } from './gitgraph-insert'

export function addLegacyItem(ctx: LiOpContext) {
  const { graph } = ctx
  const addFirst = (text: string, indent = '  ') => {
    const header = ctx.lines.slice(graph.headerLine).reverse().find(line => line.kind !== 'blank')!
    const suffix = header.text.endsWith('\r') ? '\r' : ''
    const newline = suffix ? '\n' : ctx.code.includes('\r\n') ? '\r\n' : '\n'
    return { edits: [{ start: header.end, end: header.end, text: `${newline}${indent}${text}${suffix}` }], created: [`item:${header.index + 1}`] }
  }
  if (graph.typeId === 'quadrant') {
    const occupied = quadrantInventory(ctx, true)
    if (!occupied) return null
    const after = [...graph.items].reverse().find(item => !quadrantMetadata.test(item.text) && quadrantPoint.test(item.text))?.entityId
    if (!after) {
      if (occupied.length) return null
      return addFirst('New point: [0.5, 0.5]')
    }
    return addQuadrantPoint(ctx, { type: 'quadrant.addPoint', after, x: 0.5, y: 0.5 }, true) ??
      addQuadrantPoint(ctx, { type: 'quadrant.addPoint', after }, true)
  }
  if (graph.typeId === 'sankey') {
    if (!graph.items.length) {
      if (!/^\s*sankey(?:-beta)?\s*(?:%%[^\r\n]*)?$/.test(ctx.lines[graph.headerLine].text) || ctx.lines.some(line => line.index > graph.headerLine && line.kind !== 'blank' && (line.kind !== 'comment' || !/^\s*%%(?!\{)/.test(line.text)))) return null
      return addFirst('Source,Target,10', '')
    }
    const used = new Set(graph.items.flatMap(item => {
      const row = parseSankeyRow(item.text)
      return row ? [row.source, row.target] : []
    }))
    let n = 1, source = 'Source', target = 'Target'
    const conflicts = (candidate: string) => [...used].some(name => {
      const normalized = name.replace(/\s+/g, ' ').trim()
      return normalized === candidate || (normalized.startsWith(candidate + ' ') && /\d/.test(normalized.slice(candidate.length))) || (candidate.startsWith(normalized + ' ') && /\d/.test(candidate.slice(normalized.length)))
    })
    while (conflicts(source) || conflicts(target)) { n++; source = `Source${n}`; target = `Target${n}` }
    return addSankeyFlow(ctx, { type: 'sankey.addFlow', source, target, value: 10 }, false)
  }
  if (graph.typeId === 'gitgraph') {
    const after = [...graph.items].reverse().find(item => /^(?:branch|checkout|switch|merge|commit|cherry-pick)\b/.test(item.text))?.entityId
    if (!after) {
      if (!/^\s*gitGraph(?:\s+(?:LR|TB|BT))?\s*:?\s*(?:%%[^\r\n]*)?$/i.test(ctx.lines[graph.headerLine].text) || ctx.lines.some(line => line.index > graph.headerLine && line.kind !== 'blank' && !(line.kind === 'comment' && /^\s*%%(?!\{)/.test(line.text)) && !(line.kind === 'statement' && /^\s*acc(?:Title|Descr)\s*:/i.test(line.text)))) return null
      return addFirst('commit')
    }
    const result = addGitGraphCommit(ctx, { type: 'gitgraph.addCommit', after }, true, true)
    if (!result) return null
    return { ...result, edits: result.edits.map(edit => ({ ...edit, text: edit.text.replace(/commit id: "New commit(?: \d+)?"/, 'commit') })) }
  }
  return null
}
