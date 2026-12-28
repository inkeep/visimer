// @vitest-environment jsdom
import { MermaidWysiwygEditor } from '@visimer/core'
import { pele } from './pele-fixture'
import { SAMPLES } from '../../../apps/js-playground/src/samples'
import { expect, it, onTestFinished } from 'vitest'
import { MermaidCanvasView, mermaidAdapter, peleAdapter, type MermaidLike } from '../src'
import { useRendererTextMetrics } from './headless-text'
import { taggedTexts } from '../src/drawn-others'
import { peleDecoration } from '../src/correlate.pele'

useRendererTextMetrics()

async function mount(code: string, renderer = peleAdapter(pele)) {
  const container = document.createElement('div')
  document.body.append(container)
  onTestFinished(() => container.remove())
  const editor = new MermaidWysiwygEditor({ code })
  const view = new MermaidCanvasView({ container, editor, renderer })
  onTestFinished(() => view.destroy())
  const result = await new Promise(resolve => view.on('render', resolve))
  expect(result).toEqual({ ok: true })
  return { container, editor, view }
}

it('passes the original Step geometry through from Pele', async () => {
  const code = '%%{init: {"flowchart":{"curve":"step"}}}%%\nflowchart TD\n A --> B\n A --> C\n B --> D\n C --> D'
  const raw = document.createElement('div')
  raw.innerHTML = pele.render(code).svg
  const { container } = await mount(code)
  const paths = (host: Element) => [...host.querySelectorAll('g.pele-edge > path:not(.pele-marker, [data-mw-hit-overlay])')]
    .map(path => path.getAttribute('d'))
  const direct = paths(raw)
  expect(direct).toHaveLength(4)
  expect(paths(container)).toEqual(direct)
})

it('selects a Pele flowchart edge and offers only rendered styles', async () => {
  const { container, editor } = await mount('flowchart TD\nA -->|one| B\n')
  const path = container.querySelector('g.pele-edge > path:not([data-mw-hit-overlay])')
  expect(path).toBeTruthy()
  path?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  expect(editor.selection).toEqual(['edge:A->B#0'])
  expect(container.querySelector('[title="Edge color"]')).toBeTruthy()
  expect(container.querySelector('[title="Animate edge"]')).toBeNull()
  container.querySelector<HTMLButtonElement>('[title="Edge curve (diagram-wide)"]')?.click()
  expect(container.querySelector('[title="Step"]')).toBeTruthy()
  expect(container.querySelector('[title="Natural"]')).toBeNull()
})

function entities(container: Element, selector: string) {
  return [...container.querySelectorAll(selector)].map(el => el.getAttribute('data-mw-entity'))
}

it('binds the visible caption but no path for an invisible link', async () => {
  const { container, editor } = await mount('flowchart TD\nA ~~~|caption| B')
  expect(entities(container, '.pele-edge-label')).toEqual(['edge:A->B#0'])
  expect(container.querySelector('path[data-mw-entity], [data-mw-hit-overlay]')).toBeNull()
  container.querySelector('.pele-edge-label text')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  expect(editor.selection).toEqual(['edge:A->B#0'])
})

it('keeps visible edges separate from invisible edges, colliding ids, explicit ids and parallel labels', async () => {
  const { container } = await mount('flowchart TD\na -->|x| b_c\na_b ~~~|y| c\nA -->|one| B\nA -->|two| B\nB e1@--> C')
  expect(entities(container, 'g.pele-edge > path:first-child')).toEqual([
    'edge:a->b_c#0', 'edge:A->B#0', 'edge:A->B#1', 'edge:B->C#0',
  ])
  expect(entities(container, '.pele-edge-label')).toEqual([null, null, 'edge:A->B#0', 'edge:A->B#1'])
  const collision = await mount('flowchart TD\nsubgraph a_b [T]\nc\nend\na_b --> c\na --> b_c')
  expect(entities(collision.container, '.pele-cluster')).toEqual(['subgraph:a_b'])
  expect(entities(collision.container, '.pele-edge > path:first-child')).toEqual([null, null])
})

it('matches state ids, including composite states, without tagging start and end scenery', async () => {
  const { container } = await mount('stateDiagram-v2\n[*] --> Idle\nIdle --> Work: start\nstate Work {\n[*] --> Run\nRun --> Done\n}\nWork --> Idle: retry\nDone --> [*]')
  expect(entities(container, '.pele-state-composite')).toEqual(['state:Work'])
  expect(entities(container, '.pele-state-start, .pele-state-end')).toEqual([null, null, null])
  expect(entities(container, '.pele-edge-label')).toEqual(['trans:Idle->Work#0', 'trans:Work->Idle#0'])
})

