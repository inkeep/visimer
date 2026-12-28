// @vitest-environment jsdom
import { MermaidWysiwygEditor } from '@visimer/core'
import { expect, it, onTestFinished } from 'vitest'
import { MermaidCanvasView, type MermaidLike } from '../src'
import { matchesInlineCaption } from '../src/inline-caption'
import { correlateEr, correlateFlowchart } from '../src/correlate'
import { drawnTags, editShownTags } from '../src/label-content'

it('checks the token position, TeX annotation and icon name without changing the drawing', () => {
  const host = document.createElement('div')
  host.innerHTML = '<svg><foreignObject><span>Cost <span class="katex"><math><annotation encoding="application/x-tex">x^2</annotation></math></span> <i class="fa fa-car"></i></span></foreignObject></svg>'
  const before = host.innerHTML
  expect(matchesInlineCaption(host, 'Cost $$x^2$$ fa:fa-car')).toBe(true)
  expect(matchesInlineCaption(host, 'Cost $$x^3$$ fa:fa-car')).toBe(false)
  expect(matchesInlineCaption(host, 'Cost $$x^2$$ fa:fa-bell')).toBe(false)
  expect(matchesInlineCaption(host, 'Cost fa:fa-car $$x^2$$')).toBe(false)
  expect(matchesInlineCaption(host, 'Lost $$x^2$$ fa:fa-car')).toBe(false)
  expect(host.innerHTML).toBe(before)
})

it('requires the SVG math payload, the drawn icon and all adjacent text', () => {
  const host = document.createElement('div')
  host.innerHTML = '<svg><text>Area </text><g role="math" aria-label="x^2"><path/></g><g transform="scale(1)"><circle/></g></svg>'
  expect(matchesInlineCaption(host, 'Area $$x^2$$fas:fa-car')).toBe(true)
  expect(matchesInlineCaption(host, 'Area $$x^3$$fas:fa-car')).toBe(false)
  expect(matchesInlineCaption(host, 'Area $$x^2$$fas:fa-car lost')).toBe(false)
  host.querySelector('circle')?.remove()
  expect(matchesInlineCaption(host, 'Area $$x^2$$fas:fa-car')).toBe(false)
})

it('reads a line break between the text and the icons of an HTML label', () => {
  const host = document.createElement('div')
  host.innerHTML = '<svg><foreignObject><span><p>Two lines<br><i class="fa fa-bell"></i> then <i class="fal fa-circle-check"></i></p></span></foreignObject></svg>'
  expect(matchesInlineCaption(host, 'Two lines\nfa:fa-bell then fal:fa-circle-check')).toBe(true)
  expect(matchesInlineCaption(host, 'Two linesfa:fa-bell then fal:fa-circle-check')).toBe(false)
})

it('takes an icon name that is drawn as text for text, wherever it wraps', () => {
  const host = document.createElement('div')
  host.innerHTML = '<svg><text><tspan x="0">Two lines</tspan></text><g><g transform="scale(0.875)"><circle/></g></g>' +
    '<text><tspan x="0"> then fal:fa-</tspan><tspan x="0">circle-check</tspan></text></svg>'
  expect(matchesInlineCaption(host, 'Two lines\nfa:fa-bell then fal:fa-circle-check')).toBe(true)
  expect(matchesInlineCaption(host, 'Two lines\nfal:fa-circle-check then fa:fa-bell')).toBe(false)
  expect(matchesInlineCaption(host, 'Two lines\nfa:fa-bell then fal:fa-circle-checks')).toBe(false)
})

it('opens the formatting tags of a label only where the drawing shows them as text', () => {
  expect(drawnTags('<strong>Haiya</strong>', '<strong> Haiya </strong>')).toBe('<strong>Haiya</strong>')
  expect(drawnTags('a<br>b &amp; <i>c</i>', 'ab & <i>c</i>')).toBe('a\nb & <i>c</i>')
  expect(drawnTags('<strong>Haiya</strong>', 'Haiya')).toBeNull()
  expect(drawnTags('Haiya', 'Haiya')).toBeNull()
})

it('writes the formatting tags of such a label as they are typed', () => {
  expect(editShownTags('<strong>Haiya</strong>', '<strong>Haiya</strong>Zq')).toBe('<strong>Haiya</strong>Zq')
  expect(editShownTags('<b>bold</b> x', '<b>bolder</b> x')).toBe('<b>bolder</b> x')
  expect(editShownTags('<i>raw</i>', 'Half typed')).toBe('Half typed')
  expect(editShownTags('a<br>b', 'a\nb <b>c</b>')).toBe('a<br>b #lt;b#gt;c#lt;/b#gt;')
})

