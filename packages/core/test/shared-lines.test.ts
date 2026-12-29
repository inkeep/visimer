import { expect, it } from 'vitest'
import { MermaidWysiwygEditor, type EditorOp } from '../src'

const add: EditorOp = { type: 'addNode', from: 'A', label: 'New node' }

it.each([
  ['a line with two connections', 'flowchart LR\nC[Keep] --> D; E --> F\nA[Start] --> B[End]', 'G'],
  ['a line that starts with a style', 'flowchart LR\nstyle A fill:#eee; C[Keep] --> D\nA[Start] --> B[End]', 'E'],
  ['quoted names with semicolons', 'flowchart LR\nC["Keep; it"] --> D\nA[Start] --> B[End]', 'E'],
  ['a name that only a style uses', 'flowchart LR\nstyle C fill:#eee\nA[Start] --> B[End]', 'D'],
  ['a statement in the text of a connection', 'flowchart LR; X -- ready; style Q --> C[Keep]; D --> E\nA[Start] --> B[End]', 'F'],
  ['a shape named like the title keyword', 'flowchart LR\naccTitle[Draft] --> C[Keep]; D --> E\nA[Start] --> B[End]', 'F'],
  ['a group on a shared line', 'flowchart LR\nsubgraph C; D\nend\nA[Start] --> B[End]', 'E'],
  ['a shape right after a circle', 'flowchart LR\nX---oD[Keep]; Y -- C --> Z\nA[Start] --> B[End]', 'C'],
  ['a shape right after a cross', 'flowchart LR\nX--xD[Keep]; Y --> C\nA[Start] --> B[End]', 'E'],
])('gives a new shape a name that is free, with %s', (_, code, id) => {
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.dispatch(add)?.created?.[0]).toBe('node:' + id)
  const copy = new MermaidWysiwygEditor({ code })
  expect(copy.dispatch({ type: 'duplicateNode', id: 'A' })?.created).toEqual(['node:' + id])
})

const shared = 'flowchart LR\nA --> B\nX --> Y; linkStyle 1 stroke:red'
const beside = 'flowchart LR\nX --> Y; Y --> Z\nA --> B\nlinkStyle 1 stroke:red'

it.each([
  ['a style on a shared line', shared],
  ['connections on a shared line above a style', beside],
  ['connections on the first line above a style', 'graph LR; X --> Y\nA --> B\nlinkStyle 1 stroke:red'],
  ['a dotted connection on the first line above a style', 'graph LR; X .-> Y\nA --> B\nlinkStyle 1 stroke:red'],
])('refuses what would move a style to another connection, with %s', (_, code) => {
  const ops: EditorOp[] = [add, { type: 'connect', source: 'B', target: 'A' }, { type: 'deleteEdge', edgeId: 'edge:A->B#0' }]
  for (const op of ops) {
    const ed = new MermaidWysiwygEditor({ code })
    expect(ed.dispatch(op), op.type).toBeNull()
    expect(ed.code).toBe(code)
  }
  expect(new MermaidWysiwygEditor({ code }).previewDelete(['node:B'])).toBeNull()
})

it.each([
  ['a line with two connections above', 'flowchart LR\nC[Keep] --> D; E --> F\nA --> B'],
  ['a style on a shared line', shared],
  ['connections on the first line', 'graph LR; X --> Y\nA --> B\nlinkStyle 1 stroke:red,stroke-width:4px'],
  ['a shape named like the title keyword', 'flowchart LR\naccTitle[Draft] --> C[Keep]; D --> E\nA --> B'],
])('refuses to color one connection, with %s', (_, code) => {
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.dispatch({ type: 'setEdgeColor', edgeId: 'edge:A->B#0', value: 'red' })).toBeNull()
  expect(ed.code).toBe(code)
})

it('changes the line of a connection beside a shared line only while no style is numbered', () => {
  const op: EditorOp = { type: 'setEdgeStyle', edgeId: 'edge:A->B#0', line: 'dotted' }
  const plain = new MermaidWysiwygEditor({ code: 'flowchart LR\nX --> Y; Y --> Z\nA --> B' })
  plain.dispatch(op)
  expect(plain.code).toBe('flowchart LR\nX --> Y; Y --> Z\nA -.-> B')
  const code = 'flowchart LR\nX --> Y; Y --> Z\nA --> B\nlinkStyle 0 stroke-width:4px'
  const styled = new MermaidWysiwygEditor({ code })
  expect(styled.dispatch(op)).toBeNull()
  expect(styled.code).toBe(code)
})

