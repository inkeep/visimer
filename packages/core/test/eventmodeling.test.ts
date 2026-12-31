import { expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '../src'

const code = 'eventmodeling\r\n  tf 01 ui CartUI\r\n  timeframe 02 command Cart.AddItem\r\n  tf 03 evt ItemAdded ->> 02'
const editor = (source = code) => new MermaidWysiwygEditor({ code: source })
const id = (ed: MermaidWysiwygEditor, label: string) => ed.result.lineItems!.items.find(item => item.label === label)!.entityId

it('renames the selected frame without changing its namespace, references, or untouched bytes', () => {
  const ed = editor()
  const start = code.indexOf('AddItem')
  expect(ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'AddItem'), label: 'PlaceOrder' })?.edits)
    .toEqual([{ start, end: start + 7, text: 'PlaceOrder' }])
  expect(ed.code).toBe(code.replace('AddItem', 'PlaceOrder'))
  ed.undo()
  expect(ed.code).toBe(code)
})

it('appends a reset frame of the selected kind without changing inferred relationships', () => {
  const ed = editor()
  expect(ed.dispatch({ type: 'eventmodeling.addFrame', after: id(ed, 'ItemAdded') })).not.toBeNull()
  expect(ed.code).toBe(code + '\r\n  rf 04 evt NewEvent')
  ed.undo()
  expect(ed.code).toBe(code)
})

it('refuses duplicate entity names, uncertain source and non-final insertion', () => {
  const dup = editor('eventmodeling\n tf 01 evt Same\n tf 02 evt Same\n')
  expect(dup.dispatch({ type: 'li.setLabel', itemId: id(dup, 'Same'), label: 'Other' })).toBeNull()
  const ed = editor()
  expect(ed.dispatch({ type: 'eventmodeling.addFrame', after: id(ed, 'AddItem') })).toBeNull()
  const complex = editor('eventmodeling\n tf 01 evt One [[details]]\n data details {\n x: 1\n}\n')
  expect(complex.dispatch({ type: 'eventmodeling.addFrame', after: id(complex, 'One') })).toBeNull()
})

it.each([
  ['cmd', 'NewCommand'], ['command', 'NewCommand'], ['evt', 'NewEvent'], ['event', 'NewEvent'],
  ['rmo', 'NewView'], ['readmodel', 'NewView'], ['ui', 'NewScreen'], ['processor', 'NewProcessor'],
])('appends an independent %s in its original namespace and group', (kind, name) => {
  const source = `eventmodeling\n  timeframe 009 ${kind} Sales.Existing\n`
  const ed = editor(source)
  expect(ed.dispatch({ type: 'eventmodeling.addFrame', after: id(ed, 'Existing') })).not.toBeNull()
  expect(ed.code).toBe(source + `  rf 010 ${kind} Sales.${name}\n`)
  ed.undo()
  expect(ed.code).toBe(source)
})

it('refuses generated identity collisions and unsafe source constructs', () => {
  for (const source of [
    'eventmodeling\n tf 01 evt First\n tf 1 evt Second',
    'eventmodeling\n tf 999 evt First',
    'eventmodeling unsupported\n tf 01 evt First',
    'eventmodeling\n tf 01 evt First { data: 1 }',
    'eventmodeling\n tf 01 evt First ->> 1234',
  ]) {
    const ed = editor(source)
    expect(ed.dispatch({ type: 'eventmodeling.addFrame', after: id(ed, 'First') })).toBeNull()
    expect(ed.code).toBe(source)
  }
  const ed = editor('eventmodeling\n tf 01 evt First\n tf 02 evt NewEvent')
  expect(ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'First'), label: 'NewEvent' })).toBeNull()
  expect(ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'First'), label: 'has-dash' })).toBeNull()
  expect(ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'First'), label: 'event' })).toBeNull()
  expect(ed.dispatch({ type: 'eventmodeling.addFrame', after: id(ed, 'NewEvent') })).not.toBeNull()
  expect(ed.code).toContain('rf 03 evt NewEvent2')
})

it.each([['cmd', 'NewCommand'], ['evt', 'NewEvent'], ['rmo', 'NewView'], ['ui', 'NewScreen'], ['pcr', 'NewProcessor']] as const)('adds an independent %s without touching existing arrows', (kind, name) => {
  const ed = editor()
  expect(ed.dispatch({ type: 'eventmodeling.addFrame', after: id(ed, 'ItemAdded'), kind })).not.toBeNull()
  expect(ed.code).toBe(code + `\r\n  rf 04 ${kind} ${name}`)
  ed.undo()
  expect(ed.code).toBe(code)
})

