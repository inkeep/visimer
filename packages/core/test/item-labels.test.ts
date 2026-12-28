import { expect, it } from 'vitest'
import { MermaidWysiwygEditor, parseSankeyRow } from '../src'
import { itemLabels, referencedLabels } from './item-label-cases'

it.each([
  'A'.repeat(101),
  "Bob's 42 products, 5% off! ".repeat(5).trim(),
  '🚀 日本語のラベル'.repeat(15),
])('keeps the full multi-leaf treemap label after reopening: %s', label => {
  const code = 'treemap-beta\n"Root"\n  "Phones": 50\n  "Other": 50'
  const ed = new MermaidWysiwygEditor({ code })
  const op = { type: 'li.setLabel', itemId: 'item:2', label } as const
  const encoded = label.replaceAll('%', '#37;')
  const expected = code.replace('Phones', encoded)
  expect(ed.preview(op)).toBe(expected)
  expect(ed.dispatch(op)).not.toBeNull()
  expect(ed.code).toBe(expected)
  const reopened = new MermaidWysiwygEditor({ code: ed.code })
  expect(reopened.result.lineItems?.items[1].label).toBe(label)
  reopened.dispatch({ ...op, label: label + '!' })
  expect(reopened.code).toBe(code.replace('Phones', encoded + '!'))
  reopened.undo()
  expect(reopened.code).toBe(expected)
  ed.undo()
  expect(ed.code).toBe(code)
})

it.each(referencedLabels)('renames %s and all references as one edit', (_, code, line, original, expected) => {
  const ed = new MermaidWysiwygEditor({ code })
  const itemId = 'item:' + line
  const read = () => ed.result.lineItems!.items.find(item => item.entityId === itemId)
  expect(read()?.label).toBe(original)
  const op = { type: 'li.setLabel', itemId, label: 'New label' } as const
  expect(ed.preview(op)).toBe(expected)
  ed.dispatch(op)
  expect(ed.code).toBe(expected)
  expect(read()?.label).toBe('New label')
  ed.undo()
  expect(ed.code).toBe(code)
})

it.each([
  ['quadrantChart\nA: [0.4, 0.6]', 1, '"title": [0.4, 0.6]'],
  [referencedLabels[0][1], 1, 'requirement "title" {'],
  [referencedLabels[2][1], 2, 'branch "title"'],
] as const)('keeps reserved names out of the grammar in %s', (code, line, expected) => {
  const ed = new MermaidWysiwygEditor({ code })
  ed.dispatch({ type: 'li.setLabel', itemId: 'item:' + line, label: 'title' })
  expect(ed.code.split('\n')[line].trim()).toBe(expected)
})

it('can still delete a renamed requirement with a quoted reference', () => {
  const ed = new MermaidWysiwygEditor({ code: referencedLabels[0][1] })
  ed.dispatch({ type: 'li.setLabel', itemId: 'item:1', label: 'New label' })
  ed.deleteEntities(['item:1'])
  expect(ed.code).toBe('requirementDiagram\n element design {\n  type: file\n }')
})

it('reads CSV quoting on both sides and prints embedded quotes without merging nodes', () => {
  const code = 'sankey-beta\n"Food, drink","Cold ""tea""",3\n"Cold ""tea""",Waste,3'
  const ed = new MermaidWysiwygEditor({ code })
  expect(parseSankeyRow(code.split('\n')[1])).toEqual({ source: 'Food, drink', target: 'Cold "tea"' })
  const op = { type: 'li.setLabel', itemId: 'item:2', label: 'Water, "iced"' } as const
  expect(ed.dispatch({ ...op, label: 'Waste' })).toBeNull()
  ed.dispatch(op)
  expect(ed.code).toBe(code.replaceAll('Cold ""tea""', 'Water, ""iced""'))
  expect(ed.result.lineItems?.items[1].label).toBe('Water, "iced"')
})

it('renames a git commit reference without changing the tag or other identifiers', () => {
  const code = 'gitGraph\n commit id: "first"\n branch dev\n commit id: "abc" tag: "abc"\n checkout main\n cherry-pick id: "abc"'
  const ed = new MermaidWysiwygEditor({ code })
  ed.dispatch({ type: 'li.setLabel', itemId: 'item:3', label: 'new id' })
  expect(ed.code).toBe(code.replaceAll('id: "abc"', 'id: "new id"'))
})