it('tags the shapes Mermaid 11 and 12 draw in the hand-drawn look', () => {
  const host = document.createElement('div')
  host.innerHTML = '<svg><g class="nodes">' +
    '<g class="node default" id="entity-ORDER-1-background"><rect class="basic label-container"/></g>' +
    '<g class="rough-node default" id="entity-ORDER-1"><g class="basic label-container"><path/></g></g>' +
    '<g class="rough-node default" id="flowchart-A-0"><g class="basic label-container"><path/></g></g></g></svg>'
  const svg = host.querySelector('svg')!
  const er = correlateEr(svg, new MermaidWysiwygEditor({ code: 'erDiagram\n  ORDER\n' }).result.er!)
  expect(er.nodes.get('entity:ORDER')?.id).toBe('entity-ORDER-1')
  expect(svg.querySelector('#entity-ORDER-1-background')?.getAttribute('data-mw-entity')).toBe('entity:ORDER')
  const flow = correlateFlowchart(svg, new MermaidWysiwygEditor({ code: 'flowchart LR\n  A\n' }).result.flowchart!)
  expect(flow.nodes.get('node:A')?.id).toBe('flowchart-A-0')
})

async function mount(code: string, svg: string | ((code: string) => string), bindFunctions?: (el: Element) => void) {
  const editor = new MermaidWysiwygEditor({ code })
  const container = document.createElement('div')
  document.body.append(container)
  const mermaid: MermaidLike = {
    initialize() {},
    async parse() {},
    async render(_, source) { return { svg: typeof svg === 'string' ? svg : svg(source), bindFunctions } },
  }
  const view = new MermaidCanvasView({ editor, container, mermaid })
  onTestFinished(() => {
    view.destroy()
    container.remove()
  })
  await view.render()
  return { editor, container, view }
}

it.each([
  ['classDiagram\nclass Duck {\n +swim()\n}', 'classId-Duck-0', 'label-group', 'members-group', 'Duck'],
  ['erDiagram\nCUSTOMER {\n string name\n}', 'entity-CUSTOMER-0', 'name', 'attribute-name', 'CUSTOMER'],
])('never edits the enclosing box for an uncorrelated %s row', async (code, id, title, row, name) => {
  const { editor, container, view } = await mount(code, `<svg><g class="node" id="${id}">
    <g class="${title}"><text>${name}</text></g>
    <g class="${row}"><text><tspan>unmapped</tspan></text></g></g></svg>`)
  const click = (selector: string) => {
    const el = container.querySelector(selector)
    expect(el).toBeTruthy()
    el!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    return container.querySelector('.mw-inplace-editor')
  }
  const wrong = click('tspan')
  if (wrong) {
    wrong.textContent = 'Wrong'
    wrong.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
  }
  await view.whenWritesSettle()
  expect(editor.code).toBe(code)
  expect(click(`.${title} text`)?.textContent).toBe(name)
})

it.each([
  ['HTML', '<foreignObject><div><span class="nodeLabel"><p>CUSTOMER</p></span></div></foreignObject>', 'p'],
  ['SVG', '<text><tspan>CUSTOMER</tspan></text>', 'tspan'],
])('renames a legacy ER entity with only a plain %s label', async (_, label, selector) => {
  const code = 'erDiagram\nCUSTOMER ||--o{ ORDER : places'
  const { editor, container, view } = await mount(code, source => `<svg>
    <g class="node" id="entity-CUSTOMER-0"><g class="label">${label}</g></g>
    <g class="node" id="entity-ORDER-1"><g class="label"><text>ORDER</text></g></g>
  </svg>`.replaceAll('CUSTOMER', source.split('\n')[1].split(' ')[0]))
  const target = container.querySelector(selector)!
  expect(target.closest('[data-mw-entity]')?.getAttribute('data-mw-entity')).toBe('entity:CUSTOMER')
  target.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  const input = container.querySelector('.mw-inplace-editor')!
  expect(input?.textContent).toBe('CUSTOMER')
  input.textContent = 'CLIENT'
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
  await view.whenWritesSettle()
  expect(editor.code).toBe('erDiagram\nCLIENT ||--o{ ORDER : places')
})

