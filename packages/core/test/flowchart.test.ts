import { describe, expect, it } from 'vitest'
import { entityAtOffset, labelDisplayText, MermaidWysiwygEditor, parse, type EditorOp } from '../src'

it.each(['A e1@--> B', 'A[bla]e1@--> B', 'A@{ shape: circle } e1@--> B', 'A @{ shape: circle } e1@--> B'])(
  'reads named links in %s and the rest of the chain',
  (first) => {
    const code = `flowchart LR\n  ${first} next-link@==>|go| C\n  e1@{ animate: true }\n  next-link\t@{ step: 1 }`
    const graph = parse(code).flowchart!
    expect(graph.nodes.map((node) => node.id)).toEqual(['A', 'B', 'C'])
    expect(graph.edges.map(({ source, target, id }) => [source, target, id])).toEqual([
      ['A', 'B', 'e1'],
      ['B', 'C', 'next-link'],
    ])
    expect(entityAtOffset(graph, code.indexOf('animate'))).toBe('edge:A->B#0')
    expect(entityAtOffset(graph, code.indexOf('step'))).toBe('edge:B->C#0')
    expect([...graph.statements.values()].map((s) => s.kind)).not.toContain('unknown')
  },
)

it('resolves node and subgraph attributes while treating embedded diagrams as one opaque node', () => {
  const block = `mermaid report["Detail"] {
    flowchart LR
      mermaid nested {
        flowchart LR
        Inner --> Secret
      }
      nested --> Child
      linkStyle 0 stroke:red
  }`
  const code = `flowchart LR
  subgraph sub
  A@{ shape: rect }
  end
  sub@{ view: collapsed }
  A --> report
  ${block}`
  const ed = new MermaidWysiwygEditor({ code })
  const graph = ed.result.flowchart!
  expect(graph.nodes.map((node) => node.id)).toEqual(['A', 'report'])
  expect(graph.edges.map((e) => e.entityId)).toEqual(['edge:A->report#0'])
  expect(entityAtOffset(graph, code.indexOf('shape'))).toBe('node:A')
  expect(entityAtOffset(graph, code.indexOf('collapsed'))).toBe('subgraph:sub')
  expect([...graph.statements.values()].map((s) => s.kind)).not.toContain('unknown')
  ed.dispatch({ type: 'setEdgeColor', edgeId: 'edge:A->report#0', value: 'blue' })
  expect(ed.code).toBe(code + '\n  linkStyle 0 stroke:blue')
})

it('converts legacy animation, preserving color, unrelated dashes and metadata across speed changes', () => {
  const base = `flowchart LR
  A route@--> B
  route @{ curve: linear, animate: true, step: 2 }
  route@{ animation: slow }
  linkStyle 0 stroke:red,stroke-dasharray:8,animation-name:vsmr-flow,animation-duration:2s,animation-timing-function:linear,animation-iteration-count:infinite`
  const ed = new MermaidWysiwygEditor({ code: base })
  const edgeId = 'edge:A->B#0'
  ed.dispatch({ type: 'setEdgeAnimation', edgeId, value: 'fast' })
  const clean = 'flowchart LR\n  A route@--> B\n  route @{ curve: linear, step: 2 }'
  expect(ed.code).toBe(clean + '\n  route@{ animation: fast }\n  linkStyle 0 stroke:red')
  ed.dispatch({ type: 'setEdgeAnimation', edgeId, value: 'none' })
  expect(ed.code).toBe(clean + '\n  linkStyle 0 stroke:red')
  ed.undo()
  ed.undo()
  expect(ed.code).toBe(base)
  const dashed = clean + '\n  linkStyle 0 stroke-dasharray:4'
  ed.setCode(dashed)
  ed.dispatch({ type: 'setEdgeAnimation', edgeId, value: 'none' })
  expect(ed.code).toBe(dashed)
})

