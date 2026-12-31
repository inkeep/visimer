import { expect, it } from 'vitest'
import { MermaidWysiwygEditor, type ChangeEvent, type EditorOp } from '../src'
import { deletions, parallel } from './parallel'

function setup(code: string) {
  const ed = new MermaidWysiwygEditor({ code, coalesceMs: Infinity })
  const events: ChangeEvent[] = []
  const selections: string[][] = []
  ed.on('change', event => {
    events.push(event)
    selections.push([...ed.selection])
  })
  return { ed, events, selections }
}

it.each(deletions)('$header removes only connection $deleted of $count through undo and redo', ({ code, target, after, expected, ids }) => {
  const { ed, events, selections } = setup(code)
  ed.setSelection([target])
  const result = ed.deleteEntities(ed.selection)
  expect(ed.code).toBe(after)
  expect(ed.selection).toEqual([])
  expect(ed.deleteEntities(ed.selection)).toBeNull()
  expect(events).toHaveLength(1)
  expect(ids.map(id => result?.idRemap.get(id))).toEqual(expected)
  expect(events[0].idRemap).toEqual(result?.idRemap)
  expect(events[0].sourceReplaced).toBe(false)
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(code)
  expected.forEach((next, i) => {
    if (next) expect(events[1].idRemap.get(next)).toBe(ids[i])
  })
  expect(ed.redo()).toBe(true)
  expect(ed.code).toBe(after)
  expect(events[2].idRemap).toEqual(events[0].idRemap)
  expect(selections).toEqual([[], [target], []])
})

it.each(parallel)('keeps the selected survivor among identical %s rows', (header, prefix, lines) => {
  const { ed } = setup([header, lines[0], lines[0], lines[0]].join('\n'))
  const key = prefix + ':A->B#'
  ed.setSelection([key + '2'])
  const result = ed.deleteEntities([key + '0', key + '1'])
  expect(ed.selection).toEqual([key + '0'])
  expect(result?.idRemap.get(key + '0')).toBeNull()
  expect(result?.idRemap.get(key + '1')).toBeNull()
  expect(result?.idRemap.get(key + '2')).toBe(key + '0')
})

it.each([
  ['flowchart LR', 'edge', { type: 'reverseEdge', edgeId: 'edge:A->B#0' }],
  ['classDiagram', 'rel', { type: 'cl.reverseRelation', relId: 'rel:A->B#0' }],
  ['stateDiagram-v2', 'trans', { type: 'st.reverseTransition', transId: 'trans:A->B#0' }],
] as const)('maps both directions when reversing a parallel %s connection', (header, prefix, op) => {
  const { ed, events } = setup(header + '\nB --> A\nA --> B\nA --> B\nB --> A')
  const result = ed.dispatch(op)
  const ids = ['B->A#0', 'A->B#0', 'A->B#1', 'B->A#1'].map(s => prefix + ':' + s)
  const after = ['B->A#0', 'B->A#1', 'A->B#0', 'B->A#2'].map(s => prefix + ':' + s)
  expect(ids.map(id => result?.idRemap.get(id))).toEqual(after)
  ed.undo()
  expect(after.map(id => events[1].idRemap.get(id))).toEqual(ids)
})

it('remaps old occurrences through a chain rewrite and a batch reversal', () => {
  const { ed, events } = setup('flowchart LR\nA --> B --> A --> B\nA --> B')
  const result = ed.dispatchBatch([
    { type: 'deleteEdge', edgeId: 'edge:A->B#0' },
    { type: 'reverseEdge', edgeId: 'edge:A->B#1' },
  ])
  expect(result?.idRemap.get('edge:A->B#0')).toBeNull()
  expect(result?.idRemap.get('edge:A->B#1')).toBe('edge:A->B#0')
  expect(result?.idRemap.get('edge:A->B#2')).toBe('edge:B->A#1')
  expect(result?.idRemap.get('node:A')).toBe('node:A')
  expect(events).toHaveLength(1)
  ed.undo()
  expect(events[1].idRemap.get('edge:B->A#1')).toBe('edge:A->B#2')
})