it.each([13, 14])('correlates labels created by Mermaid %i after SVG insertion', async major => {
  const svg = `<svg data-mermaid-version="${major}.0.0"><g class="label"></g></svg>`
  const { container } = await mount('kanban\n  Todo', svg, root => {
    const label = root.querySelector('.label')
    if (label?.isConnected) label.innerHTML = '<text>Todo</text>'
  })
  expect(container.querySelector('text')?.getAttribute('data-mw-entity')).toBe('item:1')
})

it.each([
  ['wrong tile', 'node:Other/Updated', ''],
  ['lost characters', 'node:Root/Updated', '<text class="treemapLabel" style="display:none">Updat</text>'],
  ['interpreted characters', 'node:Root/Updated', '<text class="treemapLabel">UpDated</text>'],
  ['wrong prefix', 'node:Root/Updated', '<text class="treemapLabel">Other…</text>'],
])('does not treat a treemap mismatch as a space limit: %s', async (_, key, label) => {
  const code = 'treemap-beta\n"Root"\n  "Start": 10'
  const { container, editor, view } = await mount(code, source => {
    const opening = source === code
    const id = opening ? 'node:Root/Start' : key
    return `<svg data-mermaid-version="13.0.0"><g class="treemapLeafGroup" data-id="${id}" data-ast="${id}">
      <rect class="treemapLeaf" data-id="${id}"/>${opening ? '<text class="treemapLabel">Start</text>' : label}</g></svg>`
  })
  view.editEntityLabel('item:2')
  const input = container.querySelector('.mw-inplace-editor')!
  input.textContent = 'Updated'
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
  await view.whenWritesSettle()
  expect(editor.code).toBe(code)
  expect(editor.canUndo).toBe(false)
  expect(container.querySelector('[role=status]')?.textContent).toContain('Cannot')
})

it.each([
  ['✈️', '✈'], ['👩🏽‍💻', '👩🏽💻'], ['é', 'e'], ['日本', '日 本'], ['日本', '本日'],
])('refuses a wrapped caption changed from %s to %s', async (expected, replacement) => {
  const code = 'timeline\n 2002 : Start'
  const { container, editor, view } = await mount(code, source => {
    const value = source === code ? 'Start' : `<tspan x="0">Launch</tspan><tspan x="0">${replacement}</tspan>`
    return `<svg data-mermaid-version="13.0.0"><g class="eventWrapper" data-ast="ev:1.1"><text>${value}</text></g></svg>`
  })
  view.editEntityLabel('item:1')
  const input = container.querySelector('.mw-inplace-editor')!
  input.textContent = 'Launch ' + expected
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
  await view.whenWritesSettle()
  expect(editor.code).toBe(code)
  expect(container.querySelector('[role=status]')?.textContent).toContain('Cannot')
})

it('does not assign a wrapped timeline label to either of two possible sources', async () => {
  const { container } = await mount('timeline\n 2001 : 日本\n 2002 : 日 本',
    '<svg data-mermaid-version="13.0.0"><text><tspan x="0">日</tspan><tspan x="0">本</tspan></text></svg>')
  expect(container.querySelector('[data-mw-entity]')).toBeNull()
})

it('does not install legacy tooltip handlers', async () => {
  const { container } = await mount('kanban\n  Todo', '<svg><g class="sections"><g class="cluster" id="Todo"><text>Todo</text></g></g></svg>', root => {
    root.querySelector('text')?.remove()
  })
  expect(container.querySelector('text')?.getAttribute('data-mw-entity')).toBe('item:1')
})

it('does not apply an open row edit to another attribute moved into the same line', async () => {
  const code = 'erDiagram\nCUSTOMER {\n string name\n}'
  const svg = `<svg data-mermaid-version="13.0.0"><g class="node" data-ast="n:CUSTOMER">
    <g data-ast="a:CUSTOMER.name"><text class="attribute-name">name</text></g></g></svg>`
  const { editor, container, view } = await mount(code, svg)
  container.querySelector('text')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  const input = container.querySelector('.mw-inplace-editor')!
  expect(input.textContent).toBe('name')
  const changed = code.replace('string name', 'int age\n string name')
  editor.setCode(changed, 'api')
  input.textContent = 'nickname'
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
  await view.whenWritesSettle()
  expect(editor.code).toBe(changed)
})

