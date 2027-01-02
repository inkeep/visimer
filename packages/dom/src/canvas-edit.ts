import { certainIds, mapOffset, sameContextualLabel } from '@visimer/core/base'
import type { ChangeEvent, EditorOp, IdRemap, MermaidWysiwygEditor, ParseResult } from '@visimer/core'
import type { LabelPreview } from './drawn-label'
import { sameEventFrame } from './eventmodeling-identity'
import { keepZenUmlFormatting, sameZenUmlTarget } from './zenuml-target'

export type CanvasEdit =
  | { op: EditorOp; label?: Omit<LabelPreview, 'op' | 'parsed'> }
  | { batch: readonly EditorOp[] }
  | { ids: readonly string[] }

export type CanvasPreview = string | LabelPreview | { parsed: ParseResult; ids: readonly string[] } | null

export function previewEdit(editor: MermaidWysiwygEditor, edit: CanvasEdit): CanvasPreview {
  if ('ids' in edit) {
    const parsed = editor.previewDeleteResult(edit.ids)
    return parsed && { parsed, ids: edit.ids }
  }
  if ('batch' in edit) return editor.previewBatch(edit.batch)
  const { op, label } = edit
  if (!label || op.type === 'pie.setValue') return editor.preview(op)
  const parsed = editor.previewResult(op)
  return parsed && { op, parsed, ...label }
}

export function alreadyApplied(editor: MermaidWysiwygEditor, edit: CanvasEdit) {
  const preview = previewEdit(editor, edit)
  return (typeof preview === 'string' ? preview : preview?.parsed.code) === editor.code
}

export function applyEdit(editor: MermaidWysiwygEditor, edit: CanvasEdit) {
  if ('ids' in edit) return editor.deleteEntities(edit.ids)
  if ('batch' in edit) return editor.dispatchBatch(edit.batch)
  return editor.dispatch(edit.op)
}

export function remapSelection(ids: readonly string[], mapping: IdRemap): string[] | null {
  const owners = new Map<string, string>()
  for (const id of ids) {
    const next = mapping.get(id)
    const prefix = id.slice(0, id.indexOf(':') + 1)
    if (!prefix || !next?.startsWith(prefix) || owners.has(next)) return null
    owners.set(next, id)
  }
  for (const [before, after] of mapping) {
    if (after && owners.has(after) && owners.get(after) !== before) return null
  }
  return [...owners.keys()]
}

export function rebaseEdit(edit: CanvasEdit, before: ParseResult, change: ChangeEvent): CanvasEdit | null {
  if (change.sourceReplaced) return null
  const outsidePrecise = (before.typeInfo?.id === 'cynefin' && (change.origin === 'code' || change.origin === 'api')) || ['wardley', 'journey', 'treemap'].includes(before.typeInfo?.id ?? '')
  const base = change.origin === 'external' || outsidePrecise ? certainIds(before, change.result, change.idRemap, change.edits) : change.idRemap
  const certain = keepZenUmlFormatting(before, change.result, change.idRemap, base)
  if ('ids' in edit) {
    const ids = remapSelection(edit.ids, certain)
    if (ids && before.lineItems?.typeId === 'radar' && edit.ids.some((id, index) =>
      before.lineItems?.items.find(item => item.entityId === id)?.text !== change.result.lineItems?.items.find(item => item.entityId === ids[index])?.text)) return null
    return ids && { ids }
  }
  if ('batch' in edit) {
    const batch: EditorOp[] = []
    for (const op of edit.batch) {
      const next = rebaseOp(op, before, change, certain)
      if (!next) return null
      batch.push(next)
    }
    return { batch }
  }
  const op = rebaseOp(edit.op, before, change, certain)
  return op && { ...edit, op }
}

