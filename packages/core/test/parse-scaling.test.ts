import { describe, expect, it } from 'vitest'
import { MermaidWysiwygEditor, parse, type EditorOp, type ParseResult } from '../src'
import { statements } from './statements'

interface CpuTime { user: number; system: number }
declare const process: { threadCpuUsage(since?: CpuTime): CpuTime }

const BUDGET_MS = 1000
const TAB = '\t'

const longLines: Array<[name: string, graph: keyof ParseResult, header: string, line: string]> = [
  ['participant id', 'sequence', 'sequenceDiagram', `participant a${TAB.repeat(600)}b`],
  ['participant line with a carriage return', 'sequence', 'sequenceDiagram', `participant ${TAB.repeat(200)}: \rb`],
  ['activation', 'sequence', 'sequenceDiagram', `activate a${TAB.repeat(3000)}b`],
  ['message without a colon', 'sequence', 'sequenceDiagram', `a${'->'.repeat(50000)}b`],
  ['note without a colon', 'sequence', 'sequenceDiagram', `Note over ${TAB.repeat(100000)}b`],
  ['unrecognized flowchart statements', 'flowchart', 'flowchart TD', 'bad/name;'.repeat(16000)],
  ['flowchart class list', 'flowchart', 'flowchart TD', `class ${TAB.repeat(3000)}!`],
  ['flowchart class name', 'flowchart', 'flowchart TD', `class a${TAB.repeat(100000)}hot`],
  ['flowchart dotted edge label', 'flowchart', 'flowchart TD', `a -. ${'.'.repeat(100000)}b`],
  ['flowchart chain of unclosed dotted edges', 'flowchart', 'flowchart TD', `a${' -. a'.repeat(60000)} !`],
  ['flowchart chain of unclosed solid edges', 'flowchart', 'flowchart TD', `a${'-- a'.repeat(75000)} !`],
  ['flowchart row of slanted nodes', 'flowchart', 'flowchart TD', `${'a[//]&'.repeat(25000)}a[/${'\\'.repeat(150000)}x/]`],
  ['flowchart list of class names', 'flowchart', 'flowchart TD', `a${Array.from({ length: 50000 }, (_, i) => `:::c${100000 + i}`).join('')}`],
  ['flowchart direction', 'flowchart', 'flowchart TD', `direction TB${TAB.repeat(100000)}b`],
  ['flowchart subgraph with a carriage return', 'flowchart', 'flowchart TD', `subgraph ${TAB.repeat(100000)}a\rb`],
  ['state declaration', 'state', 'stateDiagram-v2', `state a${TAB.repeat(3000)}!`],
  ['quoted state declaration', 'state', 'stateDiagram-v2', `state "a" as b${TAB.repeat(100000)}!`],
  ['state description with a carriage return', 'state', 'stateDiagram-v2', `a :${TAB.repeat(100000)}b\rc`],
  ['state class assignment', 'state', 'stateDiagram-v2', `class ${TAB.repeat(3000)}!`],
  ['class relation', 'classGraph', 'classDiagram', `a${'.'.repeat(100000)}!`],
  ['class relation label with a carriage return', 'classGraph', 'classDiagram', `a --> b :${TAB.repeat(100000)}c\rd`],
  ['class declaration', 'classGraph', 'classDiagram', `class a${TAB.repeat(100000)}b`],
  ['class member with a carriage return', 'classGraph', 'classDiagram', `a :${TAB.repeat(100000)}b\rc`],
  ['class method with a carriage return', 'classGraph', 'classDiagram', `a : go()${' '.repeat(100000)}b\rc`],
  ['entity declaration', 'er', 'erDiagram', `a${TAB.repeat(100000)}b`],
  ['entity relation', 'er', 'erDiagram', `${'oo--'.repeat(50000)}!`],
  ['entity relation label with a carriage return', 'er', 'erDiagram', `a ||--o{ b :${TAB.repeat(100000)}c\rd`],
  ['gantt task', 'gantt', 'gantt', `a${TAB.repeat(100000)}b`],
  ['gantt section with a carriage return', 'gantt', 'gantt', `section ${TAB.repeat(100000)}a\rb`],
  ['unclosed bracket', 'lineItems', 'mindmap', `a${'('.repeat(50000)}`],
]

function elapsed(run: () => void): number {
  const started = process.threadCpuUsage()
  run()
  const { user, system } = process.threadCpuUsage(started)
  return (user + system) / 1000
}

