import { expect, it } from 'vitest'
import { MermaidWysiwygEditor, type EditorOp } from '../src'

it('previews exact edits, batches and deletes against live IDs without any side effects', () => {
  const ed = new MermaidWysiwygEditor({ code: 'sequenceDiagram\nA->>B: first\nB->>A: next\nA->>B: last' })
  ed.deleteEntities(['event:1'])
  const current = 'sequenceDiagram\nB->>A: next\nA->>B: last'
  ed.setSelection(['event:2'])
  const changes: string[] = []
  ed.on('change', e => changes.push(e.code))
  const rename: EditorOp = { type: 'seq.setEventText', eventId: 'event:2', text: 'new' }
  const remove: EditorOp = { type: 'seq.deleteEvent', eventId: 'event:3' }
  const missing: EditorOp = { type: 'seq.deleteEvent', eventId: 'event:1' }
  expect(ed.preview(rename)).toBe(current.replace('next', 'new'))
  expect(ed.preview(missing)).toBeNull()
  expect(ed.previewDelete(['event:2'])).toBe('sequenceDiagram\nA->>B: last')
  expect(ed.previewDelete(['event:1'])).toBeNull()
  expect(ed.previewBatch([rename, missing])).toBeNull()
  const batch = ed.previewBatch([rename, remove])
  expect(batch).toBe('sequenceDiagram\nB->>A: new')
  expect(ed.code).toBe(current)
  expect(ed.selection).toEqual(['event:2'])
  expect(changes).toEqual([])
  ed.dispatchBatch([rename, remove])
  expect(ed.code).toBe(batch)
  ed.undo()
  expect(ed.code).toBe(current)
  expect(ed.previewBatch([])).toBe(current)
  expect(ed.canRedo).toBe(true)
})

it('previews a parsed chart with the live row identity after earlier rows move', () => {
  const ed = new MermaidWysiwygEditor({ code: 'timeline\n2000 : Event\n2001 : Next' })
  ed.setCode('timeline\n2001 : Next')
  const item = ed.result.lineItems!.items[0]
  expect(item.entityId).toBe('item:2')
  const op: EditorOp = { type: 'li.setLabel', itemId: item.entityId, label: 'Preview' }
  const draft = ed.previewResult(op)
  expect(draft?.code).toBe('timeline\n2001 : Preview')
  expect(draft?.lineItems?.items[0]).toMatchObject({ entityId: item.entityId, label: 'Preview' })
  expect(ed.preview(op)).toBe(draft?.code)
  expect(ed.previewResult({ ...op, label: '' })).toBeNull()
  expect(ed.code).toBe('timeline\n2001 : Next')
  ed.dispatch(op)
  expect(ed.result.lineItems).toEqual(draft?.lineItems)
})

it.each([
  ['classDiagram\n  class Only', 'class:Only'],
  ['classDiagram\n  class Only {\n    +member\n  }\n  note for Only "last"\n', 'class:Only'],
  ['classDiagram\n A --> B', 'class:A', 'class:B'],
  ['sankey-beta\n A,B,1', 'item:1'],
  ['xychart-beta\n title "Values"\n x-axis [jan,feb]\n bar [1,2]', 'item:3'],
  ['xychart-beta\n line [3,4]', 'item:1'],
])('refuses a deletion that would empty required content in %s', (code, ...ids) => {
  const ed = new MermaidWysiwygEditor({ code })
  ed.setSelection(ids)
  expect(ed.selection).toEqual(ids)
  expect(ed.canDeleteEntities(ids)).toBe(false)
  expect(ed.previewDelete(ids)).toBeNull()
  expect(ed.deleteEntities(ids)).toBeNull()
  expect(ed.code).toBe(code)
  expect(ed.selection).toEqual(ids)
  expect(ed.canUndo).toBe(false)
})

it('previews from the session opening, including reset and stale refusal', () => {
  const code = 'flowchart LR\nA[Original] --> B'
  const ed = new MermaidWysiwygEditor({ code })
  const session = ed.beginEdit()
  const opening = ed.result
  session.update({ type: 'renameNode', id: 'A', label: '(draft)' })
  const final: EditorOp = { type: 'renameNode', id: 'A', label: 'Final' }
  const expected = session.preview(final)
  expect(session.previewResult(final)?.flowchart?.nodes[0].label).toBe('Final')
  expect(session.previewResult(null)).toEqual(opening)
  expect(expected).toBe(code.replace('Original', 'Final'))
  expect(session.preview(null)).toBe(code)
  expect(ed.code).toContain('A["(draft)"]')
  session.update(final)
  expect(ed.code).toBe(expected)
  ed.setCode(code + '\nB --> C')
  expect(session.preview(final)).toBeNull()
  expect(session.previewResult(null)).toBeNull()
  expect(session.preview(null)).toBeNull()
})

it('keeps opaque item IDs through session previews and live draft changes', () => {
  const ed = new MermaidWysiwygEditor({ code: 'timeline\n2000 : Event\n2001 : Next' })
  ed.setCode('timeline\n2001 : Next')
  const session = ed.beginEdit()
  const op = { type: 'li.setLabel', itemId: 'item:2', label: 'Preview' } as const
  session.update({ ...op, label: 'First' })
  expect(session.previewResult(op)?.lineItems?.items[0]).toMatchObject({ entityId: 'item:2', label: 'Preview' })
  expect(session.previewResult(null)?.lineItems?.items[0]).toMatchObject({ entityId: 'item:2', label: 'Next' })
  expect(session.previewResult({ ...op, label: '' })).toBeNull()
  expect(ed.code).toBe('timeline\n2001 : First')
})
