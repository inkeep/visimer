import { expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '../src'
import { neighbors } from './neighbors'

it.each(neighbors)('retains implicit neighbors after deleting a %s', (_, code, target, expected, names) => {
  const ed = new MermaidWysiwygEditor({ code })
  ed.setSelection([target])
  expect(ed.previewDelete([target])).toBe(expected)
  expect(ed.canDeleteEntities([target])).toBe(true)
  expect(ed.code).toBe(code)
  ed.deleteEntities(ed.selection)
  expect(ed.code).toBe(expected)
  expect(ed.selection).toEqual([])
  const id = ed.entityAt(ed.code.indexOf(names[0]))
  expect(id).toMatch(/^(node|class|entity|state|participant):/)
  ed.undo()
  expect(ed.code).toBe(code)
  expect(ed.selection).toEqual([target])
  expect(ed.canUndo).toBe(false)
  ed.redo()
  expect(ed.code).toBe(expected)
})

it.each([
  ['classDiagram\n class Animal["Wild animal"]\n Animal --> Duck', 'class:Duck', 'classDiagram\n class Animal["Wild animal"]'],
  ['erDiagram\n C["Client"] {\n  int id PK\n }\n C ||--o{ O : places', 'entity:O', 'erDiagram\n C["Client"] {\n  int id PK\n }'],
  ['stateDiagram-v2\n state "At rest" as Idle\n Idle --> Busy\n note right of Idle: waiting', 'state:Busy',
    'stateDiagram-v2\n state "At rest" as Idle\n note right of Idle: waiting'],
  ['stateDiagram-v2\n state Split <<choice>>\n Split --> Busy', 'state:Busy', 'stateDiagram-v2\n state Split <<choice>>'],
  ['sequenceDiagram\n actor Alice as Client\n Alice->>Bob: ping\n Note over Alice: waiting', 'participant:Bob',
    'sequenceDiagram\n actor Alice as Client\n Note over Alice: waiting'],
])('keeps aliases, types and notes when deleting %s', (code, target, expected) => {
  const ed = new MermaidWysiwygEditor({ code })
  ed.deleteEntities([target])
  expect(ed.code).toBe(expected)
})

it('keeps an implicit class after deleting its only member', () => {
  const ed = new MermaidWysiwygEditor({ code: 'classDiagram\n  Duck : +swim()' })
  ed.dispatch({ type: 'cl.deleteMember', id: 'Duck', memberLine: 1 })
  expect(ed.code).toBe('classDiagram\n  class Duck')
})

it('keeps the class known to an annotation when its initial member is deleted', () => {
  const ed = new MermaidWysiwygEditor({ code: 'classDiagram\n  Duck : +swim()\n  <<interface>> Duck\n  Duck --> Pond' })
  ed.dispatch({ type: 'cl.deleteMember', id: 'Duck', memberLine: 1 })
  expect(ed.code).toBe('classDiagram\n  class Duck\n  <<interface>> Duck\n  Duck --> Pond')
})

it('keeps one declaration per survivor across parallel edges and a mixed selection', () => {
  const code = 'classDiagram\n  A --> B\n  A --> B\n  C --> A\n  D --> C'
  const ed = new MermaidWysiwygEditor({ code })
  ed.deleteEntities(['class:B', 'class:C', 'rel:A->B#0'])
  expect(ed.code).toBe('classDiagram\n  class A\n  class D')
  ed.undo()
  expect(ed.code).toBe(code)
})