it('accepts a frame kind and optional identifier without overloading generic item text', () => {
  const ed = editor()
  expect(ed.dispatch({ type: 'li.addItem', after: id(ed, 'ItemAdded'), text: 'evt' })).toBeNull()
  expect(ed.dispatch({ type: 'eventmodeling.addFrame', after: id(ed, 'ItemAdded'), kind: 'evt', name: 'OrderPlaced' })).not.toBeNull()
  expect(ed.code).toBe(code + '\r\n  rf 04 evt OrderPlaced')
  ed.undo()
  expect(ed.code).toBe(code)
  expect(ed.dispatch({ type: 'eventmodeling.addFrame', after: id(ed, 'ItemAdded'), kind: 'evt', name: 'titleBad' })).toBeNull()
})

it('does not turn an unresolved explicit reference into a connection to the new frame', () => {
  const source = 'eventmodeling\n tf 01 evt First ->> 02'
  const ed = editor(source)
  expect(ed.dispatch({ type: 'eventmodeling.addFrame', after: id(ed, 'First') })).not.toBeNull()
  expect(ed.code).toBe(source + '\n rf 03 evt NewEvent')
})

it('does not write at a wrong offset after non-ASCII indentation', () => {
  const source = 'eventmodeling\n\u00a0tf 01 evt First'
  const ed = editor(source)
  expect(ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'First'), label: 'Changed' })).toBeNull()
  expect(ed.dispatch({ type: 'eventmodeling.addFrame', after: id(ed, 'First') })).toBeNull()
  expect(ed.code).toBe(source)
})

it('does not treat reference-like comment text as a frame reference', () => {
  const source = 'eventmodeling\n tf 01 evt Next %% try ->> 999'
  const ed = editor(source)
  expect(ed.dispatch({ type: 'eventmodeling.addFrame', after: id(ed, 'Next') })).not.toBeNull()
  expect(ed.code).toBe(source + '\n rf 02 evt NewEvent')
  ed.undo()
  expect(ed.code).toBe(source)
})

it('refuses insertion when the selected name is repeated', () => {
  const source = 'eventmodeling\n tf 01 evt Same\n tf 02 evt Same'
  const ed = editor(source)
  expect(ed.dispatch({ type: 'eventmodeling.addFrame', after: 'item:2', kind: 'evt' })).toBeNull()
  expect(ed.code).toBe(source)
})

it('rejects Mermaid header and unqualified title tokens but permits qualified titles', () => {
  const plain = editor('eventmodeling\n tf 01 evt First')
  for (const label of ['eventmodeling', 'title', 'titleChanged']) {
    expect(plain.dispatch({ type: 'li.setLabel', itemId: id(plain, 'First'), label })).toBeNull()
  }
  const qualified = editor('eventmodeling\n tf 01 evt Sales.First')
  expect(qualified.dispatch({ type: 'li.setLabel', itemId: id(qualified, 'First'), label: 'eventmodeling' })).toBeNull()
  expect(qualified.dispatch({ type: 'li.setLabel', itemId: id(qualified, 'First'), label: 'titleChanged' })).not.toBeNull()
  expect(qualified.code).toBe('eventmodeling\n tf 01 evt Sales.titleChanged')
})

it('refuses hidden statements following directives and accessibility blocks', () => {
  for (const suffix of ['%%{init: {}}%% tf 02 cmd Second', 'accDescr { text } tf 02 cmd Second']) {
    const source = `eventmodeling\n tf 01 evt First\n ${suffix}`
    const ed = editor(source)
    expect(ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'First'), label: 'Changed' })).toBeNull()
    expect(ed.code).toBe(source)
  }
})

it('refuses the final frame when numbers collide even without another guard', () => {
  const source = 'eventmodeling\n tf 01 evt First\n tf 1 evt Second'
  const ed = editor(source)
  expect(ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'Second'), label: 'Changed' })).toBeNull()
  expect(ed.code).toBe(source)
})

it('refuses a plain frame in a diagram with a separate data declaration', () => {
  const source = 'eventmodeling\n tf 01 evt First\n data Detail {\n value: 1\n}'
  const ed = editor(source)
  expect(ed.dispatch({ type: 'li.setLabel', itemId: id(ed, 'First'), label: 'Changed' })).toBeNull()
  expect(ed.code).toBe(source)
})
