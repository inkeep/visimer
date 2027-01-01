import { expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '../src'

it('adds a journey task inside the selected section and undoes exactly', () => {
  const code = 'journey\n  section Work\n    Tea: 5: Me\n  section Home\n    Rest: 3: Me\n'
  const ed = new MermaidWysiwygEditor({ code })
  const section = ed.result.lineItems!.items.find(row => row.label === 'Work')!
  const added = ed.dispatch({ type: 'li.addItem', childOf: section.entityId })
  expect(added?.created).toEqual([ed.result.lineItems!.items.find(row => row.label === 'New task')!.entityId])
  expect(ed.code).toBe(code.replace('  section Home', '    New task: 3\n  section Home'))
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(code)
})

it('adds a treemap child after the selected parent subtree and keeps values', () => {
  const code = 'treemap-beta\n"Products"\n    "Phones": 50\n    "Laptops": 30\n"Other"\n    "Chairs": 20\n'
  const ed = new MermaidWysiwygEditor({ code })
  const parent = ed.result.lineItems!.items.find(row => row.label === 'Products')!
  const added = ed.dispatch({ type: 'li.addItem', childOf: parent.entityId })
  expect(added?.created).toEqual([ed.result.lineItems!.items.find(row => row.label === 'New item')!.entityId])
  expect(ed.code).toBe(code.replace('"Other"', '    "New item": 10\n"Other"'))
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(code)
})

it('adds distinct journey tasks after a task without changing the next section', () => {
  const code = 'journey\n  section Work\n    Tea: 5: Me\n  section Home\n    Rest: 3: Me\n'
  const ed = new MermaidWysiwygEditor({ code })
  const task = ed.result.lineItems!.items.find(row => row.label === 'Tea')!
  expect(ed.dispatch({ type: 'li.addItem', after: task.entityId })).not.toBeNull()
  expect(ed.dispatch({ type: 'li.addItem', after: task.entityId })).not.toBeNull()
  expect(ed.code).toContain('    Tea: 5: Me\n    New task 2: 3\n    New task: 3\n  section Home')
  expect(ed.dispatch({ type: 'li.addItem', after: 'item:missing' })).toBeNull()
})

it('refuses a child of a valued leaf but adds a sibling after its subtree', () => {
  const code = 'treemap-beta\n"Root"\n  "Section"\n    "Leaf": 7\n  "Other": 2\n'
  const ed = new MermaidWysiwygEditor({ code })
  const leaf = ed.result.lineItems!.items.find(row => row.label === 'Leaf')!
  expect(ed.dispatch({ type: 'li.addItem', childOf: leaf.entityId })).toBeNull()
  const section = ed.result.lineItems!.items.find(row => row.label === 'Section')!
  expect(ed.dispatch({ type: 'li.addItem', after: section.entityId })).not.toBeNull()
  expect(ed.code).toBe(code.replace('  "Other"', '  "New item": 10\n  "Other"'))
  expect(ed.dispatch({ type: 'li.addItem', childOf: 'item:missing' })).toBeNull()
})

it.each(['journey', 'treemap-beta'])('keeps CRLF on insertion for %s', type => {
  const journey = type === 'journey'
  const code = journey ? 'journey\r\n section Work\r\n  Tea: 5: Me\r\n' : 'treemap-beta\r\n"Root"\r\n  "Leaf": 10\r\n'
  const ed = new MermaidWysiwygEditor({ code })
  const id = ed.result.lineItems!.items.find(row => row.label === (journey ? 'Work' : 'Root'))!.entityId
  expect(ed.dispatch({ type: 'li.addItem', childOf: id })).not.toBeNull()
  expect(ed.code.replace(/\r\n/g, '')).not.toContain('\n')
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(code)
})

it('refuses malformed custom contextual entries', () => {
  const ed = new MermaidWysiwygEditor({ code: 'journey\n section Work\n  Tea: 5: Me\n' })
  expect(ed.dispatch({ type: 'li.addItem', after: 'item:2', text: 'Invalid: 10' })).toBeNull()
  for (const text of ['accTitle: 3', 'ACCDESCR: 2']) expect(ed.dispatch({ type: 'li.addItem', after: 'item:2', text })).toBeNull()
  const tree = new MermaidWysiwygEditor({ code: 'treemap-beta\n"Root"\n  "Leaf": 3\n' })
  expect(tree.dispatch({ type: 'li.addItem', childOf: 'item:1', text: '"Zero": 0' })).toBeNull()
})

it('refuses a hidden section following a directive', () => {
  const ed = new MermaidWysiwygEditor({ code: 'journey\n  section Work\n    Tea: 5: Me\n  %%{init: {}}%% section Home\n    Rest: 3: Me\n' })
  expect(ed.dispatch({ type: 'li.addItem', after: 'item:4' })).toBeNull()
})

it('refuses unclassified directive and metadata boundaries', () => {
  const sources = [
    'journey\n title Day %%{init: {\n "logLevel": 3\n }}%%\n section Work\n  Tea: 5: Me\n',
    'journey\n section Work\n  Tea: 5: Me\n accDescr\n { Notes } section Home\n  Rest: 3: Me\n',
    'treemap-beta\n"Root"\n  \n"Group"\n    "A": 1\n  "B": 2\n',
  ]
  for (const code of sources) {
    const ed = new MermaidWysiwygEditor({ code })
    for (const item of ed.result.lineItems!.items) expect(ed.preview({ type: 'li.addItem', after: item.entityId })).toBeNull()
  }
})

it('does not create a contextual Treemap name containing comment markers', () => {
  const ed = new MermaidWysiwygEditor({ code: 'treemap-beta\n"Root"\n  "A": 3\n' })
  expect(ed.preview({ type: 'li.addItem', after: 'item:2', text: '"Rate %% complete": 4' })).toBeNull()
})

it('does not add beside a Journey task whose signed score hides its label', () => {
  const ed = new MermaidWysiwygEditor({ code: 'journey\n section Work\n  New task: +5\n' })
  expect(ed.preview({ type: 'li.addItem', after: 'item:2' })).toBeNull()
  expect(ed.preview({ type: 'li.addItem', childOf: 'item:1' })).toBeNull()
})

it('refuses a heading, a duplicate label and unsupported treemap rows', () => {
  const journey = new MermaidWysiwygEditor({ code: 'journey\n title Day: 3\n section Work\n  Tea: 5: Me\n' })
  expect(journey.dispatch({ type: 'li.addItem', after: 'item:1' })).toBeNull()
  const treemap = new MermaidWysiwygEditor({ code: 'treemap-beta\n"Root"\n  "Leaf": 3:::red\n' })
  expect(treemap.dispatch({ type: 'li.addItem', childOf: 'item:1' })).toBeNull()
  const duplicate = new MermaidWysiwygEditor({ code: 'treemap-beta\n"Root"\n  "Leaf": 3\n  "Leaf": 5\n' })
  expect(duplicate.dispatch({ type: 'li.addItem', childOf: 'item:1' })).toBeNull()
})

it.each(['treemap', 'treemap-beta'])('adds within %s without changing adjacent comments', header => {
  const code = `${header}\ntitle Budget\n"Root"\n  "A": 3\n  %% keep this comment\n  "B": 4\n`
  const ed = new MermaidWysiwygEditor({ code })
  const root = ed.result.lineItems!.items.find(row => row.label === 'Root')!
  expect(ed.dispatch({ type: 'li.addItem', childOf: root.entityId })).not.toBeNull()
  expect(ed.code).toBe(code.replace('  "B": 4', '  "B": 4\n  "New item": 10'))
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(code)
})

it('refuses Treemap inline comments and trailing spaces with ambiguous indentation', () => {
  for (const row of ['"Root" %% note', '"Root" ']) {
    const ed = new MermaidWysiwygEditor({ code: `treemap-beta\n${row}\n  "Leaf": 3\n` })
    expect(ed.dispatch({ type: 'li.addItem', childOf: 'item:1' })).toBeNull()
  }
})

it('refuses indentation below a valued Treemap row rather than treating it as a parent', () => {
  const ed = new MermaidWysiwygEditor({ code: 'treemap-beta\n"Root"\n  "A": 1\n    "B": 2\n' })
  expect(ed.dispatch({ type: 'li.addItem', after: 'item:2' })).toBeNull()
})

it.each([
  ['journey\n section Work\n  Tea: 5: Me', 'Custom: 4: Sam'],
  ['treemap-beta\n"Root"\n  "Leaf": 3', '"Custom": 4'],
])('retains the explicitly supplied legacy append for %s', (code, text) => {
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.dispatch({ type: 'li.addItem', text })).not.toBeNull()
  expect(ed.code).toContain(text)
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(code)
})