it('changes the line of a connection when the numbered styles are only colors', () => {
  const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\nX --> Y; Y --> Z\nA --> B\nlinkStyle 1 stroke:red' })
  ed.dispatch({ type: 'setEdgeStyle', edgeId: 'edge:A->B#0', line: 'dotted' })
  expect(ed.code).toBe('flowchart LR\nX --> Y; Y --> Z\nA -.-> B\nlinkStyle 1 stroke:red')
})

it('leaves the old animation of a connection it cannot count', () => {
  const code = 'flowchart LR\nX --> Y; Y --> Z\nA --> B\nlinkStyle 0 animation-name:vsmr-flow,animation-duration:1s'
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.dispatch({ type: 'setEdgeAnimation', edgeId: 'edge:A->B#0', value: 'none' })).toBeNull()
  expect(ed.code).toBe(code)
})

it('names an animated connection apart from one on a shared line', () => {
  const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\nX e1@--> Y; Y --> Z\nA --> B' })
  ed.dispatch({ type: 'setEdgeAnimation', edgeId: 'edge:A->B#0', value: 'fast' })
  expect(ed.code).toContain('A e2@--> B')
})

it.each([
  ['a quoted title over two lines that contains dashes', 'flowchart LR\nsubgraph S ["One -- two\nthree"]\nA --> B\nend\nlinkStyle 0 stroke:red'],
  ['a name it cannot read further down', 'flowchart LR\nA --> B\nin/out --> C\nlinkStyle 1 stroke:red'],
  ['a style for all of them', beside.replace('linkStyle 1', 'linkStyle default')],
  ['no style', beside.replace('\nlinkStyle 1 stroke:red', '')],
  ['a semicolon in the text of a connection', 'flowchart LR\nA -- ready; go --> B\nX --> Y\nlinkStyle 1 stroke:red'],
  ['dashes in a title', 'flowchart LR\naccTitle: Research -- Draft; done\nA --> B\nX --> Y\nlinkStyle 1 stroke:red'],
  ['dashes in a description', 'flowchart LR\naccDescr: Research -- Draft\nA --> B\nX --> Y\nlinkStyle 1 stroke:red'],
  ['a comment between the lines of a connection', 'flowchart LR\nA -- yes\n%% ; linkStyle 0 stroke:red\nno --> B\nX --> Y'],
])('still adds, connects and deletes with %s', (_, code) => {
  const ops: EditorOp[] = [add, { type: 'connect', source: 'B', target: 'A' }, { type: 'deleteEdge', edgeId: 'edge:A->B#0' }]
  for (const op of ops) expect(new MermaidWysiwygEditor({ code }).dispatch(op), op.type).not.toBeNull()
})

it.each<[EditorOp, number]>([
  [add, 2],
  [{ type: 'connect', source: 'B', target: 'A' }, 2],
  [{ type: 'deleteEdge', edgeId: 'edge:A->B#0' }, 0],
])('renumbers a style in lines that end with a semicolon: %o', (op, index) => {
  const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\nA --> B;\nX --> Y;\nlinkStyle 1 stroke:red;' })
  ed.dispatch(op)
  expect(ed.code).toContain(`\nlinkStyle ${index} stroke:red;`)
})

it.each<[EditorOp, string]>([
  [add, 'A --> B\nA --> C[New node]\nX --> Y; Y --> Z\nlinkStyle 2 stroke:red'],
  [{ type: 'connect', source: 'B', target: 'A' }, 'A --> B\nB --> A\nX --> Y; Y --> Z\nlinkStyle 2 stroke:red'],
  [{ type: 'deleteEdge', edgeId: 'edge:A->B#0' }, 'A\nB\nX --> Y; Y --> Z\nlinkStyle 0 stroke:red'],
  [{ type: 'setEdgeColor', edgeId: 'edge:A->B#0', value: 'blue' }, 'A --> B\nX --> Y; Y --> Z\nlinkStyle 1 stroke:red\nlinkStyle 0 stroke:blue'],
])('counts connections above the first shared line: %o', (op, body) => {
  const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\nA --> B\nX --> Y; Y --> Z\nlinkStyle 1 stroke:red' })
  ed.dispatch(op)
  expect(ed.code).toBe('flowchart LR\n' + body)
})

it.each(['accTitle:Research-->Draft', 'accTitle: 12" pipe\nC[Keep] --> D\naccDescr: 6" pipe'])('reads no connection in the title %j', title => {
  const ed = new MermaidWysiwygEditor({ code: `flowchart LR\n${title}\nA --> B` })
  ed.dispatch({ type: 'setEdgeColor', edgeId: 'edge:A->B#0', value: 'red' })
  expect(ed.code).toContain(`linkStyle ${title.includes('Keep') ? 1 : 0} stroke:red`)
  expect(ed.dispatch(add)?.created?.[0]).toBe('node:' + (title.includes('Keep') ? 'E' : 'C'))
})

