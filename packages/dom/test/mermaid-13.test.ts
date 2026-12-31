// @vitest-environment jsdom
import { MermaidWysiwygEditor, parse } from '@visimer/core'
import mermaid from 'mermaid-13'
import { expect, it, onTestFinished } from 'vitest'
import { createEditor, MermaidCanvasView } from '../src'
import { CanvasWrites } from '../src/canvas-writes'
import {
  correlateClass, correlateEr, correlateFlowchart, correlateGantt, correlateLineItems,
  correlatePie, correlateSequence, correlateState, type Correlation,
} from '../src/correlate'
import { correlateDiagram } from '../src/drawn-label'
import * as diagrams from '../src/diagrams'
import { mermaidAdapter } from '../src/renderer'
import { useRendererTextMetrics } from './headless-text'

useRendererTextMetrics()

it('deletes an unrelated state after adding a note to a live diagram', async () => {
  const editor = createEditor({ code: 'stateDiagram-v2\n  A --> B\n  D: Remove me\n' })
  const container = document.createElement('div')
  document.body.append(container)
  const view = new MermaidCanvasView({ editor, container, mermaid })
  onTestFinished(() => { view.destroy(); container.remove() })
  await view.render()
  expect(editor.dispatch({ type: 'st.addStateNote', id: 'A', side: 'right', text: 'Keep me' })).not.toBeNull()
  await view.render()
  const before = editor.code
  expect(container.textContent).toContain('Keep me')
  await CanvasWrites.for(editor).write(view, { ids: ['state:D'] }, 'state:D')
  expect(editor.code).toBe(before.replace('  D: Remove me\n', ''))
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(before)
})

function parseSvg(markup: string) {
  const container = document.createElement('div')
  container.innerHTML = markup
  const svg = container.querySelector('svg')
  if (!svg) throw new Error('Missing rendered SVG')
  return svg
}

async function render(code: string) {
  const { svg } = await mermaid.render('diagram', code)
  return parseSvg(svg)
}

const gantt = `gantt
  dateFormat YYYY-MM-DD
  Start :done, a1, 2026-01-01, 30d
  Last :after a1, 20d
  Middle :crit, 2026-01-12, 12d
  Next :24d`

it('maps Gantt bars and labels back to source tasks even when sorted by date', async () => {
  const graph = new MermaidWysiwygEditor({ code: gantt }).result.gantt!
  const svg = await render(gantt)
  const result = correlateGantt(svg, graph)
  expect(result.failed).toEqual([])
  for (const [name, id, entity] of [
    ['Start', 'a1', 'task:2'],
    ['Middle', 'task2', 'task:4'],
    ['Next', 'task3', 'task:5'],
    ['Last', 'task1', 'task:3'],
  ]) {
    const label = [...svg.querySelectorAll('text')].find(el => el.textContent === name)
    expect(label?.getAttribute('data-mw-entity')).toBe(entity)
    expect(result.nodes.get(entity)?.getAttribute('data-ast')).toBe(`t:${id}`)
  }
})

it('matches legacy Gantt labels outside their bars by render-prefixed task id', () => {
  const svg = parseSvg(`<svg id="d"><rect class="task" id="d-task2"/><rect class="task" id="d-a1"/>
    <rect class="task" id="d-task3"/><rect class="task" id="d-task1"/>
    <text class="taskTextOutsideRight" id="d-task2-text">Middle</text></svg>`)
  const graph = new MermaidWysiwygEditor({ code: gantt }).result.gantt!
  const result = correlateGantt(svg, graph)
  expect(result.nodes.get('task:4')?.id).toBe('d-task2')
  expect(svg.querySelector('text')?.getAttribute('data-mw-entity')).toBe('task:4')
})

function expectEdge(result: Correlation, entity: string, label: string) {
  const path = result.edges.get(entity)
  expect(path?.tagName).toBe('path')
  expect(path?.classList.contains('marker')).toBe(false)
  expect(path?.getAttribute('data-mw-entity')).toBe(entity)
  const hit = path?.previousElementSibling
  expect(hit?.getAttribute('data-mw-hit-overlay')).toBe(entity)
  expect(hit?.getAttribute('d')).toBe(path?.getAttribute('d'))
  expect(result.edgeLabels.get(entity)?.textContent).toBe(label)
  expect(result.edgeLabels.get(entity)?.getAttribute('data-mw-entity')).toBe(entity)
}