it.each([
  ['flowchart LR\nA --> B\nA --> B', { type: 'connect', source: 'A', target: 'B' }],
  ['classDiagram\nA --> B\nA --> B', { type: 'cl.connect', source: 'A', target: 'B' }],
  ['erDiagram\nA ||--o{ B : first\nA ||--o{ B : second', { type: 'er.connect', source: 'A', target: 'B' }],
  ['stateDiagram-v2\nA --> B\nA --> B', { type: 'st.connect', source: 'A', target: 'B' }],
  ['sequenceDiagram\nA->>B: old', { type: 'seq.addMessage', source: 'A', target: 'B', afterEvent: null }],
  ['timeline\n2020 : old', { type: 'li.addItem', text: '2021 : new' }],
] as const)('undo marks the inserted entity gone in %s', (code, op) => {
  const { ed, events } = setup(code)
  const result = ed.dispatch(op)
  const id = result!.created![0]
  expect(result!.idRemap.has(id)).toBe(false)
  expect([...result!.idRemap].every(([from, to]) => from === to)).toBe(true)
  ed.undo()
  expect(events[1].idRemap.get(id)).toBeNull()
  ed.redo()
  expect(events[2].idRemap).toEqual(result!.idRemap)
})

it.each([
  ['sequenceDiagram\nA->>B: one\nA->>B: two', 'event:1', 'event:2'],
  ['timeline\n2000 : one\n2001 : two', 'item:1', 'item:2'],
  ['gantt\none :2026-01-01, 2d\ntwo :2026-01-03, 2d', 'task:1', 'task:2'],
  ['pie\n"one":1\n"two":2', 'slice:1', 'slice:2'],
  ['stateDiagram-v2\nIdle\nnote right of Idle: one\nnote right of Idle: two', 'note:Idle:right:0', 'note:Idle:right:1'],
])('does not recycle IDs of deleted rows in %s', (code, first, second) => {
  const { ed, events } = setup(code)
  ed.setSelection([first, second])
  const result = ed.deleteEntities([first])
  expect(result?.idRemap.get(first)).toBeNull()
  expect(result?.idRemap.get(second)).toBe(second)
  expect(ed.selection).toEqual([second])
  ed.undo()
  expect(events[1].idRemap.has(first)).toBe(false)
  expect(events[1].idRemap.get(second)).toBe(second)
})

it.each([
  { type: 'seq.moveEvent', eventId: 'event:1', afterEvent: 'event:2' },
  { type: 'seq.wrapInFragment', eventId: 'event:1', kind: 'loop' },
  { type: 'seq.reverseMessage', eventId: 'event:1' },
] satisfies EditorOp[])('keeps message identity on $type', op => {
  const { ed, events } = setup('sequenceDiagram\nA->>B: first\nA->>B: next')
  const result = ed.dispatch(op)
  const id = ed.result.sequence?.events.find(e => e.stmt.text === 'first')?.entityId
  expect(id).toBeTruthy()
  expect(result?.idRemap.get('event:1')).toBe(id)
  expect(result?.idRemap.get('event:2')).toBe('event:2')
  ed.undo()
  expect(events[1].idRemap.get(id!)).toBe('event:1')
})

it.each(['code', 'api', 'external'] as const)('signals a source replacement but not a local %s edit', origin => {
  const { ed, events } = setup('flowchart LR\n A[Start] --> B[Middle] --> C[End]')
  ed.setCode(ed.code.replace('Start', 'Begin'), origin)
  ed.setCode('flowchart LR\n X --> Y\n Y --> Z', origin)
  ed.setCode('sequenceDiagram\nA->>B: hello', origin)
  expect(events.map(e => e.sourceReplaced)).toEqual([false, true, true])
  expect(events[0].idRemap.get('node:A')).toBe('node:A')
  expect(events[1].idRemap.get('node:A')).toBeNull()
  expect(events[2].idRemap.get('edge:X->Y#0')).toBeNull()
  expect(ed.undo()).toBe(origin !== 'external')
  if (origin !== 'external') expect(events[3].sourceReplaced).toBe(true)
})

it.each(parallel)('follows raw reordered %s statements and coalesced history', (header, prefix, lines) => {
  const { ed, events } = setup([header, ...lines].join('\n'))
  const key = prefix + ':A->B#'
  ed.setSelection([key + '1'])
  ed.setCode([header, lines[1], lines[2], lines[0]].join('\n'))
  expect(ed.selection).toEqual([key + '0'])
  expect(events[0].idRemap.get(key + '0')).toBe(key + '2')
  expect(events[0].idRemap.get(key + '2')).toBe(key + '1')
  ed.setCode(ed.code.replace('second', 'updated'))
  expect(ed.undo()).toBe(true)
  expect(ed.selection).toEqual([key + '1'])
  expect(events[2].idRemap.get(key + '0')).toBe(key + '1')
  expect(ed.redo()).toBe(true)
  expect(events[3].idRemap).toEqual(events[0].idRemap)
})

