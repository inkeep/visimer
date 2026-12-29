import { expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '../src'

const chart = 'mindmap\n  root((Product))\n    Design\n      Colors\n      Type\n    Build\n      Tests\n'

function add(code: string, place: 'childOf' | 'after', label: string, text?: string) {
  const ed = new MermaidWysiwygEditor({ code })
  const item = ed.result.lineItems?.items.find(item => item.label === label || item.text.startsWith(label))
  if (!item) throw Error('Missing item ' + label)
  const result = ed.dispatch(place === 'childOf'
    ? { type: 'li.addItem', childOf: item.entityId, text }
    : { type: 'li.addItem', after: item.entityId, text })
  return { ed, result }
}

it.each([
  ['the root', chart, 'Product', '      Tests\n    New idea\n'],
  ['a branch with children', chart, 'Design', '      Type\n      New idea\n    Build\n'],
  ['a leaf', chart, 'Tests', '      Tests\n        New idea\n'],
  ['a lone root', 'mindmap\n  root((Product))', 'Product', '  root((Product))\n    New idea'],
  ['a lone root without indentation', 'mindmap\nProduct', 'Product', 'Product\n  New idea'],
  ['a branch indented with tabs', 'mindmap\n\tProduct\n\t\tDesign\n', 'Design', '\t\tDesign\n\t\t\tNew idea\n'],
  ['a node with an icon', 'mindmap\n  Product\n    Design\n    ::icon(fa fa-book)\n    Build', 'Design', '    ::icon(fa fa-book)\n      New idea\n    Build'],
  ['a node with a comment after it', 'mindmap\n  Product\n    Design\n    %% Build is next\n    Build', 'Design', '    Design\n      New idea\n    %% Build is next\n'],
])('adds a child to %s', (_, code, label, written) => {
  const { ed } = add(code, 'childOf', label)
  expect(ed.code).toContain(written)
  expect(ed.code.replace(/\n[ \t]*New idea/, '')).toBe(code)
})

it('adds a child at the level of the shallowest child when children are indented unevenly', () => {
  const { ed } = add('mindmap\n  Product\n    Design\n          Colors\n      Type\n    Build', 'childOf', 'Design')
  expect(ed.code).toBe('mindmap\n  Product\n    Design\n          Colors\n      Type\n      New idea\n    Build')
})

it.each([
  ['below the whole branch', 'Design', '      Type\n    New idea\n    Build\n'],
  ['below a leaf', 'Colors', '      Colors\n      New idea\n      Type\n'],
  ['at the end', 'Tests', '      Tests\n      New idea\n'],
])('adds a sibling %s', (_, label, written) => {
  expect(add(chart, 'after', label).ed.code).toContain(written)
})

it('refuses a sibling of the root, because a mindmap has one root', () => {
  const { ed, result } = add(chart, 'after', 'Product')
  expect(result).toBeNull()
  expect(ed.code).toBe(chart)
})

it.each([
  ['a quoted label', 'mindmap\n  Product\n    a["One\n     (two)\nthree"]', '\n    New idea'],
  ['a label in brackets', 'mindmap\n  Product\n    a(One\ntwo\nthree)\n    ::icon(fa fa-book)', '\n    New idea'],
  ['a cloud', 'mindmap\n  Product\n    a)One\ntwo(', '\n    New idea'],
])('adds a child below %s over several lines', (_, code, written) => {
  expect(add(code, 'childOf', 'Product').ed.code).toBe(code + written)
  expect(add(code, 'after', 'a').ed.code).toBe(code + written)
})

it('refuses a child in a mindmap with a label that never ends', () => {
  expect(add('mindmap\n  Product\n    a["One\n  two', 'childOf', 'Product').result).toBeNull()
})

it('refuses a place in a diagram without one', () => {
  const code = 'journey\n  Make tea: 5: Me'
  expect(add(code, 'childOf', 'Make tea').result).toBeNull()
  expect(add(code, 'after', 'Make tea').result).toBeNull()
})

const board = 'kanban\n  todo[To do]\n    a[Write docs]\n    b[Test]@{ assigned: "Ann" }\n  done[Done]\n'

it.each([
  ['at the end of a column', 'childOf', 'To do', '"Ann" }\n    [New card]\n  done[Done]\n'],
  ['to an empty column', 'childOf', 'Done', '  done[Done]\n    [New card]\n'],
  ['below a card', 'after', 'Write docs', '    a[Write docs]\n    [New card]\n    b[Test]'],
] as const)('adds a kanban card %s', (_, place, label, written) => {
  const { ed } = add(board, place, label)
  expect(ed.code).toContain(written)
  expect(ed.code.replace('    [New card]\n', '')).toBe(board)
})

it.each([
  ['a card below a column', board, 'after', 'To do'],
  ['a card inside a card', board, 'childOf', 'Write docs'],
] as const)('refuses %s', (_, code, place, label) => {
  expect(add(code, place, label).result).toBeNull()
})

it.each([['childOf', 'To do'], ['after', 'a[Write docs]@{']] as const)('adds a card %s %s below details over several lines', (place, label) => {
  const code = 'kanban\n  todo[To do]\n    a[Write docs]@{\n      assigned: "Ann }"\n    }\n  done[Done]'
  expect(add(code, place, label).ed.code).toBe(code.replace('    }\n', '    }\n    [New card]\n'))
})

it('adds a card below details over several lines after a name with an inch mark', () => {
  const code = 'kanban\n  todo[To do]\n    a[Measure 5" pipe]@{\n      assigned: "Ops"\n    }'
  expect(add(code, 'childOf', 'To do').ed.code).toBe(code + '\n    [New card]')
})

const history = 'timeline\n  title Plan\n  section Start\n    2026 : Launch\n         : Party\n    2027\n    2028 : Grow : Hire\n'

it.each([
  ['after the last event of a period', 'Launch', '         : Party\n         : New event\n    2027'],
  ['below a later event', 'Party', '         : Party\n         : New event\n    2027'],
  ['to a period without events', '2027', '    2027\n      : New event\n    2028'],
])('adds a timeline event %s', (_, label, written) => {
  const { ed } = add(history, 'after', label)
  expect(ed.code).toContain(written)
  expect(ed.code.replace(/ *: New event\n/, '')).toBe(history)
})

it('adds a timeline event to a period that has several on one line', () => {
  const ed = new MermaidWysiwygEditor({ code: history })
  const id = ed.result.lineItems?.items.find(item => item.text.startsWith('2028'))?.entityId
  if (!id) throw Error('Missing period')
  ed.dispatch({ type: 'li.addItem', after: id, text: ': Move' })
  expect(ed.code).toBe(history + '         : Move\n')
})

it('keeps a colon that belongs to the name of a timeline event', () => {
  expect(add(history, 'after', '2027', ':30 check-in').ed.code).toContain('    2027\n      : :30 check-in\n')
})

it.each(['Plan', 'Start'])('refuses a timeline event below the heading %s', label => {
  expect(add(history, 'after', label).result).toBeNull()
})

const schedule = 'gantt\n  dateFormat YYYY-MM-DD\n  section Dock\n    Survey :a1, 2026-01-05, 5d\n    Repair :after a1, 7d\n  section Yard\n    Paint :3d\n'

function addTask(code: string, name: string) {
  const ed = new MermaidWysiwygEditor({ code })
  return { ed, result: ed.dispatch({ type: 'gantt.addTask', after: ed.result.gantt?.tasks.find(task => task.name === name)?.entityId }) }
}

it('adds a Gantt task below another one, starting when that one ends', () => {
  const { ed, result } = addTask(schedule, 'Survey')
  expect(ed.code).toBe(schedule.replace('5d\n', '5d\n    New task :5d\n'))
  expect(ed.selection).toEqual(result?.created)
  expect(ed.result.gantt?.tasks.find(task => task.entityId === ed.selection[0])?.section).toBe('Dock')
})

it.each([['Milestone :milestone, m1, 2026-01-05, 0d', '1d'], ['Call :done, 30m', '30m'], ['Trip :2026-01-05, 2026-01-09', '1d']])('gives the task below "%s" the length %s', (task, length) => {
  const { ed } = addTask(`gantt\n  ${task}`, task.split(' :')[0])
  expect(ed.code).toBe(`gantt\n  ${task}\n  New task :${length}`)
})

it.each([
  ['a task that starts after one of them', schedule + '    Dry :after task2, 1d\n'],
  ['a link on one of them', schedule + '    click task2 href "https://example.com"\n'],
  ['a task named like one of them', schedule.replace(':a1', ':task1').replace('after a1, 7d', '7d')],
  ['a link in capitals on one of them', schedule + '    CLICK task2 call open()\n'],
])('refuses a Gantt task that would renumber the unnamed tasks, with %s', (_, code) => {
  const { ed, result } = addTask(code, 'Survey')
  expect(result).toBeNull()
  expect(ed.code).toBe(code)
})

it.each([
  ['on its own line', 'flowchart TD\n  A[Start] --> B[End]\n  B --> C[Last]\n', '  A[Start] --> B[End]\n  A --> n1[New node]\n  B --> C[Last]\n'],
  ['in the group that a shape defined above joins later', 'flowchart TD\n  A[Start]\n  subgraph one\n    A\n  end\n', '    A\n    A --> n1[New node]\n  end\n'],
  ['in the innermost group', 'flowchart TD\n  subgraph one\n    subgraph two\n      A[Start]\n    end\n    A --> B\n  end\n', '      A[Start]\n      A --> n1[New node]\n    end\n'],
  ['in the same group', 'flowchart TD\n  subgraph one\n    A[Start]\n  end\n  A --> B\n', '    A[Start]\n    A --> n1[New node]\n  end\n'],
])('adds a connected shape %s', (_, code, written) => {
  const ed = new MermaidWysiwygEditor({ code })
  const result = ed.dispatch({ type: 'addNode', from: 'A', label: 'New node', id: 'n1' })
  expect(ed.code).toContain(written)
  expect(ed.selection).toEqual(['node:n1'])
  expect(result?.created).toEqual(['node:n1', 'edge:A->n1#0'])
  expect(ed.result.flowchart?.edges.map(edge => edge.entityId)).toContain('edge:A->n1#0')
})

it('keeps the IDs of the other connections when a connected shape is added above them', () => {
  const ed = new MermaidWysiwygEditor({ code: 'flowchart TD\n  A --> B\n  B --> C\n' })
  const { idRemap } = ed.dispatch({ type: 'addNode', from: 'A', id: 'D' }) ?? {}
  expect([idRemap?.get('edge:A->B#0'), idRemap?.get('edge:B->C#0')]).toEqual(['edge:A->B#0', 'edge:B->C#0'])
})

it('numbers the items that keep their first name', () => {
  const ed = new MermaidWysiwygEditor({ code: board })
  for (let i = 0; i < 3; i++) ed.dispatch({ type: 'li.addItem', childOf: 'item:1' })
  expect(ed.result.lineItems?.items.map(item => item.label)).toEqual(['To do', 'Write docs', 'Test', 'New card', 'New card 2', 'New card 3', 'Done'])
})

it.each(['', '  ', '%% later'])('refuses an item without a name: "%s"', text => {
  const { ed, result } = add(chart, 'after', 'Colors', text)
  expect(result).toBeNull()
  expect(ed.code).toBe(chart)
})

it('adds a kanban card to a board with a brace in a quoted name', () => {
  const code = 'kanban\n  todo["Explain @{ syntax"]\n    a[Write docs]\n'
  expect(add(code, 'after', 'Write docs').ed.code).toBe(code + '    [New card]\n')
})

it('keeps the colors of the other lines when a connected shape is added', () => {
  const ed = new MermaidWysiwygEditor({ code: 'flowchart TD\n  A --> B\n  B --> C\n  linkStyle 1 stroke:red\n' })
  ed.dispatch({ type: 'addNode', from: 'A', id: 'D', line: 'dotted', arrowEnd: 'open' })
  expect(ed.code).toBe('flowchart TD\n  A --> B\n  A -.- D[D]\n  B --> C\n  linkStyle 2 stroke:red\n')
})

it('adds a Gantt task to a chart with a web address that looks like a task', () => {
  const { result } = addTask(schedule + '    click a1 href "https://example.com/task2"\n', 'Survey')
  expect(result?.created).toHaveLength(1)
})

it('does not reuse a name between two quoted labels on the header line', () => {
  const ed = new MermaidWysiwygEditor({ code: 'graph LR; A["Item [1] ready"] --> B["Existing"]\n  C --> D' })
  expect(ed.dispatch({ type: 'addNode', from: 'C' })?.created?.[0]).toBe('node:E')
})

it('adds a connected shape beside a style for all lines', () => {
  const ed = new MermaidWysiwygEditor({ code: 'graph LR; A-->B\n  C-->D\n  linkStyle default stroke:red' })
  expect(ed.dispatch({ type: 'addNode', from: 'C', id: 'E' })?.created).toEqual(['node:E', 'edge:C->E#0'])
})

it('selects only the new shape when a batch adds it', () => {
  const ed = new MermaidWysiwygEditor({ code: 'flowchart TD\n  A --> B' })
  ed.dispatchBatch([{ type: 'addNode', from: 'A', id: 'C' }])
  expect(ed.selection).toEqual(['node:C'])
})

it.each([['A', 'n1'], ['my-node', 'n1'], ['report', 'report'], ['LR', 'LR']])('gives a new shape named %s on a chart that starts on the header line the ID %s', (id, given) => {
  const ed = new MermaidWysiwygEditor({ code: 'graph LR; A[report]-->my-node\n  one --> two' })
  expect(ed.dispatch({ type: 'addNode', from: 'one', id })?.created?.[0]).toBe('node:' + given)
})

it('refuses a connected shape when styled lines cannot be counted', () => {
  const ed = new MermaidWysiwygEditor({ code: 'graph LR; A-->B\n  C-->D\n  linkStyle 1 stroke:red' })
  expect(ed.dispatch({ type: 'addNode', from: 'C' })).toBeNull()
})

it('refuses a shape connected to a missing one', () => {
  const ed = new MermaidWysiwygEditor({ code: 'flowchart TD\n  A --> B' })
  expect(ed.dispatch({ type: 'addNode', from: 'X' })).toBeNull()
})

it('selects the new node, and undo removes it', () => {
  const { ed, result } = add(chart, 'childOf', 'Design', 'Icons')
  expect(ed.code).toContain('      Type\n      Icons\n    Build')
  expect(ed.selection).toEqual(result?.created)
  expect(ed.result.lineItems?.items.find(item => item.entityId === ed.selection[0])?.label).toBe('Icons')
  ed.undo()
  expect(ed.code).toBe(chart)
})
