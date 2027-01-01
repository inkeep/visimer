import { expect, it } from 'vitest'
import { MermaidWysiwygEditor, type ChangeEvent } from '@visimer/core'
import { rebaseEdit } from '../src/canvas-edit'

it('does not retarget a pending packet insertion after source replacement', () => {
  const editor = new MermaidWysiwygEditor({ code: 'packet-beta\n0-7: "First"\n' })
  const before = editor.result
  const itemId = before.lineItems!.items[0].entityId
  let change: ChangeEvent | undefined
  editor.on('change', event => { change = event })
  editor.setCode('packet-beta\n0-15: "Replacement"\n', 'external')
  expect(change).toBeDefined()
  expect(rebaseEdit({ op: { type: 'li.addPacketField', itemId, width: 8 } }, before, change!)).toBeNull()
})

it('does not carry a pending packet insertion across another canvas edit', () => {
  const editor = new MermaidWysiwygEditor({ code: 'packet-beta\n0-7: "First"\n8-15: "Second"\n' })
  const before = editor.result
  const itemId = before.lineItems!.items[0].entityId
  let change: ChangeEvent | undefined
  editor.on('change', event => { change = event })
  expect(editor.dispatch({ type: 'li.setLabel', itemId, label: 'Changed' })).not.toBeNull()
  expect(change).toBeDefined()
  expect(rebaseEdit({ op: { type: 'li.addPacketField', itemId, width: 8 } }, before, change!)).toBeNull()
})