it('joins subgraphs, nodes, parallel paths and sparse labels without relying on draw order', async () => {
  const code = `flowchart LR
  subgraph pack [Group]
    A[Alpha] --> B[Beta]
    A -->|second| B
    A -->|third| B
  end`
  const svg = await render(code)
  const graph = new MermaidWysiwygEditor({ code }).result.flowchart!
  const paths = svg.querySelector('.edgePaths')!
  paths.prepend(paths.lastElementChild!)
  const nodes = svg.querySelector('.nodes')!
  nodes.prepend(nodes.lastElementChild!)
  const result = correlateFlowchart(svg, graph)
  expect(result.failed).toEqual([])
  expect(result.nodes.get('node:A')?.textContent).toBe('Alpha')
  expect(result.nodes.get('node:B')?.textContent).toBe('Beta')
  expect(result.nodes.get('subgraph:pack')?.textContent).toBe('Group')
  expect(result.edges.get('edge:A->B#0')?.parentElement?.getAttribute('data-ast')).toBe('e:A>B')
  expectEdge(result, 'edge:A->B#1', 'second')
  expectEdge(result, 'edge:A->B#2', 'third')
})

it('joins a named path to its label using the explicit Mermaid id', async () => {
  const code = 'flowchart LR\n A e1@-->|named| B\n e1@{ animation: slow }'
  const svg = await render(code)
  const graph = new MermaidWysiwygEditor({ code }).result.flowchart!
  expect(graph.nodes.map((node) => node.id)).toEqual(['A', 'B'])
  const result = correlateFlowchart(svg, graph)
  expectEdge(result, 'edge:A->B#0', 'named')
  expect(result.edgeLabels.get('edge:A->B#0')?.getAttribute('data-id')).toBe('e1')
})

it('keeps a matched edge editable when Mermaid omits its whitespace-only label', async () => {
  const code = 'flowchart LR\n A -->| | B'
  const svg = await render(code)
  const graph = new MermaidWysiwygEditor({ code }).result.flowchart!
  expect(graph.edges[0].label).toBe(' ')
  expect(svg.querySelector('.edgeLabel')).toBeNull()
  const result = correlateFlowchart(svg, graph)
  expect(result.edges.get('edge:A->B#0')?.getAttribute('data-mw-entity')).toBe('edge:A->B#0')
  expect(result.failed).toEqual([])
})

it('leaves an unknown identity untagged even when the number of elements matches', async () => {
  const svg = await render('flowchart LR\n A --> X')
  const graph = new MermaidWysiwygEditor({ code: 'flowchart LR\n A --> B' }).result.flowchart!
  const result = correlateFlowchart(svg, graph)
  expect(result.failed).toEqual(expect.arrayContaining(['node:B', 'edge:A->B#0']))
  expect([...svg.querySelectorAll('[data-mw-entity]')].map(el => el.textContent)).toEqual(['A'])
})

it('accepts only one matching state group across numbered mentions', async () => {
  const code = 'stateDiagram-v2\n state Moving\n Still --> Moving\n Moving --> Still'
  const graph = new MermaidWysiwygEditor({ code }).result.state!
  const renderState = async () => {
    const svg = await render(code)
    const state = svg.querySelector('g[data-id="Moving"]')
    if (!state) throw Error('Missing state')
    return { svg, state }
  }
  const { svg, state } = await renderState()
  expect(correlateState(svg, graph).nodes.get('state:Moving')).toBe(state)
  const other = await renderState()
  other.state.setAttribute('data-id', 'Elsewhere')
  expect(correlateState(other.svg, graph).nodes.has('state:Moving')).toBe(false)
  const duplicate = await renderState()
  const second = duplicate.state.cloneNode(true)
  if (!(second instanceof Element)) throw Error('Missing clone')
  second.setAttribute('data-ast', 'n:Moving')
  duplicate.svg.append(second)
  expect(correlateState(duplicate.svg, graph).nodes.has('state:Moving')).toBe(false)
})