it('deletes a shape whose name is only text on a shared line', () => {
  const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\nC[See B] --> D; D --> E\nA --> B' })
  ed.dispatch({ type: 'deleteNode', id: 'B' })
  expect(ed.code).toBe('flowchart LR\nC[See B] --> D; D --> E\nA')
})

it('deletes a shape that is only named in the text of a connection on a shared line', () => {
  const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\nX -- ready; B --> Y; Z --> Q\nA --> B' })
  ed.dispatch({ type: 'deleteNode', id: 'B' })
  expect(ed.code).toBe('flowchart LR\nX -- ready; B --> Y; Z --> Q\nA')
})

it.each([
  ['', 'S', '[Dock]'],
  [' [Old]', 'S', '[Dock]'],
  [' ["Old]; it"]', 'S', '["Dock"]'],
  [' ', 'S', '[Dock]'],
])('titles a group%s that shares its line', (old, id, title) => {
  const ed = new MermaidWysiwygEditor({ code: `flowchart LR\nsubgraph S${old}; C[Keep]\nA --> B\nend` })
  ed.dispatch({ type: 'renameSubgraph', id, title: 'Dock' })
  expect(ed.code).toBe(`flowchart LR\nsubgraph S ${title}; C[Keep]\nA --> B\nend`)
})

it('does not title a group whose title goes on in the next line', () => {
  const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\nsubgraph S [Dock\narea]\nA --> B\nend' })
  expect(ed.dispatch({ type: 'renameSubgraph', id: 'S', title: 'Port' })).toBeNull()
})

it('keeps a group while a shared line draws in it', () => {
  const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\nsubgraph S\n  X[Delete]\n  classDef hot fill:red; A --> B\nend' })
  ed.dispatch({ type: 'deleteNode', id: 'X' })
  expect(ed.code).toBe('flowchart LR\nsubgraph S\n  classDef hot fill:red; A --> B\nend')
})

it('keeps a group that a shared line connects to', () => {
  const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\nsubgraph S\nX\nend\nC --> S; D' })
  ed.dispatch({ type: 'deleteNode', id: 'X' })
  expect(ed.code).toBe('flowchart LR\nsubgraph S\nend\nC --> S; D')
})

it('adds a shape under a requested name that is also a direction', () => {
  const ed = new MermaidWysiwygEditor({ code: 'flowchart TB\nsubgraph S\n  direction LR\n  A --> B\nend' })
  expect(ed.dispatch({ type: 'addNode', id: 'LR' })?.created).toEqual(['node:LR'])
})

it('deletes a shape without connections above a style on a shared line', () => {
  const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\nA --> B\nC[Keep]; linkStyle 0 stroke:red\nX[Delete]' })
  ed.dispatch({ type: 'deleteNode', id: 'X' })
  expect(ed.code).toBe('flowchart LR\nA --> B\nC[Keep]; linkStyle 0 stroke:red')
})

it.each<[string, string, EditorOp]>([
  ['a style of the deleted connection', 'A --> B\nlinkStyle 0 stroke:red; C[Keep]', { type: 'deleteEdge', edgeId: 'edge:A->B#0' }],
  ['a style of the deleted shape', 'A --> B\nstyle A fill:#eee; style B fill:#fee', { type: 'deleteNode', id: 'A' }],
  ['a style of the colored shape', 'A --> B\nstyle A fill:#eee; style B fill:#fee', { type: 'setNodeColor', id: 'A', prop: 'fill', value: '#fff' }],
  ['settings of the deleted connection', 'A e1@--> B\nC; e1@{ animate: true }', { type: 'deleteEdge', edgeId: 'edge:A->B#0' }],
  ['settings of a connection of the deleted shape', 'A e1@--> B\nC; e1@{ animate: true }', { type: 'deleteNode', id: 'A' }],
  ['a title', 'A --> B\nstyle A fill:#eee; accTitle: Dock', { type: 'deleteNode', id: 'A' }],
  ['another place that draws the deleted shape', 'C --> D; B[Keep]\nA --> B', { type: 'deleteNode', id: 'B' }],
  ['a line that also connects the deleted shape', 'A--oE -- r; s --> D; D --> C\nA --> B', { type: 'deleteNode', id: 'A' }],
  ['a name it cannot read that comes with the deleted shape', 'in/out & B\nA --> B', { type: 'deleteNode', id: 'B' }],
  ['another connection of the deleted shape', 'A --> B\nstyle B fill:#fee; A --> C', { type: 'deleteNode', id: 'A' }],
])('refuses what would drop or bring back a statement beside %s', (_, body, op) => {
  const code = 'flowchart LR\n' + body
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.dispatch(op)).toBeNull()
  expect(ed.code).toBe(code)
})
