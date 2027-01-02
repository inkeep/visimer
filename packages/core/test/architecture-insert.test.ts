import { expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '../src'
import { SAMPLES } from '../../../apps/js-playground/src/samples'

it('adds beside the exact shipped service when captions are duplicated', () => {
  const code = SAMPLES.find(sample => sample.typeId === 'architecture')!.code
  const editor = new MermaidWysiwygEditor({ code })
  const service = editor.result.lineItems!.items.find(item => item.text.startsWith('service disk1'))!
  expect(editor.dispatch({ type: 'li.addItem', after: service.entityId })).not.toBeNull()
  expect(editor.code).toContain(service.text + '\n' + editor.result.lines[service.lineIndex].indent + 'service newService(server)[New service] in api')
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('inserts a uniquely identified service in the selected group and undoes it', () => {
  const code = 'architecture-beta\n  group api(cloud)[API]\n  service db(database)[Database] in api\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem', childOf: 'item:1' })).not.toBeNull()
  expect(editor.code).toBe(code.replace('  group api(cloud)[API]', '  group api(cloud)[API]\n  service newService(server)[New service] in api'))
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('adds a service to the shipped architecture group', () => {
  const code = SAMPLES.find(sample => sample.typeId === 'architecture')!.code
  const editor = new MermaidWysiwygEditor({ code })
  const item = editor.result.lineItems!.items.find(row => row.label === 'API')!
  expect(editor.dispatch({ type: 'li.addItem', childOf: item.entityId })).not.toBeNull()
  expect(editor.code).toContain('service newService(server)[New service] in api')
})

it('adds beside a member in its group with unique IDs and labels', () => {
  const code = 'architecture-beta\n  group api(cloud)[API]\n  service db(database)[Database] in api\n  service newService(server)[New service] in api\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem', after: 'item:2' })).not.toBeNull()
  expect(editor.code).toContain('  service newService2(server)[New service 2] in api')
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('refuses a missing or duplicate parent and a wrong anchor', () => {
  for (const code of ['architecture-beta\nservice a(server)[A] in missing\n', 'architecture-beta\ngroup api(cloud)[One]\ngroup api(cloud)[Two]\nservice a(server)[A] in api\n']) {
    const editor = new MermaidWysiwygEditor({ code })
    const service = editor.result.lineItems!.items.find(item => item.text.startsWith('service'))!
    expect(editor.preview({ type: 'li.addItem', after: service.entityId })).toBeNull()
  }
})

it('refuses duplicate service identifiers', () => {
  const code = 'architecture-beta\ngroup api(cloud)[API]\nservice db(database)[One] in api\nservice db(server)[Two] in api\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.preview({ type: 'li.addItem', after: 'item:2' })).toBeNull()
})

it('refuses a parent identifier reused by a service', () => {
  const code = 'architecture-beta\ngroup a(cloud)[Main]\nservice db(database)[Db] in a\nservice a(server)[Other]\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.preview({ type: 'li.addItem', after: 'item:2' })).toBeNull()
})

it('generates distinct unanchored defaults on repeated insertion', () => {
  const code = 'architecture-beta\n  group api(cloud)[API]\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.code).toContain('service newService(server)[New service]')
  expect(editor.code).toContain('service newService2(server)[New service 2]')
})

it('refuses explicitly empty anchors while allowing an omitted anchor', () => {
  const editor = new MermaidWysiwygEditor({ code: 'architecture-beta\ngroup api(cloud)[API]\n' })
  expect(editor.preview({ type: 'li.addItem', after: '' })).toBeNull()
  expect(editor.preview({ type: 'li.addItem', childOf: '' })).toBeNull()
  expect(editor.preview({ type: 'li.addItem' })).not.toBeNull()
})

it('preserves CRLF, surrounding comments and unrelated source', () => {
  const code = 'architecture-beta\r\n  group api(cloud)[API]\r\n  %% keep\r\n  service db(database)[Database] in api\r\n  db:L -- R:db\r\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem', after: 'item:3' })).not.toBeNull()
  expect(editor.code).toBe(code.replace('  service db(database)[Database] in api', '  service db(database)[Database] in api\r\n  service newService(server)[New service] in api'))
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
  expect(editor.redo()).toBe(true)
  expect(editor.code).toContain('service newService(server)[New service] in api')
})
