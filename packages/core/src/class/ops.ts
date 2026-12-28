import { matchesMember, memberSource } from './member'
import { literalLabel } from '../flowchart/label'
import { deleteLines, mentions } from '../text'
import type { LineInfo, Span, TextEdit } from '../types'
import type { ClassGraph, ClRelation } from './graph'
import { classNameAt, classNames, cssClassList, plainClassName, writtenClass } from './names'
import { CLASS_NAME, className, closesBlock, type RelationOp } from './parse'

export type ClassOp =
  | { type: 'cl.addClass'; name?: string }
  | { type: 'cl.connect'; source: string; target: string; op?: RelationOp; label?: string }
  | { type: 'cl.renameClass'; id: string; name: string }
  | { type: 'cl.setRelationType'; relId: string; op: RelationOp }
  | { type: 'cl.setRelationLabel'; relId: string; label: string }
  | { type: 'cl.reverseRelation'; relId: string }
  | { type: 'cl.addMember'; id: string; text?: string }
  | { type: 'cl.setMemberText'; id: string; memberLine: number; text: string }
  | { type: 'cl.deleteMember'; id: string; memberLine: number }
  | { type: 'cl.deleteClass'; id: string }
  | { type: 'cl.deleteRelation'; relId: string }
  | { type: 'cl.setDirection'; direction: string }
  | { type: 'cl.setAnnotation'; id: string; annotation: string | null }
  | { type: 'cl.addNoteFor'; id: string; text?: string }
  | { type: 'cl.setCardinality'; relId: string; side: 'source' | 'target'; value: string | null }

export interface ClOpContext {
  code: string
  lines: LineInfo[]
  graph: ClassGraph
}

export interface ClOpResult {
  edits: TextEdit[]
  created?: string[]
}

function bodyIndent(ctx: ClOpContext): string {
  for (const line of ctx.lines) {
    if (line.kind === 'statement' && line.index !== ctx.graph.headerLine && line.text.trim() !== '') {
      return line.indent
    }
  }
  return '  '
}

function insertAfterLine(ctx: ClOpContext, lineIndex: number, texts: string[]): TextEdit {
  const line = ctx.lines[lineIndex]
  return { start: line.end, end: line.end, text: texts.map((t) => `\n${t}`).join('') }
}

function deleteLine(ctx: ClOpContext, lineIndex: number): TextEdit {
  const line = ctx.lines[lineIndex]
  if (line.end < ctx.code.length) return { start: line.start, end: line.end + 1, text: '' }
  if (line.start > 0) return { start: line.start - 1, end: line.end, text: '' }
  return { start: line.start, end: line.end, text: '' }
}

function findRelation(graph: ClassGraph, relId: string): ClRelation | null {
  return graph.relations.find((r) => r.entityId === relId) ?? null
}

function generateClassName(graph: ClassGraph, preferred?: string): string {
  const existing = new Set(graph.classes.map((c) => c.id))
  if (preferred && !existing.has(preferred)) return preferred
  let i = 1
  while (existing.has(`Class${i}`)) i++
  return `Class${i}`
}

const DECLARED_ANNOTATION = new RegExp(String.raw`^(\s*class\s+${CLASS_NAME}(?:\["[^"]*"\])?(?::::[\w-]+)?)(\s*<<[^<>]+>>)`, 'u')

function outsideNamespace(ctx: ClOpContext, lineIndex: number) {
  let depth = 0
  let opened = -1
  for (const line of ctx.lines) {
    const text = line.text.trim()
    if (/^namespace\b.*\{$/.test(text)) {
      if (depth++ === 0) opened = line.index
    } else if (depth && text.endsWith('{')) depth++
    else if (depth && /^[^{}]*\}$/.test(text) && --depth === 0 && opened < lineIndex && lineIndex < line.index) return line.index
  }
  return lineIndex
}

function bodyOnLine(ctx: ClOpContext, lineIndex: number) {
  const stmt = ctx.graph.statements.get(lineIndex)
  return stmt?.kind === 'classDecl' && stmt.body ? { span: stmt.body, text: ctx.code.slice(stmt.body.start, stmt.body.end).trim() } : null
}

function writeBody(ctx: ClOpContext, lineIndex: number, body: Span, rows: string[]): TextEdit {
  const line = ctx.lines[lineIndex]
  if (rows.length) return { ...body, text: rows.map(row => `\n${line.indent}  ${row}`).join('') + `\n${line.indent}` }
  const before = line.text.slice(0, body.start - 1 - line.start)
  return { start: line.start + before.trimEnd().length, end: body.end + 1, text: '' }
}