it('follows an open row cell to its line when a source change adds a row above it', async () => {
  const code = 'erDiagram\nCUSTOMER {\n int one\n int two\n}'
  const rows = (source: string) => source.split('\n').flatMap(line => {
    const [type, name] = line.trim().split(' ')
    return name && line.startsWith(' ') ? [`<g data-ast="a:CUSTOMER.${name}"><text class="attribute-type">${type}</text><text class="attribute-name">${name}</text></g>`] : []
  }).join('')
  const { editor, container, view } = await mount(code, source =>
    `<svg data-mermaid-version="13.0.0"><g class="node" data-ast="n:CUSTOMER">${rows(source)}</g></svg>`)
  container.querySelector('[data-ast="a:CUSTOMER.two"] .attribute-type')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  const input = container.querySelector('.mw-inplace-editor')!
  expect(input.textContent).toBe('int')
  const changed = code.replace(' int two', ' int another\n int two')
  editor.setCode(changed, 'code')
  await view.render()
  const open = container.querySelector('.mw-inplace-editor')!
  open.textContent = 'float'
  open.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
  await view.whenWritesSettle()
  expect(editor.code).toBe(changed.replace('int two', 'float two'))
})

it.each([
  ['a host dispatch', (editor: MermaidWysiwygEditor) => { editor.dispatch({ type: 'er.addAttribute', id: 'CUSTOMER', text: 'int new' }) }],
  ['a host api edit above it', (editor: MermaidWysiwygEditor) => { editor.setCode(editor.code.replace(' int one', ' int new\n int one'), 'api') }],
])('keeps an open row cell with its typed text through %s', async (_, change) => {
  const code = 'erDiagram\nCUSTOMER {\n int one\n int two\n}'
  const rows = (source: string) => source.split('\n').flatMap(line => {
    const [type, name] = line.trim().split(' ')
    return name && line.startsWith(' ') ? [`<g data-ast="a:CUSTOMER.${name}"><text class="attribute-type">${type}</text><text class="attribute-name">${name}</text></g>`] : []
  }).join('')
  const { editor, container, view } = await mount(code, source =>
    `<svg data-mermaid-version="13.0.0"><g class="node" data-ast="n:CUSTOMER">${rows(source)}</g></svg>`)
  container.querySelector('[data-ast="a:CUSTOMER.two"] .attribute-name')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  container.querySelector('.mw-inplace-editor')!.textContent = 'nine'
  change(editor)
  await view.render()
  const open = container.querySelector('.mw-inplace-editor')
  expect(open?.textContent).toBe('nine')
  open!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
  await view.whenWritesSettle()
  expect(editor.code).toContain(' int nine\n')
  expect(editor.code).toContain(' int new')
  expect(editor.code).toContain(' int one')
})

it('does not count a legacy class annotation as the title or the title as a member', async () => {
  const code = 'classDiagram\nclass Duck {\n <<interface>>\n +swim()\n +String name\n}'
  const label = (kind: string, text: string) =>
    `<g class="${kind}-group"><g class="label"><foreignObject><span class="nodeLabel"><p>${text}</p></span></foreignObject></g></g>`
  const svg = `<svg><g class="node" id="classId-Duck-0">
    ${label('annotation', '«interface»')}${label('label', 'Duck')}
    ${label('members', '+String name')}${label('methods', '+swim()')}
  </g></svg>`
  const { editor, container, view } = await mount(code, source => svg.replace('+String name', source.split('\n')[4].trim()))
  const member = container.querySelector('.members-group p')!
  member.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  expect(member.getAttribute('contenteditable')).toBe('true')
  member.textContent = '+String nickname'
  member.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
  await view.whenWritesSettle()
  expect(editor.code).toBe(code.replace('+String name', '+String nickname'))
})

it.each([
  ['a different word', 'CLIENTS'],
  ['a longer word that starts with it', 'CUSTOMERS'],
])('does not open a label whose drawing shows %s', async (_, drawn) => {
  const code = 'erDiagram\nCUSTOMER ||--o{ ORDER : places'
  const { editor, container } = await mount(code, `<svg>
    <g class="node" id="entity-CUSTOMER-0"><g class="label"><text><tspan>${drawn}</tspan></text></g></g>
    <g class="node" id="entity-ORDER-1"><g class="label"><text>ORDER</text></g></g>
  </svg>`)
  const target = container.querySelector('tspan')!
  expect(target.closest('[data-mw-entity]')?.getAttribute('data-mw-entity')).toBe('entity:CUSTOMER')
  target.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  expect(container.querySelector('.mw-inplace-editor, [contenteditable=true]')).toBeNull()
  expect(container.querySelector('[role=status]')?.textContent).toContain('drawn')
  expect(editor.code).toBe(code)
})