it.each([
  ['sequenceDiagram', 'A->>B: first', 'A->>B: second', 'event'],
  ['timeline', '2000 : first', '2001 : second', 'item'],
  ['pie', '"first":3', '"second":5', 'slice'],
  ['gantt', 'first :2026-01-01, 1d', 'second :2026-01-02, 1d', 'task'],
])('preserves opaque %s row identities across a reorder and an insertion', (header, first, second, prefix) => {
  const { ed, events } = setup([header, first, second].join('\n'))
  const id = prefix + ':1'
  ed.setSelection([id])
  ed.setCode([header, second, first].join('\n'))
  expect(ed.entityAt(ed.code.lastIndexOf('first'))).toBe(id)
  expect(events[0].idRemap.get(id)).toBe(id)
  ed.setCode(header + '\n%% inserted\n' + second + '\n' + first)
  expect(ed.selection).toEqual([id])
  expect(events[1].idRemap.get(id)).toBe(id)
})

it('does not treat unrelated connections on a replaced body as the same edge', () => {
  const { ed, events } = setup('flowchart LR\n A[Before] --> B[Before]')
  ed.setSelection(['edge:A->B#0'])
  ed.setCode('flowchart LR\n X[New] --> Y[New]')
  expect(events[0].sourceReplaced).toBe(true)
  expect(events[0].idRemap.get('edge:A->B#0')).toBeNull()
  expect(ed.selection).toEqual([])
  ed.undo()
  expect(events[1].idRemap.get('edge:X->Y#0')).toBeNull()
})

it('follows raw edits within the same flow chain by surviving arrow spans', () => {
  const { ed, events } = setup('flowchart LR\nA --> B --> A --> B')
  const start = ed.code.indexOf('A -->')
  ed.applyEdits([{ start, end: start + 'A --> '.length, text: '' }])
  expect(events[0].idRemap.get('edge:A->B#0')).toBeNull()
  expect(events[0].idRemap.get('edge:B->A#0')).toBe('edge:B->A#0')
  expect(events[0].idRemap.get('edge:A->B#1')).toBe('edge:A->B#0')
})

it('keeps row identity when inserting text at the very start of a statement', () => {
  const { ed, events } = setup('journey\nWork: 5: Me')
  ed.setSelection(['item:1'])
  const result = ed.dispatch({ type: 'li.setLabel', itemId: 'item:1', label: 'New Work' })
  expect(ed.code).toBe('journey\nNew Work: 5: Me')
  expect(result?.idRemap.get('item:1')).toBe('item:1')
  ed.setCode('journey\nMy New Work: 5: Me')
  expect(events[1].idRemap.get('item:1')).toBe('item:1')
  expect(ed.selection).toEqual(['item:1'])
})

it('keeps a note when an earlier duplicate owner and side is inserted', () => {
  const { ed, events } = setup('stateDiagram-v2\nIdle\nnote left of Idle: original')
  const id = 'note:Idle:left:0'
  ed.setSelection([id])
  ed.dispatch({ type: 'st.addStateNote', id: 'Idle', side: 'left', text: 'new' })
  const inserted = ed.result.state!.notes[0].entityId
  expect(inserted).not.toBe(id)
  expect(ed.result.state!.notes[1].entityId).toBe(id)
  expect(events[0].idRemap.get(id)).toBe(id)
  ed.undo()
  expect(events[1].idRemap.get(inserted)).toBeNull()
  expect(events[1].idRemap.get(id)).toBe(id)
})

it('maps a live draft to the previous draft, not the opening, and reverses on abort', () => {
  const { ed, events } = setup('classDiagram\nA --> B\nA --> B')
  ed.setSelection(['rel:A->B#1'])
  const session = ed.beginEdit()
  const rename = (name: string) => session.update({ type: 'cl.renameClass', id: 'A', name })
  expect(rename('First')?.idRemap.get('rel:A->B#1')).toBe('rel:First->B#1')
  expect(rename('Next')?.idRemap.get('class:First')).toBe('class:Next')
  expect(ed.selection).toEqual(['rel:Next->B#1'])
  expect(session.abort()).toBe(true)
  expect(events[2].idRemap.get('rel:Next->B#1')).toBe('rel:A->B#1')
  expect(ed.selection).toEqual(['rel:A->B#1'])
  expect(ed.canUndo).toBe(false)
})

