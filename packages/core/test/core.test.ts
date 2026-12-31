import { describe, expect, it } from 'vitest'
import { MermaidWysiwygEditor, parse, scanLines, DIAGRAM_TYPES, detectDiagramType, labelDisplayText } from '../src'

const FLOW = `flowchart TD
  %% happy path
  A[Start] --> B{Valid?}
  B -->|yes| C[Process]
  C --> D[Done]
`

describe('generic CST', () => {
  it('is byte-lossless on scan', () => {
    const samples = [FLOW, 'pie\n  "a": 1', '---\ntitle: Hi\n---\nflowchart LR\n  A --> B\n\n%% done']
    for (const code of samples) {
      const lines = scanLines(code)
      const rejoined = lines.map((l) => l.text).join('\n')
      expect(rejoined).toBe(code)
    }
  })

  it('detects all registered diagram types by header', () => {
    const headers: Record<string, string> = {
      flowchart: 'flowchart LR',
      swimlane: 'swimlane-beta LR',
      agentflow: 'agentflow-beta LR',
      eventmodeling: 'eventmodeling',
      sequence: 'sequenceDiagram',
      class: 'classDiagram',
      state: 'stateDiagram-v2',
      er: 'erDiagram',
      journey: 'journey',
      gantt: 'gantt',
      pie: 'pie showData',
      quadrant: 'quadrantChart',
      requirement: 'requirementDiagram',
      gitgraph: 'gitGraph',
      c4: 'C4Context',
      c4beta: 'c4-beta context',
      mindmap: 'mindmap',
      timeline: 'timeline',
      zenuml: 'zenuml',
      usecase: 'usecase-beta',
      sankey: 'sankey-beta',
      xychart: 'xychart-beta',
      block: 'block-beta',
      packet: 'packet-beta',
      kanban: 'kanban',
      architecture: 'architecture-beta',
      radar: 'radar-beta',
      treemap: 'treemap-beta',
      json: 'json-beta',
      yaml: 'yaml-beta',
      railroad: 'railroad-ebnf-beta',
      treeview: 'treeView-beta',
      ishikawa: 'ishikawa-beta',
      venn: 'venn-beta',
      cynefin: 'cynefin-beta',
      wardley: 'wardley-beta',
    }
    expect(Object.keys(headers).sort()).toEqual(DIAGRAM_TYPES.map((t) => t.id).sort())
    for (const [id, header] of Object.entries(headers)) {
      expect(detectDiagramType(header)?.id, header).toBe(id)
    }
  })
})

describe('flowchart parsing', () => {
  it('parses nodes, edges, labels, shapes', () => {
    const r = parse(FLOW)
    expect(r.typeInfo?.id).toBe('flowchart')
    const g = r.flowchart!
    expect(g.direction).toBe('TD')
    expect(g.nodes.map((n) => n.id).sort()).toEqual(['A', 'B', 'C', 'D'])
    expect(g.nodeById.get('B')!.shape).toBe('diamond')
    expect(g.nodeById.get('B')!.label).toBe('Valid?')
    expect(g.edges).toHaveLength(3)
    expect(g.edges[1].label).toBe('yes')
  })

  it('parses chains, fan-out, class shorthand and quoted labels', () => {
    const code = `flowchart LR
  A & B --> C{{"Hex label"}}:::hot --> D([Stadium])
  E -. dotted .-> F
  G == thick ==> H
  classDef hot fill:#f96
`
    const g = parse(code).flowchart!
    expect(g.edges.map((e) => `${e.source}->${e.target}`)).toEqual([
      'A->C',
      'B->C',
      'C->D',
      'E->F',
      'G->H',
    ])
    expect(g.nodeById.get('C')!.classes).toContain('hot')
    expect(g.nodeById.get('C')!.label).toBe('Hex label')
    expect(g.edges[3].seg.line).toBe('dotted')
    expect(g.edges[3].label).toBe('dotted')
    expect(g.edges[4].seg.line).toBe('thick')
  })

  it('treats unparseable lines as unknown without failing the document', () => {
    const code = `flowchart LR
  A --> B
  this is @@ not $$ mermaid !!!
  B --> C
`
    const g = parse(code).flowchart!
    expect(g.edges).toHaveLength(2)
  })

  it('tracks subgraphs', () => {
    const code = `flowchart TB
  subgraph api [API Layer]
    A --> B
  end
  B --> C
`
    const g = parse(code).flowchart!
    expect(g.subgraphs).toHaveLength(1)
    expect(g.subgraphs[0].title).toBe('API Layer')
    expect(g.nodeById.get('A')!.subgraph).toBe('api')
    expect(g.nodeById.get('C')!.subgraph).toBe(null)
  })
})

