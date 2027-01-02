import { expect, it } from 'vitest'
import { MermaidWysiwygEditor, type EditorOp } from '../src'

for (const [name, code, operation] of [
  ['block', 'block-beta\n%%{init: {}}%% block:ID\n B["Middle"]\n%%{init: {}}%% end\n', { type: 'li.addItem', after: 'item:2' }],
  ['c4', 'C4Context\n%%{init: {}}%% Enterprise_Boundary(b,"Bank") {\n Person(u,"User")\n%%{init: {}}%% }\n', { type: 'li.addC4', anchor: 'item:2', kind: 'system' }],
  ['architecture', 'architecture-beta\n%%{init: {}}%% group api(cloud)[API]\nservice s(server)[Service] in api\n', { type: 'li.addItem', after: 'item:2' }],
  ['requirement', 'requirementDiagram\n%%{init: {}}%% requirement req {\n id: 1\n text: hello\n risk: low\n verifymethod: test\n}\n', { type: 'li.addRequirement', after: 'item:1', kind: 'element' }],
] as const) it(`${name} refuses insertion when a directive hides a statement`, () => {
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.preview(operation as EditorOp)).toBeNull()
  expect(editor.preview({ type: 'li.addItem' })).toBeNull()
  expect(editor.code).toBe(code)
})

it('preserves standalone directives and ordinary comments', () => {
  const code = 'block-beta\n%%{init: {}}%%\n%% ordinary comment\nA["Alpha"]\n'
  const editor = new MermaidWysiwygEditor({ code })
  const item = editor.result.lineItems!.items.find(row => row.label === 'Alpha')!
  expect(editor.dispatch({ type: 'li.addItem', after: item.entityId })).not.toBeNull()
  expect(editor.code).toBe(code.replace('A["Alpha"]', 'A["Alpha"]\nnewBlock["New Block"]'))
  editor.undo()
  expect(editor.code).toBe(code)
})

it('allows a standalone multiline directive but refuses a statement after its closing delimiter', () => {
  const code = '%%{init: {\n "theme": "dark"\n}}%%\nblock-beta\nA["Alpha"]\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.preview({ type: 'li.addItem', after: 'item:4' })).not.toBeNull()
  const hidden = new MermaidWysiwygEditor({ code: code.replace('}}%%\nblock-beta', '}}%% block:bad\nblock-beta') })
  expect(hidden.preview({ type: 'li.addItem' })).toBeNull()
  const inner = new MermaidWysiwygEditor({ code: 'block-beta\n%%{init: {\n "theme": "dark"\n}}%%\nA["Alpha"]\n' })
  expect(inner.preview({ type: 'li.addItem', after: 'item:4' })).not.toBeNull()
})

it('preserves explicit source additions even when automatic placement is refused', () => {
  const code = 'block-beta\n%%{init: {}}%% block:ID\n B["Middle"]\n%%{init: {}}%% end\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem', text: 'custom["Custom"]' })).not.toBeNull()
  expect(editor.code).toContain('custom["Custom"]')
})

it.each([
  ['C4Context\nPerson(u, "User", "First (line)\nSecond (line)")\n', { type: 'li.addC4', kind: 'person' }],
  ['requirementDiagram\nrequirement req {\n id: 1\n text: "First\n}\nelement fake {\nLast"\n risk: low\n verifymethod: test\n}\n', { type: 'li.addRequirement', kind: 'element' }],
] as const)('refuses automatic insertion in multiline quoted source', (code, operation) => {
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.preview(operation)).toBeNull()
  expect(editor.code).toBe(code)
})

it('treats title and comment inch marks as text but backslashes do not escape C4 quotes', () => {
  const title = new MermaidWysiwygEditor({ code: 'C4Context\ntitle Price in "\nPerson(u,"User")\n' })
  expect(title.preview({ type: 'li.addC4', kind: 'person' })).not.toBeNull()
  const comment = new MermaidWysiwygEditor({ code: 'requirementDiagram\n# note: "\nrequirement req {\n id: 1\n text: hello\n risk: low\n verifymethod: test\n}\n' })
  expect(comment.preview({ type: 'li.addRequirement', kind: 'element' })).not.toBeNull()
  const multiline = new MermaidWysiwygEditor({ code: 'C4Context\nPerson(u, "User\\", "First (line)\nSecond (line)", $link="docs\\")\n' })
  expect(multiline.preview({ type: 'li.addC4', kind: 'person' })).toBeNull()
})
