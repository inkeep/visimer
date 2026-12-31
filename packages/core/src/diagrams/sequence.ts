import type { Diagram } from '../editor'
import { buildSequenceGraph, sequenceEntitySpans, sequenceEntityAt } from '../sequence/graph'
import { compileSequenceOp, type SequenceOp } from '../sequence/ops'

export { PARTICIPANT_TYPES, MESSAGE_OPS } from '../sequence/parse'

export const sequence: Diagram = {
  id: 'sequence',
  project(result) { result.sequence = buildSequenceGraph(result.lines, result.headerIndex) },
  compile({ code, lines, sequence: graph }, op) {
    if (!graph || !op.type.startsWith('seq.')) return null
    return compileSequenceOp({ code, lines, graph }, op as SequenceOp)
  },
  matchesLabel(op, result, compiled) {
    const { sequence } = result
    const created = compiled.created?.[0]
    switch (op.type) {
      case 'seq.addParticipant':
        return op.name === undefined || sequence?.participants.find(p => p.entityId === created)?.label === op.name.replace(/^\w+\s+as\s+/, '')
      case 'seq.addNote':
      case 'seq.addMessage':
        return op.text === undefined || sequence?.events.find(e => e.entityId === created)?.stmt.text === op.text
      case 'seq.renameParticipant':
        return (sequence?.participantById.get(op.id) ?? sequence?.participantById.get(op.name))?.label === op.name
      case 'seq.setEventText':
        return sequence?.events.find(e => e.entityId === op.eventId)?.stmt.text === op.text
      default:
        return true
    }
  },
  spans({ sequence: graph, lines }, id) { return graph ? sequenceEntitySpans(graph, lines, id) : [] },
  at({ sequence: graph, lines }, offset) { return graph ? sequenceEntityAt(graph, lines, offset) : null },
}