it('keeps composite transitions distinct from root transitions and pseudo-states view-only', async () => {
  const code = `stateDiagram-v2
  state Outer {
    state Inner {
      [*] --> A: enter
      A --> [*]: exit
    }
  }
  [*] --> A: root`
  const svg = await render(code)
  const graph = new MermaidWysiwygEditor({ code }).result.state!
  const result = correlateState(svg, graph)
  expect(result.failed).toEqual([])
  expect(result.nodes.get('state:Inner')?.getAttribute('data-ast')).toBe('s:Inner')
  expect(result.nodes.get('state:Outer')?.getAttribute('data-ast')).toBe('s:Outer')
  expect(result.nodes.get('state:A')?.getAttribute('data-ast')).toBe('n:A')
  expectEdge(result, 'trans:[*]->A#0', 'enter')
  expectEdge(result, 'trans:A->[*]#0', 'exit')
  expectEdge(result, 'trans:[*]->A#1', 'root')
  const pseudo = [...svg.querySelectorAll('g[data-ast^="n:"][data-ast*="[*]"]')]
  expect(pseudo).toHaveLength(3)
  expect(pseudo.every(el => !el.hasAttribute('data-mw-entity'))).toBe(true)
})

it('uses class member source numbers, not attribute-first display order', async () => {
  const code = `classDiagram
  class Duck {
    +swim()
    +String name
    +quack()
  }
  Duck --> Pond : visits`
  const svg = await render(code)
  const graph = new MermaidWysiwygEditor({ code }).result.classGraph!
  const result = correlateClass(svg, graph)
  expect(result.failed).toEqual([])
  const rows = result.nodes.get('class:Duck')?.querySelectorAll('.member')
  expect(Array.from(rows ?? [], el => [el.textContent, el.getAttribute('data-mw-member-line')])).toEqual([
    ['+String name', '3'], ['+swim()', '2'], ['+quack()', '4'],
  ])
  expectEdge(result, 'rel:Duck->Pond#0', 'visits')
})

it('maps ER attribute cells to the source row and relationship labels to their path', async () => {
  const code = `erDiagram
  ACCOUNT {
    int id PK
    string name
    string name
  }
  ACCOUNT ||--o{ ORDER : places`
  const svg = await render(code)
  const graph = new MermaidWysiwygEditor({ code }).result.er!
  const result = correlateEr(svg, graph)
  expect(result.failed).toEqual([])
  const node = result.nodes.get('entity:ACCOUNT')!
  for (const [key, line] of [['id', '2'], ['name', '3'], ['name#2', '4']]) {
    const row = node.querySelector(`[data-ast="a:ACCOUNT.${key}"]`)
    expect(row?.getAttribute('data-mw-attr-entity')).toBe('ACCOUNT')
    expect(row?.querySelector('.attribute-name')?.closest('[data-mw-attr-line]')?.getAttribute('data-mw-attr-line')).toBe(line)
  }
  expectEdge(result, 'erel:ACCOUNT->ORDER#0', 'places')
})

it('matches participant twins and lifelines even without layout and scopes messages separately from notes', async () => {
  const code = `sequenceDiagram
  participant A as Alice
  A->>B: first
  Note right of B: reminder
  B-->>A: answer
  A->>B: second
  Note over A,B: done`
  const svg = await render(code)
  const messages = svg.querySelector('.messages')!
  messages.prepend(messages.lastElementChild!)
  const graph = new MermaidWysiwygEditor({ code }).result.sequence!
  const result = correlateSequence(svg, graph)
  expect(result.failed).toEqual([])
  expect(result.participants.get('participant:A')?.map(el => el.textContent)).toEqual(['Alice', 'Alice'])
  for (const id of ['A', 'B']) {
    const group = svg.querySelector(`[data-ast="p:${id}"]`)!
    expect(result.lifelines.get(`participant:${id}`)).toBe(group.querySelector('.actor-line'))
    for (const el of group.querySelectorAll('.actor-top, .actor-bottom, .actor-line')) {
      expect(el.getAttribute('data-mw-entity')).toBe(`participant:${id}`)
    }
  }
  for (const [line, text] of [[2, 'first'], [3, 'reminder'], [4, 'answer'], [5, 'second'], [6, 'done']]) {
    const id = `event:${line}`
    expect(result.events.get(id)?.getAttribute('data-mw-entity')).toBe(id)
    expect(result.eventTexts.get(id)?.textContent).toBe(text)
    expect(result.eventTexts.get(id)?.getAttribute('data-mw-entity')).toBe(id)
  }
})