describe('long statement lines', () => {
  it.each(longLines)('opens a diagram with a long %s promptly', (_name, graph, header, line) => {
    const code = `${header}\n${line}`
    let editor = new MermaidWysiwygEditor()
    expect(elapsed(() => (editor = new MermaidWysiwygEditor({ code })))).toBeLessThan(BUDGET_MS)
    expect(editor.code).toBe(code)
    expect(editor.result[graph]).not.toBeNull()
  })

  it.each([
    ['blank lines', '\n'.repeat(100000)],
    ['carriage returns', '\r'.repeat(100000)],
    ['unclosed init directives', '%%{init:{\n'.repeat(60000)],
  ])('sets the flowchart curve promptly after many %s', (_name, text) => {
    const editor = new MermaidWysiwygEditor({ code: `flowchart TD\n  A --> B\n${text}x` })
    expect(elapsed(() => editor.dispatch({ type: 'setFlowCurve', value: 'linear' }))).toBeLessThan(BUDGET_MS)
    expect(editor.code).toContain("'curve': 'linear'")
  })
})

describe.each(Object.entries(statements))('a long run anywhere in a %s statement', (_type, [header, lines]) => {
  const boundaries = (line: string) => Array.from({ length: line.length + 1 }, (_, at) => at)
    .filter((at) => !/^\w\w$/.test(line.slice(Math.max(0, at - 1), at + 1)))

  it.each(lines)('reads %s promptly', (line) => {
    for (const size of [1000, 20000]) {
      const spent = elapsed(() => {
        for (const at of boundaries(line)) {
          for (const run of [' ', '"', '~', '-', '[', 'a']) {
            const start = `${header}\n${line.slice(0, at)}${run.repeat(size)}`
            for (const end of [line.slice(at), `${line.slice(at)}\rb`, '!']) parse(start + end)
          }
        }
      })
      expect(spent).toBeLessThan(BUDGET_MS)
    }
  })
})

describe('many lines that leave something open', () => {
  it.each(['A@{"\\"', 'A@{', 'A["x', 'A -->', 'A -->|x', 'A -->|', 'B -- "x', '| B -->', 'A -- x', 'x --> A -- y', 'A == x', 'A -. x', 'A[x', 'x] --> A[y', 'A>x'])('opens a flowchart of 10,000 lines of %s promptly', (line) => {
    const code = `flowchart LR\n${Array.from({ length: 10000 }, () => line).join('\n')}`
    expect(elapsed(() => parse(code))).toBeLessThan(BUDGET_MS)
  })
})