it('retains each id through label, style, reverse and connect, then removes only deleted metadata', () => {
  const code = `flowchart LR
  A[one]e1@-->|text| B
  C e2@--> D e3@--> E
  linkStyle 1,2 stroke:red
  e1@{ step: 1 }
  e2@{ animation: slow }
  e3@{ animation: fast }`
  const ed = new MermaidWysiwygEditor({ code })
  const edgeId = 'edge:A->B#0'
  ed.dispatch({ type: 'setEdgeLabel', edgeId, label: '' })
  ed.dispatch({ type: 'setEdgeStyle', edgeId, line: 'thick' })
  expect(ed.code).toContain('A[one]e1@==> B')
  ed.dispatch({ type: 'reverseEdge', edgeId })
  expect(ed.code).toContain('B e1@==> A[one]')
  ed.dispatch({ type: 'connect', source: 'A', target: 'B' })
  expect(ed.code).toContain('linkStyle 2,3 stroke:red')
  ed.dispatch({ type: 'deleteEdge', edgeId: 'edge:C->D#0' })
  expect(ed.code).toContain('D e3@--> E')
  expect(ed.code).not.toContain('e2@')
  expect(ed.code).toContain('linkStyle 2 stroke:red')
  ed.dispatch({ type: 'deleteNode', id: 'D' })
  expect(ed.code).not.toContain('e3@')
  expect(ed.code).not.toContain('linkStyle')
  expect(ed.code).toContain('e1@{ step: 1 }')
  expect(ed.result.flowchart!.edges.map((e) => e.id)).toEqual(['e1', null])
})

it('names only the selected fan link and avoids existing node, subgraph and edge ids', () => {
  const code = `flowchart LR
  subgraph e2
  e1
  end
  A & B e3@--> C & D
  e3@{ animate: true }
  linkStyle 2 stroke:red`
  const ed = new MermaidWysiwygEditor({ code })
  const edgeId = 'edge:A->D#0'
  ed.dispatch({ type: 'setEdgeAnimation', edgeId, value: 'slow' })
  const edges = ed.result.flowchart!.edges
  expect(edges.map((edge) => edge.animation)).toEqual(['none', 'slow', 'fast', 'none'])
  expect(edges[1].id).toBeTruthy()
  expect(['e1', 'e2', 'e3']).not.toContain(edges[1].id)
  expect(edges[2].id).toBe('e3')
  expect(ed.code.match(/e3@-->/g)).toHaveLength(1)
  ed.dispatch({ type: 'deleteNode', id: 'B' })
  expect(ed.code).not.toContain('e3@')
  expect(ed.code).not.toContain('linkStyle')
  expect(ed.result.flowchart!.edges[1].animation).toBe('slow')
})

it('replaces the last legacy style and round-trips the conversion in one undo', () => {
  const code = 'flowchart LR\nA --> B\nlinkStyle 0 stroke-dasharray:8,animation-name:vsmr-flow,animation-duration:0.6s,animation-timing-function:linear,animation-iteration-count:infinite'
  const ed = new MermaidWysiwygEditor({ code })
  const edge = ed.result.flowchart!.edges[0]
  expect(edge.animation).toBe('fast')
  ed.dispatch({ type: 'setEdgeAnimation', edgeId: edge.entityId, value: 'slow' })
  expect(ed.code).toMatch(/^flowchart LR\nA (\w+)@--> B\n\1@\{ animation: slow \}$/)
  ed.undo()
  expect(ed.code).toBe(code)
})

it('edits only the speed in place and honors later boolean overrides', () => {
  const code = `flowchart LR
  A e1@--> B
  e1@{  animation: "slow", curve: linear }
  e1@{ step: 1 }
  B e2@--> C
  e2@{ animate: true }
  e2@{ animate: false }`
  const ed = new MermaidWysiwygEditor({ code })
  ed.dispatch({ type: 'setEdgeAnimation', edgeId: 'edge:A->B#0', value: 'fast' })
  expect(ed.code).toBe(code.replace('slow', 'fast'))
  expect(ed.result.flowchart!.edges.map((e) => e.animation)).toEqual(['fast', 'none'])
  ed.dispatch({ type: 'deleteNode', id: 'B' })
  expect(ed.code).toBe('flowchart LR\n  A\n  C')
})