it('retains the unanchored Treemap default as a legacy append', () => {
  const code = 'treemap-beta\n"Root"\n  "Leaf": 3'
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(ed.code).toBe(code + '\n  "New item": 10')
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(code)
})

it.each([
  'journey\n section Work\n  Tea: 5: Me\n',
  'treemap-beta\n"Root"\n  "A": 3\n',
])('refuses explicit empty anchors while keeping bare append for %s', code => {
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.preview({ type: 'li.addItem', after: '' })).toBeNull()
  expect(ed.preview({ type: 'li.addItem', childOf: '' })).toBeNull()
  expect(ed.preview({ type: 'li.addItem' })).not.toBeNull()
})

it('keeps the existing empty-anchor append for unrelated line-item types', () => {
  const ed = new MermaidWysiwygEditor({ code: 'kanban\n  todo[To do]\n    a[Write]\n' })
  expect(ed.preview({ type: 'li.addItem', after: '' })).toBe(ed.preview({ type: 'li.addItem' }))
  expect(ed.preview({ type: 'li.addItem', childOf: '' })).toBe(ed.preview({ type: 'li.addItem' }))
  expect(ed.preview({ type: 'li.addItem' })).not.toBeNull()
})

it('refuses anchored text containing embedded directive openers', () => {
  const journey = new MermaidWysiwygEditor({ code: 'journey\n section Work\n  Tea: 5: Me\n' })
  expect(journey.preview({ type: 'li.addItem', after: 'item:2', text: 'A %%{init: {}}%% B: 3' })).toBeNull()
  expect(journey.preview({ type: 'li.addItem', after: 'item:2', text: 'Coffee: 3' })).not.toBeNull()
  const tree = new MermaidWysiwygEditor({ code: 'treemap-beta\n"Root"\n  "A": 3\n' })
  expect(tree.preview({ type: 'li.addItem', after: 'item:2', text: '"A %%{init: {}}%% B": 4' })).toBeNull()
  expect(tree.preview({ type: 'li.addItem', after: 'item:2', text: '"B": 4' })).not.toBeNull()
})

