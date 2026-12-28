import { composite, structural, unsafe } from './unsafe'
import { expect, it } from 'vitest'
import { applyEdits, mapOffset, edgeAnimationFor, MermaidWysiwygEditor, type EditorOp } from '../src'

it('deletes a mixed selection in one observable, undoable edit', () => {
  const code = 'flowchart LR\n  A --> B\n  C --> D\n  X --> Y'
  const ed = new MermaidWysiwygEditor({ code })
  const changes: string[] = []
  ed.on('change', ({ code }) => changes.push(code))
  ed.setSelection(['node:A', 'node:C', 'edge:X->Y#0'])
  ed.deleteEntities(ed.selection)
  expect(changes).toEqual([ed.code])
  expect(ed.result.flowchart?.edges).toEqual([])
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(code)
  expect(ed.selection).toEqual(['node:A', 'node:C', 'edge:X->Y#0'])
  expect(ed.redo()).toBe(true)
  expect(ed.code).toBe(changes[0])
})

it('sets both cardinalities as one edit and rejects a partial batch', () => {
  const code = 'classDiagram\n  A --> B'
  const ed = new MermaidWysiwygEditor({ code })
  const relId = 'rel:A->B#0'
  const ops: EditorOp[] = [
    { type: 'cl.setCardinality', relId, side: 'source', value: '1' },
    { type: 'cl.setCardinality', relId, side: 'target', value: '*' },
  ]
  ed.dispatchBatch(ops)
  expect(ed.code).toBe('classDiagram\n  A "1" --> "*" B')
  ed.undo()
  expect(ed.code).toBe(code)
  expect(ed.dispatchBatch([...ops, { type: 'cl.deleteClass', id: 'Missing' }])).toBeNull()
  expect(ed.code).toBe(code)
  expect(ed.canRedo).toBe(true)
})

it.each([
  ['sequenceDiagram', 'A->>B: same'],
  ['sequenceDiagram', 'Note over A: same'],
  ['gantt', 'Task :2026-01-01, 2d'],
])('keeps the second identical %s row when deleting the first %s', (header, row) => {
  const code = [header, row, row].join('\n')
  const ed = new MermaidWysiwygEditor({ code })
  const rows = () => ed.result.sequence?.events ?? ed.result.gantt!.tasks
  const [first, second] = rows()
  ed.setSelection([first.entityId])
  ed.deleteEntities(ed.selection)
  expect(ed.selection).toEqual([])
  expect(rows().map(r => r.entityId)).toEqual([second.entityId])
  ed.undo()
  expect(ed.selection).toEqual([first.entityId])
  ed.redo()
  expect(rows().map(r => r.entityId)).toEqual([second.entityId])
  ed.deleteEntities([first.entityId])
  expect(ed.code).toBe([header, row].join('\n'))
})

it('returns a fresh id for an inserted event and preserves the old target', () => {
  const ed = new MermaidWysiwygEditor({ code: 'sequenceDiagram\nA->>B: old' })
  const original = ed.result.sequence!.events[0].entityId
  const result = ed.dispatch({ type: 'seq.addNote', participant: 'A', placement: 'over', afterEvent: null })
  expect(result?.created).not.toEqual([original])
  expect(ed.selection).toEqual(result?.created)
  ed.dispatch({ type: 'seq.setEventText', eventId: original, text: 'changed' })
  expect(ed.code).toContain('A->>B: changed')
})

it.each([
  ['flowchart LR', 'edge', 'reverseEdge'],
  ['classDiagram', 'rel', 'cl.reverseRelation'],
  ['stateDiagram-v2', 'trans', 'st.reverseTransition'],
] as const)('tracks the reversed %s connection through undo and redo', (header, prefix, type) => {
  const ed = new MermaidWysiwygEditor({ code: header + '\nB --> A\nA --> B\nB --> A' })
  const id = prefix + ':A->B#0'
  ed.setSelection([id])
  const op: EditorOp = type === 'reverseEdge' ? { type, edgeId: id }
    : type === 'cl.reverseRelation' ? { type, relId: id } : { type, transId: id }
  const result = ed.dispatch(op)
  expect(result?.created).toEqual([prefix + ':B->A#1'])
  expect(ed.selection).toEqual(result?.created)
  ed.undo()
  expect(ed.selection).toEqual([id])
  ed.redo()
  expect(ed.selection).toEqual(result?.created)
})

it.each([
  ['A "1" --> "*" B', 'B "*" --> "1" A'],
  ['A "1" --> B', 'B --> "1" A'],
])('keeps cardinalities attached to their classes on reversing %s', (before, after) => {
  const ed = new MermaidWysiwygEditor({ code: 'classDiagram\n' + before + ' : owns' })
  ed.dispatch({ type: 'cl.reverseRelation', relId: 'rel:A->B#0' })
  expect(ed.code).toBe('classDiagram\n' + after + ' : owns')
})

