import { expect, it } from 'vitest'
import { MermaidWysiwygEditor, type EditorOp } from '../src'

const run = (body: string, op: EditorOp) => {
  const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\n' + body })
  ed.dispatch(op)
  return ed.code.replace('flowchart LR\n', '')
}
const connect = (source: string, target: string): EditorOp => ({ type: 'connect', source, target })

it.each([
  ['into a group', 'A[Out]\nsubgraph one\n  C --> D\nend', connect('A', 'D'), 'A[Out]\nsubgraph one\n  C --> D\nend\nA --> D'],
  ['out of a group', 'A[Out]\nsubgraph one\n  C --> D\nend', connect('D', 'A'), 'A[Out]\nsubgraph one\n  C --> D\nend\nD --> A'],
  ['between two groups', 'subgraph one\n  A\nend\nsubgraph two\n  B\nend', connect('A', 'B'), 'subgraph one\n  A\nend\nsubgraph two\n  B\nend\nA --> B'],
  ['into a group in a group', 'subgraph one\n  A\n  subgraph two\n    B\n  end\nend', connect('A', 'B'), 'subgraph one\n  A\n  subgraph two\n    B\n  end\n  A --> B\nend'],
  ['into a group in a group from outside both', 'A\nsubgraph one\n  subgraph two\n    B\n  end\nend', connect('A', 'B'), 'A\nsubgraph one\n  subgraph two\n    B\n  end\nend\nA --> B'],
  ['within a group', 'A --> B\nsubgraph one\n  A\n  B\nend', connect('B', 'A'), 'A --> B\nsubgraph one\n  A\n  B\n  B --> A\nend'],
])('connects %s without moving a shape', (_, before, op, after) => {
  expect(run(before, op)).toBe(after)
})

it('moves numbered styles past a connection written behind a group', () => {
  expect(run('A[Out]\nsubgraph one\n  C --> D\n  D --> E\nend\nE --> F\nlinkStyle 1,2 stroke:red', connect('A', 'C')))
    .toBe('A[Out]\nsubgraph one\n  C --> D\n  D --> E\nend\nA --> C\nE --> F\nlinkStyle 1,3 stroke:red')
})

const inGroup = 'A --> B\nsubgraph one\n  B --> C\nend\nC --> D'

it.each([
  ['a connection', inGroup, { type: 'deleteEdge', edgeId: 'edge:B->C#0' }, 'A --> B\nsubgraph one\n  B\n  C\nend\nC --> D'],
  ['a shape', inGroup, { type: 'deleteNode', id: 'C' }, 'A --> B\nsubgraph one\n  B\nend\nD'],
  ['a shape on several lines', 'A --> B\nsubgraph one\n  B --> C\n  C --> B\nend', { type: 'deleteNode', id: 'C' }, 'A --> B\nsubgraph one\n  B\nend'],
  ['a shape beside an arrow that stays', 'A --> B\nsubgraph one\n  B --> C\n  C --> B --> D\nend', { type: 'deleteNode', id: 'C' }, 'A --> B\nsubgraph one\n  B --> D\nend'],
  ['part of a chain', 'A --> B\nsubgraph one\n  X --> B --> C\nend', { type: 'deleteEdge', edgeId: 'edge:X->B#0' }, 'A --> B\nsubgraph one\n  B --> C\n  X\nend'],
  ['a connection of a shape in another group', 'subgraph one\n  A\nend\nsubgraph two\n  A --> B\nend', { type: 'deleteEdge', edgeId: 'edge:A->B#0' }, 'subgraph one\n  A\nend\nsubgraph two\n  B\nend'],
] satisfies [string, string, EditorOp, string][])('keeps shapes in their group after deleting %s', (_, before, op, after) => {
  expect(run(before, op)).toBe(after)
})

it.each(['subgraph', 'subgraph inner ["Dock\nyard"]'])('closes the outer group behind a group inside it that opens with %j', opener => {
  const body = `A\nsubgraph outer\n${opener}\nX\nend;\nB\nend`
  expect(run(body, connect('A', 'B'))).toBe(body + '\nA --> B')
})

it.each(['subgraph', 'subgraph one ["Dock\nyard"]'])('moves no shape into a group that opens with %j', opener => {
  expect(run(`A\n${opener}\nC --> D\nend`, connect('A', 'D'))).toBe(`A\n${opener}\nC --> D\nend\nA --> D`)
})

it('keeps the title and style of a group that is written in two parts', () => {
  expect(run('subgraph G [Dock]\nX\nend\nsubgraph G\nA\nend\nstyle G fill:red', { type: 'deleteNode', id: 'X' }))
    .toBe('subgraph G [Dock]\nend\nsubgraph G\nA\nend\nstyle G fill:red')
})

it('deletes the last shape on its own line in a group whose first line draws another', () => {
  expect(run('subgraph S; C[Keep]\nX\nend', { type: 'deleteNode', id: 'X' })).toBe('subgraph S; C[Keep]\nend')
})

it('knows a group that ends with a semicolon', () => {
  expect(run('A[Out]\nsubgraph one\n  C --> D\nend;', connect('A', 'D'))).toBe('A[Out]\nsubgraph one\n  C --> D\nend;\nA --> D')
})

it('keeps an empty group that an arrow still points to', () => {
  expect(run('subgraph S [Dock]\n  X\nend\nA --> S', { type: 'deleteNode', id: 'X' })).toBe('subgraph S [Dock]\nend\nA --> S')
})