it('adds a child at the shallowest existing child indentation', () => {
  const code = 'treemap-beta\n"Root"\n      "A": 10\n  "B"\n    "C": 20\n'
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.dispatch({ type: 'li.addItem', childOf: 'item:1' })).not.toBeNull()
  expect(ed.code).toBe(code + '  "New item": 10\n')
})

it('adds after a task in a sectionless Journey', () => {
  const code = 'journey\n  Tea: 5: Me\n  Rest: 3: Me\n'
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.dispatch({ type: 'li.addItem', after: 'item:1' })).not.toBeNull()
  expect(ed.code).toBe(code.replace('  Rest', '  New task: 3\n  Rest'))
})

it('refuses insertion when metadata or directives can hide later rows', () => {
  const journey = new MermaidWysiwygEditor({ code: 'journey\n section Work\n  Tea: 5: Me\n accDescr { Notes } section Home\n  Rest: 3: Me\n' })
  expect(journey.dispatch({ type: 'li.addItem', childOf: 'item:1' })).toBeNull()
  const tree = new MermaidWysiwygEditor({ code: 'treemap-beta\n"Root"\n  "A": 1\n%%{init: {}}%%"Other"\n  "B": 2\n' })
  expect(tree.dispatch({ type: 'li.addItem', childOf: 'item:1' })).toBeNull()
})

it.each(['A: 3:\rsection Injected', 'accDescr { summary }: 3', 'Journey: 3'])('refuses unsafe Journey custom row %s', text => {
  const ed = new MermaidWysiwygEditor({ code: 'journey\n section Work\n  Tea: 5: Me\n' })
  expect(ed.dispatch({ type: 'li.addItem', after: 'item:2', text })).toBeNull()
})

it('refuses a malformed long Journey task without backtracking', () => {
  const ed = new MermaidWysiwygEditor({ code: `journey\n section Work\n  Tea: 5:${' '.repeat(100000)}:\n` })
  expect(ed.dispatch({ type: 'li.addItem', childOf: 'item:1' })).toBeNull()
})

it('adds to a Journey section containing a fractional score', () => {
  const code = 'journey\n section Work\n  Review: 2.5: Sam\n'
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.dispatch({ type: 'li.addItem', childOf: 'item:1' })).not.toBeNull()
  expect(ed.code).toBe(code + '  New task: 3\n')
})

it.each(['journey', 'treemap-beta'])('keeps CRLF when the last row has no newline for %s', type => {
  const code = type === 'journey' ? 'journey\r\n section Work\r\n  Tea: 5: Me' : 'treemap-beta\r\n"Root"\r\n  "Leaf": 5'
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.dispatch({ type: 'li.addItem', childOf: 'item:1' })).not.toBeNull()
  expect(ed.code.replace(/\r\n/g, '')).not.toContain('\n')
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(code)
})