describe('operations on a diagram of 2,000 lines', () => {
  const ring = (header: string, row: (from: string, to: string) => string, ...extra: string[]) =>
    [header, ...extra, ...Array.from({ length: 2000 }, (_, i) => row(`n${i}`, `n${(i + 1) % 2000}`))].join('\n')
  const rows = (header: string, row: (i: number) => string) => [header, ...Array.from({ length: 2000 }, (_, i) => row(i))].join('\n')

  const cases: Array<[name: string, code: string, op: EditorOp]> = [
    ['delete a class', ring('classDiagram', (a, b) => `${a}~T~ --> ${b} : x`), { type: 'cl.deleteClass', id: 'n5' }],
    ['rename a class', ring('classDiagram', (a, b) => `${a}~T~ --> ${b} : x`), { type: 'cl.renameClass', id: 'n5', name: 'Van' }],
    ['connect a class', ring('classDiagram', (a, b) => `${a}~T~ --> ${b} : x`), { type: 'cl.connect', source: 'n5', target: 'n900' }],
    ['delete an entity', ring('erDiagram', (a, b) => `"${a}":::hot ||--|| "${b}" : x`), { type: 'er.deleteEntity', id: 'n5' }],
    ['rename an entity', ring('erDiagram', (a, b) => `"${a}":::hot ||--|| "${b}" : x`), { type: 'er.renameEntity', id: 'n5', name: 'Big van' }],
    ['delete a state', ring('stateDiagram-v2', (a, b) => `${a}:::hot --> ${b} : x`), { type: 'st.deleteState', id: 'n5' }],
    ['reverse a transition', ring('stateDiagram-v2', (a, b) => `${a}:::hot --> ${b} : x`), { type: 'st.reverseTransition', transId: 'trans:n5->n6#0' }],
    ['delete a participant', ring('sequenceDiagram', (a, b) => `${a}->>${b}: x`), { type: 'seq.deleteParticipant', id: 'n5' }],
    ['rename a participant', ring('sequenceDiagram', (a, b) => `${a}->>${b}: x`), { type: 'seq.renameParticipant', id: 'n5', name: 'Van' }],
    ['delete a node', ring('flowchart LR', (a, b) => `${a} --> ${b}`), { type: 'deleteNode', id: 'n5' }],
    ['connect a node', ring('flowchart LR', (a, b) => `${a} --> ${b}`), { type: 'connect', source: 'n5', target: 'n900' }],
    ['delete a requirement', ring('requirementDiagram', (a, b) => `${a} - traces -> ${b}`, 'requirement n5 {', 'id: 1', '}'), { type: 'li.deleteItem', itemId: 'item:1' }],
    ['rename a requirement', ring('requirementDiagram', (a, b) => `${a} - traces -> ${b}`, 'requirement n5 {', 'id: 1', '}'), { type: 'li.setLabel', itemId: 'item:1', label: 'Goal' }],
    ['delete a block', ring('block-beta', (a, b) => `${a} --> ${b}`, 'n5', 'n6'), { type: 'li.deleteItem', itemId: 'item:1' }],
    ['delete a card', rows('kanban', (i) => (i ? `  n${i}[Card ${i}]` : 'col[Column]')), { type: 'li.deleteItem', itemId: 'item:5' }],
    ['delete a service', ring('architecture-beta', (a, b) => `${a}:R -- L:${b}`, 'service n5(server)[Five]'), { type: 'li.deleteItem', itemId: 'item:1' }],
    ['rename a Sankey node', ring('sankey-beta', (a, b) => `${a},${b},10`), { type: 'li.setLabel', itemId: 'item:6', label: 'Van' }],
  ]

  it.each(cases)('%s promptly', (_name, code, op) => {
    const editor = new MermaidWysiwygEditor({ code })
    let result: unknown = null
    expect(elapsed(() => (result = editor.dispatch(op)))).toBeLessThan(BUDGET_MS)
    expect(result).not.toBeNull()
  })

  const gap = ' '.repeat(20000)
  const long: Array<[name: string, code: string, op: EditorOp]> = [
    ['a destroy line', `sequenceDiagram\nA->>B: x\ndestroy C${gap}!\nlinks C${gap}!`, { type: 'seq.renameParticipant', id: 'A', name: 'Van' }],
    ['a requirement relation', `requirementDiagram\nrequirement a {\n}\nb${gap}! - x\nclass b${gap},c`, { type: 'li.setLabel', itemId: 'item:1', label: 'Goal' }],
    ['a class annotation', `classDiagram\nclass A${gap}\nA --> B`, { type: 'cl.setAnnotation', id: 'A', annotation: 'interface' }],
    ['a state style line', `stateDiagram-v2\nA --> B\nclass A,B${gap}hot\nstyle A,B${gap}fill:red`, { type: 'st.deleteState', id: 'A' }],
    ['a link style', `flowchart LR\nA --> B\nlinkStyle 0 stroke:red${gap},x:y;${gap}`, { type: 'setEdgeColor', edgeId: 'edge:A->B#0', value: 'blue' }],
    ['a node style', `flowchart LR\nA --> B\nstyle A fill:red${gap},x:y;${gap}`, { type: 'setNodeColor', id: 'A', prop: 'fill', value: 'blue' }],
    ['a spaced participant name', 'sequenceDiagram\nBig box->>B: x', { type: 'seq.renameParticipant', id: 'Big box', name: 'a-'.repeat(20000) + '!' }],
    ['a branch setting', `---\nconfig:\n  gitGraph:\n    mainBranchName: a${gap}b\n---\ngitGraph\ncommit\nbranch dev`, { type: 'li.setLabel', itemId: 'item:7', label: 'van' }],
  ]

  it.each(long)('edits a diagram with a long run in %s promptly', (_name, code, op) => {
    const editor = new MermaidWysiwygEditor({ code })
    expect(elapsed(() => editor.dispatch(op))).toBeLessThan(BUDGET_MS)
  })
})

describe('joined flowchart nodes', () => {
  const joined = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => `${prefix}${i}`).join(' & ')

  it('connects every pair', () => {
    expect(parse(`flowchart TD\n  ${joined('a', 100)} --> ${joined('b', 100)}`).flowchart!.edges).toHaveLength(10_000)
  })

  it('counts edges across the whole diagram', () => {
    const line = `${joined('a', 100)} --> ${joined('b', 100)}`
    expect(parse(`flowchart TD\n  ${line}\n  x --> y`).flowchart).toBeNull()
  })

  it('leaves a diagram with too many edges view-only', () => {
    const code = `flowchart TD\n  ${joined('a', 5000)} --> ${joined('b', 5000)}`
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.result.flowchart).toBeNull()
    expect(editor.code).toBe(code)
  })
})