it('keeps node shapes in an attributed chain and changes only the requested shape', () => {
  const code = 'flowchart LR\nA@{ shape: circle } e1@--> B @{ shape: circle } e2@--> C'
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.result.flowchart!.nodes.map((n) => n.shape)).toEqual(['circle', 'circle', 'rect'])
  ed.dispatch({ type: 'setNodeShape', id: 'A', shape: 'diamond' })
  expect(ed.code).toBe(code.replace('circle', 'diam'))
})

it.each(['e[1]', 'e(1)', 'e{1}', 'e|1|'])('rejects delimiters inside the edge id %s', (id) => {
  const graph = parse(`flowchart LR\nA ${id}@--> B`).flowchart!
  expect(graph.statements.get(1)?.kind).toBe('unknown')
  expect(graph.edges).toHaveLength(0)
})

it('binds punctuation-bearing IDs and optional space after @ without moving the token on edits', () => {
  const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\nA[one]e:1@ --> B\ne:1@{ animation: slow }' })
  expect(ed.result.flowchart!.edges[0]?.animation).toBe('slow')
  ed.dispatch({ type: 'reverseEdge', edgeId: 'edge:A->B#0' })
  expect(ed.code).toContain('B e:1@ --> A[one]')
})

it('only the first occurrence of a repeated edge ID owns the metadata', () => {
  const code = 'flowchart LR\nA run@--> B\nA run@--> C\nrun@{ animation: slow }'
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.result.flowchart!.edges.map((e) => e.animation)).toEqual(['slow', 'none'])
  ed.dispatch({ type: 'setEdgeAnimation', edgeId: 'edge:A->C#0', value: 'fast' })
  expect(ed.result.flowchart!.edges.map((e) => e.animation)).toEqual(['slow', 'fast'])
  expect(ed.code.match(/run@-->/g)).toHaveLength(1)
})

it.each(['Label', '"Label"'])('keeps the label %s editable after a separate shape declaration', (label) => {
  const code = `flowchart LR\n  A[${label}] --> B\n  A@{ shape: circle }`
  const ed = new MermaidWysiwygEditor({ code })
  ed.dispatch({ type: 'renameNode', id: 'A', label: 'New' })
  expect(ed.code).toBe(code.replace('Label', 'New'))
  ed.dispatch({ type: 'setNodeShape', id: 'A', shape: 'diamond' })
  expect(ed.code).toBe(code.replace('Label', 'New').replace('circle', 'diam'))
  ed.dispatch({ type: 'duplicateNode', id: 'A' })
  expect(ed.code).toContain('C{New}')
  ed.dispatch({ type: 'setNodeColor', id: 'A', prop: 'fill', value: 'red' })
  expect(ed.code).toContain('style A fill:red')
  ed.dispatch({ type: 'deleteNode', id: 'A' })
  expect(ed.code).toBe('flowchart LR\n  B\n  C{New}')
})

it.each([
  ['A["`**a** b`"]', 'B["`**a** b`"]'],
  ['A@{ label: "`**a** b`" }', 'B["`**a** b`"]'],
  ['A[`a b`]', 'B[`a b`]'],
])('duplicates %s with its label drawn the same way', (node, copy) => {
  const ed = new MermaidWysiwygEditor({ code: `flowchart LR\n  ${node}` })
  ed.dispatch({ type: 'duplicateNode', id: 'A' })
  expect(ed.code).toBe(`flowchart LR\n  ${node}\n  ${copy}`)
})

