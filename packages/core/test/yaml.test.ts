import { describe, expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '../src'

describe('YAML source edits', () => {
  it('keeps a spaced directive-like mapping key and refuses its duplicate', () => {
    const code = 'yaml\nclass : first\nname: old\n'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.result.yaml?.nodes.map(node => node.path)).toContain('class')
    expect(editor.dispatch({ type: 'yaml.addProperty', path: '$', key: 'class', value: 'x' })).toBeNull()
    expect(editor.code).toBe(code)
  })

  it('keeps a root list fold directive while editing a different item', () => {
    const code = 'yaml\n[0]@{ view: collapsed }\n- one\n- two\n'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'yaml.setScalar', path: '$[1]', value: 'three' })).not.toBeNull()
    expect(editor.code).toBe(code.replace('- two', '- three'))
    editor.undo()
    expect(editor.code).toBe(code)
  })

  it('preserves CRLF when the collection has no final newline', () => {
    const code = 'yaml\r\nrecord:\r\n  name: old'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'yaml.addProperty', path: 'record', key: 'status', value: 'ready' })).not.toBeNull()
    expect(editor.code).toBe(code + '\r\n  status: "ready"\r\n')
    editor.undo()
    expect(editor.code).toBe(code)
  })

  it('uses the nearest preceding newline in a long mixed-ending block sequence', () => {
    const rows = Array.from({ length: 200 }, (_, i) => `  - name: user${i}\r\n`).join('')
    const code = `yaml\nusers:\n${rows}  - name: last`
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'yaml.addProperty', path: 'users[200]', key: 'status', value: 'ready' })).not.toBeNull()
    expect(editor.code).toBe(code + '\r\n    status: "ready"\r\n')
    editor.undo()
    expect(editor.code).toBe(code)
  })

  it.each(['plain', "'quoted'"])('refuses literal control characters in %s strings', raw => {
    const code = `yaml\nname: ${raw}\n`
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'yaml.setScalar', path: 'name', value: 'a\x07b' })).toBeNull()
    expect(editor.code).toBe(code)
  })
  it('adds a property to an object inside a block sequence and undoes exactly', () => {
    const code = 'yaml\nusers:\n  - name: Ada # keep\n    role: admin\n  - name: Bob\n'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'yaml.addProperty', path: 'users[0]', key: 'status', value: 'ready' })).not.toBeNull()
    expect(editor.code).toBe('yaml\nusers:\n  - name: Ada # keep\n    role: admin\n    status: "ready"\n  - name: Bob\n')
    expect(editor.undo()).toBe(true)
    expect(editor.code).toBe(code)
  })

  it('refuses a plain scalar that would hide a trailing comment from Mermaid', () => {
    const code = 'yaml\nc: d # note\n'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'yaml.setScalar', path: 'c', value: "it's" })).toBeNull()
    expect(editor.code).toBe(code)
    expect(editor.dispatch({ type: 'yaml.setScalar', path: 'c', value: 'safe' })).not.toBeNull()
    expect(editor.code).toBe('yaml\nc: safe # note\n')
  })
  it('refuses alias graphs without expanding them into user data', () => {
    const graph = Array.from({ length: 40 }, (_, i) => i === 0
      ? 'n0: &n0 [value]'
      : `n${i}: &n${i} [*n${i - 1}, *n${i - 1}]`).join('\n')
    const editor = new MermaidWysiwygEditor({ code: `yaml\n${graph}\n` })
    expect(editor.result.yaml).toBeNull()
    expect(editor.dispatch({ type: 'yaml.setScalar', path: 'n0[0]', value: 'changed' })).toBeNull()
  })
  it.each(['yaml', 'yaml-beta'])('edits one repeated scalar, preserves comments and undoes with %s', header => {
    const code = `${header}\nname: 'same' # keep\nother: 'same'\ncount: 2\n`
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'yaml.setScalar', path: 'other', value: "new's" })).not.toBeNull()
    expect(editor.code).toBe(`${header}\nname: 'same' # keep\nother: 'new''s'\ncount: 2\n`)
    editor.undo()
    expect(editor.code).toBe(code)
    editor.redo()
    expect(editor.code).toBe(`${header}\nname: 'same' # keep\nother: 'new''s'\ncount: 2\n`)
  })

  it('adds a named property to the intended block mapping without touching its comment', () => {
    const code = 'yaml\nrecord:\n  name: value # note\nother: untouched\n'
    const editor = new MermaidWysiwygEditor({ code })
    const result = editor.dispatch({ type: 'yaml.addProperty', path: 'record', key: 'status', value: 'ready' })!
    expect(result.created).toEqual(['json:record.status'])
    expect(editor.code).toBe('yaml\nrecord:\n  name: value # note\n  status: "ready"\nother: untouched\n')
    editor.undo()
    expect(editor.code).toBe(code)
    editor.redo()
    expect(editor.code).toBe('yaml\nrecord:\n  name: value # note\n  status: "ready"\nother: untouched\n')
  })

  it('quotes property names that need it and refuses Mermaid-dropped keys', () => {
    const code = 'yaml\nrecord:\n  name: value\n'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'yaml.addProperty', path: 'record', key: 'user name', value: 'Ada' })?.created).toEqual(['json:record["user name"]'])
    expect(editor.code).toBe('yaml\nrecord:\n  name: value\n  "user name": "Ada"\n')
    editor.undo()
    expect(editor.dispatch({ type: 'yaml.addProperty', path: 'record', key: 'constructor', value: 'v' })).toBeNull()
    expect(editor.code).toBe(code)
    expect(new MermaidWysiwygEditor({ code: 'yaml\nconstructor: value\nother: old\n' }).result.yaml).toBeNull()
  })

  it('adds a list item to the selected sequence', () => {
    const code = 'yaml\nitems:\n  - one\n  - two # note\nother: unchanged\n'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'yaml.addItem', path: 'items', value: 'three' })?.created).toEqual(['json:items[2]'])
    expect(editor.code).toBe('yaml\nitems:\n  - one\n  - two # note\n  - "three"\nother: unchanged\n')
    editor.undo()
    expect(editor.code).toBe(code)
    editor.redo()
    expect(editor.code).toBe('yaml\nitems:\n  - one\n  - two # note\n  - "three"\nother: unchanged\n')
  })

  it('preserves inline collections and block scalar styles when editing an unrelated field', () => {
    const code = 'yaml\ninline: [one, two]\nnotes: |+\n  leave\n\nname: old\n'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'yaml.setScalar', path: 'name', value: 'new' })).not.toBeNull()
    expect(editor.code).toBe(code.replace('name: old', 'name: new'))
    expect(editor.dispatch({ type: 'yaml.setScalar', path: 'notes', value: 'changed' })).toBeNull()
  })

  it('preserves Mermaid directives and YAML comments around the document', () => {
    const code = 'yaml %%{init: {\n  "theme":"default"\n}}%%\naccTitle: Example\naccDescr {\n  Description\n}\ndirection LR\n["a key"]@{ view: collapsed }\n# keep\n"a key":\n  name: old\nother: old # keep too\n'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'yaml.setScalar', path: 'other', value: 'new' })).not.toBeNull()
    expect(editor.code).toBe(code.replace('other: old', 'other: new'))
    editor.undo()
    expect(editor.code).toBe(code)
  })

  it('does not skip Mermaid-like statements after YAML comments begin the body', () => {
    const code = 'yaml\n# comment\ndirection LR\nname: old\n'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.result.yaml).toBeNull()
    expect(editor.dispatch({ type: 'yaml.setScalar', path: 'name', value: 'new' })).toBeNull()
    expect(editor.code).toBe(code)
  })

  it('refuses duplicate keys, aliases and scalar type changes', () => {
    for (const code of ['yaml\na: 1\na: 2\n', 'yaml\na: &x one\nb: *x\n', 'yaml\nTRUE: first\ntrue: second\n']) {
      const editor = new MermaidWysiwygEditor({ code })
      expect(editor.result.yaml).toBeNull()
      expect(editor.dispatch({ type: 'yaml.setScalar', path: 'a', value: 'new' })).toBeNull()
      expect(editor.code).toBe(code)
    }
    const editor = new MermaidWysiwygEditor({ code: 'yaml\ncount: 5\n' })
    expect(editor.dispatch({ type: 'yaml.setScalar', path: 'count', value: 'false' })).toBeNull()
  })

  it('edits a flow collection item without rewriting neighboring bytes', () => {
    const code = 'yaml\nvalues: [one, "two", 3] # keep\n'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'yaml.setScalar', path: 'values[1]', value: 'new' })).not.toBeNull()
    expect(editor.code).toBe('yaml\nvalues: [one, "new", 3] # keep\n')
    editor.undo()
    expect(editor.code).toBe(code)
    expect(editor.dispatch({ type: 'yaml.setScalar', path: 'values[0]', value: 'new, item' })).toBeNull()
    expect(editor.code).toBe(code)
  })

  it('refuses ambiguous plain strings and preserves exact number tokens', () => {
    const code = 'yaml\nname: draft\ncount: 9007199254740992\n'
    const editor = new MermaidWysiwygEditor({ code })
    for (const value of ['true', '12', 'new # comment', 'x: y']) {
      expect(editor.dispatch({ type: 'yaml.setScalar', path: 'name', value })).toBeNull()
      expect(editor.code).toBe(code)
    }
    expect(editor.dispatch({ type: 'yaml.setScalar', path: 'count', value: '9007199254740993' })).not.toBeNull()
    expect(editor.code).toBe(code.replace('9007199254740992', '9007199254740993'))
  })

  it('refuses scalars and keys whose Mermaid type differs from the YAML parser', () => {
    const code = 'yaml\nnumber: 0b10\nother: old\n'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'yaml.setScalar', path: 'number', value: 'text' })).toBeNull()
    expect(editor.dispatch({ type: 'yaml.setScalar', path: 'other', value: '0b10' })).toBeNull()
    expect(editor.code).toBe(code)
    expect(new MermaidWysiwygEditor({ code: 'yaml\n0b10: first\n"2": second\n' }).result.yaml).toBeNull()
  })

  it('preserves CRLF and refuses an insertion beside trailing comments', () => {
    const code = 'yaml\r\nrecord:\r\n  name: value\r\nother: old\r\n'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'yaml.addProperty', path: 'record', key: 'new', value: 'v' })).not.toBeNull()
    expect(editor.code).toBe('yaml\r\nrecord:\r\n  name: value\r\n  new: "v"\r\nother: old\r\n')
    const withComment = new MermaidWysiwygEditor({ code: 'yaml\nrecord:\n  name: value\n  # belongs to previous?\nother: old\n' })
    expect(withComment.dispatch({ type: 'yaml.addProperty', path: 'record', key: 'new', value: 'v' })).toBeNull()
  })

  it('does not change a block scalar when adding a neighboring field', () => {
    const code = 'yaml\nrecord:\n  notes: |+\n    keep\n\nother: old\n'
    const editor = new MermaidWysiwygEditor({ code })
    const before = editor.result.yaml?.nodes.find(node => node.path === 'record.notes')?.value
    const result = editor.dispatch({ type: 'yaml.addProperty', path: 'record', key: 'status', value: 'ready' })
    expect(result).not.toBeNull()
    expect(editor.code).toBe('yaml\nrecord:\n  notes: |+\n    keep\n\n  status: "ready"\nother: old\n')
    expect(editor.result.yaml?.nodes.find(node => node.path === 'record.notes')?.value).toBe(before)
    editor.undo()
    expect(editor.code).toBe(code)
  })

  it('preserves escaped and block strings while editing safe portions', () => {
    const code = 'yaml\nquoted: "a\\nb"\nnotes: >-\n  folded text\nother: old\n'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'yaml.setScalar', path: 'quoted', value: 'a\nc' })).not.toBeNull()
    expect(editor.code).toBe(code.replace('a\\nb', 'a\\nc'))
    editor.undo()
    expect(editor.dispatch({ type: 'yaml.setScalar', path: 'notes', value: 'changed' })).toBeNull()
    expect(editor.dispatch({ type: 'yaml.setScalar', path: 'other', value: 'new' })).not.toBeNull()
    expect(editor.code).toBe(code.replace('other: old', 'other: new'))
  })

  it.each(['😀', '\\U0001F600'])('edits an emoji in double quotes without rewriting adjacent escapes: %s', face => {
    const code = `yaml\nname: "\\x41${face}z" # keep\n`
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'yaml.setScalar', path: 'name', value: 'A😁z' })).not.toBeNull()
    expect(editor.code).toBe('yaml\nname: "\\x41😁z" # keep\n')
    editor.undo()
    expect(editor.code).toBe(code)
  })
})
