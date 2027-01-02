import { expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '../src'
import { SAMPLES } from '../../../apps/js-playground/src/samples'

it('adds a flow from a selected target-only node with CSV quoting and exact undo', () => {
  const code = 'sankey-beta\n"A, Inc",B,2\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.entityAt(code.indexOf(',B,') + 1)).toBe('item:1')
  const result = editor.dispatch({ type: 'sankey.addFlow', source: 'B', target: 'C, Inc', value: 3 })
  expect(result).not.toBeNull()
  expect(editor.result.lineItems!.items.find(item => item.entityId === result!.created![0])?.text).toBe('B,"C, Inc",3')
  expect(editor.code).toBe(code + 'B,"C, Inc",3\n')
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
  expect(editor.redo()).toBe(true)
  expect(editor.code).toBe(code + 'B,"C, Inc",3\n')
})

it('preserves repeated sources and escaped quotes while adding a new target', () => {
  const code = 'sankey-beta\r\n"A ""quoted""",B,2\r\n"A ""quoted""",C,3'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'sankey.addFlow', source: 'A "quoted"', target: 'D', value: 0.5 })).not.toBeNull()
  expect(editor.code).toBe(code + '\r\n"A ""quoted""",D,0.5')
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('supports repeated insertions while retaining earlier rows', () => {
  const editor = new MermaidWysiwygEditor({ code: 'sankey-beta\nA,B,1' })
  expect(editor.dispatch({ type: 'sankey.addFlow', source: 'A', target: 'C', value: 2 })).not.toBeNull()
  expect(editor.dispatch({ type: 'sankey.addFlow', source: 'A', target: 'D', value: 3 })).not.toBeNull()
  expect(editor.code).toBe('sankey-beta\nA,B,1\nA,C,2\nA,D,3')
})

it('supports finite scientific notation on repeated additions', () => {
  const editor = new MermaidWysiwygEditor({ code: 'sankey-beta\nA,B,1e-7' })
  expect(editor.dispatch({ type: 'sankey.addFlow', source: 'B', target: 'C', value: 1e-8 })).not.toBeNull()
  expect(editor.code).toBe('sankey-beta\nA,B,1e-7\nB,C,1e-8')
  expect(editor.dispatch({ type: 'sankey.addFlow', source: 'C', target: 'D', value: 2 })).not.toBeNull()
})

it('maps a target-only quoted node to its exact source field without making it deletable', () => {
  const code = 'sankey-beta\nA,"New, node",3\nB,"New, node",2'
  const editor = new MermaidWysiwygEditor({ code })
  const id = editor.entityAt(code.indexOf('New, node'))!
  expect(id).toBe('sankey-node:New, node')
  editor.setSelection([id])
  expect(editor.selectionSpans().map(span => code.slice(span.start, span.end))).toEqual(['"New, node"', '"New, node"'])
  expect(editor.canDeleteEntities([id])).toBe(false)
})

it('rejects cycles, nonpositive values and invalid anchors', () => {
  const code = SAMPLES.find(sample => sample.typeId === 'sankey')!.code
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'sankey.addFlow', source: 'Liquid', target: 'Bio-conversion', value: 1 })).toBeNull()
  expect(editor.dispatch({ type: 'sankey.addFlow', source: 'Liquid', target: 'New', value: 0 })).toBeNull()
  expect(editor.dispatch({ type: 'li.addItem', after: 'item:999' })).toBeNull()
  expect(editor.code).toBe(code)
})

it('refuses a duplicate flow and whitespace-colliding names', () => {
  const code = 'sankey-beta\nA,New York,1\nNew York,C,2'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'sankey.addFlow', source: 'A', target: 'New York', value: 3 })).toBeNull()
  expect(editor.dispatch({ type: 'sankey.addFlow', source: 'A', target: 'New  York', value: 3 })).toBeNull()
  expect(editor.dispatch({ type: 'sankey.addFlow', source: 'A', target: 'New York 5', value: 3 })).toBeNull()
  expect(editor.dispatch({ type: 'sankey.addFlow', source: 'A', target: '東京', value: 3 })).toBeNull()
  expect(editor.dispatch({ type: 'sankey.addFlow', source: 'C', target: 'A', value: 3 })).toBeNull()
  expect(editor.code).toBe(code)
})

it('preserves a shared sink identity through an unrelated row edit', () => {
  const code = 'sankey-beta\nA,Z,1\nB,Z,2\nC,D,3'
  const editor = new MermaidWysiwygEditor({ code })
  const id = editor.entityAt(code.indexOf(',Z,') + 1)!
  editor.setSelection([id])
  const result = editor.dispatch({ type: 'li.setLine', itemId: 'item:3', text: 'C,D,4' })!
  expect(result.idRemap.get(id)).toBe(id)
  expect(editor.selection).toEqual([id])
})

it('keeps a selected shared sink when one incoming row is removed', () => {
  const code = 'sankey-beta\nA,Z,1\nB,Z,2'
  const editor = new MermaidWysiwygEditor({ code })
  const id = editor.entityAt(code.indexOf(',Z,') + 1)!
  editor.setSelection([id])
  const result = editor.dispatch({ type: 'li.deleteItem', itemId: 'item:1' })!
  const surviving = editor.entityAt(editor.code.indexOf(',Z,') + 1)
  expect(result.idRemap.get(id)).toBe(surviving)
  expect(editor.selection).toEqual([surviving])
})

it('refuses an insertion that would make a numeric-prefix source ambiguous', () => {
  const code = 'sankey-beta\nA,B,4\nA 5,C,2'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'sankey.addFlow', source: 'A', target: 'D', value: 1 })).toBeNull()
  expect(editor.code).toBe(code)
})