it('keeps an insertion distinct from a deleted connection with the exact same positional ID', () => {
  const { ed, events } = setup('flowchart LR\nA -->|first| B\nA -->|second| B')
  const result = ed.dispatchBatch([
    { type: 'deleteEdge', edgeId: 'edge:A->B#0' },
    { type: 'connect', source: 'A', target: 'B', label: 'third' },
  ])
  expect(result?.idRemap.get('edge:A->B#0')).toBeNull()
  expect(result?.idRemap.get('edge:A->B#1')).toBe('edge:A->B#0')
  ed.undo()
  expect(events[1].idRemap.get('edge:A->B#0')).toBe('edge:A->B#1')
  expect(events[1].idRemap.get('edge:A->B#1')).toBeNull()
})

it('does not misidentify a deleted and replaced line item as a renamed item', () => {
  const { ed, events } = setup('timeline\nOld : One\nOther : Two')
  ed.setSelection(['item:1'])
  ed.setCode('timeline\nFirst : Alpha\nSecond : Beta')
  expect(events[0].sourceReplaced).toBe(true)
  expect(events[0].idRemap.get('item:1')).toBeNull()
  expect(events[0].idRemap.get('item:2')).toBeNull()
  expect(ed.selection).toEqual([])
})

it('does not transfer a row selection to another diagram type that reuses item IDs', () => {
  const { ed, events } = setup('timeline\n2020 : Old')
  ed.setSelection(['item:1'])
  ed.setCode('journey\nTea: 5: Me')
  expect(events[0].idRemap.get('item:1')).toBeNull()
  expect(ed.selection).toEqual([])
  ed.undo()
  expect(events[1].idRemap.get('item:1')).toBeNull()
  expect(ed.selection).toEqual(['item:1'])
})

it('restores the earlier selection after undoing edits to a render-only type', () => {
  const { ed } = setup('flowchart LR\n  A --> B')
  ed.setSelection(['node:A'])
  ed.setCode('zenuml\n  A->B: First', 'api')
  ed.setCode('zenuml\n  A->B: Second', 'api')
  expect(ed.undo()).toBe(true)
  expect(ed.undo()).toBe(true)
  expect(ed.selection).toEqual(['node:A'])
})

it('does not call a reordering of the same rows a whole-source replacement', () => {
  const { ed, events } = setup('timeline\n1990 : First\n2025 : Last')
  ed.setCode('timeline\n2025 : Last\n1990 : First')
  expect(events[0].sourceReplaced).toBe(false)
  expect(ed.result.lineItems?.items.map(item => item.entityId)).toEqual(['item:2', 'item:1'])
})

it('remaps row identity on a raw move made from a deletion and an insertion', () => {
  const code = 'timeline\n2000 : First\n2001 : Next'
  const { ed, events } = setup(code)
  ed.setSelection(['item:1'])
  ed.applyEdits([
    { start: code.indexOf('2000'), end: code.indexOf('2001'), text: '' },
    { start: code.length, end: code.length, text: '\n2000 : First' },
  ])
  expect(ed.result.lineItems?.items.map(i => i.entityId)).toEqual(['item:2', 'item:1'])
  expect(events[0].idRemap.get('item:1')).toBe('item:1')
  expect(ed.selection).toEqual(['item:1'])
})

it('maps the surviving arrow when only a continuation line changes', () => {
  const code = 'flowchart LR\nX --> Y; T[first\nlast]; A --> B; C --> D'
  const { ed, events } = setup(code)
  ed.setSelection(['edge:A->B#0', 'edge:C->D#0'])
  ed.setCode(code.replace('A --> B; ', ''))
  expect(events[0].idRemap.get('edge:A->B#0')).toBeNull()
  expect(events[0].idRemap.get('edge:C->D#0')).toBe('edge:C->D#0')
  expect(ed.selection).toEqual(['edge:C->D#0'])
})

it('keeps only one owner of an arrow after deleting a shared suffix and a parallel arrow', () => {
  const code = 'flowchart LR\nA --> B; C --> D\nA --> B'
  const { ed, events } = setup(code)
  const first = 'edge:A->B#0'
  ed.setSelection([first])
  ed.setCode(code.slice(0, code.indexOf(';')))
  expect(events[0].idRemap.get(first)).toBe(first)
  expect(events[0].idRemap.get('edge:A->B#1')).toBeNull()
  expect(ed.undo()).toBe(true)
  expect(events[1].idRemap.get(first)).toBe(first)
  expect(ed.selection).toEqual([first])
})

