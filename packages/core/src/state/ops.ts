import { literalLabel, noteLabel } from '../flowchart/label'
import { deleteLines, mentions } from '../text'
import type { LineInfo, TextEdit } from '../types'
import type { StateGraph, StTransition } from './graph'
import { opensStatement, stateNameAt, stateNames } from './names'

export type StateType = 'state' | 'choice' | 'fork' | 'join'

export type StateOp =
  | { type: 'st.addState'; label?: string; id?: string }
  | { type: 'st.setStateType'; id: string; stype: StateType }
  | { type: 'st.setNoteText'; noteId: string; text: string }
  | { type: 'st.deleteNote'; noteId: string }
  | { type: 'st.addStateNote'; id: string; side: 'left' | 'right'; text?: string }
  | { type: 'st.reverseTransition'; transId: string }
  | { type: 'st.moveToComposite'; id: string; name?: string }
  | { type: 'st.connect'; source: string; target: string; label?: string }
  | { type: 'st.setStateLabel'; id: string; label: string }
  | { type: 'st.setDescriptionText'; id: string; descLine: number; text: string }
  | { type: 'st.setTransitionLabel'; transId: string; label: string }
  | { type: 'st.deleteState'; id: string }
  | { type: 'st.deleteTransition'; transId: string }
  | { type: 'st.setDirection'; direction: string }

export interface StOpContext {
  code: string
  lines: LineInfo[]
  graph: StateGraph
}

export interface StOpResult {
  edits: TextEdit[]
  created?: string[]
}

function bodyIndent(ctx: StOpContext): string {
  for (const line of ctx.lines) {
    if (line.kind === 'statement' && line.index !== ctx.graph.headerLine && line.text.trim() !== '') {
      return line.indent
    }
  }
  return '  '
}

function insertAfterLine(ctx: StOpContext, lineIndex: number, texts: string[]): TextEdit {
  const line = ctx.lines[lineIndex]
  return { start: line.end, end: line.end, text: texts.map((t) => `\n${t}`).join('') }
}

function findTransition(graph: StateGraph, transId: string): StTransition | null {
  return graph.transitions.find((t) => t.entityId === transId) ?? null
}

function generateStateId(graph: StateGraph, preferred?: string): string {
  const existing = new Set(graph.states.map((s) => s.id))
  if (preferred && !existing.has(preferred)) return preferred
  let i = 1
  while (existing.has(`s${i}`)) i++
  return `s${i}`
}

function includeNote(ctx: StOpContext, index: number, doomed: Set<number>): boolean {
  const stmt = ctx.graph.statements.get(index)
  if (stmt?.kind !== 'note' && stmt?.kind !== 'noteBlockOpen') return false
  doomed.add(index)
  if (stmt.kind === 'note') return true
  for (let i = index + 1; i < ctx.lines.length; i++) {
    doomed.add(i)
    if (/^\s*end\s+note\s*$/i.test(ctx.lines[i].text)) return true
  }
  return false
}

function deleteStateLines(ctx: StOpContext, doomed: Set<number>, removed?: string): StOpResult | null {
  const sites = stateNames(ctx.graph, ctx.lines)
  const declarations = new Map<number, string[]>()
  for (const s of ctx.graph.states) {
    if (s.id === removed) continue
    const own = sites.filter(site => site.id === s.id)
    const lost = own.filter(site => doomed.has(site.lineIndex))
    const kept = own.filter(site => !doomed.has(site.lineIndex))
    if (!lost.length) continue
    const classes = new Set(lost.map(site => site.cssClass).filter(Boolean))
    for (const site of kept) classes.delete(site.cssClass)
    const drawn = s.decl || s.isComposite || s.stereotype || kept.some(site => {
      const stmt = ctx.graph.statements.get(site.lineIndex)
      return stmt?.kind !== 'decl' || stmt.form === 'bare'
    })
    if (drawn && !classes.size) continue
    if ((!drawn && !opensStatement(s.id)) || (classes.size && !/^\w+$/.test(s.id))) return null
    const at = lost[0].lineIndex
    const styles = [...classes].map(name => `class ${s.id} ${name}`)
    declarations.set(at, [...declarations.get(at) ?? [], ...(drawn ? [] : [s.id]), ...styles])
  }
  return { edits: deleteLines(ctx.lines, doomed, declarations) }
}

const NAME_LIST = /^[^\s,]+(?:\s*,\s*[^\s,]+)*/

function stateEdited(op: StateOp): string | null {
  switch (op.type) {
    case 'st.setStateType':
    case 'st.moveToComposite':
    case 'st.setStateLabel':
    case 'st.setDescriptionText':
    case 'st.deleteState':
      return op.id
    default:
      return null
  }
}