it.each([
  [referencedLabels[0][1], 1, 'design'],
  [referencedLabels[2][1], 2, 'main'],
  [referencedLabels[3][1], 2, 'Output'],
] as const)('refuses ambiguous or implicit identities in %s', (code, line, label) => {
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.dispatch({ type: 'li.setLabel', itemId: 'item:' + line, label })).toBeNull()
  expect(ed.code).toBe(code)
})

it.each(itemLabels)('edits only the displayed %s label', (_, code, line, original, expected) => {
  const ed = new MermaidWysiwygEditor({ code })
  const itemId = 'item:' + line
  const read = () => ed.result.lineItems!.items.find(item => item.entityId === itemId)
  expect(read()?.label).toBe(original)
  const op = { type: 'li.setLabel', itemId, label: 'New label' } as const
  const lines = code.split('\n')
  lines[line] = expected
  expect(ed.preview(op)).toBe(lines.join('\n'))
  expect(ed.dispatch(op)).not.toBeNull()
  expect(ed.code).toBe(lines.join('\n'))
  expect(read()?.label).toBe('New label')
  expect(ed.dispatch(op)?.edits).toEqual([])
  ed.undo()
  expect(ed.code).toBe(code)
})

it.each([
  ['block-beta\n  A', 'A["One<br/>Two"]'],
  ['timeline\n  2002 : Old <br>text', '2002 : One<br>Two'],
  ['mindmap\n  Old<br/>text', 'One<br/>Two'],
  ['kanban\n  t1[Old<br>text]', 't1[One<br>Two]'],
  ['architecture-beta\n  service a(server)[Old<br />text]', 'service a(server)[One<br />Two]'],
  ['C4Context\n  Person(a, "Old<br/>text")', 'Person(a, "One<br/>Two")'],
])('writes a line break in %s without splitting the line', (code, line) => {
  const ed = new MermaidWysiwygEditor({ code })
  ed.dispatch({ type: 'li.setLabel', itemId: 'item:1', label: 'One\nTwo' })
  expect(ed.code).toBe(code.split('\n')[0] + '\n  ' + line)
  expect(ed.result.lineItems!.items[0].label).toBe('One\nTwo')
})

it.each(['', '  ', 'One\rTwo'])('rejects invalid captions %j and never deletes the item', label => {
  const code = 'block-beta\n  A'
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.dispatch({ type: 'li.setLabel', itemId: 'item:1', label })).toBeNull()
  expect(ed.code).toBe(code)
})

it('never exposes decoded whitespace as a nonempty match for the legacy arrow', () => {
  const code = 'block-beta\n  arrow<["&nbsp;&nbsp;&nbsp;"]>(down)\n  A'
  const ed = new MermaidWysiwygEditor({ code })
  const item = ed.result.lineItems!.items[0]
  expect(item.label).toBe('')
  expect(item.matchText).toBeFalsy()
  ed.dispatch({ type: 'li.setLabel', itemId: item.entityId, label: 'Arrow text' })
  expect(ed.code).toBe(code.replace('&nbsp;&nbsp;&nbsp;', 'Arrow text'))
})

it('preserves a node id when a punctuation edit would otherwise change the shape', () => {
  const ed = new MermaidWysiwygEditor({ code: 'block-beta\n  A\n  B\n  A --> B' })
  const itemId = 'item:1'
  ed.dispatch({ type: 'li.setLabel', itemId, label: 'A "quoted" ] {field}' })
  expect(ed.result.lineItems?.items[0].label).toBe('A "quoted" ] {field}')
  expect(ed.deleteEntities([itemId])).not.toBeNull()
  expect(ed.code).toBe('block-beta\n  B')
})

it('does not turn quoted architecture syntax into typed outer quotation marks', () => {
  const code = 'architecture-beta\n service db(database)["Read store"]'
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.result.lineItems?.items[0].label).toBe('Read store')
  expect(ed.dispatch({ type: 'li.setLabel', itemId: 'item:1', label: '"input"' })).toBeNull()
  expect(ed.code).toBe(code)
})

it('keeps existing encoded punctuation unchanged when extending a label', () => {
  const code = 'packet-beta\n0-31: "Say #34;Hi#34;"'
  const ed = new MermaidWysiwygEditor({ code })
  const result = ed.dispatch({ type: 'li.setLabel', itemId: 'item:1', label: 'Say "Hi" now' })
  expect(result?.edits).toEqual([{ start: code.length - 1, end: code.length - 1, text: ' now' }])
})

