import { matchesMember } from '../class/member'
import type { Diagram } from '../editor'
import { buildClassGraph, classEntitySpans, classEntityAt } from '../class/graph'
import { compileClassOp, type ClassOp } from '../class/ops'

export const classDiagram: Diagram = {
  id: 'class',
  project(result) { result.classGraph = buildClassGraph(result.lines, result.headerIndex) },
  compile({ code, lines, classGraph: graph }, op) {
    if (!graph || !op.type.startsWith('cl.')) return null
    return compileClassOp({ code, lines, graph }, op as ClassOp)
  },
  matchesLabel(op, result, compiled) {
    const { classGraph } = result
    const created = compiled.created?.[0]
    const insertedLine = () => result.lines.find(line => line.start === compiled.edits[0]?.start + 1)
    switch (op.type) {
      case 'cl.addClass':
        return op.name === undefined || classGraph?.classes.find(c => c.entityId === created)?.label === op.name
      case 'cl.addMember': {
        const { start, text } = compiled.edits[0]
        const written = classGraph?.classById.get(op.id)?.members.filter(m => m.textSpan.start >= start && m.textSpan.end <= start + text.length)
        return op.text === undefined || matchesMember(written?.at(-1), op.text)
      }
      case 'cl.addNoteFor': {
        const line = insertedLine()
        const stmt = line && classGraph?.statements.get(line.index)
        return stmt?.kind === 'note' && stmt.parts[0] === op.id && stmt.parts[1] === (op.text ?? 'note')
      }
      case 'cl.connect':
        return op.label === undefined || classGraph?.relations.find(r => r.entityId === created)?.label === op.label
      case 'cl.renameClass':
        return (classGraph?.classById.get(op.id) ?? classGraph?.classById.get(op.name))?.label === op.name
      case 'cl.setMemberText':
        return matchesMember(classGraph?.classById.get(op.id)?.members.find(m => m.lineIndex === op.memberLine), op.text)
      case 'cl.setCardinality': {
        const relation = classGraph?.relations.find(r => r.entityId === op.relId)
        if (!relation) return false
        const value = op.side === 'source' ? relation.stmt.sourceCard : relation.stmt.targetCard
        return (value ?? '') === (op.value ?? '')
      }
      case 'cl.setRelationLabel': {
        const relation = classGraph?.relations.find(r => r.entityId === op.relId)
        return !!relation && (relation.label ?? '') === op.label
      }
      default:
        return true
    }
  },
  spans({ classGraph: graph, lines }, id) { return graph ? classEntitySpans(graph, lines, id) : [] },
  at({ classGraph: graph, lines }, offset) { return graph ? classEntityAt(graph, lines, offset) : null },
}
