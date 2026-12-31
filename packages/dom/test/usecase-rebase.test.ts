import { expect, it } from 'vitest'
import { MermaidWysiwygEditor, type ChangeEvent } from '@visimer/core'
import { rebaseEdit } from '../src/canvas-edit'

it('refuses a queued Use Case edit when the source declaration changes', () => {
  const editor = new MermaidWysiwygEditor({ code: 'usecase\nactor A("Person")\nGoal("Goal")\nA --> Goal\n' })
  const before = editor.result
  let change: ChangeEvent | undefined
  editor.on('change', event => { change = event })
  editor.setCode(editor.code.replace('actor A(', 'actor B('), 'external')
  expect(change).toBeDefined()
  expect(rebaseEdit({ op: { type: 'li.setLabel', itemId: 'item:1', label: 'Changed' } }, before, change!)).toBeNull()
  expect(rebaseEdit({ op: { type: 'li.addItem', after: 'item:1' } }, before, change!)).toBeNull()
  expect(rebaseEdit({ op: { type: 'li.connect', source: 'item:1', target: 'item:2' } }, before, change!)).toBeNull()
})