it('identifies interleaved class members and uses Pele relation IDs for parallel paths and captions', async () => {
  const { container } = await mount('classDiagram\nclass A {\n+foo() int\n+String name\n}\nA --> B : first\nA --> B : second')
  expect([...container.querySelectorAll('.pele-member')].map(m => m.getAttribute('data-mw-member-line'))).toEqual(['3', '2'])
  for (const selector of ['.pele-relation > path:first-child', '.pele-edge-label']) {
    expect(entities(container, selector)).toEqual(['rel:A->B#0', 'rel:A->B#1'])
  }
})

it('keys ER cells by row and joins dashed and solid relationship labels by id', async () => {
  const { container } = await mount('erDiagram\nA ||--o{ B : uses\nB }|..|{ C : buys\nA {\nstring name\nint id PK\n}')
  expect([...container.querySelectorAll('.pele-er-attributes text')].map(m => m.getAttribute('data-mw-attr-line'))).toEqual(['4','4','5','5','5'])
  expect(entities(container, '.pele-edge-label')).toEqual(['erel:A->B#0', 'erel:B->C#0'])
})

it('matches pie legend and paths by unique label, never by value or order', async () => {
  const { container } = await mount('pie\n"A" : 2\n"B" : 9\n"A" : 5')
  expect(entities(container, '.pele-slice[data-id="B"], .pele-legend-item[data-id="B"]')).toEqual(['slice:2', 'slice:2'])
  expect(entities(container, '.pele-slice[data-id="A"], .pele-legend-item[data-id="A"]')).toEqual([null, null])
})

it('matches Gantt milestones and implicit tasks even when source dates are reversed', async () => {
  const { container } = await mount('gantt\ndateFormat YYYY-MM-DD\nLate: a1, 2026-01-16, 20d\nReview: milestone, 2026-01-15, 0d\nEarly: 2026-01-01, 1d')
  expect(entities(container, '.pele-task[data-id="a1"]')).toEqual(['task:2'])
  expect(entities(container, '.pele-task[data-id="task1"]')).toEqual(['task:3'])
  expect(entities(container, '.pele-task[data-id="task2"]')).toEqual(['task:4'])
})

it('joins message labels across notes, fragments and activations without tagging scenery', async () => {
  const { container } = await mount('sequenceDiagram\nparticipant Alice\nactor Bob\nAlice->>Bob: Hello\nactivate Bob\nNote over Bob: inserted\nBob-->>Alice: Hi\ndeactivate Bob\nNote over Alice,Bob: greeting\nloop Daily\nAlice->>Bob: Ping\nend')
  expect(entities(container, '.pele-actor[data-id="Bob"]')).toEqual(['participant:Bob', 'participant:Bob'])
  expect(entities(container, '.pele-message')).toEqual(['event:3', 'event:6', 'event:10'])
  expect(entities(container, '.pele-edge-label')).toEqual(['event:3', 'event:6', 'event:10'])
  expect(entities(container, '.pele-note')).toEqual(['event:5', 'event:8'])
  expect(entities(container, '.pele-activation, .pele-frame')).toEqual([null, null])
})

it('binds cards with the same caption by their id and leaves scenery alone', async () => {
  const { container } = await mount('kanban\nTodo\n  a[Same]\n  b[Same]\n  c[Done]')
  expect(entities(container, '.pele-card')).toEqual(['item:2', 'item:3', 'item:4'])
  expect(entities(container, '.pele-count')).toEqual([null])
})

it('distinguishes repeated Sankey sources but leaves duplicate links unbound', async () => {
  const { container } = await mount('sankey-beta\nA,B,10\nA,C,30\nA,B,20')
  expect(entities(container, '.pele-sankey-link[data-id="A->B"]')).toEqual([null, null])
  expect(entities(container, '.pele-sankey-link[data-id="A->C"]')).toEqual(['item:2'])
})

it('recovers from a Pele parse failure without replacing the last good diagram', async () => {
  const { container, editor, view } = await mount('flowchart TD\nA --> B')
  const original = container.querySelector('svg')
  expect(original).toBeTruthy()
  editor.setCode('zenuml\nA->B')
  await view.render()
  expect(container.querySelector('svg')).toBe(original)
  expect(editor.diagnostics[0]?.source).toBe('pele')
  expect(await view.validate()).toBe(false)
  editor.setCode('flowchart TD\nB --> C')
  await view.render()
  expect(await view.validate()).toBe(true)
  expect(editor.diagnostics).toEqual([])
  expect(entities(container, '.pele-node')).toEqual(['node:B', 'node:C'])
})

