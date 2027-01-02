import { expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '../src'
import { SAMPLES } from '../../../apps/js-playground/src/samples'

it('adds a person or system inside a selected classic boundary', () => {
  const code = 'C4Context\n  Enterprise_Boundary(bank, "Bank") {\n    System(app, "App")\n  }\n'
  const editor = new MermaidWysiwygEditor({ code })
  const boundary = editor.result.lineItems!.items.find(item => item.label === 'Bank')!
  expect(editor.dispatch({ type: 'li.addC4', anchor: boundary.entityId, kind: 'person' })).not.toBeNull()
  expect(editor.code).toContain('    Person(newPerson, "New Person")\n  }')
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
  expect(editor.redo()).toBe(true)
  expect(editor.code).toContain('    Person(newPerson, "New Person")\n  }')
})

it('adds a system beside a person in the shipped context sample', () => {
  const code = SAMPLES.find(sample => sample.typeId === 'c4')!.code
  const editor = new MermaidWysiwygEditor({ code })
  const item = editor.result.lineItems!.items.find(row => row.label === 'Banking Customer A')!
  expect(editor.dispatch({ type: 'li.addC4', anchor: item.entityId, kind: 'system' })).not.toBeNull()
  expect(editor.code).toContain('System(newSystem, "New System")')
})

it('inserts beside a nested system and keeps sibling identifiers unique', () => {
  const code = 'C4Context\n  Enterprise_Boundary(bank, "Bank") {\n    System(app, "App")\n  }\n  Person(user, "User")\n'
  const editor = new MermaidWysiwygEditor({ code })
  const app = editor.result.lineItems!.items.find(item => item.label === 'App')!
  expect(editor.dispatch({ type: 'li.addC4', anchor: app.entityId, kind: 'system' })).not.toBeNull()
  expect(editor.code).toContain('System(app, "App")\n    System(newSystem, "New System")\n  }')
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.code).toContain('Person(newPerson2, "New Person 2")')
})

it('refuses additions to incompatible views and malformed boundaries', () => {
  for (const code of ['C4Container\n  Person(a, "A")\n', 'C4Context\n  Enterprise_Boundary(b, "B") {\n']) {
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.preview({ type: 'li.addC4', kind: 'person' })).toBeNull()
  }
})

it('refuses additions when declarations reuse an identifier', () => {
  const code = 'C4Context\nPerson(user, "One")\nSystem(user, "Two")\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.preview({ type: 'li.addC4', anchor: 'item:1', kind: 'person' })).toBeNull()
})

it('does not treat an explicitly empty anchor as a root insertion', () => {
  const editor = new MermaidWysiwygEditor({ code: 'C4Context\nPerson(user, "User")\n' })
  expect(editor.preview({ type: 'li.addC4', anchor: '', kind: 'person' })).toBeNull()
  expect(editor.preview({ type: 'li.addC4', kind: 'person' })).not.toBeNull()
})

it.each(['SystemDb', 'SystemQueue', 'SystemDb_Ext', 'SystemQueue_Ext'])('adds beside %s in a context view', kind => {
  const code = `C4Context\n${kind}(store, "Store")\n`
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addC4', anchor: 'item:1', kind: 'person' })).not.toBeNull()
  expect(editor.code).toContain('Person(newPerson, "New Person")')
})

it('preserves CRLF, comments and unrelated relations', () => {
  const code = 'C4Context\r\n  %% note\r\n  Person(u, "User")\r\n  System(s, "Shop")\r\n  Rel(u, s, "Uses")\r\n'
  const editor = new MermaidWysiwygEditor({ code })
  const user = editor.result.lineItems!.items.find(item => item.label === 'User')!
  expect(editor.dispatch({ type: 'li.addC4', anchor: user.entityId, kind: 'person' })).not.toBeNull()
  expect(editor.code).toBe(code.replace('  Person(u, "User")', '  Person(u, "User")\r\n  Person(newPerson, "New Person")'))
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})
