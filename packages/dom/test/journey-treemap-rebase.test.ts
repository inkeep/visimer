import { expect, it } from 'vitest'
import { MermaidWysiwygEditor, type ChangeEvent } from '@visimer/core'
import { rebaseEdit } from '../src/canvas-edit'

it.each(['external', 'api', 'code'] as const)('refuses a task whose section changes through %s', origin => {
  const code = 'journey\n section Work\n  Tea: 5: Me\n section Home\n  Rest: 3: Me\n'
  const ed = new MermaidWysiwygEditor({ code })
  const before = ed.result
  let event: ChangeEvent | undefined
  ed.on('change', value => { event = value })
  ed.setCode(code.replace('section Work', 'section Office'), origin)
  expect(rebaseEdit({ op: { type: 'li.addItem', after: 'item:2' } }, before, event!)).toBeNull()
  expect(rebaseEdit({ op: { type: 'li.setLabel', itemId: 'item:2', label: 'Coffee' } }, before, event!)).toBeNull()
})

it.each(['external', 'api', 'code'] as const)('refuses a leaf whose parent changes through %s', origin => {
  const code = 'treemap-beta\n"Root"\n  "A"\n    "Leaf": 4\n  "B": 5\n'
  const ed = new MermaidWysiwygEditor({ code })
  const before = ed.result
  let event: ChangeEvent | undefined
  ed.on('change', value => { event = value })
  ed.setCode(code.replace('"A"', '"C"'), origin)
  expect(rebaseEdit({ op: { type: 'li.addItem', after: 'item:3' } }, before, event!)).toBeNull()
})

it.each(['external', 'api', 'code'] as const)('tracks uppercase Journey section owners through %s', origin => {
  const code = 'journey\n  section Work\n    Tea: 5: Me\n  SECTION Home\n    Rest: 3: Me\n'
  const ed = new MermaidWysiwygEditor({ code })
  const before = ed.result
  let event: ChangeEvent | undefined
  ed.on('change', value => { event = value })
  ed.setCode(code.replace('SECTION Home', 'SECTION School'), origin)
  expect(rebaseEdit({ op: { type: 'li.addItem', after: 'item:4' } }, before, event!)).toBeNull()
  expect(rebaseEdit({ op: { type: 'li.addItem', after: 'item:2' } }, before, event!)).not.toBeNull()
})

it.each(['external', 'api', 'code'] as const)('keeps a submitted rename through score changes via %s', origin => {
  const code = 'journey\n section Work\n  Tea: 5: Me\n'
  const ed = new MermaidWysiwygEditor({ code })
  const before = ed.result
  let event: ChangeEvent | undefined
  ed.on('change', value => { event = value })
  ed.setCode(code.replace('Tea: 5', 'Tea: 4'), origin)
  expect(rebaseEdit({ op: { type: 'li.setJourneyLabel', itemId: 'item:2', label: 'Coffee' } }, before, event!)).not.toBeNull()
  expect(rebaseEdit({ op: { type: 'li.addItem', after: 'item:2' } }, before, event!)).toBeNull()
})

it.each(['"A":::important', '"Sales %% East"'])('refuses a submitted leaf rename when parent %s changes', parent => {
  const code = `treemap-beta\n"Root"\n  ${parent}\n    "Leaf": 4\n`
  const ed = new MermaidWysiwygEditor({ code })
  const before = ed.result
  let event: ChangeEvent | undefined
  ed.on('change', value => { event = value })
  ed.setCode(code.replace(parent, parent.replace('A', 'B').replace('East', 'West')), 'api')
  expect(rebaseEdit({ op: { type: 'li.setLabel', itemId: 'item:3', label: 'Changed' } }, before, event!)).toBeNull()
})

it('keeps a leaf rename when only a parent comment changes', () => {
  const code = 'treemap-beta\n"Root" %% old\n  "Leaf": 4\n'
  const ed = new MermaidWysiwygEditor({ code })
  const before = ed.result
  let event: ChangeEvent | undefined
  ed.on('change', value => { event = value })
  ed.setCode(code.replace('%% old', '%% new'), 'api')
  expect(rebaseEdit({ op: { type: 'li.setLabel', itemId: 'item:2', label: 'Changed' } }, before, event!)).not.toBeNull()
})
