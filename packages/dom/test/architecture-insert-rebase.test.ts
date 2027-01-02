import { expect, it } from 'vitest'
import { MermaidWysiwygEditor, type ChangeEvent } from '@visimer/core'
import { rebaseEdit } from '../src/canvas-edit'

it('refuses a queued service insertion after its parent changes', () => {
  const code = 'architecture-beta\ngroup api(cloud)[API]\nservice db(database)[Database] in api\n'
  const editor = new MermaidWysiwygEditor({ code })
  const before = editor.result
  let change: ChangeEvent | undefined
  editor.on('change', event => { change = event })
  editor.setCode(code.replace('group api', 'group other'), 'external')
  expect(rebaseEdit({ op: { type: 'li.addItem', after: 'item:2' } }, before, change!)).toBeNull()
})