describe('statement boundaries', () => {
  it.each([
    ['participant A', 'A', 'A', 'participant'],
    ['participant A;', 'A', 'A', 'participant'],
    ['participant A B', 'A B', 'A B', 'participant'],
    ['participant A   as   Alice Smith ;', 'A', 'Alice Smith', 'participant'],
    ['participant A as B as C', 'A', 'B as C', 'participant'],
    ['participant A@{ "type" : "queue" }', 'A', 'A', 'queue'],
    ['participant A as Alice @{ "type" : "queue" } ;', 'A', 'Alice @{ "type" : "queue" }', 'participant'],
    ['participant A as Main store@{ "type": "queue" }', 'A', 'Main store@{ "type": "queue" }', 'participant'],
    ['participant A@{ "type": "queue" } as Main store', 'A', 'Main store', 'queue'],
    ['actor A@{ "note" : "x as y" }', 'A', 'A', 'actor'],
  ])('reads %s', (line, id, label, ptype) => {
    const [participant] = parse(`sequenceDiagram\n  ${line}`).sequence!.participants
    expect({ id: participant.id, label: participant.label, ptype: participant.ptype }).toEqual({ id, label, ptype })
  })

  it.each(['activate A;', 'deactivate A ;'])('renames the participant in %s', (line) => {
    const editor = new MermaidWysiwygEditor({ code: `sequenceDiagram\n  participant A\n  ${line}` })
    editor.dispatch({ type: 'seq.renameParticipant', id: 'A', name: 'Zed' })
    expect(editor.code).toContain(line.replace('A', 'Zed'))
  })

  it.each([
    ['CUSTOMER ||--o{ ORDER : places', 'CUSTOMER', 'ORDER'],
    ['zoo}o--o{oops : x', 'zoo', 'oops'],
    ['CUSTOMER||--o{ORDER : places', 'CUSTOMER', 'ORDER'],
  ])('splits the entity relation %s', (line, source, target) => {
    const [relation] = parse(`erDiagram\n  ${line}`).er!.relations
    expect([relation.source, relation.target]).toEqual([source, target])
  })

  it('locates the id, alias and attributes in the source', () => {
    const text = (code: string, span: { start: number; end: number } | null) => span && code.slice(span.start, span.end)
    const after = 'sequenceDiagram\n  participant A  as  Alice  @{ "type" : "queue" } ;'
    const trailing = parse(after).sequence!.participants[0].decl!
    expect([text(after, trailing.idSpan), text(after, trailing.aliasSpan), text(after, trailing.attrsSpan)]).toEqual([
      'A',
      'Alice  @{ "type" : "queue" }',
      null,
    ])
    const before = 'sequenceDiagram\n  participant A@{ "type" : "queue" }  as  Alice ;'
    const leading = parse(before).sequence!.participants[0].decl!
    expect([text(before, leading.idSpan), text(before, leading.aliasSpan), text(before, leading.attrsSpan)]).toEqual([
      'A',
      'Alice',
      '@{ "type" : "queue" }',
    ])
  })

  it('assigns a class to every listed flowchart node', () => {
    const graph = parse('flowchart TD\n  A --> B\n  class A, B  hot ;').flowchart!
    expect(graph.nodes.map((n) => n.classes)).toEqual([['hot'], ['hot']])
  })

  it.each([
    'A -- one --> B -- two --> C',
    'A -. one .-> B -. two .-> C',
    'A == one ==> B == two ==> C',
  ])('keeps both labels in %s', (line) => {
    const graph = parse(`flowchart TD\n  ${line}`).flowchart!
    expect(graph.nodes.map((n) => n.id)).toEqual(['A', 'B', 'C'])
    expect(graph.edges.map((e) => e.label?.trim())).toEqual(['one', 'two'])
  })

  it('lists each class of a node once', () => {
    const graph = parse('flowchart TD\n  A:::x:::y --> B\n  A:::x\n  class A y\n  class A z').flowchart!
    expect(graph.nodes[0].classes).toEqual(['x', 'y', 'z'])
  })

  it('keeps labels on dotted edges that follow an unlabelled one', () => {
    const graph = parse('flowchart TD\n  A -.-> B -. one .-> C -- two --> D').flowchart!
    expect(graph.edges.map((e) => e.label?.trim() ?? null)).toEqual([null, 'one', 'two'])
  })

  it.each([
    ['a..b', 'a', '..', 'b'],
    ['a...b', 'a.', '..', 'b'],
    ['Animal..Dog', 'Animal', '..', 'Dog'],
    ['Animal..Dog : uses', 'Animal', '..', 'Dog'],
    ['Animal <|-- Dog', 'Animal', '<|--', 'Dog'],
    ['Animal..|>Dog : is', 'Animal', '..|>', 'Dog'],
  ])('splits the class relation %s', (line, source, op, target) => {
    const [relation] = parse(`classDiagram\n  ${line}`).classGraph!.relations
    expect([relation.stmt.source, relation.stmt.op, relation.stmt.target]).toEqual([source, op, target])
  })

  it.each([
    ['a((hello))', 'hello'],
    ['a(hello)', 'hello'],
    ['a["hello"]', 'hello'],
    ['a{{hello}}', 'hello'],
    ['a[] (hello)', 'hello'],
  ])('matches the mindmap label in %s', (line, label) => {
    expect(parse(`mindmap\n  ${line}`).lineItems!.items[0].matchText).toBe(label)
  })
})
