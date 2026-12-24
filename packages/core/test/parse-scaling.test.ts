import { describe, expect, it } from 'vitest'
import { MermaidWysiwygEditor, parse, type ParseResult } from '../src'

const BUDGET_MS = 1000
const TAB = '\t'

const longLines: Array<[name: string, graph: keyof ParseResult, header: string, line: string]> = [
  ['participant id', 'sequence', 'sequenceDiagram', `participant a${TAB.repeat(600)}b`],
  ['participant line with a carriage return', 'sequence', 'sequenceDiagram', `participant ${TAB.repeat(200)}: \rb`],
  ['activation', 'sequence', 'sequenceDiagram', `activate a${TAB.repeat(3000)}b`],
  ['message without a colon', 'sequence', 'sequenceDiagram', `a${'->'.repeat(50000)}b`],
  ['note without a colon', 'sequence', 'sequenceDiagram', `Note over ${TAB.repeat(100000)}b`],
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
  ['entity declaration', 'er', 'erDiagram', `a${TAB.repeat(100000)}b`],
  ['entity relation', 'er', 'erDiagram', `${'oo--'.repeat(50000)}!`],
  ['entity relation label with a carriage return', 'er', 'erDiagram', `a ||--o{ b :${TAB.repeat(100000)}c\rd`],
  ['gantt task', 'gantt', 'gantt', `a${TAB.repeat(100000)}b`],
  ['gantt section with a carriage return', 'gantt', 'gantt', `section ${TAB.repeat(100000)}a\rb`],
  ['unclosed bracket', 'lineItems', 'mindmap', `a${'('.repeat(50000)}`],
]

function elapsed(run: () => void): number {
  const started = Date.now()
  run()
  return Date.now() - started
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
    ['participant A as Alice @{ "type" : "queue" } ;', 'A', 'Alice', 'queue'],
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
    ['foo--oobar : x', 'f', 'bar'],
    ['CUSTOMER||--o{ORDER : places', 'CUSTOMER', 'ORDER'],
  ])('splits the entity relation %s', (line, source, target) => {
    const [relation] = parse(`erDiagram\n  ${line}`).er!.relations
    expect([relation.source, relation.target]).toEqual([source, target])
  })

  it('locates the id, alias and attributes in the source', () => {
    const code = 'sequenceDiagram\n  participant A  as  Alice  @{ "type" : "queue" } ;'
    const { decl } = parse(code).sequence!.participants[0]
    const text = (span: { start: number; end: number } | null) => span && code.slice(span.start, span.end)
    expect([text(decl!.idSpan), text(decl!.aliasSpan), text(decl!.attrsSpan)]).toEqual([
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
