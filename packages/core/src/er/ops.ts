import { literalLabel, quotedLabel } from '../flowchart/label'
import { attributeCells, editAttributeCell, type ErAttributeCell } from './attribute'
import { deleteLines, mentions } from '../text'
import type { LineInfo, TextEdit } from '../types'
import type { ErGraph, ErRelation } from './graph'
import { entityNames, plainEntityName, writtenEntity } from './names'
import type { ErStmt } from './parse'

export type ErCardinality = 'zero-or-one' | 'exactly-one' | 'zero-or-more' | 'one-or-more'

const LEFT_GLYPHS: Record<ErCardinality, string> = {
  'zero-or-one': '|o',
  'exactly-one': '||',
  'zero-or-more': '}o',
  'one-or-more': '}|',
}
const RIGHT_GLYPHS: Record<ErCardinality, string> = {
  'zero-or-one': 'o|',
  'exactly-one': '||',
  'zero-or-more': 'o{',
  'one-or-more': '|{',
}

export function cardinalityFromGlyph(glyph: string): ErCardinality {
  for (const [k, v] of Object.entries(LEFT_GLYPHS)) if (v === glyph) return k as ErCardinality
  for (const [k, v] of Object.entries(RIGHT_GLYPHS)) if (v === glyph) return k as ErCardinality
  return 'exactly-one'
}

export type ErOp =
  | { type: 'er.addEntity'; name?: string }
  | { type: 'er.connect'; source: string; target: string; label?: string }
  | { type: 'er.renameEntity'; id: string; name: string }
  | { type: 'er.setCardinality'; relId: string; side: 'left' | 'right'; card: ErCardinality }
  | { type: 'er.setIdentifying'; relId: string; identifying: boolean }
  | { type: 'er.setRelationLabel'; relId: string; label: string }
  | { type: 'er.addAttribute'; id: string; text?: string }
  | { type: 'er.setAttributeCell'; id: string; attrLine: number; cell: ErAttributeCell; value: string }
  | { type: 'er.setAttributeText'; id: string; attrLine: number; text: string }
  | { type: 'er.deleteEntity'; id: string }
  | { type: 'er.deleteRelation'; relId: string }

export interface ErOpContext {
  code: string
  lines: LineInfo[]
  graph: ErGraph
}

export interface ErOpResult {
  edits: TextEdit[]
  created?: string[]
}

function bodyIndent(ctx: ErOpContext): string {
  for (const line of ctx.lines) {
    if (line.kind === 'statement' && line.index !== ctx.graph.headerLine && line.text.trim() !== '') {
      return line.indent
    }
  }
  return '  '
}

function insertAfterLine(ctx: ErOpContext, lineIndex: number, texts: string[]): TextEdit {
  const line = ctx.lines[lineIndex]
  return { start: line.end, end: line.end, text: texts.map((t) => `\n${t}`).join('') }
}

function deleteLine(ctx: ErOpContext, lineIndex: number): TextEdit {
  const line = ctx.lines[lineIndex]
  if (line.end < ctx.code.length) return { start: line.start, end: line.end + 1, text: '' }
  if (line.start > 0) return { start: line.start - 1, end: line.end, text: '' }
  return { start: line.start, end: line.end, text: '' }
}

function findRelation(graph: ErGraph, relId: string): ErRelation | null {
  return graph.relations.find((r) => r.entityId === relId) ?? null
}

function relationLabel(value: string, original = '') {
  const text = value.trim()
  return '"' + (text && quotedLabel(original, text)) + '"'
}

function deleteEntityLines(ctx: ErOpContext, doomed: Set<number>, removed?: string) {
  const sites = entityNames(ctx.graph, ctx.lines)
  const declarations = new Map<number, string[]>()
  for (const { id } of ctx.graph.entities) {
    if (id === removed) continue
    const own = sites.filter(site => site.id === id)
    const lost = own.filter(site => doomed.has(site.lineIndex))
    const kept = own.filter(site => !doomed.has(site.lineIndex))
    const classes = new Set(lost.flatMap(site => site.classes))
    for (const name of kept.flatMap(site => site.classes)) classes.delete(name)
    if (!lost.length || (kept.length && !classes.size)) continue
    const at = lost[0].lineIndex
    const text = writtenEntity(sites, id) + (classes.size ? ':::' + [...classes].join(',') : '')
    declarations.set(at, [...declarations.get(at) ?? [], text])
  }
  return { edits: deleteLines(ctx.lines, doomed, declarations) }
}