it('reports only the text a delete takes out, so an edit beside it can be merged', () => {
  const code = 'flowchart LR\n  A[Start] -->|go| B[Finish]\n  B --> C[Archive]'
  const ed = new MermaidWysiwygEditor({ code })
  const reported: string[][] = []
  ed.on('change', ({ edits }) => reported.push(edits.map(({ start, end, text }) => `${code.slice(start, end)}=${text}`)))
  const result = ed.deleteEntities(['node:B'])
  expect(ed.code).toBe('flowchart LR\n  A[Start]\n  C[Archive]')
  expect(reported).toEqual([[' -->|go| B[Finish]=', 'B --> =']])
  expect(result?.edits).toHaveLength(2)
})

it('retains the separate label and shape when deleting the other endpoint', () => {
  const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\n  A[Label] --> B\n  A@{ shape: circle }' })
  ed.dispatch({ type: 'deleteNode', id: 'B' })
  expect(ed.code).toBe('flowchart LR\n  A[Label]\n  A@{ shape: circle }')
})

it('reads and patches the last outer curve directive even below the header', () => {
  const code = `%%{init: {'flowchart': {'curve': 'natural'}}}%%
flowchart LR
  %%{init: {'flowchart': {'curve': 'linear'}}}%%
  A --> B
  mermaid nested {
    %%{init: {'flowchart': {'curve': 'basis'}}}%%
    flowchart LR
    X --> Y
  }`
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.result.flowchart!.curve?.value).toBe('linear')
  ed.dispatch({ type: 'setFlowCurve', value: 'step' })
  expect(ed.code).toBe(code.replace('linear', 'step'))
})

it('edits and deletes multiline metadata as a single statement', () => {
  const code = `flowchart LR
  subgraph group
  A@{
    shape: circle
  } e1@--> B
  end
  group@{
    view: collapsed
  }
  e1@{
    animation: slow
  }`
  const ed = new MermaidWysiwygEditor({ code })
  const graph = ed.result.flowchart!
  const edgeId = 'edge:A->B#0'
  expect(graph.edges[0]?.animation).toBe('slow')
  expect(graph.nodes.map((node) => node.id)).toEqual(['A', 'B'])
  expect(graph.nodes[0].shape).toBe('circle')
  expect(entityAtOffset(graph, code.indexOf('collapsed'))).toBe('subgraph:group')
  expect(entityAtOffset(graph, code.indexOf('slow'))).toBe(edgeId)
  expect([...graph.statements.values()].map((s) => s.kind)).not.toContain('unknown')
  ed.dispatch({ type: 'setEdgeAnimation', edgeId, value: 'fast' })
  expect(ed.code).toBe(code.replace('slow', 'fast'))
  ed.dispatch({ type: 'deleteEdge', edgeId })
  expect(ed.code).toBe(code.slice(0, code.indexOf('\n  e1@{')).replace(' e1@--> B', '\n  B'))
  ed.undo()
  ed.dispatch({ type: 'setEdgeAnimation', edgeId, value: 'none' })
  expect(ed.code).toBe(code.slice(0, code.indexOf('\n  e1@{')))
})

it('patches top-level YAML keys without replacing nested settings or later lines', () => {
  const code = `flowchart LR
  A e1@--> B
  e1@{
    extra:
      animation: fast
    animate: true
    curve: linear
  }
  B --> C`
  const ed = new MermaidWysiwygEditor({ code })
  const edgeId = 'edge:A->B#0'
  ed.dispatch({ type: 'setEdgeAnimation', edgeId, value: 'slow' })
  expect(ed.code).toBe(code.replace('animate: true', 'animation: slow'))
  ed.dispatch({ type: 'setEdgeAnimation', edgeId, value: 'none' })
  expect(ed.code).toBe(code.replace('    animate: true\n', ''))
  ed.dispatch({ type: 'setEdgeAnimation', edgeId, value: 'fast' })
  expect(ed.code).toBe(code.replace('    animate: true\n', '').replace('curve: linear', 'curve: linear\n    animation: fast'))
  ed.dispatch({ type: 'deleteNode', id: 'A' })
  expect(ed.code).toBe('flowchart LR\n  B --> C')
})

