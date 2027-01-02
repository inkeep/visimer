import { expect, it } from 'vitest'
import { MermaidWysiwygEditor, type ChangeEvent } from '@visimer/core'
import { rebaseEdit } from '../src/canvas-edit'

for (const [code, op] of [
  ['C4Context\nPerson(user, "User")\n', { type: 'li.addC4', anchor: 'item:1', kind: 'system' }],
  ['requirementDiagram\nrequirement req {\n id: 1\n text: hello\n risk: low\n verifymethod: test\n}\n', { type: 'li.addRequirement', after: 'item:1', kind: 'element' }],
  ['block-beta\nblock:parent\n a["A"]\nend\n', { type: 'li.addItem', after: 'item:2' }],
] as const) for (const origin of ['external', 'canvas'] as const) it(`refuses pending insertion after a changed anchor: ${op.type}, ${origin}`, () => {
  const editor = new MermaidWysiwygEditor({ code })
  const before = editor.result
  let change: ChangeEvent | undefined
  editor.on('change', event => { change = event })
  editor.setCode(code.replace('user', 'other').replace('requirement req {', 'requirement other {').replace('parent', 'other'), origin)
  expect(change).toBeDefined()
  expect(rebaseEdit({ op }, before, change!)).toBeNull()
})
