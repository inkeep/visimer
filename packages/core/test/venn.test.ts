import { expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '../src'

const code = 'venn-beta\n  set A["Alpha"]:20\n    text a1["One"]\n  set B["Beta"]:12\n  union A,B["Shared"]:3\n'
const editor = (source = code) => new MermaidWysiwygEditor({ code: source })
function id(ed: MermaidWysiwygEditor, label: string) {
  const item = ed.result.lineItems?.items.find(row => row.label === label)
  if (!item) throw Error(`Missing ${label}`)
  return item.entityId
}

it.each(['venn-beta', 'venn'])('recognizes %s', header => {
  expect(editor(code.replace('venn-beta', header)).result.typeInfo?.id).toBe('venn')
})

it('renames only a display label and leaves identifiers and references intact', () => {
  const ed = editor()
  const result = ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'Alpha'), label: 'First' })
  expect(result?.edits).toEqual([{ start: code.indexOf('Alpha'), end: code.indexOf('Alpha') + 5, text: 'First' }])
  expect(ed.code).toBe(code.replace('Alpha', 'First'))
  ed.undo()
  expect(ed.code).toBe(code)
})

it('adds a set after the selected set subtree', () => {
  const ed = editor()
  expect(ed.dispatch({ type: 'li.addItem', after: id(ed, 'Alpha') })).not.toBeNull()
  expect(ed.code).toContain('    text a1["One"]\n  set Set1["New set"]\n  set B')
  ed.undo()
  expect(ed.code).toBe(code)
})

it('refuses an intersection when the only pair already exists', () => {
  const ed = editor()
  expect(ed.dispatch({ type: 'li.addItem', childOf: id(ed, 'Alpha') })).toBeNull()
  expect(ed.code).toBe(code)
})

it('adds an intersection of exactly two unambiguous sets', () => {
  const source = 'venn-beta\n  set A["Alpha"]\n  set B["Beta"]\n'
  const ed = editor(source)
  expect(ed.dispatch({ type: 'li.addItem', childOf: id(ed, 'Alpha') })).not.toBeNull()
  expect(ed.code).toBe(source + '  union A,B["New overlap"]\n')
  ed.undo()
  expect(ed.code).toBe(source)
})

it('adds a label to a bare set without changing referenced IDs', () => {
  const source = 'venn-beta\n  set A\n  set B\n  union A,B["Shared"]\n'
  const ed = editor(source)
  expect(ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'A'), label: 'First' })).not.toBeNull()
  expect(ed.code).toBe(source.replace('set A\n', 'set A["First"]\n'))
})

it('refuses ambiguous additional sets and unsafe source', () => {
  const source = 'venn-beta\n  set A\n  set B\n  set C\n'
  const ed = editor(source)
  expect(ed.dispatch({ type: 'li.addItem', childOf: id(ed, 'A') })).toBeNull()
  expect(ed.dispatch({ type: 'li.deleteItem', itemId: id(ed, 'A') })).toBeNull()
  expect(ed.code).toBe(source)
})

it('keeps generated labels distinct and refuses a duplicate rename', () => {
  const source = 'venn-beta\n  set A["New set"]\n  set B["Beta"]\n'
  const ed = editor(source)
  expect(ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'Beta'), label: 'New set' })).toBeNull()
  expect(ed.dispatch({ type: 'li.addItem', after: id(ed, 'Beta') })).not.toBeNull()
  expect(ed.code).toContain('set Set1["New set 2"]')
})

it('preserves CRLF and refuses unrepresented statements', () => {
  const source = 'venn-beta\r\n  set A\r\n  set B\r\n'
  const ed = editor(source)
  expect(ed.dispatch({ type: 'li.addItem', childOf: id(ed, 'A') })).not.toBeNull()
  expect(ed.code).toBe(source + '  union A,B["New overlap"]\r\n')
  ed.undo()
  expect(ed.code).toBe(source)
  const hidden = editor('venn-beta\n  set A\n  accTitle: Hidden\n  set B\n')
  expect(hidden.dispatch({ type: 'li.addItem', childOf: id(hidden, 'A') })).toBeNull()
})

it('refuses to project multiline labels and bare title statements', () => {
  for (const source of ['venn-beta\n  set A["Example\nset B\nEnd"]\n', 'venn-beta\n  title\n  set A\n  set B\n']) {
    const ed = editor(source)
    expect(ed.result.lineItems).toBeNull()
    expect(ed.dispatch({ type: 'li.addItem', after: 'item:2' })).toBeNull()
    expect(ed.code).toBe(source)
  }
})

it('supports spaced sizes and allocates distinct set IDs', () => {
  const source = 'venn-beta\n  set Set1["Alpha"]: 20\n  set B["Beta"]\n'
  const ed = editor(source)
  expect(ed.dispatch({ type: 'li.addItem', after: id(ed, 'Alpha') })).not.toBeNull()
  expect(ed.code).toContain('set Set2["New set"]')
  expect(ed.code).toContain('set Set1["Alpha"]: 20')
})

it('does not invent a label for an unlabeled overlap', () => {
  const ed = editor('venn-beta\n  set A\n  set B\n  union A,B\n')
  expect(ed.result.lineItems?.items.at(-1)?.label).toBeNull()
})