it('reads legacy flow as static on 13 without rewriting the source', () => {
  const code = 'flowchart LR\nA --> B\nlinkStyle 0 animation-name:vsmr-flow,animation-duration:1s'
  const ed = new MermaidWysiwygEditor({ code })
  const edge = ed.result.flowchart!.edges[0]
  expect(edge.animation).toBe('fast')
  expect(edgeAnimationFor(edge, 13)).toBe('none')
  expect(edgeAnimationFor(edge, 12)).toBe('fast')
  expect(ed.code).toBe(code)
})

it('moves a return below unrelated traffic without breaking its activation', () => {
  const code = 'sequenceDiagram\nA->>+C: start\nC-->>-A: done\nB->>C: See you'
  const ed = new MermaidWysiwygEditor({ code })
  const result = ed.dispatch({ type: 'seq.moveEvent', eventId: 'event:2', afterEvent: 'event:3' })
  expect(ed.code).toBe('sequenceDiagram\nA->>+C: start\nB->>C: See you\nC-->>-A: done')
  expect(result?.created).toEqual([ed.result.sequence!.events[2].entityId])
  expect(ed.result.sequence!.events[1].entityId).toBe('event:3')
  ed.undo()
  expect(ed.code).toBe(code)
})

it('leaves the caret between disjoint edits intact through multi-delete and undo', () => {
  const code = 'flowchart TD\n  A[Start] --> B[End]\n  C[Note]\n  D[Other]\n  style B fill:#f00'
  const ed = new MermaidWysiwygEditor({ code })
  let pane = code
  let caret = code.indexOf('Note') + 2
  ed.on('change', ({ edits }) => {
    pane = applyEdits(pane, edits).text
    caret = mapOffset(caret, edits)
  })
  ed.deleteEntities(['node:B', 'node:D'])
  expect(pane).toBe(ed.code)
  expect(pane.slice(caret - 2, caret + 2)).toBe('Note')
  ed.undo()
  expect(pane).toBe(code)
  expect(caret).toBe(code.indexOf('Note') + 2)
})

it('appends an identical event without giving the new event the previous id', () => {
  const ed = new MermaidWysiwygEditor({ code: 'sequenceDiagram\nA->>B: same' })
  const original = ed.result.sequence!.events[0].entityId
  const op = ed.dispatch({ type: 'seq.addMessage', source: 'A', target: 'B', text: 'same' })
  expect(ed.result.sequence!.events[0].entityId).toBe(original)
  expect(op?.created).not.toEqual([original])
})

it('does not drop the only declaration of an implicit state with an attached note', () => {
  const code = 'stateDiagram-v2\n[*] --> Keep\nKeep --> Drop\nnote left of Drop: attached'
  const ed = new MermaidWysiwygEditor({ code })
  ed.dispatch({ type: 'st.deleteTransition', transId: 'trans:Keep->Drop#0' })
  expect(ed.code).toBe(code.replace('Keep --> Drop', 'Drop'))
  expect(ed.result.state?.notes[0].owner).toBe('Drop')
})

it.each([
  ['sequenceDiagram', '  A->>B: older', '  A->>B: newer'],
  ['gantt', '  Setup :2026-01-01, 2d', '  Ship :2026-01-05, 3d'],
])('keeps a selected %s row through pane edits with a shared prefix', (header, first, second) => {
  const ed = new MermaidWysiwygEditor({ code: [header, first, second].join('\n') })
  const id = ed.entityAt(ed.code.length)!
  ed.setSelection([id])
  ed.setCode([header, second].join('\n'))
  expect(ed.entityAt(ed.code.length)).toBe(id)
  expect(ed.selection).toEqual([id])
  ed.setCode([header, first, second].join('\n'))
  expect(ed.entityAt(ed.code.length)).toBe(id)
})

it('does not issue selection positions to a text pane before its document update', () => {
  const ed = new MermaidWysiwygEditor({ code: 'sequenceDiagram\nA->>B: one' })
  let pane = ed.code
  ed.on('change', e => { pane = e.code })
  const selected: string[] = []
  ed.on('selectionChange', e => selected.push(...e.spans.map(s => pane.slice(s.start, s.end))))
  ed.dispatch({ type: 'seq.addMessage', source: 'B', target: 'A', text: 'two' })
  expect(selected).toEqual(['B->>A: two'])
})

it('removes compact cardinalities without erasing names or the relation', () => {
  const ed = new MermaidWysiwygEditor({ code: 'classDiagram\nA"1"-->"*"B' })
  const relId = 'rel:A->B#0'
  ed.dispatchBatch([
    { type: 'cl.setCardinality', relId, side: 'source', value: null },
    { type: 'cl.setCardinality', relId, side: 'target', value: null },
  ])
  expect(ed.code).toBe('classDiagram\nA-->B')
})

