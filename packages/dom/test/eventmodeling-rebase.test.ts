import { expect, it } from 'vitest'
import { MermaidWysiwygEditor, type ChangeEvent } from '@visimer/core'
import { rebaseEdit } from '../src/canvas-edit'

it('refuses queued frame operations after external replacement reuses the frame number', () => {
  const code = 'eventmodeling\n tf 01 evt Stable\n tf 02 cmd Original'
  const editor = new MermaidWysiwygEditor({ code })
  const before = editor.result
  let event: ChangeEvent | undefined
  editor.on('change', change => { event = change })
  editor.setCode(code.replace('Original', 'Replacement'), 'external')
  expect(event?.sourceReplaced).toBe(false)
  expect(rebaseEdit({ op: { type: 'li.setLabel', itemId: 'item:2', label: 'Wrong' } }, before, event!)).toBeNull()
  expect(rebaseEdit({ op: { type: 'eventmodeling.addFrame', after: 'item:2', kind: 'evt' } }, before, event!)).toBeNull()
})

it.each(['external', 'code', 'api'] as const)('refuses a queued write on a semantically replaced frame from %s', origin => {
  for (const replacement of ['tf 03 cmd Original', 'tf 02 evt Original', 'tf 02 cmd Sales.Original']) {
    const code = 'eventmodeling\n tf 01 evt Stable\n tf 02 cmd Original'
    const editor = new MermaidWysiwygEditor({ code })
    const before = editor.result
    let event: ChangeEvent | undefined
    editor.on('change', change => { event = change })
    editor.setCode(code.replace('tf 02 cmd Original', replacement), origin)
    expect(rebaseEdit({ op: { type: 'li.setLabel', itemId: 'item:2', label: 'Wrong' } }, before, event!)).toBeNull()
    expect(rebaseEdit({ op: { type: 'eventmodeling.addFrame', after: 'item:2', kind: 'evt' } }, before, event!)).toBeNull()
    expect(rebaseEdit({ op: { type: 'li.setLabel', itemId: 'item:1', label: 'Changed' } }, before, event!)).not.toBeNull()
  }
})