it('distinguishes decoded pie labels from missing or duplicate paths', async () => {
  const { container } = await mount('pie\n"A &amp; B" : 3\n"Other" : 4')
  expect(entities(container, '[data-id="A & B"]')).toEqual(['slice:1', 'slice:1'])
})

it('leaves a missing node view-only, even with one unmatched group and one unmatched source', async () => {
  const source = 'flowchart TD\nA --> B'
  const renderer = peleAdapter({
    render(code) {
      return { svg: pele.render(code).svg.replace('data-id="A"', 'data-id="foreign"') }
    },
  })
  const { container } = await mount(source, renderer)
  expect(entities(container, '.pele-node')).toEqual([null, 'node:B'])
})

it('retains participant identity when destroyed and never claims the destroy mark', async () => {
  const { container } = await mount('sequenceDiagram\nAlice->>Bob: Hello\ndestroy Bob\nBob-->>Alice: Bye')
  expect(entities(container, '.pele-actor[data-id="Bob"]')).toEqual(['participant:Bob'])
  expect(entities(container, '.pele-destroy')).toEqual([null])
})

it('pairs messages and notes of one text with their statements in source order', async () => {
  const { container } = await mount('sequenceDiagram\nA->>B: ok\nloop again\nB->>A: ok\nend\nNote over A: ok\nB->>B: last')
  expect(entities(container, '.pele-message')).toEqual(['event:1', 'event:3', 'event:6'])
  expect(entities(container, '.pele-edge-label')).toEqual(['event:1', 'event:3', 'event:6'])
  expect(entities(container, '.pele-note')).toEqual(['event:5'])
})

it('leaves messages of one text inert when the drawing has a different number of them', async () => {
  const renderer = peleAdapter({ render: code => ({ svg: pele.render(code).svg.replace(/>Hi</, '>Ho<') }) })
  const { container } = await mount('sequenceDiagram\nA->>B: Hi\nA->>B: Hi', renderer)
  expect(entities(container, '.pele-message, .pele-edge-label')).toEqual([null, null, null, null])
})

it('keeps a canvas rename in the engine undo history and respects read-only', async () => {
  const { container, editor, view } = await mount('flowchart TD\nA[Before] --> B')
  const node = container.querySelector('.pele-node[data-id="A"]')
  if (!node) throw new Error('Missing A')
  node.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  const field = container.querySelector('.mw-inplace-editor')
  if (!field) throw new Error('Missing inline editor')
  field.textContent = 'After'
  field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
  await view.whenWritesSettle()
  expect(editor.code).toBe('flowchart TD\nA[After] --> B')
  editor.undo()
  expect(editor.code).toBe('flowchart TD\nA[Before] --> B')
  await view.render()
  view.setReadOnly(true)
  container.querySelector('.pele-node[data-id="A"]')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  expect(container.querySelector('.mw-inplace-editor')).toBeNull()
})

it('does not compact a missing transition id across a note', async () => {
  const source = 'stateDiagram-v2\nA --> B\nnote right of B: here\nB --> C: next'
  const renderer = peleAdapter({
    render(code) {
      return { svg: pele.render(code).svg.replace('data-id="edge0"', 'data-id="edge9"') }
    },
  })
  const { container } = await mount(source, renderer)
  expect(entities(container, '.pele-transition > path:first-child')).toEqual([null, 'trans:B->C#0'])
  expect(entities(container, '.pele-edge-label')).toEqual(['trans:B->C#0'])
})

it('keeps distinct ER ids even when aliases repeat', async () => {
  const { container } = await mount('erDiagram\nA[X]\nB[X]\nA ||--o{ B : knows')
  expect(entities(container, '.pele-entity[data-id="A"]')).toEqual(['entity:A'])
  expect(entities(container, '.pele-entity[data-id="B"]')).toEqual(['entity:B'])
})

it('leaves unmatched member and attribute rows inert instead of renaming their owners', async () => {
  for (const [code, selector] of [
    ['classDiagram\nclass A {\n+foo()\n+foo()\n}', '.pele-member'],
    ['erDiagram\nA {\nstring name\nint name\n}', '.pele-er-name'],
  ]) {
    const { container } = await mount(code)
    const row = container.querySelector(selector)
    if (!row) throw new Error('Missing row')
    row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    expect(container.querySelector('.mw-inplace-editor')).toBeNull()
  }
})