describe('ops → minimal text edits', () => {
  it('connect inserts a single line after last reference', () => {
    const ed = new MermaidWysiwygEditor({ code: FLOW })
    ed.dispatch({ type: 'connect', source: 'B', target: 'D', label: 'no' })
    expect(ed.code).toBe(`flowchart TD
  %% happy path
  A[Start] --> B{Valid?}
  B -->|yes| C[Process]
  C --> D[Done]
  B -->|no| D
`)
  })

  it('addNode uses the document letter convention', () => {
    const ed = new MermaidWysiwygEditor({ code: FLOW })
    const res = ed.dispatch({ type: 'addNode', label: 'Retry', shape: 'round' })
    expect(res?.created).toEqual(['node:E'])
    expect(ed.code).toContain('  E(Retry)')
  })

  it('renameNode edits the label in place and quotes when needed', () => {
    const ed = new MermaidWysiwygEditor({ code: FLOW })
    ed.dispatch({ type: 'renameNode', id: 'A', label: 'Begin here' })
    expect(ed.code).toContain('A[Begin here] --> B{Valid?}')
    ed.dispatch({ type: 'renameNode', id: 'A', label: 'Begin (now)' })
    expect(ed.code).toContain('A["Begin (now)"] --> B{Valid?}')
  })

  it('renameNode declares label on implicit nodes', () => {
    const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\n  A --> B\n' })
    ed.dispatch({ type: 'renameNode', id: 'B', label: 'The End' })
    expect(ed.code).toBe('flowchart LR\n  A --> B[The End]\n')
  })

  it('setEdgeLabel adds and edits pipe labels', () => {
    const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\n  A --> B\n' })
    const edgeId = ed.result.flowchart!.edges[0].entityId
    ed.dispatch({ type: 'setEdgeLabel', edgeId, label: 'go' })
    expect(ed.code).toBe('flowchart LR\n  A -->|go| B\n')
    const edgeId2 = ed.result.flowchart!.edges[0].entityId
    ed.dispatch({ type: 'setEdgeLabel', edgeId: edgeId2, label: 'stop' })
    expect(ed.code).toBe('flowchart LR\n  A -->|stop| B\n')
  })

  it('setEdgeLabel quotes special characters and round-trips quoted pipe and mid labels', () => {
    const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\n  F -->|fail| H[Alert Slack]\n' })
    const edgeId = ed.result.flowchart!.edges[0].entityId
    ed.dispatch({ type: 'setEdgeLabel', edgeId, label: 'retry (max 3)' })
    expect(ed.code).toBe('flowchart LR\n  F -->|"retry (max 3)"| H[Alert Slack]\n')
    expect(ed.result.flowchart!.edges[0].label).toBe('retry (max 3)')

    const edgeId2 = ed.result.flowchart!.edges[0].entityId
    ed.dispatch({ type: 'setEdgeLabel', edgeId: edgeId2, label: 'retry (max 5)' })
    expect(ed.code).toBe('flowchart LR\n  F -->|"retry (max 5)"| H[Alert Slack]\n')
    expect(ed.result.flowchart!.edges[0].label).toBe('retry (max 5)')

    const edNew = new MermaidWysiwygEditor({ code: 'flowchart LR\n  F --> H\n' })
    edNew.dispatch({ type: 'setEdgeLabel', edgeId: edNew.result.flowchart!.edges[0].entityId, label: 'retry (max 3)' })
    expect(edNew.code).toBe('flowchart LR\n  F -->|"retry (max 3)"| H\n')

    const edMid = new MermaidWysiwygEditor({ code: 'flowchart LR\n  F -- fail --> H\n' })
    edMid.dispatch({ type: 'setEdgeLabel', edgeId: edMid.result.flowchart!.edges[0].entityId, label: 'retry (max 3)' })
    expect(edMid.code).toBe('flowchart LR\n  F -- "retry (max 3)" --> H\n')
    expect(edMid.result.flowchart!.edges[0].label).toBe('retry (max 3)')
    edMid.dispatch({ type: 'setEdgeLabel', edgeId: edMid.result.flowchart!.edges[0].entityId, label: 'retry (max 5)' })
    expect(edMid.code).toBe('flowchart LR\n  F -- "retry (max 5)" --> H\n')
  })

  it('connect and setEdgeStyle quote edge labels containing Mermaid tokens', () => {
    const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\n  A[Start]\n  B[End]\n' })
    ed.dispatch({ type: 'connect', source: 'A', target: 'B', label: 'retry (max 3)' })
    expect(ed.code).toContain('A -->|"retry (max 3)"| B')

    const edgeId = ed.result.flowchart!.edges[0].entityId
    ed.dispatch({ type: 'setEdgeStyle', edgeId, line: 'dotted' })
    expect(ed.code).toContain('A -.->|"retry (max 3)"| B')

    const edPadded = new MermaidWysiwygEditor({ code: 'flowchart LR\n  A -->|"retry (max 3)" | B\n' })
    expect(edPadded.result.flowchart!.edges[0].label).toBe('retry (max 3)')
    edPadded.dispatch({ type: 'setEdgeStyle', edgeId: edPadded.result.flowchart!.edges[0].entityId, line: 'dotted' })
    expect(edPadded.code).toBe('flowchart LR\n  A -.->|"retry (max 3)"| B\n')

    const edPaddedEdit = new MermaidWysiwygEditor({ code: 'flowchart LR\n  A -->| "retry (max 3)" | B\n' })
    edPaddedEdit.dispatch({
      type: 'setEdgeLabel',
      edgeId: edPaddedEdit.result.flowchart!.edges[0].entityId,
      label: 'retry (max 5)',
    })
    expect(edPaddedEdit.code).toBe('flowchart LR\n  A -->| "retry (max 5)" | B\n')
  })

  it('deleteEdge preserves node declarations that live on the same line', () => {
    const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\n  A[Start] --> B\n  B --> C\n' })
    const edgeId = ed.result.flowchart!.edges[0].entityId
    ed.dispatch({ type: 'deleteEdge', edgeId })
    expect(ed.code).toBe('flowchart LR\n  A[Start]\n  B --> C\n')
  })

  it('deleteNode removes its edges, splits chains, cleans class/style', () => {
    const code = `flowchart LR
  A[Start] --> B[Mid] --> C[End]
  D --> B
  class B,C important
  style B fill:#f00
`
    const ed = new MermaidWysiwygEditor({ code })
    ed.dispatch({ type: 'deleteNode', id: 'B' })
    // A, C keep their declarations; D survives as an isolated node
    expect(ed.code).toBe(`flowchart LR
  A[Start]
  C[End]
  D
  class C important
`)
  })

  it('setDirection edits the header token', () => {
    const ed = new MermaidWysiwygEditor({ code: FLOW })
    ed.dispatch({ type: 'setDirection', direction: 'LR' })
    expect(ed.code.startsWith('flowchart LR\n')).toBe(true)
  })

  it('setNodeShape rewrites delimiters keeping the label', () => {
    const ed = new MermaidWysiwygEditor({ code: FLOW })
    ed.dispatch({ type: 'setNodeShape', id: 'C', shape: 'stadium' })
    expect(ed.code).toContain('C([Process])')
  })

  it('setNodeColor manages a style statement (add, merge, clear)', () => {
    const ed = new MermaidWysiwygEditor({ code: FLOW })
    ed.dispatch({ type: 'setNodeColor', id: 'A', prop: 'fill', value: '#ef4444' })
    expect(ed.code).toContain('style A fill:#ef4444')
    ed.dispatch({ type: 'setNodeColor', id: 'A', prop: 'stroke', value: '#22c55e' })
    expect(ed.code).toContain('style A fill:#ef4444,stroke:#22c55e,stroke-width:2px')
    ed.dispatch({ type: 'setNodeColor', id: 'A', prop: 'stroke', value: null })
    ed.dispatch({ type: 'setNodeColor', id: 'A', prop: 'fill', value: null })
    expect(ed.code).not.toContain('style A')
    expect(ed.code.split('\n').filter((l) => l.trim() === '').length).toBeLessThan(2)
  })

  it('linkStyle indexes are renumbered when edge order changes', () => {
    const code = `flowchart LR
  A --> B
  B --> C
  C --> D
  linkStyle 1 stroke:#f00,stroke-width:2px
  linkStyle 2 stroke:#0f0,stroke-width:2px
`
    // deleting edge 0 shifts both styles down
    const ed = new MermaidWysiwygEditor({ code })
    ed.dispatch({ type: 'deleteEdge', edgeId: ed.result.flowchart!.edges[0].entityId })
    expect(ed.code).toContain('linkStyle 0 stroke:#f00')
    expect(ed.code).toContain('linkStyle 1 stroke:#0f0')
    // deleting the styled edge drops its linkStyle line
    const ed2 = new MermaidWysiwygEditor({ code })
    ed2.dispatch({ type: 'deleteEdge', edgeId: ed2.result.flowchart!.edges[1].entityId })
    expect(ed2.code).not.toContain('#f00')
    expect(ed2.code).toContain('linkStyle 1 stroke:#0f0')
    // inserting an edge mid-order (after B's last ref, before C-->D) shifts later styles up
    const ed3 = new MermaidWysiwygEditor({ code })
    ed3.dispatch({ type: 'connect', source: 'A', target: 'B' })
    expect(ed3.code).toContain('linkStyle 1 stroke:#f00')
    expect(ed3.code).toContain('linkStyle 3 stroke:#0f0')
  })

  it('setEdgeColor manages a linkStyle statement by edge order', () => {
    const ed = new MermaidWysiwygEditor({ code: FLOW })
    const second = ed.result.flowchart!.edges[1]
    ed.dispatch({ type: 'setEdgeColor', edgeId: second.entityId, value: '#06b6d4' })
    expect(ed.code).toContain('linkStyle 1 stroke:#06b6d4')
    const again = ed.result.flowchart!.edges[1]
    ed.dispatch({ type: 'setEdgeColor', edgeId: again.entityId, value: null })
    expect(ed.code).not.toContain('linkStyle')
  })

  it('setEdgeStyle round-trips arrowStart for the double-headed arrow', () => {
    const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\n  A --> B\n' })
    const edgeId = ed.result.flowchart!.edges[0].entityId
    ed.dispatch({ type: 'setEdgeStyle', edgeId, arrowStart: 'arrow', arrowEnd: 'arrow' })
    expect(ed.code).toBe('flowchart LR\n  A <--> B\n')
    // and back
    const edgeId2 = ed.result.flowchart!.edges[0].entityId
    ed.dispatch({ type: 'setEdgeStyle', edgeId: edgeId2, arrowStart: 'open' })
    expect(ed.code).toBe('flowchart LR\n  A --> B\n')
  })

  it('setEdgeStyle preserves label + line when only heads change', () => {
    const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\n  A -.->|maybe| B\n' })
    const edgeId = ed.result.flowchart!.edges[0].entityId
    ed.dispatch({ type: 'setEdgeStyle', edgeId, arrowStart: 'circle', arrowEnd: 'circle' })
    expect(ed.code).toBe('flowchart LR\n  A o-.-o|maybe| B\n')
  })

  it('setEdgeStyle emits x on both ends for cross/cross', () => {
    const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\n  A --> B\n' })
    const edgeId = ed.result.flowchart!.edges[0].entityId
    ed.dispatch({ type: 'setEdgeStyle', edgeId, arrowStart: 'cross', arrowEnd: 'cross' })
    expect(ed.code).toBe('flowchart LR\n  A x--x B\n')
  })

  it('setEdgeStyle promotes an invisible link to solid when a head is added', () => {
    // Mermaid ignores head markers on `~~~` links, so without the promotion
    // the dispatch would silently no-op and the picker would appear to
    // accept an option that never landed.
    const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\n  A ~~~ B\n' })
    const edgeId = ed.result.flowchart!.edges[0].entityId
    ed.dispatch({ type: 'setEdgeStyle', edgeId, arrowEnd: 'arrow' })
    expect(ed.code).toBe('flowchart LR\n  A --> B\n')
  })

  it('setEdgeLabel empty string preserves arrowStart on a bidirectional edge', () => {
    // Pins the load-bearing arrowStart pass-through in the empty-label
    // rewrite path — reverting to the 2-arg edgeOpString call would silently
    // drop `<` and regress `<-->` to `-->`.
    const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\n  A <-->|go| B\n' })
    const edgeId = ed.result.flowchart!.edges[0].entityId
    ed.dispatch({ type: 'setEdgeLabel', edgeId, label: '' })
    expect(ed.code).toBe('flowchart LR\n  A <--> B\n')
  })

  it('setEdgeAnimation keeps the existing edge color and index', () => {
    const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\n  A --> B\n' })
    const edgeId = ed.result.flowchart!.edges[0].entityId
    ed.dispatch({ type: 'setEdgeColor', edgeId, value: '#06b6d4' })
    ed.dispatch({ type: 'setEdgeAnimation', edgeId, value: 'slow' })
    expect(ed.code).toContain('linkStyle 0 stroke:#06b6d4')
    expect(ed.code).toContain('@{ animation: slow }')
    expect(ed.code.match(/linkStyle 0 /g)).toHaveLength(1)
  })

  it('setEdgeColor preserves a named edge and its animation', () => {
    const code = 'flowchart LR\n  A go@--> B\n  go@{ animation: fast }'
    const ed = new MermaidWysiwygEditor({ code })
    ed.dispatch({ type: 'setEdgeColor', edgeId: 'edge:A->B#0', value: '#22c55e' })
    expect(ed.code).toBe(code + '\n  linkStyle 0 stroke:#22c55e')
  })

  it('setEdgeAnimation adds, updates and clears native animation without losing color', () => {
    const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\n  A-->B\n' })
    const edgeId = ed.result.flowchart!.edges[0].entityId
    ed.dispatch({ type: 'setEdgeAnimation', edgeId, value: 'slow' })
    expect(ed.code).toMatch(/^flowchart LR\n  A (\w+)@-->B\n  \1@\{ animation: slow \}\n$/)
    ed.dispatch({ type: 'setEdgeAnimation', edgeId, value: 'fast' })
    expect(ed.code).toMatch(/^flowchart LR\n  A (\w+)@-->B\n  \1@\{ animation: fast \}\n$/)
    ed.dispatch({ type: 'setEdgeColor', edgeId, value: '#f00' })
    ed.dispatch({ type: 'setEdgeAnimation', edgeId, value: 'none' })
    expect(ed.code).toMatch(/^flowchart LR\n  A \w+@-->B\n  linkStyle 0 stroke:#f00\n$/)
  })

  it('setFlowCurve preserves YAML frontmatter — directive lands after the closing ---', () => {
    const code = '---\ntitle: My Diagram\n---\nflowchart LR\n  A --> B\n'
    const ed = new MermaidWysiwygEditor({ code })
    ed.dispatch({ type: 'setFlowCurve', value: 'linear' })
    // frontmatter must still be at the very start so mermaid's ^-anchored
    // frontMatterRegex can extract it; directive sits between frontmatter
    // and the flowchart header
    expect(ed.code.startsWith('---\ntitle: My Diagram\n---\n')).toBe(true)
    expect(ed.code).toContain("%%{init: {'flowchart': {'curve': 'linear'}}}%%")
    expect(ed.code).toMatch(/---\n%%\{init/)
    // still parses as one flowchart edge
    expect(ed.result.flowchart!.edges.length).toBe(1)
  })

  it('setFlowCurve writes every explicit curve, including basis', () => {
    const ed = new MermaidWysiwygEditor({ code: 'flowchart LR\n  A --> B\n' })
    ed.dispatch({ type: 'setFlowCurve', value: 'linear' })
    expect(ed.code).toContain("%%{init: {'flowchart': {'curve': 'linear'}}}%%")
    ed.dispatch({ type: 'setFlowCurve', value: 'natural' })
    expect(ed.code).toContain("'curve': 'natural'")
    expect(ed.code).not.toContain("'curve': 'linear'")
    // one directive, still parseable
    expect(ed.result.flowchart!.edges.length).toBe(1)
    ed.dispatch({ type: 'setFlowCurve', value: 'basis' })
    expect(ed.code).toBe("%%{init: {'flowchart': {'curve': 'basis'}}}%%\nflowchart LR\n  A --> B\n")
  })

  it('changes only the flowchart curve in an existing directive', () => {
    const code = `%%{init: {"theme":"dark","flowchart":{"curve":"basis","padding":20}}}%%
flowchart LR
A --> B`
    const ed = new MermaidWysiwygEditor({ code })
    ed.dispatch({ type: 'setFlowCurve', value: 'rounded' })
    expect(ed.code).toBe(code.replace('basis', 'rounded'))
  })
})

describe('editor state', () => {
  it('undo/redo restores exact text across both surfaces', () => {
    const ed = new MermaidWysiwygEditor({ code: FLOW })
    ed.dispatch({ type: 'connect', source: 'B', target: 'D' })
    ed.setCode(ed.code.replace('Start', 'Begin'), 'code')
    const afterBoth = ed.code
    ed.undo()
    ed.undo()
    expect(ed.code).toBe(FLOW)
    ed.redo()
    ed.redo()
    expect(ed.code).toBe(afterBoth)
  })

  it('selection survives unrelated code edits and prunes on delete', () => {
    const ed = new MermaidWysiwygEditor({ code: FLOW })
    ed.setSelection(['node:C'])
    ed.setCode(ed.code.replace('Start', 'Begin'), 'code')
    expect(ed.selection).toEqual(['node:C'])
    ed.dispatch({ type: 'deleteNode', id: 'C' })
    expect(ed.selection).toEqual([])
  })

  it('entityAt maps code offsets to entities', () => {
    const ed = new MermaidWysiwygEditor({ code: FLOW })
    const offset = ed.code.indexOf('B{Valid?}') + 1
    expect(ed.entityAt(offset)).toBe('node:B')
  })
})

describe('a flowchart chain that goes on in the next line', () => {
  const code = 'flowchart TD\n  A[Start] --> B[Mid]\n  --> C[End]\n  -->|Agree| D[Done]\n'

  it('reads one chain across the lines', () => {
    const fg = parse(code).flowchart!
    expect(fg.edges.map(e => e.entityId)).toEqual(['edge:A->B#0', 'edge:B->C#0', 'edge:C->D#0'])
    expect(fg.edges[2].label).toBe('Agree')
  })

  it('renames a node in a continued line', () => {
    const ed = new MermaidWysiwygEditor({ code })
    ed.dispatch({ type: 'renameNode', id: 'C', label: 'Last' })
    expect(ed.code).toBe(code.replace('C[End]', 'C[Last]'))
  })
})

it('reads a directive that never closes as a comment line, and one over several lines as a directive', () => {
  const edges = (code: string) => parse(code).flowchart!.edges.map(e => `${e.source}>${e.target}`)
  expect(edges('flowchart LR\n  A --> B\n  %%{init: dark\n  B --> C\n  C --> D')).toEqual(['A>B', 'B>C', 'C>D'])
  expect(edges('flowchart LR\n  A --> B\n  %%{init: {\n   "theme": "dark"\n  }}%%\n  B --> C')).toEqual(['A>B', 'B>C'])
})

describe('a flowchart statement over several lines', () => {
  const edges = (code: string) => parse(code).flowchart!.edges.map(e => [e.source, e.target, e.label])

  it.each([
    ['an unspaced label', 'flowchart LR\n  A --lb1-->B'],
    ['an unspaced label before a spaced arrow', 'flowchart LR\n  A --3i --> B'],
    ['a dotted link without its first dash', 'flowchart LR\n  A .-> B'],
    ['a pipe label over lines', 'flowchart LR\n  A -->|Some\n  Split\n  Lines| B'],
    ['a comment', 'flowchart LR\n  A\n  %% note\n  --> B'],
    ['a blank line', 'flowchart LR\n  A\n\n  --> B'],
    ['an arrow at the end of the line', 'flowchart LR\n  A -->\n  B'],
    ['front matter before it', '---\ntitle: t\n---\nflowchart LR\n  A\n  --- B'],
  ])('joins a chain across %s', (_, code) => {
    expect(edges(code).map(([a, b]) => `${a}->${b}`)).toEqual(['A->B'])
  })

  it('leaves a labelled arrow at the end of a line alone, as Mermaid does', () => {
    expect(edges('flowchart LR\n  A -->|go|\n  B')).toEqual([])
  })

  const raw = 'flowchart TB\n    mermaid{"What is\nyourmermaid version?"} --> v10["<11"]\n    mermaid --> v11\n'

  it('reads a quoted label that goes on in the next line', () => {
    const fg = parse(raw).flowchart!
    expect(fg.nodes.map(n => [n.id, labelDisplayText(n.label), n.shape])).toEqual([
      ['mermaid', 'What is\nyourmermaid version?', 'diamond'], ['v10', '<11', 'rect'], ['v11', 'v11', 'rect'],
    ])
    expect(edges('flowchart LR\n  A["one\n  two"] -- "x\ny" --> B')).toEqual([['A', 'B', 'x\ny']])
  })

  it('keeps a quoted label over two lines when the shape changes or the node is renamed', () => {
    const shaped = new MermaidWysiwygEditor({ code: raw })
    shaped.dispatch({ type: 'setNodeShape', id: 'mermaid', shape: 'rect' })
    expect(shaped.code).toBe(raw.replace('mermaid{"What is\nyourmermaid version?"}', 'mermaid["What is\nyourmermaid version?"]'))
    const renamed = new MermaidWysiwygEditor({ code: raw })
    renamed.dispatch({ type: 'renameNode', id: 'mermaid', label: 'Which version?' })
    expect(renamed.code).toBe(raw.replace('"What is\nyourmermaid version?"', '"Which version?"'))
  })

  it('reads each line alone when a quote never closes', () => {
    const fg = parse('flowchart LR\n  A["open --> B\n  C --> D').flowchart!
    expect(fg.edges.map(e => e.entityId)).toEqual(['edge:C->D#0'])
  })
})
