import { expect, it } from 'vitest'
import { MermaidWysiwygEditor, type ChangeEvent } from '@visimer/core'
import { rebaseEdit } from '../src/canvas-edit'

it('cancels pending YAML edits when source is externally replaced', () => {
  const editor = new MermaidWysiwygEditor({ code: 'yaml\nusers:\n  - name: Ada\n' })
  const before = editor.result
  let change: ChangeEvent | undefined
  editor.on('change', event => { change = event })
  editor.setCode('yaml\nusers:\n  - name: Bob\n  - name: Ada\n', 'external')
  expect(change).toBeDefined()
  for (const op of [
    { type: 'yaml.setScalar', path: 'users[0].name', value: 'New' },
    { type: 'yaml.addProperty', path: 'users[0]', key: 'status', value: 'New value' },
    { type: 'yaml.addItem', path: 'users', value: 'New item' },
  ] as const) expect(rebaseEdit({ op }, before, change!)).toBeNull()
})
