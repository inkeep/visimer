import type { Diagram } from '../editor'
import { buildStateGraph, stateEntitySpans, stateEntityAt } from '../state/graph'
import { compileStateOp, type StateOp } from '../state/ops'

export const state: Diagram = {
  id: 'state',
  project(result) { result.state = buildStateGraph(result.lines, result.headerIndex) },
  compile({ code, lines, state: graph }, op) {
    if (!graph || !op.type.startsWith('st.')) return null
    return compileStateOp({ code, lines, graph }, op as StateOp)
  },
  matchesLabel(op, result, compiled) {
    const { state } = result
    const created = compiled.created?.[0]
    const insertedLine = () => result.lines.find(line => line.start === compiled.edits[0]?.start + 1)
    switch (op.type) {
      case 'st.addState':
        return op.label === undefined || state?.states.find(s => s.entityId === created)?.label === op.label
      case 'st.addStateNote': {
        const line = insertedLine()
        return op.text === undefined || state?.notes.find(n => n.lineIndex === line?.index)?.text === op.text
      }
      case 'st.connect':
        return op.label === undefined || state?.transitions.find(t => t.entityId === created)?.label === op.label
      case 'st.setNoteText':
        return state?.notes.find(n => n.entityId === op.noteId)?.text === op.text
      case 'st.setStateLabel':
        return state?.stateById.get(op.id)?.label === op.label
      case 'st.setDescriptionText':
        return state?.stateById.get(op.id)?.descriptions.slice(1).find(d => d.lineIndex === op.descLine)?.text === op.text
      case 'st.setTransitionLabel': {
        const transition = state?.transitions.find(t => t.entityId === op.transId)
        return !!transition && (transition.label ?? '') === op.label
      }
      default:
        return true
    }
  },
  spans({ state: graph, lines }, id) { return graph ? stateEntitySpans(graph, lines, id) : [] },
  at({ state: graph, lines }, offset) { return graph ? stateEntityAt(graph, lines, offset) : null },
}