export function compileStateOp(ctx: StOpContext, op: StateOp): StOpResult | null {
  const { graph, lines } = ctx
  const edited = stateEdited(op)
  if (edited !== null && graph.stateById.get(edited)?.embedded) return null

  switch (op.type) {
    case 'st.addState': {
      const id = generateStateId(graph, op.id)
      const label = literalLabel(op.label ?? id)
      const text = `${bodyIndent(ctx)}${id}: ${label}`
      return {
        edits: [insertAfterLine(ctx, graph.lastContentLine, [text])],
        created: [`state:${id}`],
      }
    }

    case 'st.connect': {
      if (op.source !== '[*]' && !graph.stateById.has(op.source)) return null
      if (op.target !== '[*]' && !graph.stateById.has(op.target)) return null
      if (!opensStatement(op.source) || !opensStatement(op.target)) return null
      // insert after the last line referencing either endpoint, keeping its indent
      let after = graph.lastContentLine
      let found = -1
      for (const id of [op.source, op.target]) {
        const s = graph.stateById.get(id)
        if (!s) continue
        for (const li of [...s.declLines, ...s.refLines]) found = Math.max(found, li)
      }
      if (found >= 0) after = found
      const indent = lines[after].kind === 'statement' ? lines[after].indent : bodyIndent(ctx)
      const label = op.label ? `: ${literalLabel(op.label)}` : ''
      const occ = graph.transitions.filter((t) => t.source === op.source && t.target === op.target).length
      return {
        edits: [insertAfterLine(ctx, after, [`${indent}${op.source} --> ${op.target}${label}`])],
        created: [`trans:${op.source}->${op.target}#${occ}`],
      }
    }

    case 'st.setStateType': {
      const s = graph.stateById.get(op.id)
      if (!s || s.isComposite) return null
      const suffix = op.stype === 'state' ? '' : ` <<${op.stype}>>`
      if (s.typeDeclLine !== null) {
        const line = lines[s.typeDeclLine]
        const alone = !s.refLines.length && s.declLines.length === 1
        return { edits: [{ start: line.start, end: line.end, text: `${line.indent}${alone && !suffix ? '' : 'state '}${s.id}${suffix}` }] }
      }
      if (op.stype === 'state') return { edits: [] }
      // stereotypes must be declared before first use
      return { edits: [insertAfterLine(ctx, graph.headerLine, [`${bodyIndent(ctx)}state ${s.id}${suffix}`])] }
    }

    case 'st.setNoteText': {
      const note = graph.notes.find(n => n.entityId === op.noteId)
      if (!note || !op.text.trim() || op.text.includes('\r') || /^\s*end\s+note\s*$/im.test(op.text)) return null
      const text = noteLabel(op.text, ctx.code.slice(note.textSpan.start, note.textSpan.end))
      return { edits: [{ ...note.textSpan, text }] }
    }

    case 'st.addStateNote': {
      const s = graph.stateById.get(op.id)
      if (!s) return null
      const line = lines[s.firstRefLine]
      const text = `${line.indent}note ${op.side} of ${s.id}: ${literalLabel(op.text ?? 'note')}`
      return { edits: [insertAfterLine(ctx, s.firstRefLine, [text])] }
    }

    case 'st.reverseTransition': {
      const t = findTransition(graph, op.transId)
      if (!t || !opensStatement(t.source) || !opensStatement(t.target)) return null
      const line = lines[t.lineIndex]
      const source = stateNameAt(line, t.source, t.stmt.sourceSpan).span
      const target = stateNameAt(line, t.target, t.stmt.targetSpan).span
      const occurrence = graph.transitions.slice(0, t.order).filter(
        e => e.source === t.target && e.target === t.source,
      ).length
      return {
        created: [`trans:${t.target}->${t.source}#${occurrence}`],
        edits: [
          { ...source, text: ctx.code.slice(target.start, target.end) },
          { ...target, text: ctx.code.slice(source.start, source.end) },
        ],
      }
    }

    case 'st.moveToComposite': {
      const s = graph.stateById.get(op.id)
      if (!s || s.isComposite || s.parent) return null
      const existing = new Set(graph.states.map((st) => st.id))
      let name = op.name?.replace(/[^\w-]/g, '') || ''
      if (!name || existing.has(name)) {
        let i = 1
        while (existing.has(`Composite${i}`)) i++
        name = `Composite${i}`
      }
      // membership is positional: declaring the state inside the block nests it
      const indent = bodyIndent(ctx)
      return {
        edits: [
          insertAfterLine(ctx, graph.headerLine, [`${indent}state ${name} {`, `${indent}  ${s.id}`, `${indent}}`]),
        ],
        created: [`state:${name}`],
      }
    }

    case 'st.setStateLabel': {
      const s = graph.stateById.get(op.id)
      if (!s) return null
      const label = literalLabel(op.label, s.decl?.label ?? '', 'formulas and icons')
      if (!label.trim()) return null
      if (s.decl?.labelSpan) {
        const text = s.decl.form === 'quoted' ? label : ` ${label}`
        return { edits: [{ start: s.decl.labelSpan.start, end: s.decl.labelSpan.end, text }] }
      }
      if (s.isComposite) {
        for (const index of s.declLines) {
          const stmt = graph.statements.get(index)
          if (stmt?.kind === 'decl' && stmt.opensBlock) {
            const start = stmt.idSpan.start
            return { edits: [{ start, end: start, text: `"${label}" as ` }] }
          }
        }
      }
      // no description yet — declare one right after the first reference
      const line = lines[s.firstRefLine]
      return { edits: [insertAfterLine(ctx, s.firstRefLine, [`${line.indent}${s.id}: ${label}`])] }
    }

    case 'st.setDescriptionText': {
      const description = graph.stateById.get(op.id)?.descriptions.slice(1).find(d => d.lineIndex === op.descLine)
      const stmt = graph.statements.get(op.descLine)
      if (!description || stmt?.kind !== 'decl') return null
      if (!op.text.trim()) return null
      const detail = stmt.detail?.span.start === description.textSpan.start ? stmt.detail : null
      const text = literalLabel(op.text, detail?.text ?? stmt.label ?? '', 'formulas and icons')
      return { edits: [{ ...description.textSpan, text: stmt.form === 'quoted' && !detail ? text : ` ${text}` }] }
    }

    case 'st.setTransitionLabel': {
      const t = findTransition(graph, op.transId)
      if (!t) return null
      const label = literalLabel(op.label, t.stmt.label ?? '', 'formulas and icons')
      const targetEnd = stateNameAt(lines[t.lineIndex], t.target, t.stmt.targetSpan).span.end
      if (t.stmt.labelSpan) {
        if (!label) {
          if (t.stmt.label?.startsWith('::')) return null
          return { edits: [{ start: targetEnd, end: lines[t.lineIndex].end, text: '' }] }
        }
        return { edits: [{ start: t.stmt.labelSpan.start, end: t.stmt.labelSpan.end, text: ` ${label}` }] }
      }
      if (!label) return { edits: [] }
      return { edits: [{ start: targetEnd, end: targetEnd, text: `: ${label}` }] }
    }

    case 'st.deleteNote': {
      const note = graph.notes.find(n => n.entityId === op.noteId)
      const doomed = new Set<number>()
      if (!note || !includeNote(ctx, note.lineIndex, doomed)) return null
      return { edits: deleteLines(lines, doomed) }
    }

    case 'st.deleteTransition': {
      const t = findTransition(graph, op.transId)
      if (!t) return null
      return deleteStateLines(ctx, new Set([t.lineIndex]))
    }

    case 'st.deleteState': {
      const s = graph.stateById.get(op.id)
      if (!s) return null
      // composite states own a brace block — deleting them wholesale is unsafe
      if (s.isComposite) return null
      const doomed = new Set<number>(s.declLines)
      for (const t of graph.transitions) {
        if (t.source === s.id || t.target === s.id) doomed.add(t.lineIndex)
      }
      for (const stmt of graph.statements.values()) {
        if ((stmt.kind !== 'note' && stmt.kind !== 'noteBlockOpen') || stmt.parts[0] !== s.id) continue
        if (!includeNote(ctx, stmt.lineIndex, doomed)) return null
      }
      const listed: TextEdit[] = []
      for (const stmt of graph.statements.values()) {
        if ((stmt.kind === 'click' || stmt.kind === 'unknown') && stmt.parts[0] === s.id) doomed.add(stmt.lineIndex)
        if ((stmt.kind !== 'classAssign' && stmt.kind !== 'style') || !stmt.parts.includes(s.id)) continue
        const line = lines[stmt.lineIndex]
        const head = /^\s*\w+\s+/.exec(line.text)?.[0].length ?? 0
        const list = NAME_LIST.exec(line.text.slice(head))?.[0] ?? ''
        const rest = list.split(',').filter(part => part.trim() !== s.id)
        if (!rest.length) doomed.add(stmt.lineIndex)
        else listed.push({ start: line.start + head, end: line.start + head + list.length, text: rest.join(',').trimStart() })
      }
      const unread = [...graph.statements.values()].filter(stmt => stmt.kind === 'unknown' && !stmt.parts.length && !doomed.has(stmt.lineIndex))
      if (mentions(unread.map(stmt => lines[stmt.lineIndex].text).filter(text => /-->|:::|@\{|^\s*(?:state|click)\s/.test(text)), s.id)) return null
      const result = deleteStateLines(ctx, doomed, s.id)
      return result && { edits: [...listed, ...result.edits] }
    }

    case 'st.setDirection': {
      if (graph.direction) {
        const line = lines[graph.direction.lineIndex]
        return { edits: [{ start: line.start, end: line.end, text: `${line.indent}direction ${op.direction}` }] }
      }
      return { edits: [insertAfterLine(ctx, graph.headerLine, [`${bodyIndent(ctx)}direction ${op.direction}`])] }
    }
  }
}
