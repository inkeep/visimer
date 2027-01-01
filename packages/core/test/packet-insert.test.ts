import { expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '../src'
import { SAMPLES } from '../../../apps/js-playground/src/samples'

it('adds the next non-overlapping packet field after a selected field and undoes', () => {
  const code = 'packet-beta\n0-15: "Source Port"\n16-31: "Destination Port"\n32-63: "Sequence Number"\n'
  const editor = new MermaidWysiwygEditor({ code })
  const id = editor.result.lineItems!.items[0].entityId
  expect(editor.dispatch({ type: 'li.addItem', after: id })).not.toBeNull()
  expect(editor.code).toBe(code + '64-95: "New Field"\n')
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('handles relative widths, repeated additions and CRLF', () => {
  const code = 'packet\r\n+8: "First"\r\n+4: "Second"\r\n'
  const editor = new MermaidWysiwygEditor({ code })
  const id = editor.result.lineItems!.items[0].entityId
  expect(editor.dispatch({ type: 'li.addItem', after: id })).not.toBeNull()
  expect(editor.code).toBe(code + '12-43: "New Field"\r\n')
  expect(editor.dispatch({ type: 'li.addItem', after: id })).not.toBeNull()
  expect(editor.code).toContain('44-75: "New Field 2"')
  expect(editor.undo()).toBe(true)
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('honors an explicit field width and keeps existing fields intact', () => {
  const code = 'packet-beta\n0-15: "Source"\n+4: "Flags"\n'
  const editor = new MermaidWysiwygEditor({ code })
  const id = editor.result.lineItems!.items[0].entityId
  const result = editor.dispatch({ type: 'li.addPacketField', itemId: id, width: 1 })
  expect(result?.created).toEqual([editor.result.lineItems!.items.at(-1)!.entityId])
  expect(editor.code).toBe(code + '20: "New Field"\n')
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
  expect(editor.redo()).toBe(true)
  expect(editor.code).toBe(code + '20: "New Field"\n')
  expect(editor.dispatch({ type: 'li.addPacketField', itemId: id, width: 0 })).toBeNull()
})

it.each(['0-15: "A"\n8-20: "B"', '+0: "A"', 'unrecognized'])('refuses unsafe fields and unanchored defaults: %s', fields => {
  const code = `packet-beta\n${fields}\n`
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).toBeNull()
  const id = editor.result.lineItems?.items[0]?.entityId
  if (id) expect(editor.dispatch({ type: 'li.addItem', after: id })).toBeNull()
  expect(editor.code).toBe(code)
})

it('keeps bare Packet insertion safe and updates the advertised template', () => {
  const code = 'packet-beta\n0-7: "First"\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.result.lineItems?.addTemplate).toBe('8-39: "New Field"')
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.result.lineItems?.addTemplate).toBe('40-71: "New Field 2"')
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.code).toBe(code + '8-39: "New Field"\n40-71: "New Field 2"\n')
  expect(editor.dispatch({ type: 'li.addItem', after: 'item:999' })).toBeNull()
  expect(editor.dispatch({ type: 'li.addItem', after: '' })).toBeNull()
  expect(editor.dispatch({ type: 'li.addItem', childOf: '' })).toBeNull()
  expect(editor.dispatch({ type: 'li.addItem', after: '', text: '72-79: "Custom"' })).toBeNull()
})

it('creates the first field in an empty Packet diagram', () => {
  const code = 'packet-beta\ntitle Header\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.result.lineItems?.addTemplate).toBe('0-31: "New Field"')
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.code).toBe('packet-beta\n0-31: "New Field"\ntitle Header\n')
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('extends the shipped Packet sample twice without reusing ranges', () => {
  const code = SAMPLES.find(sample => sample.typeId === 'packet')!.code
  const editor = new MermaidWysiwygEditor({ code })
  const id = editor.result.lineItems!.items[0].entityId
  expect(editor.dispatch({ type: 'li.addPacketField', itemId: id, width: 32 })).not.toBeNull()
  expect(editor.code).toBe(code + '96-127: "New Field"\n')
  expect(editor.dispatch({ type: 'li.addPacketField', itemId: id, width: 8 })).not.toBeNull()
  expect(editor.code).toBe(code + '96-127: "New Field"\n128-135: "New Field 2"\n')
})

it('uses the insertion line ending in a mixed-ending document', () => {
  const code = 'packet-beta\r\n0-7: "First"\n8-15: "Second"\n'
  const editor = new MermaidWysiwygEditor({ code })
  const itemId = editor.result.lineItems!.items[0].entityId
  expect(editor.dispatch({ type: 'li.addPacketField', itemId, width: 8 })).not.toBeNull()
  expect(editor.code).toBe(code + '16-23: "New Field"\n')
})

it.each(['\n', '\r\n'])('preserves a missing final newline with %j line endings', newline => {
  const code = `packet-beta${newline}0-7: "First"`
  const editor = new MermaidWysiwygEditor({ code })
  const itemId = editor.result.lineItems!.items[0].entityId
  expect(editor.dispatch({ type: 'li.addPacketField', itemId, width: 8 })).not.toBeNull()
  expect(editor.code).toBe(`${code}${newline}8-15: "New Field"`)
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('preserves a title and accessibility metadata while appending a field', () => {
  const code = 'packet-beta\ntitle Header\naccTitle: Network header\n0-7: "First"\ntitle Final title\n'
  const editor = new MermaidWysiwygEditor({ code })
  const titleId = editor.result.lineItems!.items.find(item => item.text === 'title Header')!.entityId
  expect(editor.dispatch({ type: 'li.addPacketField', itemId: titleId, width: 8 })).toBeNull()
  const itemId = editor.result.lineItems!.items.find(item => item.text.startsWith('0-7:'))!.entityId
  expect(editor.dispatch({ type: 'li.addPacketField', itemId, width: 8 })).not.toBeNull()
  expect(editor.code).toBe('packet-beta\ntitle Header\naccTitle: Network header\n0-7: "First"\n8-15: "New Field"\ntitle Final title\n')
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it.each([
  'packet-beta\n0-7: "First"\n%%{init: {}}%% 8-15: "Second"\n',
  'packet-beta 0-7: "First"\n8-15: "Second"\n',
])('refuses insertion when a field can be hidden from the line inventory: %s', code => {
  const editor = new MermaidWysiwygEditor({ code })
  const itemId = editor.result.lineItems!.items[0].entityId
  expect(editor.dispatch({ type: 'li.addPacketField', itemId, width: 8 })).toBeNull()
  expect(editor.dispatch({ type: 'li.addItem', after: itemId })).toBeNull()
  expect(editor.code).toBe(code)
})

it.each([
  'packet-beta\n0-7: "First"\n%% note\r8-15: "Second"\n',
  'packet-beta\n0-7: "First"\n8-15: "Long\\"\ntitle continued"\n',
  'packet-beta\n0-7: "First"\n9-15: "Second"\n',
  'packet-beta\n+08: "First"\n',
])('refuses unsafe Packet source without changing it: %s', code => {
  const editor = new MermaidWysiwygEditor({ code })
  const itemId = editor.result.lineItems!.items[0].entityId
  expect(editor.dispatch({ type: 'li.addPacketField', itemId, width: 8 })).toBeNull()
  expect(editor.code).toBe(code)
})

it('chooses a unique name when a field range has spaces', () => {
  const code = 'packet-beta\n0 - 7: "New Field"\n'
  const editor = new MermaidWysiwygEditor({ code })
  const itemId = editor.result.lineItems!.items[0].entityId
  expect(editor.dispatch({ type: 'li.addPacketField', itemId, width: 8 })).not.toBeNull()
  expect(editor.code).toBe(code + '8-15: "New Field 2"\n')
})

it('avoids a placeholder matching a normalized existing field name', () => {
  const code = 'packet-beta\n0-7: " New   Field "\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.code).toBe(code + '8-39: "New Field 2"\n')
})

it('keeps explicit custom Packet insertion available', () => {
  const code = 'packet-beta\n0-7: "First"\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem', text: '8-15: "Custom"' })).not.toBeNull()
  expect(editor.code).toBe(code + '8-15: "Custom"\n')
})