function declarations(graph: ErGraph, id: string) {
  return [...graph.statements.values()].filter(stmt => stmt.kind === 'entityDecl').filter(stmt => stmt.id === id)
}

function unreadMention(ctx: ErOpContext, id: string, kinds: ErStmt['kind'][], doomed?: Set<number>) {
  const unread = [...ctx.graph.statements.values()].filter(stmt => kinds.includes(stmt.kind) && !doomed?.has(stmt.lineIndex))
  return mentions(unread.map(stmt => ctx.lines[stmt.lineIndex].text), id)
}

export function compileErOp(ctx: ErOpContext, op: ErOp): ErOpResult | null {
  const { graph, lines } = ctx

  switch (op.type) {
    case 'er.addEntity': {
      const existing = new Set(graph.entities.map((e) => e.id))
      const name = op.name === undefined ? undefined : literalLabel(op.name)
      if (name !== undefined && !name.trim()) return null
      let id = name && plainEntityName(name) ? name : ''
      if (!id || existing.has(id)) {
        let i = 1
        while (existing.has(`ENTITY${i}`)) i++
        id = `ENTITY${i}`
      }
      const alias = name && name !== id ? '["' + name + '"]' : ''
      const indent = bodyIndent(ctx)
      return {
        edits: [insertAfterLine(ctx, graph.lastContentLine, [`${indent}${id}${alias} {`, `${indent}  string id`, `${indent}}`])],
        created: [`entity:${id}`],
      }
    }

    case 'er.connect': {
      if (!graph.entityById.has(op.source) || !graph.entityById.has(op.target)) return null
      let after = graph.lastContentLine
      let found = -1
      for (const id of [op.source, op.target]) {
        const e = graph.entityById.get(id)
        if (!e) continue
        for (const li of e.refLines) found = Math.max(found, e.block && li === e.block.open ? e.block.close : li)
      }
      if (found >= 0) after = found
      const indent = lines[after].kind === 'statement' ? lines[after].indent : bodyIndent(ctx)
      const label = op.label === undefined ? 'relates' : relationLabel(op.label)
      if (!label) return null
      const sites = entityNames(graph, lines)
      const occ = graph.relations.filter((r) => r.source === op.source && r.target === op.target).length
      return {
        edits: [insertAfterLine(ctx, after, [`${indent}${writtenEntity(sites, op.source)} ||--o{ ${writtenEntity(sites, op.target)} : ${label}`])],
        created: [`erel:${op.source}->${op.target}#${occ}`],
      }
    }

    case 'er.renameEntity': {
      const e = graph.entityById.get(op.id)
      if (!e) return null
      if (!op.name.trim() || /[\r\n]/.test(op.name)) return null
      const name = literalLabel(op.name, e.decl?.alias ?? '', 'formulas')
      const unread = unreadMention(ctx, e.id, ['passthrough', 'unknown'])
      const sites = entityNames(graph, lines)
      const own = sites.filter(site => site.id === e.id)
      if (e.decl?.alias == null && !unread && own.some(site => site.quoted) && name === op.name && !/["%\\]/.test(name) && !graph.entityById.has(name)) {
        return { edits: own.map(site => ({ ...site.inner, text: site.quoted || plainEntityName(name) ? name : `"${name}"` })) }
      }
      if (e.decl?.alias != null || unread || !plainEntityName(name)) {
        const alias = `["${name}"]`
        if (e.decl) {
          const start = e.decl.idSpan.end + (ctx.code[e.decl.idSpan.end] === '"' ? 1 : 0)
          const end = e.decl.alias === null ? start : ctx.code.indexOf(']', start) + 1
          return { edits: [{ start, end, text: alias }] }
        }
        const line = lines[e.firstRefLine]
        return { edits: [insertAfterLine(ctx, line.index, [`${line.indent}${writtenEntity(sites, e.id)}${alias}`])] }
      }
      if (graph.entityById.has(name)) return null
      return { edits: own.map(site => ({ ...site.inner, text: name })) }
    }

    case 'er.setCardinality': {
      const r = findRelation(graph, op.relId)
      if (!r) return null
      if (op.side === 'left') {
        return {
          edits: [{ start: r.stmt.leftCardSpan.start, end: r.stmt.leftCardSpan.end, text: LEFT_GLYPHS[op.card] }],
        }
      }
      return {
        edits: [{ start: r.stmt.rightCardSpan.start, end: r.stmt.rightCardSpan.end, text: RIGHT_GLYPHS[op.card] }],
      }
    }

    case 'er.setIdentifying': {
      const r = findRelation(graph, op.relId)
      if (!r) return null
      return {
        edits: [{ start: r.stmt.lineSpan.start, end: r.stmt.lineSpan.end, text: op.identifying ? '--' : '..' }],
      }
    }

    case 'er.setRelationLabel': {
      const r = findRelation(graph, op.relId)
      if (!r) return null
      const label = relationLabel(op.label, r.stmt.label)
      if (!label) return null
      return { edits: [{ start: r.stmt.labelSpan.start, end: r.stmt.labelSpan.end, text: ` ${label}` }] }
    }

    case 'er.addAttribute': {
      const e = graph.entityById.get(op.id)
      if (!e) return null
      const text = (op.text ?? 'string attribute').trim()
      if (!attributeCells(text)) return null
      if (e.block && e.block.close >= 0) {
        const { open, close } = e.block
        const last = e.attributes.filter(a => a.lineIndex > open && a.lineIndex < close).at(-1)
        const indent = last ? lines[last.lineIndex].indent : `${lines[open].indent}  `
        const anchor = last?.lineIndex ?? open
        return { edits: [insertAfterLine(ctx, anchor, [`${indent}${text}`])] }
      }
      // no block yet — create one at the entity's first reference
      const line = lines[e.firstRefLine]
      return {
        edits: [insertAfterLine(ctx, e.firstRefLine, [`${line.indent}${writtenEntity(entityNames(graph, lines), e.id)} {`, `${line.indent}  ${text}`, `${line.indent}}`])],
      }
    }

    case 'er.setAttributeCell': {
      const attr = graph.entityById.get(op.id)?.attributes.find(a => a.lineIndex === op.attrLine)
      if (!attr) return null
      const edit = editAttributeCell(attr.text, attr.textSpan.start, op.cell, op.value)
      return edit && { edits: [edit] }
    }

    case 'er.setAttributeText': {
      const e = graph.entityById.get(op.id)
      if (!e) return null
      const attr = e.attributes.find((a) => a.lineIndex === op.attrLine)
      if (!attr) return null
      const text = op.text.trim()
      if (text && !attributeCells(text)) return null
      const statement = graph.statements.get(attr.lineIndex)
      if (!text && statement?.kind === 'attribute') return { edits: [deleteLine(ctx, attr.lineIndex)] }
      return { edits: [{ ...attr.textSpan, text }] }
    }

    case 'er.deleteEntity': {
      const e = graph.entityById.get(op.id)
      if (!e) return null
      const doomed = new Set<number>()
      for (const { lineIndex } of declarations(graph, e.id)) doomed.add(lineIndex)
      if (e.block && e.block.close >= 0) {
        for (let li = e.block.open; li <= e.block.close; li++) doomed.add(li)
      }
      for (const r of graph.relations) {
        if (r.source === e.id || r.target === e.id) doomed.add(r.lineIndex)
      }
      if (unreadMention(ctx, e.id, ['unknown'], doomed)) return null
      return deleteEntityLines(ctx, doomed, e.id)
    }

    case 'er.deleteRelation': {
      const r = findRelation(graph, op.relId)
      if (!r) return null
      return deleteEntityLines(ctx, new Set([r.lineIndex]))
    }
  }
}