it('leaves colliding class endpoint keys unbound without swallowing a shorter pair', async () => {
  const { container } = await mount('classDiagram\nA --> B\nA_B --> C\nA --> B_C')
  expect(entities(container, '.pele-relation > path:first-child')).toEqual(['rel:A->B#0', null, null])
})

it.each([
  ['journey', 'g.pele-section[data-id="Go home"]', 'item:6'],
  ['timeline', 'g.pele-period[data-id="2004"] .pele-event:last-child', 'item:4'],
  ['kanban', '.pele-card[data-id="id6"]', 'item:5'],
  ['quadrant', '.pele-point[data-id="Campaign A"]', 'item:8'],
  ['mindmap', '.pele-root', 'item:1'],
  ['treemap', '.pele-leaf[data-id="Phones"]', 'item:3'],
  ['packet', '.pele-node[data-id="16-31"]', 'item:2'],
  ['radar', '.pele-axis-label[data-id="h"]', 'item:3'],
  ['xychart', '.pele-title', 'item:1'],
  ['architecture', '.pele-service[data-id="disk2"]', 'item:5'],
  ['requirement', '.pele-element', 'item:7'],
  ['c4', '.pele-node[data-id="SystemE"]', 'item:4'],
  ['block', '.pele-shape-block-arrow', 'item:3'],
  ['gitgraph', '.pele-branch[data-id="main"]', 'item:7'],
  ['gitgraph', '.pele-branch[data-id="develop"]', 'item:3'],
  ['sankey', '.pele-sankey-link[data-id="Bio-conversion->Losses"]', 'item:3'],
])('maps the %s sample to the intended source line', async (type, selector, id) => {
  const sample = SAMPLES.find(s => s.typeId === type)
  if (!sample) throw new Error('Missing sample: ' + type)
  const { container } = await mount(sample.code)
  expect(entities(container, selector)).toEqual([id])
})

it('ignores retained toolbar and panel controls while a new diagram is pending', async () => {
  const { container, editor } = await mount('flowchart TD\nA[Old] --> B')
  const node = container.querySelector('[data-mw-entity="node:A"]')
  if (!node) throw Error('Missing node')
  node.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  container.querySelector<HTMLButtonElement>('[title="Node shape"]')?.click()
  const shape = container.querySelector<HTMLButtonElement>('[title="Hexagon"]')
  const duplicate = container.querySelector<HTMLButtonElement>('[title="Duplicate"]')
  if (!shape || !duplicate) throw Error('Missing controls')
  const replacement = 'flowchart TD\nA[Replacement] --> C'
  editor.setCode(replacement)
  shape.click()
  duplicate.click()
  expect(editor.code).toBe(replacement)
})

it('does not apply a stale line-item selection to the replacement source', async () => {
  const { container, editor } = await mount('journey\ntitle Old\nTask: 4: Me')
  const title = container.querySelector('.pele-title')
  if (!title) throw new Error('Missing title')
  title.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  expect(editor.selection).toEqual(['item:1'])
  const replacement = 'journey\ntitle New\nTask: 4: Me'
  editor.setCode(replacement)
  title.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  container.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete' }))
  expect(editor.code).toBe(replacement)
  const editLine = container.querySelector<HTMLButtonElement>('[title="Edit line"]')
  if (!editLine) throw new Error('Missing Edit line')
  editLine.click()
  expect(container.querySelector('[contenteditable=true]')).toBeNull()
  expect(editor.code).toBe(replacement)
})

it('matches a quoted flow edge by its rendered label', async () => {
  const { container } = await mount('flowchart TD\n A -->|"yes x#quot;y]z{w}"| B')
  expect(entities(container, 'g.pele-edge-label')).toEqual(['edge:A->B#0'])
})

it('does not bind a foreign edge label to the path of another link', async () => {
  const renderer = peleAdapter({
    render(code) {
      const { svg } = pele.render(code)
      return { svg: svg.replace(/class="pele-edge-label" data-id="([^"]+)"/g, (_, id) =>
        'class="pele-edge-label" data-id="' + (id === 'L_A_B_0' ? 'L_B_C_0' : 'L_A_B_0') + '"') }
    },
  })
  const { container } = await mount('flowchart LR\nA -->|first| B\nB -->|second| C', renderer)
  expect([...container.querySelectorAll('.pele-edge-label')].map(el => el.getAttribute('data-id'))).toEqual(['L_B_C_0', 'L_A_B_0'])
  expect(entities(container, '.pele-edge-label')).toEqual([null, null])
})

