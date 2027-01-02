import { expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '../src'

it.each(['block', 'block:group["Group"]'])('inserts inside a valid composite %s', opener => {
  const code = `block-beta\n${opener}\n  A["Middle"]\nend\n`
  const editor = new MermaidWysiwygEditor({ code })
  const anchor = editor.result.lineItems!.items.find(row => row.label === 'Middle')!
  expect(editor.dispatch({ type: 'li.addItem', after: anchor.entityId })).not.toBeNull()
  expect(editor.code).toBe(code.replace('  A["Middle"]', '  A["Middle"]\n  newBlock["New Block"]'))
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('chooses a root anchor even if a later block is nested', () => {
  const code = 'block-beta\nA["Root"]\nblock:group\n B["Nested"]\nend\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.code).toBe(code.replace('A["Root"]', 'A["Root"]\nnewBlock["New Block"]'))
})

it('chooses the last root with an unambiguous caption', () => {
  const code = 'block-beta\nA["Root"]\nB["Shared"]\nC["Shared"]\nblock:group\n D["Nested"]\nend\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.code).toBe(code.replace('A["Root"]', 'A["Root"]\nnewBlock["New Block"]'))
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('refuses insertion when multiple anonymous owners cannot be distinguished', () => {
  const code = 'block-beta\nblock\n A["Middle"]\nend\nblock\n B["Other"]\nend\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.preview({ type: 'li.addItem', after: 'item:2' })).toBeNull()
})

it('allows an unambiguous root when unrelated anonymous composites exist', () => {
  const code = 'block-beta\nR["Root"]\nblock\n A["Middle"]\nend\nblock\n B["Other"]\nend\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem', after: 'item:1' })).not.toBeNull()
  expect(editor.code).toBe(code.replace('R["Root"]', 'R["Root"]\nnewBlock["New Block"]'))
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('adds a block next to a selected nested block without leaving its scope', () => {
  const code = 'block-beta\ncolumns 1\n  block:ID\n    A\n    B["Middle"]\n    C\n  end\n  D\n'
  const editor = new MermaidWysiwygEditor({ code })
  const item = editor.result.lineItems!.items.find(row => row.label === 'Middle')!
  expect(editor.dispatch({ type: 'li.addItem', after: item.entityId })).not.toBeNull()
  expect(editor.code).toBe(code.replace('    B["Middle"]', '    B["Middle"]\n    newBlock["New Block"]'))
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
  expect(editor.redo()).toBe(true)
  expect(editor.code).toBe(code.replace('    B["Middle"]', '    B["Middle"]\n    newBlock["New Block"]'))
})

it('inserts within the shipped nested example despite unrelated shapes and links', () => {
  const code = 'block-beta\ncolumns 1\n  db(("DB"))\n  blockArrowId6<["&nbsp;&nbsp;&nbsp;"]>(down)\n  block:ID\n    A\n    B["A wide one in the middle"]\n    C\n  end\n  space\n  D\n  ID --> D\n  C --> D\n  style B fill:#969,stroke:#333,stroke-width:4px\n'
  const editor = new MermaidWysiwygEditor({ code })
  const item = editor.result.lineItems!.items.find(row => row.label === 'A wide one in the middle')!
  expect(editor.dispatch({ type: 'li.addItem', after: item.entityId })).not.toBeNull()
  expect(editor.code).toContain('B["A wide one in the middle"]\n    newBlock["New Block"]\n    C')
})

it('refuses multi-block rows and unbalanced composite scopes', () => {
  for (const code of ['block-beta\ncolumns 2\n  a["A"] b["B"]\n', 'block-beta\nblock:parent\n  a["A"]\n']) {
    const editor = new MermaidWysiwygEditor({ code })
    const item = editor.result.lineItems!.items.find(row => row.text.includes('a["A"]'))!
    expect(editor.preview({ type: 'li.addItem', after: item.entityId })).toBeNull()
  }
})

it('refuses a duplicated block identifier even when labels differ', () => {
  const editor = new MermaidWysiwygEditor({ code: 'block-beta\nA["Hello"]\nA["Next"]\n' })
  expect(editor.preview({ type: 'li.addItem', after: 'item:1' })).toBeNull()
})

it.each([
  'block-beta\n  block:AA\n    A["Middle"]\n  end\n  block:BB\n    B["Next"]\n  end\n',
  'block-beta\n  block:AA\n    block:BB\n      A["Middle"]\n    end\n  end\n',
])('inserts correctly with multiple composite closures', code => {
  const editor = new MermaidWysiwygEditor({ code })
  const anchor = editor.result.lineItems!.items.find(item => item.label === 'Middle')!
  expect(editor.dispatch({ type: 'li.addItem', after: anchor.entityId })).not.toBeNull()
  expect(editor.code).toBe(code.replace('A["Middle"]', 'A["Middle"]\n' + editor.result.lines[anchor.lineIndex].indent + 'newBlock["New Block"]'))
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it.each(['a b c', 'a("A")', 'a -- "x" --> b'])('allows an unrelated non-scope row: %s', row => {
  const code = `block-beta\ncolumns 3\n${row}\nd["D"]\n`
  const editor = new MermaidWysiwygEditor({ code })
  const anchor = editor.result.lineItems!.items.find(item => item.label === 'D')!
  expect(editor.dispatch({ type: 'li.addItem', after: anchor.entityId })).not.toBeNull()
  expect(editor.code).toContain('d["D"]\nnewBlock["New Block"]')
})

it('uses distinct unanchored identifiers and retains CRLF and widths', () => {
  const code = 'block-beta\r\ncolumns 2\r\n  a["A"]:2\r\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.code).toContain('a["A"]:2\r\n  newBlock["New Block"]\r\n  newBlock2["New Block 2"]')
})

it('refuses an unanchored insertion that would silently enter a composite', () => {
  const editor = new MermaidWysiwygEditor({ code: 'block-beta\nblock:parent\n  a["A"]\nend\n' })
  expect(editor.preview({ type: 'li.addItem' })).toBeNull()
})

it('adds the initial block to an empty grid', () => {
  const code = 'block-beta\ncolumns 2\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.code).toBe('block-beta\ncolumns 2\n  newBlock["New Block"]\n')
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('refuses explicitly empty anchors while allowing an omitted anchor', () => {
  const editor = new MermaidWysiwygEditor({ code: 'block-beta\nA["Alpha"]\n' })
  expect(editor.preview({ type: 'li.addItem', after: '' })).toBeNull()
  expect(editor.preview({ type: 'li.addItem', childOf: '' })).toBeNull()
  expect(editor.preview({ type: 'li.addItem' })).not.toBeNull()
})
