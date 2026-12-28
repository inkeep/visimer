import { expect, it } from 'vitest'
import { editLabelSource, labelDisplayText, MermaidWysiwygEditor, parse } from '../src'
import { edits, labels } from './fidelity'

it('rejects annotation text that cannot be a single stereotype', () => {
  const ed = new MermaidWysiwygEditor({ code: 'classDiagram\n class Duck' })
  expect(ed.dispatch({ type: 'cl.setAnnotation', id: 'Duck', annotation: 'two words' })).toBeNull()
  expect(ed.code).toBe('classDiagram\n class Duck')
})

const literalCaptions = [
  'state', 'implicit state', 'quoted state', 'composite state', 'quoted composite state', 'transition',
  'class relation', 'participant alias', 'actor alias', 'message', 'sequence note', 'shared sequence note',
  'Gantt task', 'Gantt section', 'subgraph',
]

it.each(labels.filter(([kind]) => literalCaptions.includes(kind)))(
  'keeps a literal %s caption editable across two sessions', (_, code, edit, read) => {
    const first = new MermaidWysiwygEditor({ code })
    const original = read(first.result)
    expect(original).toBeTruthy()
    const text = original + ' x"y]z{w}: colon;semi, comma <b>bold</b> &amp; #quot;'
    expect(first.dispatch(edit(text))).not.toBeNull()
    const reopened = new MermaidWysiwygEditor({ code: first.code })
    expect(read(reopened.result)).toBe(text)
    expect(reopened.dispatch(edit(text + '!'))).not.toBeNull()
    expect(read(reopened.result)).toBe(text + '!')
    reopened.undo()
    expect(reopened.code).toBe(first.code)
  },
)

it.each(labels)('round-trips or refuses every typed %s edit', (kind, code, edit, read) => {
  const ordinary = kind === 'ER key' ? 'FK' : ['ER type', 'ER name'].includes(kind) ? 'address' : 'New label'
  for (const value of edits) {
    const ed = new MermaidWysiwygEditor({ code })
    const op = edit(value)
    const result = ed.dispatch(op)
    if (literalCaptions.includes(kind)) expect(result, value).not.toBeNull()
    if (!result) {
      expect(ed.code, value).toBe(code)
      expect(ed.canUndo).toBe(false)
      expect(result).toBeNull()
      expect(value).not.toBe(ordinary)
      continue
    }
    expect(read(ed.result), ed.code).toBe(value)
    expect(read(parse(ed.code)), ed.code).toBe(value)
    expect(ed.undo(), value).toBe(true)
    expect(ed.code).toBe(code)
  }
})

it('refuses a lossy batch before publishing any change or disturbing history', () => {
  const code = 'journey\n section Work\n  First: 5: Me'
  const ed = new MermaidWysiwygEditor({ code })
  ed.setSelection(['item:2'])
  const changes: string[] = []
  ed.on('change', event => changes.push(event.code))
  const batch = [
    { type: 'li.setLabel', itemId: 'item:1', label: 'Morning' },
    { type: 'li.setLabel', itemId: 'item:2', label: ' Lunch ' },
  ] as const
  expect(ed.previewBatch(batch)).toBeNull()
  expect(ed.dispatchBatch(batch)).toBeNull()
  expect(ed.code).toBe(code)
  expect(ed.selection).toEqual(['item:2'])
  expect(ed.canUndo).toBe(false)
  expect(changes).toEqual([])
})

it('reverses cardinalities by source span, not the decoded display string', () => {
  const code = 'classDiagram\n Animal "#quot;one#quot;" --> "*" Duck'
  const ed = new MermaidWysiwygEditor({ code })
  ed.dispatch({ type: 'cl.reverseRelation', relId: 'rel:Animal->Duck#0' })
  expect(ed.code).toBe('classDiagram\n Duck "*" --> "#quot;one#quot;" Animal')
  expect(ed.result.classGraph?.relations[0].stmt.targetCard).toBe('"one"')
})

it('retains the owner of a class note when the identifier changes', () => {
  const ed = new MermaidWysiwygEditor({ code: 'classDiagram\n class Duck\n note for Duck "Duck description"' })
  ed.dispatch({ type: 'cl.renameClass', id: 'Duck', name: 'Mallard' })
  expect(ed.code).toBe('classDiagram\n class Mallard\n note for Mallard "Duck description"')
})

it('preserves the original markup through a whitespace edit and an unchanged label', () => {
  const source = '<b>Old</b> &amp; new'
  const label = editLabelSource(source, 'Old & new', 'Old  & new')
  expect(labelDisplayText(label)).toBe('Old  & new')
  expect(label).toContain('<b>Old</b>')
  expect(label).toContain('&amp;')
  expect(editLabelSource('_keep_', '_keep_', '_keep_')).toBe('_keep_')
})

it('keeps typed interior spaces literal when extending an unquoted caption', () => {
  const text = 'Customer order    x'
  const source = editLabelSource('Customer order', 'Customer order', text)
  expect(source).toBe(text)
  expect(labelDisplayText(source)).toBe(text)
  expect(editLabelSource(source, text, text + '!')).toBe(text + '!')
})