it.each(["label: 'a}b'", 'extra: { key: red }', 'curve: linear'])(
  'refuses edits that could detach unreadable edge metadata: %s',
  (field) => {
    const ending = field === 'curve: linear' ? '' : ' }'
    const code = `flowchart LR\n  A e1@--> B\n  e1@{ ${field}${ending}`
    const ed = new MermaidWysiwygEditor({ code })
    const edgeId = 'edge:A->B#0'
    expect(ed.entityExists(edgeId)).toBe(true)
    expect(ed.dispatch({ type: 'setEdgeAnimation', edgeId, value: 'slow' })).toBeNull()
    expect(ed.dispatch({ type: 'deleteEdge', edgeId })).toBeNull()
    expect(ed.dispatch({ type: 'deleteNode', id: 'A' })).toBeNull()
    expect(ed.code).toBe(code)
  },
)

it.each(['A@{ shape: circle }', 'A@{\n    shape: circle\n  }'])(
  'writes portable named links after %s when animating, rebuilding and reversing',
  (node) => {
    const ed = new MermaidWysiwygEditor({ code: `flowchart LR\n  ${node} --> B --> C` })
    const edgeId = 'edge:A->B#0'
    ed.dispatch({ type: 'setEdgeAnimation', edgeId, value: 'slow' })
    expect(ed.code).toContain(`${node}e1@--> B`)
    ed.dispatch({ type: 'deleteNode', id: 'C' })
    expect(ed.code).toBe(`flowchart LR\n  ${node}e1@--> B\n  e1@{ animation: slow }`)
    ed.dispatch({ type: 'reverseEdge', edgeId })
    expect(ed.code).toContain(`B e1@--> ${node}`)
    ed.dispatch({ type: 'reverseEdge', edgeId: 'edge:B->A#0' })
    expect(ed.code).toBe(`flowchart LR\n  ${node}e1@--> B\n  e1@{ animation: slow }`)
  },
)

describe('labels in attribute blocks', () => {
  const quoted = 'New #quot;one#quot; {x}'
  it.each([
    ['H@{ shape: cyl, label: "Disk" }', 'Disk', 'H@{ shape: cyl, label: "NEW" }'],
    ['A --> H@{ label: Disk two, shape: cyl } --> B', 'Disk two', 'A --> H@{ label: NEW, shape: cyl } --> B'],
    ["H@{ label: 'it''s', shape: rect }", "it's", "H@{ label: 'NEW', shape: rect }"],
    ['H[Old]@{ label: "Disk" }', 'Disk', 'H[Old]@{ label: "NEW" }'],
    ['H[Old]\n  H@{ label: "Disk" }', 'Disk', 'H[Old]\n  H@{ label: "NEW" }'],
    ['H@{ label: "Disk" }\n  H[Later]', 'Later', 'H@{ label: "Disk" }\n  H[NEW]'],
    ['H@{\n    shape: cyl\n    label: "Disk"\n  }', 'Disk', 'H@{\n    shape: cyl\n    label: "NEW"\n  }'],
    ['H@{ label: "a \\"q\\" \\\\ b" }', 'a "q" \\ b', 'H@{ label: "NEW" }'],
    ['H@{ shape: cyl, label: "" }', 'H', 'H[NEW]@{ shape: cyl, label: "" }'],
  ])('reads and writes %s', (statement, label, written) => {
    const code = 'flowchart TD\n  ' + statement
    const ed = new MermaidWysiwygEditor({ code })
    expect(ed.result.flowchart!.nodeById.get('H')!.label).toBe(label)
    ed.dispatch({ type: 'renameNode', id: 'H', label: 'Plain' })
    expect(ed.code).toBe('flowchart TD\n  ' + written.replace('NEW', 'Plain'))
    expect(ed.result.flowchart!.nodeById.get('H')!.label).toBe('Plain')
    ed.dispatch({ type: 'renameNode', id: 'H', label: quoted })
    expect(ed.result.flowchart!.nodeById.get('H')!.label).toBe(quoted)
    ed.undo()
    ed.undo()
    expect(ed.code).toBe(code)
  })

  it.each(['true', '42', 'no'])('quotes %s, which YAML would not read as text', label => {
    const ed = new MermaidWysiwygEditor({ code: 'flowchart TD\n  H@{ label: Disk }' })
    ed.dispatch({ type: 'renameNode', id: 'H', label })
    expect(ed.code).toBe(`flowchart TD\n  H@{ label: "${label}" }`)
  })

  it('refuses a label it cannot read', () => {
    const ed = new MermaidWysiwygEditor({ code: 'flowchart TD\n  H@{ label: "\\x41" }' })
    expect(ed.dispatch({ type: 'renameNode', id: 'H', label: 'Plain' })).toBeNull()
  })
})

