import { expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '../src'

const source = 'ishikawa-beta\n  Blurry Photo\n  Process\n    Out of focus\n    Shutter speed\n  Equipment\n    Lens\n      Dirty lens\n'
const editor = (code = source) => new MermaidWysiwygEditor({ code })
function id(ed: MermaidWysiwygEditor, label: string) {
  const item = ed.result.lineItems?.items.find(row => row.label === label)
  if (!item) throw Error(`Missing ${label}`)
  return item.entityId
}

it.each(['ishikawa', 'ishikawa-beta'])('recognizes %s', header => {
  expect(editor(source.replace('ishikawa-beta', header)).result.typeInfo?.id).toBe('ishikawa')
})

it('renames one cause without changing its descendants and undoes exactly', () => {
  const ed = editor()
  const change = ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'Lens'), label: 'Camera lens' })
  expect(change?.edits).toEqual([{ start: source.indexOf('Lens'), end: source.indexOf('Lens') + 1, text: 'Camera l' }])
  expect(ed.code).toBe(source.replace('Lens', 'Camera lens'))
  ed.undo()
  expect(ed.code).toBe(source)
})

it.each([
  ['childOf', 'Equipment', '      Dirty lens\n    New cause\n'],
  ['after', 'Process', '    Shutter speed\n  New cause\n  Equipment'],
] as const)('adds %s at the subtree boundary', (place, label, expected) => {
  const ed = editor()
  const item = id(ed, label)
  expect(ed.dispatch(place === 'childOf' ? { type: 'li.addItem', childOf: item } : { type: 'li.addItem', after: item })).not.toBeNull()
  expect(ed.code).toContain(expected)
  ed.undo()
  expect(ed.code).toBe(source)
})

it('refuses deletion and unsafe names', () => {
  const ed = editor()
  expect(ed.dispatch({ type: 'li.deleteItem', itemId: id(ed, 'Process') })).toBeNull()
  expect(ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'Process'), label: '%% comment' })).toBeNull()
  expect(ed.code).toBe(source)
})

it('adds a cause after all causes of the problem, not beneath the problem row', () => {
  const ed = editor()
  expect(ed.dispatch({ type: 'li.addItem', childOf: id(ed, 'Blurry Photo') })).not.toBeNull()
  expect(ed.code).toBe(source + '  New cause\n')
  ed.undo()
  expect(ed.code).toBe(source)
  expect(ed.dispatch({ type: 'li.addItem', after: id(ed, 'Blurry Photo') })).toBeNull()
})

it('uses the first cause indentation when the problem has different indentation', () => {
  const code = 'ishikawa\n    Problem\n  Cause\n    Detail\n'
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.addItem', childOf: id(ed, 'Problem') })).not.toBeNull()
  expect(ed.code).toBe(code + '  New cause\n')
})

it('uses the effective cause level when a later cause is less indented than the first', () => {
  const code = 'ishikawa\n  Problem\n    First\n  Second\n    Third\n'
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.addItem', childOf: id(ed, 'Second') })).not.toBeNull()
  expect(ed.code).toBe(code.replace('  Second\n', '  Second\n      New cause\n'))
})

it('refuses names that the lexer treats as another header', () => {
  const ed = editor()
  expect(ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'Process'), label: 'Ishikawa cause' })).toBeNull()
})

it('does not rewrite an unrecognized cause label', () => {
  const code = 'ishikawa\n  Problem\n  Cause <detail>\n'
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'Cause <detail>'), label: 'Cause' })).toBeNull()
  expect(ed.code).toBe(code)
})

it('edits a cause and adds a sibling with punctuation in untouched problem and causes', () => {
  const code = 'ishikawa-beta\n  Why are photos blurry?\n  Low light (night)\n    Slow shutter!\n  Other\n'
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'Low light (night)'), label: 'Dark room (night)' })).not.toBeNull()
  const renamed = code.replace('Low light (night)', 'Dark room (night)')
  expect(ed.code).toBe(renamed)
  expect(ed.dispatch({ type: 'li.addItem', after: id(ed, 'Dark room (night)') })).not.toBeNull()
  expect(ed.code).toBe(renamed.replace('    Slow shutter!\n', '    Slow shutter!\n  New cause\n'))
  ed.undo()
  ed.undo()
  expect(ed.code).toBe(code)
})

it.each(['\n', '\r\n'])('preserves %j line endings and source selection', eol => {
  const code = ['ishikawa', '  Problem', '  Cause', '    Detail', '  %% note', '  Other', ''].join(eol)
  const ed = editor(code)
  const cause = id(ed, 'Cause')
  expect(ed.entityAt(code.indexOf('Cause'))).toBe(cause)
  ed.setSelection([cause], 'canvas')
  expect(code.slice(ed.selectionSpans()[0].start, ed.selectionSpans()[0].end).trim()).toBe('Cause')
  expect(ed.dispatch({ type: 'li.addItem', childOf: cause })).not.toBeNull()
  expect(ed.code).toBe(code.replace(`    Detail${eol}`, `    Detail${eol}    New cause${eol}`))
  ed.undo()
  expect(ed.code).toBe(code)
})

it('refuses structural edits when indentation uses tabs', () => {
  const code = 'ishikawa\n\tProblem\n\tCause\n'
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.addItem', childOf: id(ed, 'Cause') })).toBeNull()
  expect(ed.code).toBe(code)
})

it.each(['accTitle: Detail', 'accDescr: Detail', '}', 'accDescr {'])('refuses a new label hidden by the projector: %s', text => {
  const ed = editor()
  expect(ed.dispatch({ type: 'li.addItem', after: id(ed, 'Process'), text })).toBeNull()
  expect(ed.code).toBe(source)
})

it('allows a comment on the header while keeping the cause hierarchy', () => {
  const code = 'ishikawa-beta %% note\n  Problem\n  Cause\n'
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.addItem', childOf: id(ed, 'Problem') })).not.toBeNull()
  expect(ed.code).toBe(code + '  New cause\n')
})

it('refuses edits with non-ASCII indentation and additions when the problem is on the header', () => {
  const spaced = editor('ishikawa\n  Problem\n  \u00a0Cause\n')
  expect(spaced.dispatch({ type: 'li.setLabel', itemId: id(spaced, 'Cause'), label: 'Method' })).toBeNull()
  expect(spaced.dispatch({ type: 'li.addItem', childOf: id(spaced, 'Cause') })).toBeNull()
  const header = editor('ishikawa Problem\n  Cause\n    Detail\n  Other\n')
  expect(header.dispatch({ type: 'li.addItem', childOf: id(header, 'Cause') })).toBeNull()
  expect(header.dispatch({ type: 'li.addItem' })).toBeNull()
})

it('refuses additions when generic metadata classification hides an Ishikawa row', () => {
  const code = 'ishikawa\n  Problem\n  Cause\n    accTitle: Detail\n  Other\n'
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.addItem', childOf: id(ed, 'Cause') })).toBeNull()
  expect(ed.code).toBe(code)
})
