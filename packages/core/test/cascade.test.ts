import { expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '../src'
import { deletions } from './deletions'

it('drops only newly empty subgraph wrappers on single or batch deletion', () => {
  const code = 'flowchart LR\nsubgraph client [Client]\n  UI[App]\nend\nsubgraph api [API]\n  GW --> SVC\nend\nUI --> GW\nSVC --> DB'
  for (const [ids, removed, kept] of [
    [['node:UI'], 'client', 'api'],
    [['node:GW', 'node:SVC'], 'api', 'client'],
  ] as const) {
    const ed = new MermaidWysiwygEditor({ code })
    expect(ed.deleteEntities(ids)).not.toBeNull()
    expect(ed.code).not.toContain('subgraph ' + removed)
    expect(ed.result.flowchart?.subgraphs.map(s => s.id)).toEqual([kept])
    ed.undo()
    expect(ed.code).toBe(code)
  }
})

it('prunes nested wrappers, their directions and metadata but preserves unrelated comments', () => {
  const code = 'flowchart LR\nsubgraph outer\n  direction TB\n  %% retain\n  subgraph inner\n    A\n  end\nend\nouter@{ view: collapsed }\nB'
  const ed = new MermaidWysiwygEditor({ code })
  ed.dispatch({ type: 'deleteNode', id: 'A' })
  expect(ed.code).toBe('flowchart LR\n  %% retain\nB')
})

it.each([
  [['event:1'], 'B-->>A: done'],
  [['event:2'], 'A->>B: start'],
  [['event:1', 'event:2'], 'participant A\nparticipant B'],
] as const)('deletes %j without leaving unmatched activation shorthand', (ids, expected) => {
  const code = 'sequenceDiagram\nA->>+B: start\nB-->>-A: done'
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.canDeleteEntities(ids)).toBe(true)
  ed.deleteEntities(ids)
  expect(ed.code).toBe('sequenceDiagram\n' + expected)
  ed.undo()
  expect(ed.code).toBe(code)
})

it('pairs nested activations per actor, including explicit closers', () => {
  const code = 'sequenceDiagram\nA->>+B: outer\nC->>+B: inner\nB-->>-C: done\ndeactivate B'
  const ed = new MermaidWysiwygEditor({ code })
  ed.deleteEntities(['event:2'])
  expect(ed.code).toBe('sequenceDiagram\nA->>+B: outer\nB-->>C: done\ndeactivate B')
  ed.deleteEntities(['event:1'])
  expect(ed.code).toBe('sequenceDiagram\nparticipant A\nB-->>C: done')
})

it('removes empty nested fragments when deleting a participant', () => {
  const code = 'sequenceDiagram\nparticipant A\nparticipant B\nalt Fine\nloop Again\nA->>B: ping\nend\nelse Bad\nB->>A: pong\nend\n'
  const ed = new MermaidWysiwygEditor({ code })
  ed.dispatch({ type: 'seq.deleteParticipant', id: 'A' })
  expect(ed.code).toBe('sequenceDiagram\nparticipant B\n')
})

it('keeps the branch condition when its sibling empties, then removes the exhausted fragment on drag', () => {
  const code = 'sequenceDiagram\nalt Fine\n A->>B: ping\nelse Bad\n B->>A: pong\nend\nA->>C: later'
  const ed = new MermaidWysiwygEditor({ code })
  ed.deleteEntities(['event:2'])
  expect(ed.code).toBe(code.replace(' A->>B: ping\n', ''))
  const moved = ed.dispatch({ type: 'seq.moveEvent', eventId: 'event:4', afterEvent: 'event:6' })
  expect(ed.code).toBe('sequenceDiagram\nA->>C: later\nB->>A: pong')
  expect(moved?.created).toEqual([ed.entityAt(ed.code.length)])
  ed.undo()
  expect(ed.code).toBe(code.replace(' A->>B: ping\n', ''))
})