it('merges into style and linkStyle values that end with a semicolon', () => {
  const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\n  A --> B\n  linkStyle 0 color:red;\n  style A color:red ;' })
  ed.dispatch({ type: 'setEdgeColor', edgeId: 'edge:A->B#0', value: '#f97316' })
  ed.dispatch({ type: 'setNodeColor', id: 'A', prop: 'fill', value: 'blue' })
  expect(ed.code).toBe('flowchart LR\n  A --> B\n  linkStyle 0 color:red,stroke:#f97316\n  style A color:red,fill:blue')
})

it.each([
  ['A --"x"--> B', 'solid'],
  ['A--"`<**1**1`"-->B', 'solid'],
  ['A =="x"==> B', 'thick'],
  ['A -."x".-> B', 'dotted'],
  ['A -- "x"--> B', 'solid'],
])('reads the quoted label of %s', (chain, line) => {
  const code = `flowchart LR\n  ${chain}`
  const [edge] = parse(code).flowchart!.edges
  expect([edge.source, edge.target, edge.seg.line, edge.seg.arrowEnd, edge.seg.labelQuoted]).toEqual(['A', 'B', line, 'arrow', true])
  const ed = new MermaidWysiwygEditor({ code })
  ed.dispatch({ type: 'setEdgeLabel', edgeId: 'edge:A->B#0', label: 'new' })
  expect(ed.code).toBe(code.replace(`"${edge.label}"`, '"new"'))
})

it.each([
  ['A --lb1-->B', 'lb1', 'solid'],
  ['A --3i --> B', '3i', 'solid'],
  ['A ==yes==> B', 'yes', 'thick'],
  ['A -.maybe.-> B', 'maybe', 'dotted'],
])('reads the unspaced label of %s and edits it in place', (chain, label, line) => {
  const code = `flowchart LR\n  ${chain}`
  const [edge] = parse(code).flowchart!.edges
  expect([edge.source, edge.target, edge.label, edge.seg.line, edge.seg.arrowEnd]).toEqual(['A', 'B', label, line, 'arrow'])
  const ed = new MermaidWysiwygEditor({ code })
  ed.dispatch({ type: 'setEdgeLabel', edgeId: 'edge:A->B#0', label: 'new' })
  expect(ed.code).toBe(code.replace(label, 'new'))
})

it('reads an ellipse node and keeps it through a rename and a shape change', () => {
  const code = 'flowchart LR\n  id(-text-) --> B'
  const node = parse(code).flowchart!.nodeById.get('id')!
  expect([node.shape, labelDisplayText(node.label)]).toEqual(['ellipse', 'text'])
  const renamed = new MermaidWysiwygEditor({ code })
  renamed.dispatch({ type: 'renameNode', id: 'id', label: 'new' })
  expect(renamed.code).toBe('flowchart LR\n  id(-new-) --> B')
  const shaped = new MermaidWysiwygEditor({ code })
  shaped.dispatch({ type: 'setNodeShape', id: 'id', shape: 'rect' })
  expect(shaped.code).toBe('flowchart LR\n  id[text] --> B')
})