it('notifies a selection change during coalescing and keeps deleted IDs gone across reinsertion', () => {
  const code = 'flowchart LR\nA -->|first| B\nA -->|second| B'
  const { ed, events } = setup(code)
  ed.setSelection(['edge:A->B#0'])
  const selections: string[][] = []
  ed.on('selectionChange', event => selections.push(event.entityIds))
  ed.setCode(code.replace('first', 'one'))
  ed.setCode('flowchart LR\nA -->|second| B')
  expect(selections).toEqual([[]])
  ed.setCode('flowchart LR\nA -->|second| B\nA -->|new| B')
  ed.undo()
  expect(ed.selection).toEqual(['edge:A->B#0'])
  expect(events[3].idRemap.get('edge:A->B#1')).toBeNull()
  expect(events[3].idRemap.get('edge:A->B#0')).toBe('edge:A->B#1')
  ed.redo()
  expect(ed.selection).toEqual([])
  expect(events[4].idRemap.get('edge:A->B#0')).toBeNull()
  expect(events[4].idRemap.get('edge:A->B#1')).toBe('edge:A->B#0')
})

it('maps the previously inserted row to gone on undo and avoids phantom keys on redo', () => {
  const { ed, events } = setup('timeline\n2000 : First')
  ed.setCode('timeline\n2000 : First\n2001 : Next')
  const added = ed.result.lineItems!.items[1].entityId
  ed.setCode('timeline\n2000 : First\n2002 : Other')
  ed.undo()
  expect(events[2].idRemap.get(added)).toBeNull()
  ed.redo()
  expect([...events[3].idRemap.keys()]).toEqual(['item:1'])
})

it('retains stable IDs when reversing, renaming and inserting in a single transaction', () => {
  const { ed, events } = setup('classDiagram\nA --> B\nA --> B')
  const result = ed.dispatchBatch([
    { type: 'cl.reverseRelation', relId: 'rel:A->B#0' },
    { type: 'cl.renameClass', id: 'B', name: 'Beta' },
    { type: 'cl.connect', source: 'A', target: 'Beta' },
  ])
  expect(result?.created).toEqual(['rel:Beta->A#0', 'rel:A->Beta#1'])
  expect(result?.idRemap.get('class:B')).toBe('class:Beta')
  expect(result?.idRemap.get('rel:A->B#0')).toBe('rel:Beta->A#0')
  expect(result?.idRemap.get('rel:A->B#1')).toBe('rel:A->Beta#0')
  ed.undo()
  expect(events[1].idRemap.get('rel:A->Beta#1')).toBeNull()
  expect(events[1].idRemap.get('rel:A->Beta#0')).toBe('rel:A->B#1')
})

it.each([
  ['classDiagram\n class Old {\n +name\n }', 'classDiagram\n class New {\n +size\n }'],
  ['stateDiagram-v2\n state Parent {\n  A --> B\n }', 'stateDiagram-v2\n state Root {\n  X --> Y\n }'],
  ['sequenceDiagram\n participant A\n A->>B: start', 'sequenceDiagram\n participant C\n C->>D: finish'],
])('ignores shared declaration keywords and block punctuation on replacement of %s', (code, replacement) => {
  const { ed, events } = setup(code)
  ed.setCode(replacement, 'api')
  expect(events[0].sourceReplaced).toBe(true)
  expect([...events[0].idRemap.values()].every(id => id === null)).toBe(true)
})

it('clears the selected parallel edge on direct dispatch and reports the map before selection notification', () => {
  const { ed, events, selections } = setup('flowchart LR\nA --> B\nA -.-> B')
  const id = 'edge:A->B#0'
  ed.setSelection([id])
  const changes: string[] = []
  ed.on('change', () => changes.push('change'))
  ed.on('selectionChange', () => changes.push('selection'))
  const result = ed.dispatch({ type: 'deleteEdge', edgeId: id })
  expect(result?.idRemap.get(id)).toBeNull()
  expect(events[0].idRemap.get('edge:A->B#1')).toBe(id)
  expect(changes).toEqual(['change', 'selection'])
  expect(selections).toEqual([[]])
})

