import { describe, expect, it } from 'vitest'
import { parseJsonDocument, editJsonScalar, addJsonProperty } from '../src/json'
import { applyEdits } from '../src/text'
import { MermaidWysiwygEditor } from '../src'

describe('JSON source edits', () => {
  it('keeps projection when a value or key contains fold-like text', () => {
    const code = 'json\n{"message":"a@{x"}'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'json.setScalar', path: 'message', value: 'hello@{world' })).not.toBeNull()
    expect(editor.result.json).not.toBeNull()
    expect(editor.dispatch({ type: 'json.addProperty', path: '$', key: 'tag@{', value: 'v' })?.created).toEqual(['json:["tag@{"]'])
    expect(editor.result.json?.nodes.some(node => node.path === '["tag@{"]')).toBe(true)
  })

  it('preserves header comments, multiline directives and fold comments', () => {
    const code = 'json %% note\n%%{init: {\n  "theme": "default"\n}}%%\nrecord@{ view: collapsed } %% note\n{"record":{"name":"old"},"other":"old"}'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'json.setScalar', path: 'other', value: 'new' })).not.toBeNull()
    expect(editor.code).toBe(code.replace('"other":"old"', '"other":"new"'))
  })

  it.each([
    'json\n%%{ -- example\n{"name":"old"}',
    'json\n["old"] %% example @{ view: collapsed } %% notes',
    'json %%{init: {\n  "theme":"default"\n}}%%\n{"name":"old"}',
  ])('projects valid comment and directive syntax: %s', code => {
    const editor = new MermaidWysiwygEditor({ code })
    const path = code.includes('["old"]') ? '$[0]' : 'name'
    expect(editor.dispatch({ type: 'json.setScalar', path, value: 'new' })).not.toBeNull()
    expect(editor.code).toBe(code.replace('"old"', '"new"'))
  })

  it('rejects a malformed untyped scalar operation without changing source', () => {
    const code = 'json\n{"name":"value"}'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'json.setScalar', path: 'name' } as never)).toBeNull()
    expect(editor.code).toBe(code)
  })
  it.each(['json', 'json-beta'])('edits a scalar through the editor and undoes it with %s', header => {
    const code = `${header}\n  { "a": "same", "b": "same" }\n`
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'json.setScalar', path: 'b', value: 'new' })).not.toBeNull()
    expect(editor.code).toBe(`${header}\n  { "a": "same", "b": "new" }\n`)
    editor.undo()
    expect(editor.code).toBe(code)
  })

  it('preserves directives and adds a property to the selected inline object', () => {
    const code = 'json\ndirection LR\n%% keep\n{"left": {}, "right": {"x": 1}}\nstyle right fill:red\n'
    const editor = new MermaidWysiwygEditor({ code })
    const result = editor.dispatch({ type: 'json.addProperty', path: 'right', key: 'name', value: 'new' })!
    expect(result.created).toEqual(['json:right.name'])
    expect(editor.code).toBe('json\ndirection LR\n%% keep\n{"left": {}, "right": {"x": 1, "name": "new"}}\nstyle right fill:red\n')
    editor.undo()
    expect(editor.code).toBe(code)
  })

  it('preserves accessibility and quoted-path fold statements', () => {
    const code = 'json\naccTitle: Example\naccDescr {\n  Two lines\n  of description\n}\n["a key"]@{ view: collapsed }\n{"a key":{"name":"old"}}\n'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'json.setScalar', path: '["a key"].name', value: 'new' })).not.toBeNull()
    expect(editor.code).toBe(code.replace('"old"', '"new"'))
    editor.undo()
    expect(editor.code).toBe(code)
  })

  it('retains spacing around a nonempty inline object when adding', () => {
    const code = 'json\n{ "a": 1 }'
    const editor = new MermaidWysiwygEditor({ code })
    editor.dispatch({ type: 'json.addProperty', path: '$', key: 'b', value: 'v' })
    expect(editor.code).toBe('json\n{ "a": 1, "b": "v" }')
    editor.undo()
    expect(editor.code).toBe(code)
  })

  it.each([['😀', '😁'], ['👍', '👎'], ['\\ud83d\\ude00', '😁']])('changes complete emoji without disturbing neighboring escapes', (original, next) => {
    const code = `json\n{"value":"\\u0061${original}b"}`
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'json.setScalar', path: 'value', value: `a${next}b` })).not.toBeNull()
    expect(editor.code).toBe(`json\n{"value":"\\u0061${next}b"}`)
    editor.undo()
    expect(editor.code).toBe(code)
  })

  it('creates a selectable escaped path for a property name with spaces', () => {
    const editor = new MermaidWysiwygEditor({ code: 'json\n{"record":{}}' })
    const result = editor.dispatch({ type: 'json.addProperty', path: 'record', key: 'user name', value: 'Ada' })!
    expect(result.created).toEqual(['json:record["user name"]'])
    expect(editor.selection).toEqual(result.created)
    expect(editor.dispatch({ type: 'json.setScalar', path: 'record["user name"]', value: 'Bea' })).not.toBeNull()
    expect(editor.code).toBe('json\n{"record":{"user name": "Bea"}}')
    editor.undo()
    editor.undo()
    expect(editor.code).toBe('json\n{"record":{}}')
    editor.redo()
    expect(editor.code).toBe('json\n{"record":{"user name": "Ada"}}')
  })

  it('does not project duplicate keys or malformed documents', () => {
    for (const code of ['json\n{"x":1,"x":2}', 'json\n{"x":1,}']) {
      const editor = new MermaidWysiwygEditor({ code })
      expect(editor.result.json).toBeNull()
      expect(editor.dispatch({ type: 'json.setScalar', path: 'x', value: '2' })).toBeNull()
      expect(editor.code).toBe(code)
    }
  })

  it('keeps scalar types and maps source selection to the exact repeated value', () => {
    const code = 'json-beta\n{"a":"same","b":"same","n":2,"flag":true,"empty":null}'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.entityAt(code.indexOf('same', code.indexOf('same') + 1))).toBe('json:b')
    editor.setSelection(['json:b'])
    expect(editor.selectionSpans()).toEqual([{ start: code.indexOf('"same"', code.indexOf('"same"') + 1), end: code.indexOf('"same"', code.indexOf('"same"') + 1) + 6 }])
    expect(editor.dispatch({ type: 'json.setScalar', path: 'n', value: 'false' })).toBeNull()
    expect(editor.dispatch({ type: 'json.setScalar', path: 'flag', value: 'no' })).toBeNull()
    expect(editor.dispatch({ type: 'json.setScalar', path: 'empty', value: 'anything' })).toBeNull()
    expect(editor.code).toBe(code)
  })

  it('refuses ambiguous multiline empty object insertion', () => {
    const editor = new MermaidWysiwygEditor({ code: 'json\n{\n  "a": {\n  }\n}' })
    expect(editor.dispatch({ type: 'json.addProperty', path: 'a', key: 'x', value: 'v' })).toBeNull()
  })

  it('uses existing CRLF indentation when adding a property', () => {
    const code = 'json\r\n{\r\n  "a": 1\r\n}'
    const editor = new MermaidWysiwygEditor({ code })
    editor.dispatch({ type: 'json.addProperty', path: '$', key: 'b', value: 'v' })
    expect(editor.code).toBe('json\r\n{\r\n  "a": 1,\r\n  "b": "v"\r\n}')
    editor.undo()
    expect(editor.code).toBe(code)
  })

  it('leaves equivalent scalar spellings unchanged', () => {
    const code = 'json\n{"name":"\\u0061", "count":1e0}'
    const editor = new MermaidWysiwygEditor({ code })
    editor.dispatch({ type: 'json.setScalar', path: 'name', value: 'a' })
    editor.dispatch({ type: 'json.setScalar', path: 'count', value: '1e0' })
    expect(editor.code).toBe(code)
    expect(editor.dispatch({ type: 'json.setScalar', path: 'name', value: 'ab' })).not.toBeNull()
    expect(editor.code).toBe('json\n{"name":"\\u0061b", "count":1e0}')
  })

  it.each([
    ['9007199254740992', '9007199254740993'],
    ['1e400', '2e400'],
    ['0.10000000000000001', '0.1'],
  ])('writes distinct numeric tokens %s and %s exactly', (before, after) => {
    const code = `json\n{"value":${before}}`
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'json.setScalar', path: 'value', value: after })).not.toBeNull()
    expect(editor.code).toBe(`json\n{"value":${after}}`)
    editor.undo()
    expect(editor.code).toBe(code)
  })
  it('edits exactly the selected repeated scalar without changing its type', () => {
    const source = '{ "a": "same", "b": ["same", 2, true] }'
    const doc = parseJsonDocument(source)!
    const scalar = doc.nodes.find(node => node.path === 'b[0]')!
    const edits = editJsonScalar(source, scalar, 'new "value"')!
    expect(applyEdits(source, edits).text).toBe('{ "a": "same", "b": ["new \\"value\\"", 2, true] }')
    const number = doc.nodes.find(node => node.path === 'b[1]')!
    expect(editJsonScalar(source, number, 'false')).toBeNull()
  })

  it('adds a property inside the selected object and refuses duplicate keys', () => {
    const source = '{\n  "a": { "x": 1 },\n  "b": {}\n}'
    const doc = parseJsonDocument(source)!
    const object = doc.nodes.find(node => node.path === 'b')!
    const edits = addJsonProperty(source, object, 'name', 'hello')!
    expect(applyEdits(source, edits).text).toBe('{\n  "a": { "x": 1 },\n  "b": {"name": "hello"}\n}')
    expect(addJsonProperty(source, doc.nodes.find(node => node.path === 'a')!, 'x', 'hello')).toBeNull()
  })

  it('refuses invalid JSON and stale nodes', () => {
    expect(parseJsonDocument('{"a":1,}')).toBeNull()
    const node = parseJsonDocument('{"a":1}')!.nodes.find(node => node.path === 'a')!
    expect(editJsonScalar('{"a":2}', node, '3')).toBeNull()
  })
})