describe('a delete of the first shape in a subgraph', () => {
  const code = 'flowchart TB\n    c1-->a2\n    subgraph one\n    a1-->a2\n    end\n    subgraph two\n    b1-->b2\n    end\n    subgraph three\n    c1-->c2\n    end\n    one --> two\n    three --> two\n    two --> c2'

  it.each([
    ['c1', code.replace('    c1-->a2\n', '').replace('c1-->c2', 'c2')],
    ['a1', code.replace('a1-->a2', 'a2')],
  ])('keeps the subgraph and its other shape when %s goes', (id, expected) => {
    const ed = new MermaidWysiwygEditor({ code })
    ed.dispatch({ type: 'deleteNode', id })
    expect(ed.code).toBe(expected)
  })
})

describe('quotes that do not close a statement', () => {
  it.each([
    ['escaped in attributes', '  A@{ label: "5\\" pipe" }\n  B --> C\n  D@{ label: "6\\" pipe" }', ['A', 'B', 'C', 'D']],
    ['escaped in attributes over lines', '  A@{\n    label: "5\\" pipe"\n  }\n  B --> C\n  D@{ label: "6\\" pipe" }', ['A', 'B', 'C', 'D']],
    ['after an escaped backslash', '  A@{ label: "C:\\\\" }\n  B --> C', ['A', 'B', 'C']],
    ['after a backslash in a label', '  A["C:\\"]\n  B --> C\n  D["D:\\"]', ['A', 'B', 'C', 'D']],
  ])('reads the lines around a quote %s', (_, body, ids) => {
    expect(parse(`flowchart LR\n${body}`).flowchart!.nodes.map((n) => n.id)).toEqual(ids)
  })

  it('still joins a label that spans lines', () => {
    const graph = parse('flowchart LR\n  A["two\n  lines"] --> B\n  C@{ label: "5\\" and\n  more" }\n  D').flowchart!
    expect(graph.nodes.map((n) => n.id)).toEqual(['A', 'B', 'C', 'D'])
  })
})

describe('a comment inside a link', () => {
  const written = (code: string, op: EditorOp) => {
    const ed = new MermaidWysiwygEditor({ code: `flowchart LR\n${code}` })
    return ed.dispatch(op) && ed.code.slice('flowchart LR\n'.length)
  }

  it.each([
    ['A -->\n%% why\nB --> C', '%% why\nB --> C'],
    ['A -- yes\n%% why\nno --> B', '%% why\nB'],
    ['B --> C\nA -- yes\n%% why\nno --> B', 'B --> C\n%% why'],
  ])('stays when a node of %j is deleted', (code, rest) => {
    expect(written(code, { type: 'deleteNode', id: 'A' })).toBe(rest)
  })

  it('stays in the text of a link that is kept or restyled', () => {
    const code = 'A -- yes\n%% why\nno --> B'
    expect(written(`${code} --> C`, { type: 'deleteNode', id: 'C' })).toBe(code)
    expect(written(code, { type: 'setEdgeStyle', edgeId: 'edge:A->B#0', line: 'thick' })).toBe('A ==>|"yes\n%% why\nno"| B')
  })

  it.each(['A -- yes\n%% why\nno --> B', 'A -- "yes\n%% why\nno" --> B', 'A -->|yes\n%% why\nno| B'])('is not typed over in %j', (code) => {
    expect(written(code, { type: 'setEdgeLabel', edgeId: 'edge:A->B#0', label: 'go' })).toBeNull()
    expect(written(code, { type: 'setEdgeLabel', edgeId: 'edge:A->B#0', label: '' })).toBeNull()
  })
})

it('refuses to delete a node named on a later line of a statement it cannot read', () => {
  const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\n  A --> C\n  X/1["big\n  box"] --> A' })
  expect(ed.dispatch({ type: 'deleteNode', id: 'A' })).toBeNull()
})
