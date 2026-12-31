import { matchesMember } from './class/member'
import type { EditorOp, ParseResult } from './editor'
import { keyList } from './er/attribute'
import { labelDisplayText } from './flowchart/label'
import type { CompiledOp } from './flowchart/ops'
import { jsonKeyPath } from './json'

export function matchesLabel(op: EditorOp, result: ParseResult, compiled: CompiledOp) {
  const { flowchart, sequence, state, classGraph, er, lineItems, gantt, pie } = result
  const created = compiled.created?.[0]
  const insertedLine = () => result.lines.find(line => line.start === compiled.edits[0]?.start + 1)
  switch (op.type) {
    case 'json.setScalar': {
      const node = result.json?.nodes.find(node => node.path === op.path)
      if (!node || typeof op.value !== 'string') return false
      const raw = result.code.slice(node.start, node.end)
      return node.kind === 'string' ? JSON.parse(raw) === op.value : raw === op.value
    }
    case 'json.addProperty': {
      const node = result.json?.nodes.find(node => node.path === jsonKeyPath(op.path, op.key))
      return !!node && node.kind === 'string' && JSON.parse(result.code.slice(node.start, node.end)) === op.value
    }
    case 'addNode':
      return op.label === undefined || labelDisplayText(flowchart?.nodes.find(n => n.entityId === created)?.label ?? '') === op.label
    case 'connect':
      return op.label === undefined || labelDisplayText(flowchart?.edges.find(e => e.entityId === created)?.label ?? '') === op.label
    case 'seq.addParticipant':
      return op.name === undefined || sequence?.participants.find(p => p.entityId === created)?.label === op.name.replace(/^\w+\s+as\s+/, '')
    case 'seq.addNote':
    case 'seq.addMessage':
      return op.text === undefined || sequence?.events.find(e => e.entityId === created)?.stmt.text === op.text
    case 'st.addState':
      return op.label === undefined || state?.states.find(s => s.entityId === created)?.label === op.label
    case 'st.addStateNote': {
      const line = insertedLine()
      return op.text === undefined || state?.notes.find(n => n.lineIndex === line?.index)?.text === op.text
    }
    case 'st.connect':
      return op.label === undefined || state?.transitions.find(t => t.entityId === created)?.label === op.label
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
    case 'er.addEntity':
      return op.name === undefined || er?.entities.find(e => e.entityId === created)?.label === op.name
    case 'er.connect':
      return op.label === undefined || er?.relations.find(r => r.entityId === created)?.label === op.label
    case 'pie.addSlice':
      return op.label === undefined || pie?.slices.find(s => s.entityId === created)?.label === op.label
    case 'gantt.addTask':
      return op.name === undefined || gantt?.tasks.find(t => t.entityId === created)?.name === op.name
    case 'renameNode': {
      const node = flowchart?.nodeById.get(op.id)
      return !!node && labelDisplayText(node.label) === labelDisplayText(op.label)
    }
    case 'setEdgeLabel': {
      const edge = flowchart?.edges.find(e => e.entityId === op.edgeId)
      return !!edge && labelDisplayText(edge.label ?? '') === labelDisplayText(op.label)
    }
    case 'renameSubgraph': {
      const subgraph = flowchart?.subgraphs.find(s => s.id === op.id)
      const span = subgraph?.titleSpan
      return subgraph?.title === op.title || (!!span && result.code.slice(span.start, span.end) === op.title.replaceAll('"', '#quot;'))
    }
    case 'seq.renameParticipant':
      return (sequence?.participantById.get(op.id) ?? sequence?.participantById.get(op.name))?.label === op.name
    case 'seq.setEventText':
      return sequence?.events.find(e => e.entityId === op.eventId)?.stmt.text === op.text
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
    case 'er.renameEntity':
      return (er?.entityById.get(op.id) ?? er?.entityById.get(op.name))?.label === op.name
    case 'er.setAttributeCell':
      return er?.entityById.get(op.id)?.attributes.find(a => a.lineIndex === op.attrLine)?.cells?.[op.cell] === (op.cell === 'key' ? keyList(op.value) : op.value)
    case 'er.setRelationLabel':
      return er?.relations.find(r => r.entityId === op.relId)?.label === op.label
    case 'pie.setLabel':
      return pie?.slices.find(s => s.entityId === op.sliceId)?.label === op.label
    case 'gantt.setTaskName':
      return gantt?.tasks.find(t => t.entityId === op.taskId)?.name === op.name
    case 'gantt.setSectionName':
      return gantt?.sections.find(s => s.lineIndex === op.sectionLine)?.name === op.name
    case 'li.setJourneyLabel':
    case 'li.setLabel':
      return lineItems?.items.find(i => i.entityId === op.itemId)?.label === op.label
    default:
      return true
  }
}
