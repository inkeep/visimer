import { expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '../src'

const source = 'treeView-beta\n  project/\n    src/ :::highlight icon(logos:react) ## source\n      index.ts\n    README.md\n'

function editor(code = source) {
  return new MermaidWysiwygEditor({ code })
}

function id(ed: MermaidWysiwygEditor, label: string) {
  const item = ed.result.lineItems?.items.find(row => row.label === label)
  if (!item) throw Error(`Missing ${label}`)
  return item.entityId
}

it.each(['treeView', 'treeView-beta'])('recognizes %s without changing its spelling', header => {
  const ed = editor(source.replace('treeView-beta', header))
  expect(ed.result.typeInfo?.id).toBe('treeview')
})
it('does not recognize a different header spelling', () => {
  expect(editor('treeView-beta-extra\n  file').result.typeInfo).toBeNull()
})

it('renames only the selected filename and preserves annotations and history', () => {
  const ed = editor()
  const change = ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'src'), label: 'lib' })
  expect(change?.edits).toEqual([{ start: source.indexOf('src/'), end: source.indexOf('src/') + 3, text: 'lib' }])
  expect(ed.code).toBe(source.replace('src/', 'lib/'))
  ed.undo()
  expect(ed.code).toBe(source)
  ed.redo()
  expect(ed.code).toBe(source.replace('src/', 'lib/'))
})

it.each([
  ['childOf', 'src', '      index.ts\n      New-item\n    README.md'],
  ['after', 'src', '      index.ts\n    New-item\n    README.md'],
] as const)('inserts %s at the end of the selected subtree', (place, name, expected) => {
  const ed = editor()
  const itemId = id(ed, name)
  expect(ed.dispatch(place === 'childOf' ? { type: 'li.addItem', childOf: itemId } : { type: 'li.addItem', after: itemId })).not.toBeNull()
  expect(ed.code).toContain(expected)
  ed.undo()
  expect(ed.code).toBe(source)
})

it('refuses unsafe additions and deletion in box-drawing syntax', () => {
  const code = 'treeView-beta\n├── src/\n│   └── index.ts\n└── README.md\n'
  const ed = editor(code)
  const itemId = id(ed, 'src')
  expect(ed.dispatch({ type: 'li.addItem', childOf: itemId })).toBeNull()
  expect(ed.dispatch({ type: 'li.deleteItem', itemId })).toBeNull()
  expect(ed.code).toBe(code)
})

it('renames a box-drawing label without altering its branches or annotations', () => {
  const code = 'treeView-beta\n├── src/ :::highlight ## code\n│   └── index.ts\n└── README.md\n'
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'src'), label: 'lib' })).not.toBeNull()
  expect(ed.code).toBe(code.replace('src/', 'lib/'))
  ed.undo()
  expect(ed.code).toBe(code)
})

it('generates a distinct child name and refuses a child under a file', () => {
  const ed = editor('treeView-beta\n  root/\n    New-item\n    index.ts\n')
  expect(ed.dispatch({ type: 'li.addItem', childOf: id(ed, 'index.ts') })).toBeNull()
  expect(ed.dispatch({ type: 'li.addItem', childOf: id(ed, 'root') })).not.toBeNull()
  expect(ed.code).toContain('    New-item-2')
})

it('adds a child to a quoted node already containing children without a slash', () => {
  const code = 'treeView-beta\n  "my project"\n    "existing file"\n'
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.addItem', childOf: id(ed, 'my project') })).not.toBeNull()
  expect(ed.code).toBe(code + '    New-item\n')
})

it('leaves quoted labels quoted and refuses syntax-bearing names', () => {
  const code = 'treeView-beta\n  "my file" ## description\n'
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'my file'), label: 'other file' })).not.toBeNull()
  expect(ed.code).toBe('treeView-beta\n  "other file" ## description\n')
  expect(ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'other file'), label: 'bad ## annotation' })).toBeNull()
  expect(ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'other file'), label: '<script>' })).toBeNull()
})

it('places a directory slash inside newly added quotes', () => {
  const code = 'treeView-beta\n  src/\n    index.ts\n'
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'src'), label: 'my folder' })).not.toBeNull()
  expect(ed.code).toBe('treeView-beta\n  "my folder/"\n    index.ts\n')
  ed.undo()
  expect(ed.code).toBe(code)
})

it('quotes a file without turning it into a directory', () => {
  const ed = editor('treeView-beta\n  index.ts\n')
  expect(ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'index.ts'), label: 'index file.ts' })).not.toBeNull()
  expect(ed.code).toBe('treeView-beta\n  "index file.ts"\n')
})

it('refuses to add quotes before a trailing space and refuses a slash outside quotes', () => {
  const ed = editor('treeView-beta\n  src/ \n  next\n')
  expect(ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'src'), label: 'my folder' })).toBeNull()
  const malformed = editor('treeView-beta\n  "src"/\n')
  expect(malformed.result.lineItems?.items[0].label).toBeNull()
})

it('chooses the shallowest existing child level and preserves a following comment', () => {
  const code = 'treeView-beta\n  root/\n      nested/\n        leaf\n    peer\n  %% following\n  other\n'
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.addItem', childOf: id(ed, 'root') })).not.toBeNull()
  expect(ed.code).toBe(code.replace('    peer\n', '    peer\n    New-item\n'))
})

it.each(['\r\n', '\n'])('preserves %j line endings when inserting and undoing', eol => {
  const code = ['treeView-beta', '  root/', '    file', '  other', ''].join(eol)
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.addItem', childOf: id(ed, 'root') })).not.toBeNull()
  expect(ed.code).toBe(code.replace(`    file${eol}`, `    file${eol}    New-item${eol}`))
  ed.undo()
  expect(ed.code).toBe(code)
})

it('maps source positions and canvas selection to the same row', () => {
  const ed = editor()
  const itemId = id(ed, 'src')
  expect(ed.entityAt(source.indexOf('src/') + 1)).toBe(itemId)
  ed.setSelection([itemId], 'canvas')
  const [span] = ed.selectionSpans()
  expect(source.slice(span.start, span.end)).toBe('src/ :::highlight icon(logos:react) ## source')
})

it('edits bare and single-quoted names with metadata and box characters in comments', () => {
  const code = "treeView-beta\n  title Project files\n  My Documents/\n    'my file'\n  %% └── note\n"
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'my file'), label: 'notes' })).not.toBeNull()
  expect(ed.code).toBe(code.replace("'my file'", "'notes'"))
  expect(ed.dispatch({ type: 'li.addItem', childOf: id(ed, 'My Documents') })).not.toBeNull()
  expect(ed.code).toContain("    'notes'\n    New-item\n  %% └── note")
})

it.each(['  :::highlight', '  "one" ', '  icon(fa:book)'])('refuses addition across ambiguous line %s', line => {
  const code = `treeView-beta\n  root/\n    a\n${line}\n  other\n`
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.addItem', childOf: id(ed, 'root') })).toBeNull()
  expect(ed.code).toBe(code)
})

it('quotes reserved names instead of introducing a header or title', () => {
  const ed = editor('treeView-beta\n  root/\n')
  expect(ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'root'), label: 'title' })).not.toBeNull()
  expect(ed.code).toBe('treeView-beta\n  "title/"\n')
})

it('reads long box and description lines without a backtracking stall', () => {
  const ed = editor(`treeView-beta\n├${'─'.repeat(100000)} !\n  a ## ${' '.repeat(100000)}\rb\n`)
  expect(ed.result.typeInfo?.id).toBe('treeview')
})
