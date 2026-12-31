import { expect, it } from 'vitest'
import { certainIds, MermaidWysiwygEditor, type ChangeEvent } from '../src'

const source = 'cynefin-beta\n  title Decisions\n  complex\n    "Investigate"\n    "Experiment"\n  clear\n    "Restart"\n  complex --> clear : "Known"\n'
const editor = (code = source) => new MermaidWysiwygEditor({ code })
function id(ed: MermaidWysiwygEditor, value: string) {
  const row = ed.result.lineItems?.items.find(item => item.label === value || item.text === value)
  if (!row) throw Error(`Missing ${value}`)
  return row.entityId
}

it.each(['cynefin-beta', 'cynefin-beta:', 'cynefin', 'cynefin:'])('recognizes %s', header => {
  expect(editor(source.replace('cynefin-beta', header)).result.typeInfo?.id).toBe('cynefin')
})

it('renames one item without changing its domain or transition and undoes exactly', () => {
  const ed = editor()
  const result = ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'Investigate'), label: 'Observe' })
  expect(result?.edits).toEqual([{ start: source.indexOf('Investigate'), end: source.indexOf('Investigate') + 10, text: 'Observ' }])
  expect(ed.code).toBe(source.replace('Investigate', 'Observe'))
  ed.undo()
  expect(ed.code).toBe(source)
})

it('adds an item at the end of the chosen domain before the next domain', () => {
  const ed = editor()
  expect(ed.dispatch({ type: 'li.addItem', childOf: id(ed, 'complex') })).not.toBeNull()
  expect(ed.code).toBe(source.replace('    "Experiment"\n', '    "Experiment"\n    "New item"\n'))
  ed.undo()
  expect(ed.code).toBe(source)
})

it('refuses arbitrary domain edits, deletion, and additions without a domain', () => {
  const ed = editor()
  expect(ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'complex'), label: 'Unknown' })).toBeNull()
  expect(ed.dispatch({ type: 'li.setLine', itemId: id(ed, 'complex'), text: 'chaotic' })).toBeNull()
  expect(ed.dispatch({ type: 'li.deleteItem', itemId: id(ed, 'Investigate') })).toBeNull()
  expect(ed.dispatch({ type: 'li.addItem' })).toBeNull()
  expect(ed.code).toBe(source)
})

it('avoids existing item and title captions when adding', () => {
  const code = 'cynefin-beta\n title  New item\n complex\n  "New item 2"\n'
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.addItem', childOf: id(ed, 'complex') })).not.toBeNull()
  expect(ed.code).toContain('  "New item 3"')
})

it('handles long whitespace in titles when previewing an addition', () => {
  const code = `cynefin-beta\n title a${' '.repeat(20000)}b\n complex\n  "Item"\n`
  const ed = editor(code)
  expect(ed.preview({ type: 'li.addItem', childOf: id(ed, 'complex') })).not.toBeNull()
}, 1000)

it('refuses to add a fourth item hidden by the confusion overflow', () => {
  const code = 'cynefin-beta\n  confusion\n    "One"\n    "Two"\n    "Three"\n'
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.addItem', childOf: id(ed, 'confusion') })).toBeNull()
  expect(ed.code).toBe(code)
})

it('counts quoted arrows as decisions when enforcing the confusion limit', () => {
  const code = 'cynefin-beta\n  confusion\n    "One --> Two"\n    "Three"\n    "Four"\n'
  const ed = editor(code)
  expect(ed.result.lineItems?.items.map(row => row.label).filter(Boolean)).toEqual(['One --> Two', 'Three', 'Four'])
  expect(ed.dispatch({ type: 'li.addItem', childOf: id(ed, 'confusion') })).toBeNull()
  expect(ed.code).toBe(code)
})

it('refuses duplicate domains and unknown syntax', () => {
  for (const code of ['cynefin-beta\n  complex\n    "A"\n  complex\n    "B"\n', 'cynefin-beta\n  complex\n    "A"\n  arbitrary\n']) {
    const ed = editor(code)
    expect(ed.result.lineItems).toBeNull()
    expect(ed.dispatch({ type: 'li.addItem', childOf: 'item:1' })).toBeNull()
    expect(ed.code).toBe(code)
  }
})

it('adds from an item to the end of its domain and preserves transitions', () => {
  const ed = editor()
  expect(ed.dispatch({ type: 'li.addItem', after: id(ed, 'Investigate') })).not.toBeNull()
  expect(ed.code).toBe(source.replace('    "Experiment"\n', '    "Experiment"\n    "New item"\n'))
  ed.undo()
  expect(ed.code).toBe(source)
})

it('rejects duplicate labels and malformed or unrecognized items', () => {
  const ed = editor()
  expect(ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'Investigate'), label: 'Restart' })).toBeNull()
  expect(ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'Investigate'), label: '**Formatted**' })).toBeNull()
  const unknown = editor('cynefin-beta\n  complex\n    \'Single quoted\'\n')
  expect(unknown.result.lineItems).toBeNull()
  expect(unknown.code).toBe('cynefin-beta\n  complex\n    \'Single quoted\'\n')
})

it.each(['\n', '\r\n'])('preserves %j line endings and source selection', eol => {
  const code = ['cynefin-beta', '  complex', '    "Investigate"', '  %% note', '  clear', '    "Restart"', ''].join(eol)
  const ed = editor(code)
  const item = id(ed, 'Investigate')
  expect(ed.entityAt(code.indexOf('Investigate'))).toBe(item)
  expect(ed.dispatch({ type: 'li.addItem', childOf: id(ed, 'complex') })).not.toBeNull()
  expect(ed.code).toBe(code.replace(`    "Investigate"${eol}`, `    "Investigate"${eol}    "New item"${eol}`))
  ed.undo()
  expect(ed.code).toBe(code)
})

it('does not treat a replaced domain as the same target for a queued edit', () => {
  const ed = editor()
  const previous = ed.result
  const old = id(ed, 'complex')
  const child = id(ed, 'Investigate')
  let change: ChangeEvent | undefined
  ed.on('change', event => { change = event })
  ed.setCode(source.replace('  complex\n', '  chaotic\n'), 'external')
  expect(change).toBeDefined()
  expect(certainIds(previous, change!.result, change!.idRemap, change!.edits).get(old)).toBeNull()
  expect(certainIds(previous, change!.result, change!.idRemap, change!.edits).get(child)).toBeNull()
  const unaffected = id(ed, 'Restart')
  expect(certainIds(previous, change!.result, change!.idRemap, change!.edits).get(unaffected)).toBe(unaffected)
})