it('reasserts each Mermaid adapter config and binds only mounted Mermaid 13 output', async () => {
  let theme: unknown
  const mermaid: MermaidLike = {
    initialize(config) {
      theme = config.theme
    },
    async render(id, code, host) {
      if (!host?.isConnected) throw new Error('Missing scratch host')
      return {
        svg: '<svg id="' + id + '" data-mermaid-version="' + code + '"><text>' + theme + '</text></svg>',
        bindFunctions: el => el.setAttribute('data-bound', code),
      }
    },
    async parse() {},
  }
  const light = mermaidAdapter(mermaid, { theme: 'light' })
  const dark = mermaidAdapter(mermaid, { theme: 'dark' })
  const legacy = await mount('12.4.1', light)
  expect(legacy.container.querySelector('svg text')?.textContent).toBe('light')
  expect(legacy.container.querySelector('[data-bound]')).toBeNull()
  const modern = await mount('13.0.0', dark)
  expect(modern.container.querySelector('[data-bound="13.0.0"] svg text')?.textContent).toBe('dark')
})

it('correlates ER links whose names look like parts of a Pele id', async () => {
  const { container } = await mount('erDiagram\nB-2_C ||--|| A-0_entity-B : x\nA ||--o{ B-2_C : z\nA ||--|| B-2_C : again')
  expect(entities(container, '.pele-edge-label')).toEqual(['erel:B-2_C->A-0_entity-B#0', 'erel:A->B-2_C#0', 'erel:A->B-2_C#1'])
})

it('matches Gantt tasks that share an id by their name, and leaves the same id and name view-only', async () => {
  const { container } = await mount('gantt\nT :a1, 2026-01-01, 2d\nU :a1, 2026-01-03, 3d\nT :a1, 2026-01-05, 3d')
  expect(entities(container, '.pele-task')).toEqual([null, 'task:2', null])
})

it('correlates multiline edge labels but not foreign source lines', async () => {
  const renderer = peleAdapter({ render: code => pele.render(code + '\nforeign --> c') })
  const { container } = await mount('flowchart TD\na-b --> c\na -->|hello<br/>there| b_c', renderer)
  expect(entities(container, '.pele-edge-label')).toEqual(['edge:a->b_c#0'])
  expect(entities(container, '.pele-edge[data-id="L_a-b_c_0"] > path:first-child')).toEqual(['edge:a-b->c#0'])
  expect(entities(container, '.pele-edge[data-id="L_foreign_c_0"] > path:first-child')).toEqual([null])
})

it('leaves the card count of a kanban column out of the drawn texts', () => {
  const host = document.createElement('div')
  host.innerHTML = pele.render('kanban\n  a[Todo]\n    b[Cat]\n    c[Dog]\n').svg
  const svg = host.querySelector('svg')!
  expect(taggedTexts(svg).texts.map(([text]) => text)).toContain('2')
  expect(taggedTexts(svg, peleDecoration).texts.map(([text]) => text)).toEqual(['Todo', 'Cat', 'Dog'])
})

it('counts a subgraph title once when a link crosses it', () => {
  const host = document.createElement('div')
  host.innerHTML = pele.render('flowchart TD\n  subgraph S[Group]\n    A[Alpha] --> B[Beta]\n  end\n  C[Gamma] --> A\n').svg
  const svg = host.querySelector('svg')!
  expect(taggedTexts(svg).texts.filter(([text]) => text === 'Group').length).toBeGreaterThan(1)
  expect(taggedTexts(svg, peleDecoration).texts.filter(([text]) => text === 'Group')).toHaveLength(1)
})

it('deletes the last task of a Gantt section after a line was added above it', async () => {
  const code = 'gantt\n  dateFormat YYYY-MM-DD\n  section First\n  Plan :a1, 2026-01-01, 9d\n  section Second\n  Build :a2, 2026-01-02, 9d\n'
  const { container, editor, view } = await mount(code)
  const id = editor.entityAt(code.indexOf('Build')) ?? ''
  const drawn = new Promise(resolve => view.on('render', resolve))
  const longer = code.replace('  Plan', '  Early :a0, 2026-01-01, 2d\n  Plan')
  editor.setCode(longer)
  await drawn
  expect(editor.entityAt(longer.indexOf('Build'))).toBe(id)
  editor.setSelection([id])
  container.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }))
  await view.whenWritesSettle()
  expect(container.querySelector('[role="status"]')?.textContent).toBe('')
  expect(editor.code).toBe(longer.replace('  Build :a2, 2026-01-02, 9d\n', ''))
})