it('changes the IDs of all parallel ER relations together with the renamed endpoint', () => {
  const { ed, events } = setup('erDiagram\nA ||--o{ B : first\nA ||--o{ B : second')
  ed.setSelection(['entity:A', 'erel:A->B#1'])
  const result = ed.dispatch({ type: 'er.renameEntity', id: 'A', name: 'Account' })
  expect(result?.idRemap.get('entity:A')).toBe('entity:Account')
  expect(result?.idRemap.get('erel:A->B#0')).toBe('erel:Account->B#0')
  expect(ed.selection).toEqual(['entity:Account', 'erel:Account->B#1'])
  ed.undo()
  expect(events[1].idRemap.get('erel:Account->B#1')).toBe('erel:A->B#1')
})

it('retains an unaffected repeated chain after an earlier endpoint and its connections disappear', () => {
  const { ed } = setup('flowchart LR\nA --> B --> C --> D\nC --> D')
  const result = ed.deleteEntities(['node:B', 'edge:B->C#0', 'edge:C->D#0'])
  expect(result?.idRemap.get('node:B')).toBeNull()
  expect(result?.idRemap.get('node:A')).toBe('node:A')
  expect(result?.idRemap.get('edge:B->C#0')).toBeNull()
  expect(result?.idRemap.get('edge:C->D#0')).toBeNull()
  expect(result?.idRemap.get('edge:C->D#1')).toBe('edge:C->D#0')
  expect(ed.result.flowchart?.edges).toHaveLength(1)
})

it('renews IDs inside a multiline source reset but maps unchanged rows to the fresh handles', () => {
  const code = 'requirementDiagram\n requirement spec {\n  id: 1\n }\n element model {\n  type: file\n }\n model - satisfies -> spec'
  const { ed, events } = setup(code)
  ed.dispatch({ type: 'li.setLabel', itemId: 'item:1', label: 'Renamed item' })
  ed.setSelection(['item:4'])
  ed.setCode(code, 'api')
  const id = ed.result.lineItems!.items.find(item => item.label === 'model')!.entityId
  expect(id).not.toBe('item:4')
  expect(events[1].idRemap.get('item:4')).toBe(id)
  expect(ed.selection).toEqual([id])
  const op = { type: 'li.setLabel', itemId: id, label: 'Updated' } as const
  expect(ed.previewResult(op)?.lineItems?.items.find(i => i.entityId === id)?.label).toBe('Updated')
  ed.undo()
  expect(events[2].idRemap.get(id)).toBe('item:4')
  ed.redo()
  expect(events[3].idRemap.get('item:4')).toBe(id)
})

it.each([
  ['the first source', 'A & B --> C', 'B --> C', [null, 'B->C#0']],
  ['the last source', 'A & B --> C', 'A --> C', ['A->C#0', null]],
  ['a source whose name begins the next', 'A & A2 --> C', 'A2 --> C', [null, 'A2->C#0']],
  ['the first target', 'A --> B & C', 'A --> C', [null, 'A->C#0']],
  ['a source of a longer chain', 'A & B --> C --> D', 'B --> C --> D', [null, 'B->C#0', 'C->D#0']],
  ['both sources for another', 'A & B --> C', 'D --> C', [null, null]],
  ['nothing but add a source', 'A & B --> C', 'A & X & B --> C', ['A->C#0', 'B->C#0']],
  ['nothing but swap the sources', 'A & B --> C', 'B & A --> C', ['A->C#0', 'B->C#0']],
  ['nothing but rename a source', 'A & B --> C', 'Ax & B --> C', ['Ax->C#0', 'B->C#0']],
  ['nothing but label the link', 'A & B --> C', 'A & B -->|x| C', ['A->C#0', 'B->C#0']],
])('follows each edge of a fan when the source loses %s', (_, line, next, expected) => {
  const { ed, events } = setup(`flowchart LR\n ${line}\n X --> Y`)
  const ids = ed.result.flowchart!.edges.slice(0, -1).map(edge => edge.entityId)
  ed.setSelection([ids[0]])
  ed.setCode(`flowchart LR\n ${next}\n X --> Y`, 'canvas')
  expect(ids.map(id => events[0].idRemap.get(id))).toEqual(expected.map(id => id && 'edge:' + id))
  expect(events[0].idRemap.get('edge:X->Y#0')).toBe('edge:X->Y#0')
  expect(ed.selection).toEqual(expected[0] ? ['edge:' + expected[0]] : [])
})