it('joins pie slices to legends by identity, including labels that share a prefix', async () => {
  const code = 'pie showData\n "East": 2\n "East Bay": 10'
  const svg = await render(code)
  const graph = new MermaidWysiwygEditor({ code }).result.pie!
  const result = correlatePie(svg, graph)
  expect(result.failed).toEqual([])
  expect(result.nodes.get('slice:2')?.getAttribute('data-id')).toBe('slice:East Bay')
  expect(svg.querySelector('[data-ast="slice:East Bay"]')?.getAttribute('data-mw-entity')).toBe('slice:2')
})

it('distinguishes complete wrapped kanban labels from their prefixes', async () => {
  const code = `kanban
  Todo
    short[Create Blog]
    docs[Create Blog about the new diagram]`
  const svg = await render(code)
  const graph = new MermaidWysiwygEditor({ code }).result.lineItems!
  const result = correlateLineItems(svg, graph)
  const wrapped = svg.querySelector('[data-ast="n:docs"] text')!
  expect(wrapped.querySelectorAll('tspan').length).toBeGreaterThan(1)
  expect(wrapped.getAttribute('data-mw-entity')).toBe('item:3')
  expect(result.failed).toEqual([])
})

it('keeps wrapped C4 names and repeated relation labels attached to their source lines', async () => {
  const code = `C4Context
  Person(a, "Alice")
  System(b, "Bank")
  System_Ext(c, "Mainframe Banking System", "Stores core banking information.")
  Rel(a, b, "Uses")
  Rel(b, c, "Uses")`
  const svg = await render(code)
  const links = svg.querySelector('.c4-relations')!
  links.prepend(links.lastElementChild!)
  const graph = new MermaidWysiwygEditor({ code }).result.lineItems!
  const result = correlateLineItems(svg, graph)
  expect(result.failed).toEqual([])
  expect(svg.querySelector('[data-ast="element:c"] .c4-name')?.getAttribute('data-mw-entity')).toBe('item:3')
  expect(svg.querySelector('[data-id="b->c"] .edgeLabel text')?.getAttribute('data-mw-entity')).toBe('item:5')
})

it('does not shift parallel edits when one source link was not parsed', async () => {
  const svg = await render('flowchart LR\n A e1@-->|first| B\n A -->|next| B')
  const graph = new MermaidWysiwygEditor({ code: 'flowchart LR\n A -->|next| B' }).result.flowchart!
  const result = correlateFlowchart(svg, graph)
  expect(result.nodes.size).toBe(2)
  expect(result.failed).toContain('edge:A->B#0')
  expect(svg.querySelector('.edgePaths [data-mw-entity], .edgeLabels [data-mw-entity]')).toBeNull()
})

it('matches Gantt tasks that share an id by their number, whatever the order of the source', async () => {
  const code = 'gantt\nT :a1, 2026-02-01, 2d\nU :a1, 2026-01-03, 3d\nT :a1, 2026-01-20, 1d'
  const svg = await render(code)
  const result = correlateGantt(svg, new MermaidWysiwygEditor({ code }).result.gantt!)
  expect(result.failed).toEqual([])
  expect([...svg.querySelectorAll('rect.task')].map(bar => [bar.getAttribute('data-ast'), bar.getAttribute('data-mw-entity')]))
    .toEqual([['t:a1@2', 'task:2'], ['t:a1@3', 'task:3'], ['t:a1', 'task:1']])
  expect([...svg.querySelectorAll('.taskText, .taskTextOutsideRight, .taskTextOutsideLeft')].map(label => [label.textContent, label.getAttribute('data-mw-entity')]))
    .toEqual([['U', 'task:2'], ['T', 'task:3'], ['T', 'task:1']])
})

