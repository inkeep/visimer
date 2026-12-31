import { expect, it } from 'vitest'
import { MermaidWysiwygEditor, type ChangeEvent } from '@visimer/core'
import { rebaseEdit } from '../src/canvas-edit'

it('refuses a pending ZenUML edit when its source identity changes', () => {
  const editor = new MermaidWysiwygEditor({ code: 'zenuml\nA as "Buyer"\nB\nA->B: Hello\n' })
  const before = editor.result
  let change: ChangeEvent | undefined
  editor.on('change', event => { change = event })
  editor.setCode(editor.code.replace('A as', 'C as').replace('A->B', 'C->B'), 'external')
  expect(change).toBeDefined()
  expect(rebaseEdit({ op: { type: 'li.setLabel', itemId: 'item:1', label: 'Customer' } }, before, change!)).toBeNull()
  expect(rebaseEdit({ op: { type: 'li.addItem', after: 'item:1' } }, before, change!)).toBeNull()
})

it('refuses pending edits to a single-line retargeted message', () => {
  const editor = new MermaidWysiwygEditor({ code: 'zenuml\nA\nB\nA->B: Hello\n' })
  const before = editor.result
  let change: ChangeEvent | undefined
  editor.on('change', event => { change = event })
  editor.setCode(editor.code.replace('A->B', 'B->A'), 'external')
  expect(change).toBeDefined()
  expect(rebaseEdit({ op: { type: 'li.setLabel', itemId: 'item:3', label: 'Changed' } }, before, change!)).toBeNull()
  expect(rebaseEdit({ op: { type: 'li.addItem', after: 'item:3' } }, before, change!)).toBeNull()
})

it('keeps the target through a formatting-only message edit', () => {
  const editor = new MermaidWysiwygEditor({ code: 'zenuml\nA\nB\nA->B: Hello\n' })
  const before = editor.result
  let change: ChangeEvent | undefined
  editor.on('change', event => { change = event })
  editor.setCode(editor.code.replace('A->B: Hello', 'A -> B:  Hello'), 'external')
  expect(rebaseEdit({ op: { type: 'li.setLabel', itemId: 'item:3', label: 'Changed' } }, before, change!)).not.toBeNull()
})

it('does not treat a retarget amid formatting changes as the same message', () => {
  const code = 'zenuml\nA\nB\nA->B: Hello\nB->A: Reply\n'
  const editor = new MermaidWysiwygEditor({ code })
  const before = editor.result
  let change: ChangeEvent | undefined
  editor.on('change', event => { change = event })
  editor.setCode(code.replace('A->B: Hello', 'B -> A:  Hello').replace('B->A: Reply', 'B -> A:  Reply'), 'external')
  expect(rebaseEdit({ op: { type: 'li.setLabel', itemId: 'item:3', label: 'Changed' } }, before, change!)).toBeNull()
})

it('keeps targets through a multi-line formatting-only update', () => {
  const code = 'zenuml\nA as "Buyer"\nB\nA->B: Hello\nB->A: Reply\n'
  const editor = new MermaidWysiwygEditor({ code })
  const before = editor.result
  let change: ChangeEvent | undefined
  editor.on('change', event => { change = event })
  editor.setCode(code.replace('A as "Buyer"', 'A  as " Buyer "').replace('A->B: Hello', 'A -> B:\tHello').replace('B->A: Reply', 'B -> A:  Reply'), 'external')
  expect(rebaseEdit({ op: { type: 'li.setLabel', itemId: 'item:1', label: 'Customer' } }, before, change!)).not.toBeNull()
  expect(rebaseEdit({ op: { type: 'li.setLabel', itemId: 'item:3', label: 'Changed' } }, before, change!)).not.toBeNull()
})