it('does not orphan a note when its owner and only link are selected together', () => {
  const ed = new MermaidWysiwygEditor({ code: 'stateDiagram-v2\n[*] --> Keep\nKeep --> Drop\nnote right of Drop: attached' })
  ed.deleteEntities(['state:Drop', 'trans:Keep->Drop#0'])
  expect(ed.code).toBe('stateDiagram-v2\n[*] --> Keep')
})

it.each(unsafe)('rejects %s without history', (_, code, op) => {
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.dispatch(op)).toBeNull()
  expect(ed.code).toBe(code)
  expect(ed.canUndo).toBe(false)
})

it.each(structural)('protects %s structure on Delete and blank replacement', (_, code, n) => {
  const ed = new MermaidWysiwygEditor({ code })
  const itemId = 'item:' + n
  expect(ed.entityExists(itemId)).toBe(true)
  expect(ed.dispatch({ type: 'li.deleteItem', itemId })).toBeNull()
  expect(ed.dispatch({ type: 'li.setLine', itemId, text: '' })).toBeNull()
  expect(ed.canDeleteEntities([itemId])).toBe(false)
  expect(ed.code).toBe(code)
})

it('reports composite deletion as unavailable to the view', () => {
  const ed = new MermaidWysiwygEditor({ code: composite })
  expect(ed.entityExists('state:Active')).toBe(true)
  expect(ed.canDeleteEntities(['state:Active'])).toBe(false)
  expect(ed.deleteEntities(['state:Active'])).toBeNull()
  expect(ed.code).toBe(composite)
})

it.each([
  ['classDiagram', 'class:A', 'class A\nnote for A "attached"', 'class B\nnote for B "other"'],
  ['stateDiagram-v2', 'state:A', 'state A\nnote left of A: attached', 'state B\nnote left of B: other'],
  ['stateDiagram-v2', 'state:A', 'state A\nnote right of A\n  attached\nend note', 'state B'],
])('deletes only notes owned by %s %s, including at EOF', (header, id, remove, keep) => {
  const code = [header, keep, remove].join('\n')
  const ed = new MermaidWysiwygEditor({ code })
  ed.deleteEntities([id])
  expect(ed.code).toBe([header, keep].join('\n'))
  ed.undo()
  expect(ed.code).toBe(code)
})

it.each(['service', null])('sets an in-block annotation to %s without adding a member', annotation => {
  const ed = new MermaidWysiwygEditor({ code: 'classDiagram\nclass Shape {\n  <<interface>>\n  +area()\n}' })
  ed.dispatch({ type: 'cl.setAnnotation', id: 'Shape', annotation })
  expect(ed.code).toBe('classDiagram\nclass Shape {\n' + (annotation ? '  <<service>>\n' : '') + '  +area()\n}')
})

it('makes an arrow invisible without promoting it back to solid', () => {
  const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\nA --> B' })
  ed.dispatch({ type: 'setEdgeStyle', edgeId: 'edge:A->B#0', line: 'invisible' })
  expect(ed.code).toBe('flowchart LR\nA ~~~ B')
})

it.each([true, false])('combines thick and color in either order (color first: %s)', colorFirst => {
  const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\nA --> B' })
  const edgeId = 'edge:A->B#0'
  const ops: EditorOp[] = [
    { type: 'setEdgeColor', edgeId, value: 'red' },
    { type: 'setEdgeStyle', edgeId, line: 'thick' },
  ]
  for (const op of colorFirst ? ops : ops.reverse()) ed.dispatch(op)
  expect(ed.code).toBe('flowchart LR\nA ==> B\nlinkStyle 0 stroke:red')
})

it('lets a stroke change supersede a legacy width without dropping color or dashes', () => {
  const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\nA --> B\nlinkStyle 0 stroke:red,stroke-width:2px,stroke-dasharray:5 5' })
  ed.dispatch({ type: 'setEdgeStyle', edgeId: 'edge:A->B#0', line: 'thick' })
  expect(ed.code).toBe('flowchart LR\nA ==> B\nlinkStyle 0 stroke:red,stroke-dasharray:5 5')
})

it.each([
  '{"theme":"dark"}',
  '{\n  "theme":"dark"\n}',
  '{\n  "flowchart": {\n    "padding": 10\n  }\n}',
  '{"flowchart":{"padding":10,"curve":"basis"}}',
])('uses one init directive with %s', config => {
  const code = '%%{init: ' + config + '}%%\nflowchart LR\nA --> B'
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.result.flowchart?.edges).toHaveLength(1)
  ed.dispatch({ type: 'setFlowCurve', value: 'linear' })
  ed.dispatch({ type: 'setFlowCurve', value: 'step' })
  expect(ed.result.flowchart?.curve?.value).toBe('step')
  expect(ed.code.match(/%%\{init/g)).toHaveLength(1)
  expect(ed.code.match(/curve/g)).toHaveLength(1)
  expect(ed.code.match(/flowchart/g)).toHaveLength(2)
  expect(ed.code).toContain(config.includes('theme') ? '"theme":"dark"' : '"padding"')
  ed.undo()
  ed.undo()
  expect(ed.code).toBe(code)
})
