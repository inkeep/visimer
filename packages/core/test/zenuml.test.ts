import { describe, expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '../src'

interface CpuTime { user: number; system: number }
declare const process: { threadCpuUsage(since?: CpuTime): CpuTime }

describe('ZenUML flat interactions', () => {
  const code = 'zenuml\n  @Actor Alice as "Buyer"\n  Bob\n  Alice->Bob: Hello\n  Bob->Alice: Reply\n'

  it('renames a participant alias without changing references and undoes exactly', () => {
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.result.lineItems?.items.map(item => item.label)).toEqual(['Buyer', 'Bob', 'Hello', 'Reply'])
    expect(editor.dispatch({ type: 'li.setLabel', itemId: 'item:1', label: 'Customer' })).not.toBeNull()
    expect(editor.code).toBe(code.replace('"Buyer"', '"Customer"'))
    editor.undo()
    expect(editor.code).toBe(code)
  })

  it('edits a message and inserts another at the selected position', () => {
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'li.setLabel', itemId: 'item:3', label: 'Purchase' })).not.toBeNull()
    expect(editor.code).toBe(code.replace('Hello', 'Purchase'))
    editor.undo()
    expect(editor.dispatch({ type: 'li.addItem', after: 'item:3' })).not.toBeNull()
    expect(editor.code).toBe(code.replace('  Bob->Alice', '  Alice->Bob: New message\n  Bob->Alice'))
    editor.undo()
    expect(editor.code).toBe(code)
  })

  it('adds a participant beside a declared participant', () => {
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'li.addItem', after: 'item:2' })).not.toBeNull()
    expect(editor.code).toBe(code.replace('  Alice->Bob', '  NewParticipant\n  Alice->Bob'))
    editor.undo()
    expect(editor.code).toBe(code)
  })

  it('preserves bare identifiers and refuses a replacement that breaks an unquoted alias', () => {
    const source = 'zenuml\nAlice as Buyer\nBob\nAlice->Bob: Hi\n'
    const editor = new MermaidWysiwygEditor({ code: source })
    expect(editor.preview({ type: 'li.setLabel', itemId: 'item:1', label: 'New buyer' })).toBeNull()
    expect(editor.preview({ type: 'li.setLabel', itemId: 'item:1', label: '42' })).toBeNull()
    expect(editor.preview({ type: 'li.setLabel', itemId: 'item:1', label: 'new' })).toBeNull()
    expect(editor.dispatch({ type: 'li.setLabel', itemId: 'item:2', label: 'Seller' })).not.toBeNull()
    expect(editor.code).toBe(source.replace('Bob\n', 'Bob as "Seller"\n'))
    editor.undo()
    expect(editor.code).toBe(source)
  })

  it('retains spaces inside a quoted alias and standard Mermaid comments', () => {
    const source = 'zenuml\n%% comment\nAlice as " Buyer "\nBob\nAlice->Bob: Hi\n'
    const editor = new MermaidWysiwygEditor({ code: source })
    expect(editor.result.typeInfo?.capability).toBe('edit')
    expect(editor.result.lineItems?.items[0].label).toBe('Buyer')
    expect(editor.dispatch({ type: 'li.setLabel', itemId: 'item:2', label: 'Customer' })).not.toBeNull()
    expect(editor.code).toBe(source.replace(' Buyer ', ' Customer '))
    editor.undo()
    expect(editor.code).toBe(source)
  })

  it('accepts tabs as message separator whitespace', () => {
    const source = 'zenuml\nA\nB\nA->B:\tHello\n'
    const editor = new MermaidWysiwygEditor({ code: source })
    expect(editor.result.typeInfo?.capability).toBe('edit')
    expect(editor.dispatch({ type: 'li.setLabel', itemId: 'item:3', label: 'Hi' })).not.toBeNull()
    expect(editor.code).toBe(source.replace('Hello', 'Hi'))
  })

  it('refuses a long message with a line separator promptly', () => {
    const start = process.threadCpuUsage()
    const editor = new MermaidWysiwygEditor({ code: `zenuml\nA\nB\nA->B:${' '.repeat(100_000)}x\u2028y\n` })
    expect(editor.result.typeInfo?.capability).toBe('render')
    const { user, system } = process.threadCpuUsage(start)
    expect((user + system) / 1000).toBeLessThan(1000)
  })

  it('reads a long internal run of spaces without backtracking', () => {
    const start = process.threadCpuUsage()
    const editor = new MermaidWysiwygEditor({ code: `zenuml\nA\nB\nA->B: x${' '.repeat(100_000)}y\n` })
    expect(editor.result.typeInfo?.capability).toBe('edit')
    const { user, system } = process.threadCpuUsage(start)
    expect((user + system) / 1000).toBeLessThan(1000)
  })

  it('preserves comments, indentation, CRLF, references and redo', () => {
    const source = 'zenuml\r\n  // keep this\r\n  Alice as "Buyer"\r\n  Bob\r\n  Alice -> Bob : Hello\r\n'
    const editor = new MermaidWysiwygEditor({ code: source })
    expect(editor.dispatch({ type: 'li.setLabel', itemId: 'item:2', label: 'Customer' })).not.toBeNull()
    expect(editor.code).toBe(source.replace('Buyer', 'Customer'))
    expect(editor.undo()).toBe(true)
    expect(editor.code).toBe(source)
    expect(editor.redo()).toBe(true)
    expect(editor.code).toBe(source.replace('Buyer', 'Customer'))
  })

  it('updates capability when source changes between supported and nested forms', () => {
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.result.typeInfo?.capability).toBe('edit')
    editor.setCode('zenuml\nAlice\nAlice.call()\n', 'external')
    expect(editor.result.typeInfo?.capability).toBe('render')
    expect(editor.result.lineItems?.items).toEqual([])
    editor.setCode(code, 'external')
    expect(editor.result.typeInfo?.capability).toBe('edit')
    expect(editor.result.lineItems?.items).toHaveLength(4)
  })

  it.each(['Hello Bob, how are you?', "What's up", 'Get order (id)', 'état 你好', 'GET /orders', 'a: b', 'x = 1; y', 'say "hi"'])('edits ordinary message text: %s', label => {
    const source = `zenuml\nAlice\nBob\nAlice->Bob: ${label}\n`
    const editor = new MermaidWysiwygEditor({ code: source })
    expect(editor.result.typeInfo?.capability).toBe('edit')
    expect(editor.result.lineItems?.items[2].label).toBe(label)
    expect(editor.dispatch({ type: 'li.setLabel', itemId: 'item:3', label: `${label}!` })).not.toBeNull()
    expect(editor.code).toBe(source.replace(label, `${label}!`))
    editor.undo()
    expect(editor.code).toBe(source)
  })

  it.each(['a // comment', 'a %% comment', 'a <tag>', 'a &amp; b', 'a { b', 'say "hi', 'a\u2028b'])('refuses potentially special message syntax: %s', label => {
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.preview({ type: 'li.setLabel', itemId: 'item:3', label })).toBeNull()
    expect(new MermaidWysiwygEditor({ code: `zenuml\nAlice\nBob\nAlice->Bob: ${label}\n` }).result.typeInfo?.capability).toBe('render')
  })

  it.each([
    'zenuml\nAlice->Bob: Hello\n',
    'zenuml\nAlice\nBob\nAlice->Bob: Hi\nAlice->Bob: Hi\n',
    'zenuml\nAlice\nAlice\nAlice->Alice: Hi\n',
    'zenuml\nAlice as "Same"\nBob as "Same"\nAlice->Bob: Hi\n',
    'zenuml\nAlice as 42\nBob\nAlice->Bob: Hi\n',
    'zenuml\nAlice as new\nBob\nAlice->Bob: Hi\n',
    'zenuml\nAlice\nBob\nAlice.method() {\n Bob->Alice: Hi\n}\n',
    'zenuml\nAlice\nBob\nAlice->Bob: Hi\n// comment\nBob.method()\n',
  ])('refuses ambiguous or unsupported source', source => {
    const editor = new MermaidWysiwygEditor({ code: source })
    expect(editor.result.typeInfo?.capability).toBe('render')
    expect(editor.result.lineItems?.items).toEqual([])
    expect(editor.preview({ type: 'li.addItem', after: 'item:1' })).toBeNull()
    expect(editor.code).toBe(source)
  })
})