it.each(deletions)('deletes a %s without losing unrelated source', (_, code, line, expected) => {
  const itemId = 'item:' + line
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.canDeleteEntities([itemId])).toBe(true)
  expect(ed.code).toBe(code)
  ed.deleteEntities([itemId])
  expect(ed.code).toBe(expected)
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(code)
  ed.dispatch({ type: 'li.setLine', itemId, text: '' })
  expect(ed.code).toBe(expected)
})

it('refuses a multi-delete that includes a protected root without applying the child edit', () => {
  const code = 'mindmap\n  root((Root))\n    Parent\n      Child'
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.deleteEntities(['item:1', 'item:2'])).toBeNull()
  expect(ed.code).toBe(code)
  expect(ed.canUndo).toBe(false)
})

it('refuses to remove the last block when even the outer diagram would be empty', () => {
  const code = 'block-beta\n  block:ID\n    A\n  end'
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.deleteEntities(['item:2'])).toBeNull()
  expect(ed.code).toBe(code)
})

it('leaves unrelated empty fragments alone', () => {
  const code = 'sequenceDiagram\nparticipant A\nparticipant B\nopt Later\nend\nA->>B: first\nB->>A: next'
  const ed = new MermaidWysiwygEditor({ code })
  ed.deleteEntities(['event:5'])
  expect(ed.code).toBe(code.replace('A->>B: first\n', ''))
})

it('deletes a block inside a labelled composite and keeps the composite while it has content', () => {
  const code = 'block-beta\n  columns 3\n  block:transform["Transform"]\n    columns 1\n    c["Normalise"]\n    block:inner\n      d["Enrich"]\n    end\n  end\n  e["Store"]\n'
  const ed = new MermaidWysiwygEditor({ code })
  const item = ed.result.lineItems!.items.find(row => row.text === 'c["Normalise"]')!
  expect(ed.deleteEntities([item.entityId])).not.toBeNull()
  expect(ed.code).toBe(code.replace('    c["Normalise"]\n', ''))
  ed.undo()
  const only = 'block-beta\n  block:solo["Solo"]\n    a["A"]\n  end\n  b["B"]\n'
  const lone = new MermaidWysiwygEditor({ code: only })
  expect(lone.deleteEntities([lone.result.lineItems!.items.find(row => row.text === 'a["A"]')!.entityId])).not.toBeNull()
  expect(lone.code).toBe('block-beta\n  b["B"]\n')
})

it('deletes a kanban card with the decoration lines that follow it', () => {
  const code = 'kanban\n  todo[Todo]\n    b[Card with an icon]\n    ::icon(fa fa-book)\n    c[Card with both]@{ icon: star }\n    ::icon(mdi mdi-fire)\n    :::hot\n    d[Last]\n'
  const ed = new MermaidWysiwygEditor({ code })
  const card = ed.result.lineItems!.items.find(row => row.text.startsWith('c['))!
  expect(ed.deleteEntities([card.entityId])).not.toBeNull()
  expect(ed.code).toBe('kanban\n  todo[Todo]\n    b[Card with an icon]\n    ::icon(fa fa-book)\n    d[Last]\n')
})

it('deletes the deletable part of a selection that includes a subgraph', () => {
  const code = 'flowchart TD\n  subgraph S[Group]\n    A[Alpha] --> B[Beta]\n  end\n  C[Gamma] --> A\n'
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.canDeleteEntities(['subgraph:S'])).toBe(false)
  expect(ed.previewDelete(['subgraph:S'])).toBeNull()
  expect(ed.canDeleteEntities(['subgraph:S', 'node:C'])).toBe(true)
  expect(ed.deleteEntities(['subgraph:S', 'node:C'])).not.toBeNull()
  expect(ed.code).toBe('flowchart TD\n  subgraph S[Group]\n    A[Alpha] --> B[Beta]\n  end\n')
  expect(new MermaidWysiwygEditor({ code }).previewDelete(['subgraph:S', 'node:Missing'])).toBeNull()
})