it.each([
  ['flowchart', 'flowchart LR\nB[One]\nC_B[Two]', ['flowchart-C_B-1', 'flowchart-B-0'], ['node:C_B', 'node:B']],
  ['class', 'classDiagram\nclass B\nclass C_B', ['classId-C_B-1', 'classId-B-0'], ['class:C_B', 'class:B']],
  ['ER', 'erDiagram\nB ||--|| C-B : x', ['entity-C-B-1', 'entity-B-0'], ['entity:C-B', 'entity:B']],
  ['state', 'stateDiagram-v2\nB --> C_B', ['state-C_B-1', 'state-B-0'], ['state:C_B', 'state:B']],
  ['a node that is not drawn', 'flowchart LR\nsubgraph S\nC\nend', ['S'], [null]],
])('compares whole ids on Mermaid 11: %s', (_, code, ids, expected) => {
  const svg = parseSvg(`<svg id="d">${ids.map(id => `<g class="node" id="d-${id}"/>`).join('')}</svg>`)
  const parsed = parse(code)
  const diagram = Object.values(diagrams).find(d => d.engine.id === parsed.typeInfo?.id)
  correlateDiagram(svg, parsed, mermaidAdapter({ initialize() {}, async parse() {}, async render() { return { svg: '' } } }), diagram)
  expect([...svg.querySelectorAll('.node')].map(node => node.getAttribute('data-mw-entity'))).toEqual(expected)
})

function legacyGantt(ids: string[], names: string[]) {
  return parseSvg(`<svg id="d">${ids.map(id => `<rect class="task" id="d-${id}"/>`).join('')}${
    names.map((name, i) => `<text class="taskText" id="d-${ids[i]}-text">${name} </text>`).join('')}</svg>`)
}

it.each([
  ['by id and name', ['Ship', 'Pack', 'Else'], ['task:2', 'task:1', 'task:3']],
  ['not when a name is unknown', ['Ship', 'Other', 'Else'], ['task:2', null, 'task:3']],
])('matches Mermaid 11 Gantt tasks that share an id %s', (_, names, expected) => {
  const svg = legacyGantt(['box', 'box', 'task1'], names)
  correlateGantt(svg, new MermaidWysiwygEditor({ code: 'gantt\nPack :box, 2027-02-20, 30d\nShip :box, 2027-01-10, 30d\nElse :2027-01-10, 3d' }).result.gantt!)
  expect([...svg.querySelectorAll('rect')].map(bar => bar.getAttribute('data-mw-entity'))).toEqual(expected)
  expect([...svg.querySelectorAll('text')].map(label => label.getAttribute('data-mw-entity'))).toEqual(expected)
})

it('leaves Mermaid 11 Gantt tasks alone when their id and name are the same or one is not drawn', () => {
  const code = 'gantt\nPack :box, 2027-02-20, 30d\nPack :box, 2027-01-10, 30d\nShip :box, 2027-01-11, 3d'
  const graph = new MermaidWysiwygEditor({ code }).result.gantt!
  const tags = (svg: SVGSVGElement) => [...svg.querySelectorAll('rect')].map(bar => bar.getAttribute('data-mw-entity'))
  const all = legacyGantt(['box', 'box', 'box'], ['Pack', 'Ship', 'Pack'])
  correlateGantt(all, graph)
  expect(tags(all)).toEqual([null, 'task:3', null])
  const fewer = legacyGantt(['box', 'box'], ['Pack', 'Ship'])
  correlateGantt(fewer, graph)
  expect(tags(fewer)).toEqual([null, null])
})

it('matches Mermaid 11.11 Gantt bars and labels without a render prefix', () => {
  const svg = parseSvg(`<svg id="d"><rect class="task" id="task2"/><rect class="task" id="a1"/>
    <rect class="task" id="task3"/><rect class="task" id="task1"/>
    <text class="taskTextOutsideLeft" id="task2-text">Middle</text></svg>`)
  const graph = new MermaidWysiwygEditor({ code: gantt }).result.gantt!
  const result = correlateGantt(svg, graph)
  expect(result.nodes.get('task:4')?.id).toBe('task2')
  expect(svg.querySelector('text')?.getAttribute('data-mw-entity')).toBe('task:4')
})
