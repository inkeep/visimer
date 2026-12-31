import { expect, it } from 'vitest'
import { MermaidWysiwygEditor, type ChangeEvent } from '@visimer/core'
import { rebaseEdit } from '../src/canvas-edit'

it('does not retarget a pending Railroad edit after external source replacement', () => {
  const editor = new MermaidWysiwygEditor({ code: 'railroad-ebnf\nrule = "old" ;\n' })
  const before = editor.result
  let change: ChangeEvent | undefined
  editor.on('change', event => { change = event })
  editor.setCode('railroad-ebnf\nrule = "other" ;\n', 'external')
  expect(change).toBeDefined()
  expect(rebaseEdit({ op: { type: 'railroad.setTerminal', id: 'railroad:rule:0', value: 'new' } }, before, change!)).toBeNull()
  expect(rebaseEdit({ op: { type: 'railroad.addAlternative', id: 'railroad:rule:0', value: 'new' } }, before, change!)).toBeNull()
})

it('keeps a pending Railroad edit through an unrelated canvas change', () => {
  const editor = new MermaidWysiwygEditor({ code: 'railroad-ebnf\nfirst = "one" ;\nsecond = "two" ;\n' })
  const before = editor.result
  let change: ChangeEvent | undefined
  editor.on('change', event => { change = event })
  expect(editor.dispatch({ type: 'railroad.setTerminal', id: 'railroad:second:0', value: 'changed' })).not.toBeNull()
  expect(change).toBeDefined()
  const edit = { op: { type: 'railroad.setTerminal', id: 'railroad:first:0', value: 'new' } } as const
  expect(rebaseEdit(edit, before, change!)).toEqual(edit)
})