function endpoints(ctx: ClOpContext, relation: ClRelation) {
  const { lineIndex, stmt } = relation
  return [classNameAt(ctx.lines, lineIndex, stmt.sourceSpan), classNameAt(ctx.lines, lineIndex, stmt.targetSpan)]
}

function apart(left: string, right: string) {
  return /\w$/.test(left) && /^\w/.test(right) ? ' ' : ''
}

function declarationLines(ctx: ClOpContext, id: string) {
  const doomed = new Set<number>()
  let open = false
  for (const [lineIndex, stmt] of [...ctx.graph.statements].sort((a, b) => a[0] - b[0])) {
    if (open) {
      doomed.add(lineIndex)
      if (closesBlock(ctx.lines[lineIndex].text)) open = false
    } else if (stmt.kind === 'classDecl' && stmt.id === id) {
      doomed.add(lineIndex)
      open = stmt.opensBlock
    }
  }
  return doomed
}

function deleteClassLines(ctx: ClOpContext, doomed: Set<number>, removed?: string) {
  const sites = classNames(ctx.graph, ctx.lines)
  const declarations = new Map<number, string[]>()
  for (const { id } of ctx.graph.classes) {
    if (id === removed) continue
    const own = sites.filter(site => site.id === id)
    const annotation = own.find(site => site.role === 'describes')?.lineIndex ?? Infinity
    const declaring = own.filter(site => site.role === 'declares').sort((a, b) => a.lineIndex - b.lineIndex)
    const lost = declaring.filter(site => doomed.has(site.lineIndex))
    const kept = declaring.filter(site => !doomed.has(site.lineIndex))
    const generic = kept.some(site => site.generic) ? '' : lost.find(site => site.generic)?.generic ?? ''
    if (!lost.length || (!generic && kept.some(site => site.lineIndex < annotation))) continue
    const at = lost[0].lineIndex
    declarations.set(at, [...declarations.get(at) ?? [], 'class ' + writtenClass(sites, id) + generic])
  }
  return { edits: deleteLines(ctx.lines, doomed, declarations) }
}

function unreadMention(ctx: ClOpContext, id: string, doomed?: Set<number>, shape = /--|\.\.|<<|^\s*class\s/) {
  const unread = [...ctx.graph.statements.values()].filter(stmt => stmt.kind === 'unknown' && !doomed?.has(stmt.lineIndex))
  return mentions(unread.map(stmt => ctx.lines[stmt.lineIndex].text).filter(text => shape.test(text)), id)
}