function rebaseOp(op: EditorOp, before: ParseResult, change: ChangeEvent, ids: IdRemap): EditorOp | null {
  if (op.type === 'sankey.addFlow' || op.type === 'quadrant.addPoint' || op.type === 'gitgraph.addCommit') return null
  if (op.type === 'li.addC4') {
    return null
  }
  if (op.type === 'li.addRequirement') {
    return null
  }
  if (op.type === 'li.addPacketField' || op.type === 'li.addRadarSeries' || op.type === 'li.addItem' && ['packet', 'radar'].includes(before.lineItems?.typeId ?? '') && op.text === undefined) return null
  if (before.lineItems?.typeId === 'eventmodeling' && change.origin !== 'canvas') {
    const id = 'itemId' in op ? op.itemId : op.type === 'eventmodeling.addFrame' ? op.after : op.type === 'li.addItem' ? op.after ?? op.childOf : undefined
    const next = id && ids.get(id)
    if (!id || !next || !sameEventFrame(before, change.result, id, next)) return null
  }
  if (op.type === 'eventmodeling.addFrame') {
    const after = ids.get(op.after)
    return after ? { ...op, after } : null
  }
  if (op.type === 'railroad.setTerminal' || op.type === 'railroad.addAlternative') return change.origin === 'external' ? null : ids.get(op.id) === op.id ? op : null
  const sameItem = (oldId: string, newId: string) => {
    const prior = before.lineItems?.items.find(item => item.entityId === oldId)?.text
    const next = change.result.lineItems?.items.find(item => item.entityId === newId)?.text
    return before.lineItems?.typeId === 'zenuml' ? sameZenUmlTarget(prior, next)
      : before.lineItems?.typeId === 'wardley' ? typeof prior === 'string' && typeof next === 'string' && prior.split('%%', 1)[0].trimEnd() === next.split('%%', 1)[0].trimEnd() : prior === next
  }
  if (op.type === 'json.setScalar' || op.type === 'json.addProperty' || op.type === 'yaml.setScalar' || op.type === 'yaml.addProperty' || op.type === 'yaml.addItem') {
    return change.origin === 'external' ? null : ids.get(`json:${op.path}`) === `json:${op.path}` ? op : null
  }
  const named = (prefix: string, id: string) => {
    const next = ids.get(prefix + ':' + id)
    return next?.startsWith(prefix + ':') ? next.slice(prefix.length + 1) : null
  }
  if (op.type === 'agentflow.addTask') {
    if (change.origin === 'external') return null
    const flow = named('subgraph', op.flow)
    return flow === null ? null : { ...op, flow }
  }
  const row = (index: number, allowCellChange = false) => {
    const line = before.lines[index]
    if (!line || change.edits.some(e => e.start <= line.start && e.end >= line.end && !e.text)) return
    const offset = mapOffset(line.start, change.edits)
    return change.result.lines.find(l => l.start === offset && (allowCellChange || l.text === line.text))?.index
  }
  if (op.type === 'swimlane.addStep' || op.type === 'swimlane.addLane') {
    if (change.origin === 'external') return null
    const anchor = named('subgraph', op.type === 'swimlane.addStep' ? op.lane : op.after)
    if (anchor === null) return null
    return op.type === 'swimlane.addStep' ? { ...op, lane: anchor } : { ...op, after: anchor }
  }
  if ('edgeId' in op) {
    const edgeId = ids.get(op.edgeId)
    return edgeId ? { ...op, edgeId } : null
  }
  if ('transId' in op) {
    const transId = ids.get(op.transId)
    return transId ? { ...op, transId } : null
  }
  if ('relId' in op) {
    const relId = ids.get(op.relId)
    return relId ? { ...op, relId } : null
  }
  if ('noteId' in op) {
    const noteId = ids.get(op.noteId)
    return noteId ? { ...op, noteId } : null
  }
  if ('itemId' in op) {
    const candidate = change.idRemap.get(op.itemId)
    const labelEdit = op.type === 'li.setLabel' || op.type === 'li.setJourneyLabel'
    const itemId = ids.get(op.itemId) ?? (labelEdit && candidate && sameContextualLabel(before, change.result, op.itemId, candidate) ? candidate : null)
    if (!itemId) return null
    if (op.type === 'li.setLine' || ['usecase', 'c4beta', 'zenuml'].includes(before.lineItems?.typeId ?? '')) {
      if (!sameItem(op.itemId, itemId)) return null
    }
    return { ...op, itemId }
  }
  if (op.type === 'li.addItem') {
    if (['architecture', 'block'].includes(before.lineItems?.typeId ?? '')) return null
    const place = op.childOf ? 'childOf' : 'after'
    const id = op[place]
    if (!id) return op
    const next = ids.get(id)
    if (!next) return null
    if (['usecase', 'c4beta', 'zenuml', 'journey', 'treemap'].includes(before.lineItems?.typeId ?? '') && !sameItem(id, next)) return null
    return { ...op, [place]: next }
  }
  if (op.type === 'li.connect') {
    const mapped = remapSelection([op.source, op.target], ids)
    if (!mapped || !sameItem(op.source, mapped[0]) || !sameItem(op.target, mapped[1])) return null
    return { ...op, source: mapped[0], target: mapped[1] }
  }
  if (op.type === 'gantt.addTask') {
    if (!op.after) return op
    const after = ids.get(op.after)
    return after ? { ...op, after } : null
  }
  if (op.type === 'addNode') {
    if (op.from === undefined) return op
    const from = named('node', op.from)
    return from === null ? null : { ...op, from }
  }
  if ('taskId' in op) {
    const taskId = ids.get(op.taskId)
    return taskId ? { ...op, taskId } : null
  }
  if ('sliceId' in op) {
    const sliceId = ids.get(op.sliceId)
    return sliceId ? { ...op, sliceId } : null
  }
  if (op.type === 'seq.addMessage' || op.type === 'seq.addNote' || op.type === 'seq.moveEvent') {
    const afterEvent = op.afterEvent ? change.idRemap.get(op.afterEvent) : null
    if (op.afterEvent && !afterEvent) return null
    if (op.type === 'seq.moveEvent') {
      const eventId = ids.get(op.eventId)
      return eventId ? { ...op, eventId, afterEvent: afterEvent ?? null } : null
    }
    if (op.type === 'seq.addNote') {
      const participant = named('participant', op.participant)
      return participant ? { ...op, participant, afterEvent } : null
    }
    const source = named('participant', op.source)
    const target = named('participant', op.target)
    return source && target ? { ...op, source, target, afterEvent } : null
  }
  if ('eventId' in op) {
    const eventId = ids.get(op.eventId)
    return eventId ? { ...op, eventId } : null
  }
  if ('source' in op) {
    const prefix = op.type === 'connect' ? 'node' : op.type === 'st.connect' ? 'state'
      : op.type === 'cl.connect' ? 'class' : 'entity'
    const source = named(prefix, op.source)
    const target = named(prefix, op.target)
    return source && target ? { ...op, source, target } : null
  }
  if ('sectionLine' in op) {
    const sectionLine = row(op.sectionLine)
    return sectionLine === undefined ? null : { ...op, sectionLine }
  }
  if (!('id' in op) || op.type === 'st.addState') return op
  const prefix = op.type === 'renameSubgraph' ? 'subgraph' : op.type.startsWith('cl.') ? 'class'
    : op.type.startsWith('er.') ? 'entity' : op.type.startsWith('seq.') ? 'participant'
    : op.type.startsWith('st.') ? 'state' : 'node'
  const id = named(prefix, op.id)
  if (!id) return null
  if ('memberLine' in op) {
    const memberLine = row(op.memberLine)
    return memberLine === undefined ? null : { ...op, id, memberLine }
  }
  if ('descLine' in op) {
    const descLine = row(op.descLine)
    return descLine === undefined ? null : { ...op, id, descLine }
  }
  if ('attrLine' in op) {
    const attrLine = row(op.attrLine, op.type === 'er.setAttributeCell')
    if (attrLine === undefined) return null
    if (op.type === 'er.setAttributeCell') {
      const original = before.er?.entityById.get(op.id)?.attributes.find(a => a.lineIndex === op.attrLine)?.cells
      const next = change.result.er?.entityById.get(id)?.attributes.find(a => a.lineIndex === attrLine)?.cells
      if (!original || !next || original.name !== next.name) return null
    }
    return { ...op, id, attrLine }
  }
  return { ...op, id }
}
