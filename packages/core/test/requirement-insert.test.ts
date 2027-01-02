import { expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '../src'
import { SAMPLES } from '../../../apps/js-playground/src/samples'

it('inserts a uniquely named requirement outside a selected declaration', () => {
  const code = 'requirementDiagram\n  requirement req {\n    id: 1\n    text: hello\n    risk: high\n    verifymethod: test\n  }\n  element sys {\n    type: simulation\n  }\n  sys - satisfies -> req\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addRequirement', after: 'item:1', kind: 'requirement' })).not.toBeNull()
  expect(editor.code).toContain('  }\n  requirement newRequirement {\n    id: 2\n    text: New requirement\n    risk: low\n    verifymethod: test\n  }\n  element sys')
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
  expect(editor.redo()).toBe(true)
  expect(editor.code).toContain('requirement newRequirement {')
})

it('adds beside a requirement in the shipped sample', () => {
  const code = SAMPLES.find(sample => sample.typeId === 'requirement')!.code
  const editor = new MermaidWysiwygEditor({ code })
  const item = editor.result.lineItems!.items.find(row => row.label === 'test_req')!
  expect(editor.dispatch({ type: 'li.addRequirement', after: item.entityId, kind: 'element' })).not.toBeNull()
  expect(editor.code).toContain('element new_element {')
})

it('adds repeated distinct default elements outside braces', () => {
  const code = 'requirementDiagram\n  requirement req {\n    id: 1\n    text: hi\n    risk: low\n    verifymethod: test\n  }\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.code).toContain('element new_element {')
  expect(editor.code).toContain('element new_element2 {')
})

it('can add again after renaming the previously added element', () => {
  const code = 'requirementDiagram\n element sys {\n  type: simulation\n }\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addRequirement', after: 'item:1', kind: 'element' })).not.toBeNull()
  const created = editor.result.lineItems!.items.find(item => item.label === 'new_element')!
  expect(editor.dispatch({ type: 'li.setLabel', itemId: created.entityId, label: 'portal' })).not.toBeNull()
  const renamed = editor.result.lineItems!.items.find(item => item.label === 'portal')!
  expect(editor.dispatch({ type: 'li.addRequirement', after: renamed.entityId, kind: 'element' })).not.toBeNull()
  expect(editor.code).toContain('element "portal" {\n   type: document\n }\n element new_element {')
})

it('refuses insertion inside an unclosed declaration', () => {
  const editor = new MermaidWysiwygEditor({ code: 'requirementDiagram\nrequirement x {\n  id: 1\n' })
  expect(editor.preview({ type: 'li.addRequirement', after: 'item:1', kind: 'element' })).toBeNull()
})

it('does not treat an explicitly empty anchor as a root insertion', () => {
  const editor = new MermaidWysiwygEditor({ code: 'requirementDiagram\nelement sys {\n type: document\n}\n' })
  expect(editor.preview({ type: 'li.addRequirement', after: '', kind: 'element' })).toBeNull()
  expect(editor.preview({ type: 'li.addRequirement', kind: 'element' })).not.toBeNull()
})

it('refuses duplicate declarations', () => {
  const code = 'requirementDiagram\nelement a {\n type: document\n}\nelement a {\n type: document\n}\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.preview({ type: 'li.addRequirement', after: 'item:1', kind: 'element' })).toBeNull()
})

it('retains CRLF, comments and relation bytes', () => {
  const code = 'requirementDiagram\r\n  %% note\r\n  requirement req {\r\n    id: 1\r\n    text: hello\r\n    risk: low\r\n    verifymethod: test\r\n  }\r\n  element sys {\r\n    type: simulation\r\n  }\r\n  sys - satisfies -> req\r\n'
  const editor = new MermaidWysiwygEditor({ code })
  const req = editor.result.lineItems!.items.find(row => row.label === 'req')!
  expect(editor.dispatch({ type: 'li.addRequirement', after: req.entityId, kind: 'element' })).not.toBeNull()
  expect(editor.code).toBe(code.replace('  element sys', '  element new_element {\r\n    type: document\r\n  }\r\n  element sys'))
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('adds after renaming a connected declaration with styles and metadata', () => {
  const code = 'requirementDiagram\n direction LR\n accTitle: Test\n requirement req:::blue {\n  id: 1\n  text: hello\n  risk: low\n  verifymethod: test\n }\n element sys {\n  type: simulation\n }\n sys - satisfies -> req\n'
  const editor = new MermaidWysiwygEditor({ code })
  const sys = editor.result.lineItems!.items.find(item => item.label === 'sys')!
  expect(editor.dispatch({ type: 'li.setLabel', itemId: sys.entityId, label: 'portal' })).not.toBeNull()
  expect(editor.code).toContain('"portal" - satisfies -> req')
  const renamed = editor.result.lineItems!.items.find(item => item.label === 'portal')!
  expect(editor.dispatch({ type: 'li.addRequirement', after: renamed.entityId, kind: 'element' })).not.toBeNull()
  expect(editor.code).toContain('element new_element {')
})

it('preserves a multiline accessibility description', () => {
  const code = 'requirementDiagram\naccDescr {\n  Description\n}\nelement sys {\n type: document\n}\n'
  const editor = new MermaidWysiwygEditor({ code })
  const item = editor.result.lineItems!.items.find(row => row.label === 'sys')!
  expect(editor.dispatch({ type: 'li.addRequirement', after: item.entityId, kind: 'requirement' })).not.toBeNull()
  expect(editor.code).toContain('accDescr {\n  Description\n}')
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('reserves numeric IDs even in quoted source and leaves explicit additions intact', () => {
  const code = 'requirementDiagram\n requirement req {\n  id: "1"\n  text: hello\n  risk: low\n  verifymethod: test\n }\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addRequirement', after: 'item:1', kind: 'requirement' })).not.toBeNull()
  expect(editor.code).toContain('id: 2')
  editor.undo()
  expect(editor.dispatch({ type: 'li.addItem', text: 'element custom { type: document }' })).not.toBeNull()
  expect(editor.code).toContain('element custom { type: document }')
})