it('keeps actor and score fields intact across the two journey label APIs', () => {
  const code = 'journey\n section Work\n  First: 5: Me'
  const ed = new MermaidWysiwygEditor({ code })
  ed.dispatch({ type: 'li.setLabel', itemId: 'item:2', label: 'One: two' })
  expect(ed.code).toContain('One#58; two: 5: Me')
  ed.dispatch({ type: 'li.setJourneyLabel', itemId: 'item:2', label: 'Tea' })
  expect(ed.code).toBe(code.replace('First', 'Tea'))
})

it('does not expose an unrelated quoted field as a label', () => {
  const ed = new MermaidWysiwygEditor({ code: 'xychart-beta\n  y-axis "USD" 0 --> 10\n  bar [5]' })
  expect(ed.result.lineItems!.items[1].label).toBeNull()
  expect(ed.dispatch({ type: 'li.setLabel', itemId: 'item:2', label: 'New' })).toBeNull()
})

it.each([
  ['kanban\n  Todo\n    [Work]', 2, '**new**', '#42;#42;new#42;#42;'],
  ['gitGraph\n commit id: "Foo"', 1, 'x=y', 'x#61;y'],
  ['mindmap\n root((Root))\n   Child', 2, '*text*', '#42;text#42;'],
  [referencedLabels[0][1], 1, 'direction LR', 'direction#32;LR'],
] as const)('protects literal control characters in %s', (code, line, label, expected) => {
  const ed = new MermaidWysiwygEditor({ code })
  const itemId = 'item:' + line
  ed.dispatch({ type: 'li.setLabel', itemId, label })
  expect(ed.code).toContain(expected)
  expect(ed.result.lineItems?.items.find(i => i.entityId === itemId)?.label).toBe(label)
})

it.each([
  ['treemap-beta\n"Done (35%)": 60', 1, 'Done (35%)x', '"Done (35%)x": 60'],
  ['treemap-beta\n"Done (35%)": 60', 1, 'Done (35%%)', '"Done (35%#37;)": 60'],
  ['xychart-beta\n title "Growth = 60%"', 1, 'Growth = 60%!', 'title "Growth = 60%!"'],
  ['gitGraph\n commit id: "a=b"', 1, 'a=bc', 'commit id: "a=bc"'],
  ['C4Context\n Rel(a, b, "username = ?")', 1, 'user = ?', 'Rel(a, b, "user = ?")'],
  ['C4Context\n Person(a, "R&D")', 1, 'R&D team', 'Person(a, "R&D team")'],
  ['kanban\n  Todo\n    a["Fix [bug] = 5%"]', 2, 'Fix [bug] = 5% now', 'a["Fix [bug] = 5% now"]'],
  ['kanban\n  Todo\n    a[See x]', 2, 'See [x](y)', 'a["See [x#93;(y)"]'],
  ['timeline\n section Section one\n  2024 : event', 1, 'Section one!', 'section Section one!'],
  ['journey\n section Work\n  Titles: 5: Me', 2, 'Titles now', 'Titles now: 5: Me'],
  ['journey\n section Work\n  Titles: 5: Me', 2, 'Title now', '#84;itle now: 5: Me'],
] as const)('leaves the rest of the label as it was written in %s', (code, line, label, expected) => {
  const ed = new MermaidWysiwygEditor({ code })
  ed.dispatch({ type: 'li.setLabel', itemId: 'item:' + line, label })
  expect(ed.code.split('\n')[line].trim()).toBe(expected)
  expect(ed.result.lineItems?.items.find(i => i.entityId === 'item:' + line)?.label).toBe(label)
})

it.each([
  ['sankey-beta\nOne,Two,5', '日本語'],
  ['architecture-beta\n service db(database)[Read]', '**Bold**'],
  ['C4Context\n Person(a, "Old")', 'direction LR'],
])('refuses nonportable syntax for %s', (code, label) => {
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.dispatch({ type: 'li.setLabel', itemId: 'item:1', label })).toBeNull()
  expect(ed.code).toBe(code)
})

it('writes a backtick label into a quoted sankey name without quotes, so it stays literal', () => {
  const code = 'sankey-beta\n"Savings and pension",Rent,1\nRent,Other,1'
  const ed = new MermaidWysiwygEditor({ code })
  ed.dispatch({ type: 'li.setLabel', itemId: 'item:1', label: '`hi`' })
  expect(ed.code).toBe('sankey-beta\n`hi`,Rent,1\nRent,Other,1')
})