export function compileClassOp(ctx: ClOpContext, op: ClassOp): ClOpResult | null {
  const { graph, lines } = ctx

  switch (op.type) {
    case 'cl.addClass': {
      const name = op.name === undefined ? undefined : literalLabel(op.name)
      if (name !== undefined && !name.trim()) return null
      const id = generateClassName(graph, name && plainClassName(name) ? name : undefined)
      const alias = name && name !== id ? '["' + name + '"]' : ''
      const indent = bodyIndent(ctx)
      return {
        edits: [insertAfterLine(ctx, graph.lastContentLine, [`${indent}class ${id}${alias} {`, `${indent}}`])],
        created: [`class:${id}`],
      }
    }

    case 'cl.connect': {
      if (!graph.classById.has(op.source) || !graph.classById.has(op.target)) return null
      let after = graph.lastContentLine
      let found = -1
      for (const id of [op.source, op.target]) {
        const c = graph.classById.get(id)
        if (!c) continue
        // never insert inside a class block — anchor on relations/decl lines only
        for (const li of c.refLines) found = Math.max(found, c.block && li === c.block.open ? c.block.close : li)
      }
      if (found >= 0) after = outsideNamespace(ctx, found)
      const sites = classNames(graph, lines)
      const [source, target] = [writtenClass(sites, op.source), writtenClass(sites, op.target)]
      const indent = lines[after].kind === 'statement' ? lines[after].indent : bodyIndent(ctx)
      const label = op.label ? ` : ${literalLabel(op.label)}` : ''
      const occ = graph.relations.filter((r) => r.source === op.source && r.target === op.target).length
      return {
        edits: [insertAfterLine(ctx, after, [`${indent}${source} ${op.op ?? '-->'} ${target}${label}`])],
        created: [`rel:${op.source}->${op.target}#${occ}`],
      }
    }

    case 'cl.renameClass': {
      const c = graph.classById.get(op.id)
      if (!c) return null
      if (!op.name.trim() || /[\r\n]/.test(op.name)) return null
      const name = literalLabel(op.name, c.decl?.label ?? '', 'formulas')
      if (c.decl?.labelSpan) return { edits: [{ ...c.decl.labelSpan, text: name }] }
      const sites = classNames(graph, lines)
      const own = sites.filter(site => site.id === op.id)
      const styled = own.some(site => graph.statements.get(site.lineIndex)?.kind === 'passthrough')
      if (!plainClassName(name) || (styled && name.includes('.')) || unreadMention(ctx, op.id)) {
        const alias = `["${name}"]`
        if (c.decl) {
          const at = classNameAt(lines, c.decl.lineIndex, c.decl.idSpan).span.end
          return { edits: [{ start: at, end: at, text: alias }] }
        }
        if (unreadMention(ctx, op.id, undefined, /^\s*class\s/)) return null
        const line = lines[c.firstRefLine]
        return { edits: [insertAfterLine(ctx, line.index, [`${line.indent}class ${writtenClass(sites, c.id)}${alias}`])] }
      }
      if (graph.classById.has(name)) return null
      const parted = ({ start, end }: Span) => apart(ctx.code[start - 1], name) + name + apart(name, ctx.code.slice(end))
      return { edits: own.map(site => ({ ...site.inner, text: site.quoted ? name : parted(site.inner) })) }
    }

    case 'cl.setRelationType': {
      const r = findRelation(graph, op.relId)
      if (!r) return null
      const { start, end } = r.stmt.opSpan
      return { edits: [{ start, end, text: apart(ctx.code[start - 1], op.op) + op.op + apart(op.op, ctx.code.slice(end)) }] }
    }

    case 'cl.setRelationLabel': {
      const r = findRelation(graph, op.relId)
      if (!r) return null
      const label = literalLabel(op.label, r.stmt.label ?? '', 'formulas')
      const targetEnd = endpoints(ctx, r)[1].span.end
      if (r.stmt.labelSpan) {
        if (!label) {
          return { edits: [{ start: targetEnd, end: lines[r.lineIndex].end, text: '' }] }
        }
        return { edits: [{ start: r.stmt.labelSpan.start, end: r.stmt.labelSpan.end, text: ` ${label}` }] }
      }
      if (!label) return { edits: [] }
      return { edits: [{ start: targetEnd, end: targetEnd, text: ` : ${label}` }] }
    }

    case 'cl.reverseRelation': {
      const r = findRelation(graph, op.relId)
      if (!r) return null
      const [source, target] = endpoints(ctx, r)
      const slice = (span: Span) => ctx.code.slice(span.start, span.end)
      const card = (span: Span) => ctx.code.slice(span.start - 1, span.end + 1)
      const occurrence = graph.relations.slice(0, r.order).filter(
        e => e.source === r.target && e.target === r.source,
      ).length
      const from = slice(target.span) + (r.stmt.targetCardSpan ? ' ' + card(r.stmt.targetCardSpan) : '')
      const to = (r.stmt.sourceCardSpan ? card(r.stmt.sourceCardSpan) + ' ' : '') + slice(source.span)
      const linkStart = r.stmt.sourceCardSpan ? r.stmt.sourceCardSpan.end + 1 : source.span.end
      const linkEnd = r.stmt.targetCardSpan ? r.stmt.targetCardSpan.start - 1 : target.span.start
      return {
        created: [`rel:${r.target}->${r.source}#${occurrence}`],
        edits: [
          { start: source.span.start, end: linkStart, text: from + apart(from, ctx.code.slice(linkStart)) },
          { start: linkEnd, end: target.span.end, text: apart(ctx.code[linkEnd - 1], to) + to },
        ],
      }
    }

    case 'cl.addMember': {
      const c = graph.classById.get(op.id)
      if (!c) return null
      const text = memberSource(op.text ?? '+attribute')
      if (!text) return null
      if (c.block && c.block.close >= 0) {
        const { open, close } = c.block
        const body = bodyOnLine(ctx, open)
        if (body) return { edits: [writeBody(ctx, open, body.span, [body.text, text].filter(Boolean))] }
        const last = c.members.filter(m => m.lineIndex > open && m.lineIndex < close).at(-1)
        const memberIndent = last ? lines[last.lineIndex].indent : `${lines[open].indent}  `
        const anchor = last?.lineIndex ?? open
        return { edits: [insertAfterLine(ctx, anchor, [`${memberIndent}${text}`])] }
      }
      const anchor = outsideNamespace(ctx, c.decl?.lineIndex ?? c.firstRefLine)
      const line = lines[anchor]
      return { edits: [insertAfterLine(ctx, anchor, [`${line.indent}${writtenClass(classNames(graph, lines), c.id)} : ${text}`])] }
    }

    case 'cl.setMemberText': {
      const c = graph.classById.get(op.id)
      if (!c) return null
      const m = c.members.find((mm) => mm.lineIndex === op.memberLine)
      if (!m) return null
      if (matchesMember(m, op.text)) return { edits: [] }
      const text = memberSource(op.text, m.text)
      if (!text) return null
      const prefix = ctx.code.slice(m.textSpan.start - 1, m.textSpan.start) === ':' ? ' ' : ''
      return { edits: [{ start: m.textSpan.start, end: m.textSpan.end, text: `${prefix}${text}` }] }
    }

    case 'cl.deleteMember': {
      const c = graph.classById.get(op.id)
      if (!c) return null
      if (!c.members.some((m) => m.lineIndex === op.memberLine)) return null
      const body = bodyOnLine(ctx, op.memberLine)
      if (body) return { edits: [writeBody(ctx, op.memberLine, body.span, [])] }
      if (c.block?.close === op.memberLine) {
        const row = lines[op.memberLine]
        return { edits: [{ start: row.start + row.indent.length, end: row.start + row.text.lastIndexOf('}'), text: '' }] }
      }
      return deleteClassLines(ctx, new Set([op.memberLine]))
    }

    case 'cl.deleteClass': {
      const c = graph.classById.get(op.id)
      if (!c) return null
      const doomed = declarationLines(ctx, c.id)
      if (c.decl) doomed.add(c.decl.lineIndex)
      if (c.block && c.block.close >= 0) {
        for (let li = c.block.open; li <= c.block.close; li++) doomed.add(li)
      }
      for (const li of c.extraLines) doomed.add(li)
      for (const m of c.members) doomed.add(m.lineIndex)
      for (const r of graph.relations) {
        if (r.source === c.id || r.target === c.id) doomed.add(r.lineIndex)
      }
      for (const stmt of graph.statements.values()) {
        if (stmt.kind !== 'note' || stmt.parts[0] !== c.id) continue
        doomed.add(stmt.lineIndex)
        let open = (lines[stmt.lineIndex].text.match(/"/g)?.length ?? 0) % 2 === 1
        for (let li = stmt.lineIndex + 1; open && li < lines.length; li++) {
          doomed.add(li)
          if ((lines[li].text.match(/"/g)?.length ?? 0) % 2 === 1) open = false
        }
      }
      const listed: TextEdit[] = []
      for (const site of classNames(graph, lines)) {
        if (site.id !== c.id || site.role !== 'refers' || doomed.has(site.lineIndex)) continue
        const list = cssClassList(lines[site.lineIndex])
        const rest = list?.text.split(',').filter(part => part.trim() && className(part.trim()) !== c.id) ?? []
        if (!list || !rest.length) doomed.add(site.lineIndex)
        else if (!listed.some(edit => edit.start === list.start)) listed.push({ start: list.start, end: list.start + list.text.length, text: rest.join(',').trimStart() })
      }
      for (let changed = true; changed;) {
        changed = false
        const opens: number[] = []
        for (const line of lines) {
          const text = line.text.trim()
          if (/^namespace\b.*\{$/.test(text)) opens.push(line.index)
          else if (/^[^{}]*\}$/.test(text) && opens.length) {
            const open = opens.pop()!
            if (open < 0 || doomed.has(open)) continue
            const inside = lines.slice(open + 1, line.index)
            if (inside.every(inner => doomed.has(inner.index) || !inner.text.trim() || inner.text.trim().startsWith('%%'))) {
              doomed.add(open)
              doomed.add(line.index)
              changed = true
            }
          } else if (text.endsWith('{')) opens.push(-1 - line.index)
        }
      }
      if (graph.classes.length === 1 && [...graph.statements.keys()].every(li => doomed.has(li) || ['blank', 'comment'].includes(graph.statements.get(li)!.kind))) return null
      if (unreadMention(ctx, c.id, doomed)) return null
      const result = deleteClassLines(ctx, doomed, c.id)
      return { edits: [...result.edits, ...listed.filter(edit => !doomed.has(ctx.lines.findIndex(line => line.start <= edit.start && edit.start <= line.end)))] }
    }

    case 'cl.deleteRelation': {
      const r = findRelation(graph, op.relId)
      if (!r) return null
      return deleteClassLines(ctx, new Set([r.lineIndex]))
    }

    case 'cl.setAnnotation': {
      const c = graph.classById.get(op.id)
      if (!c) return null
      const annotation = op.annotation
      if (annotation && !/^\w+$/.test(annotation)) return null
      for (const [index, stmt] of graph.statements) {
        if (stmt.kind === 'classDecl' && stmt.id === op.id) {
          const body = bodyOnLine(ctx, index)
          if (body && /^<<[^<>]+>>$/.test(body.text)) {
            return { edits: [annotation ? { ...body.span, text: ` <<${annotation}>> ` } : writeBody(ctx, index, body.span, [])] }
          }
          const declared = DECLARED_ANNOTATION.exec(lines[index].text)
          if (!declared) continue
          const start = lines[index].start + declared[1].length
          return { edits: [{ start, end: start + declared[2].length, text: annotation ? ` <<${annotation}>>` : '' }] }
        }
        if (stmt.kind !== 'annotation') continue
        const inside = c.block && index > c.block.open && index <= c.block.close
        if (!inside && stmt.parts[1] !== op.id) continue
        const line = lines[index]
        const start = line.start + line.indent.length
        if (!annotation && closesBlock(line.text)) return { edits: [{ start, end: line.start + line.text.lastIndexOf('}'), text: '' }] }
        if (!annotation) return { edits: [deleteLine(ctx, index)] }
        return { edits: [{ start, end: line.start + line.text.indexOf('>>') + 2, text: `<<${annotation}>>` }] }
      }
      if (!annotation) return { edits: [] }
      const body = c.block && bodyOnLine(ctx, c.block.open)
      if (c.block && body) return { edits: [writeBody(ctx, c.block.open, body.span, [`<<${annotation}>>`, body.text].filter(Boolean))] }
      if (c.block) {
        const indent = lines[c.block.open].indent + '  '
        return { edits: [insertAfterLine(ctx, c.block.open, [`${indent}<<${annotation}>>`])] }
      }
      const anchor = outsideNamespace(ctx, c.decl?.lineIndex ?? c.firstRefLine)
      const line = lines[anchor]
      return { edits: [insertAfterLine(ctx, anchor, [`${line.indent}<<${annotation}>> ${writtenClass(classNames(graph, lines), op.id)}`])] }
    }

    case 'cl.addNoteFor': {
      const c = graph.classById.get(op.id)
      if (!c) return null
      const text = literalLabel(op.text ?? 'note')
      return {
        edits: [insertAfterLine(ctx, graph.lastContentLine, [`${bodyIndent(ctx)}note for ${writtenClass(classNames(graph, lines), op.id)} "${text}"`])],
      }
    }

    case 'cl.setCardinality': {
      const r = findRelation(graph, op.relId)
      if (!r) return null
      const [source, target] = endpoints(ctx, r)
      const span = op.side === 'source' ? r.stmt.sourceCardSpan : r.stmt.targetCardSpan
      const original = span ? ctx.code.slice(span.start, span.end) : ''
      const value = op.value && !/^[\d.*]+$/.test(op.value) ? literalLabel(op.value, original) : op.value
      if (span) {
        if (value === null || value === '') {
          const start = op.side === 'source' ? source.span.end : span.start - 1
          const end = op.side === 'source' ? span.end + 1 : target.span.start
          return { edits: [{ start, end, text: apart(ctx.code[start - 1], ctx.code.slice(end)) }] }
        }
        return { edits: [{ start: span.start, end: span.end, text: value }] }
      }
      if (value === null || value === '') return { edits: [] }
      if (op.side === 'source') {
        return { edits: [{ start: source.span.end, end: source.span.end, text: ` "${value}"` }] }
      }
      return { edits: [{ start: target.span.start, end: target.span.start, text: `"${value}" ` }] }
    }

    case 'cl.setDirection': {
      if (graph.direction) {
        const line = lines[graph.direction.lineIndex]
        return { edits: [{ start: line.start, end: line.end, text: `${line.indent}direction ${op.direction}` }] }
      }
      return { edits: [insertAfterLine(ctx, graph.headerLine, [`${bodyIndent(ctx)}direction ${op.direction}`])] }
    }
  }
}
