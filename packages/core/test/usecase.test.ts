import { describe, expect, it } from 'vitest'
import { detectDiagramType, MermaidWysiwygEditor } from '../src'

describe('use case editing', () => {
  const code = 'usecase-beta\n  actor Customer("Buyer")\n  systemBoundary Store["Shop"]\n    Checkout("Pay")\n  end\n  Customer --> Checkout\n'

  it('recognizes both supported headers but not unrelated prefixes', () => {
    expect(detectDiagramType('usecase')?.id).toBe('usecase')
    expect(detectDiagramType('usecase-beta')?.id).toBe('usecase')
    expect(detectDiagramType('usecase-other')).toBeNull()
  })

  it('edits a display label without changing its identifier or references, and undoes exactly', () => {
    const editor = new MermaidWysiwygEditor({ code })
    const actor = editor.result.lineItems!.items.find(item => item.label === 'Buyer')!
    expect(editor.dispatch({ type: 'li.setLabel', itemId: actor.entityId, label: 'Customer' })).toBeTruthy()
    expect(editor.code).toBe(code.replace('"Buyer"', '"Customer"'))
    editor.undo()
    expect(editor.code).toBe(code)
  })

  it('adds a uniquely identified goal inside the selected boundary and undoes exactly', () => {
    const editor = new MermaidWysiwygEditor({ code })
    const boundary = editor.result.lineItems!.items.find(item => item.label === 'Shop')!
    expect(editor.dispatch({ type: 'li.addItem', childOf: boundary.entityId })).toBeTruthy()
    expect(editor.code).toBe(code.replace('  end', '    NewUseCase("New use case")\n  end'))
    editor.undo()
    expect(editor.code).toBe(code)
  })

  it('refuses generic line replacement and deletion rather than breaking references', () => {
    const editor = new MermaidWysiwygEditor({ code })
    const actor = editor.result.lineItems!.items.find(item => item.label === 'Buyer')!
    expect(editor.preview({ type: 'li.setLine', itemId: actor.entityId, text: 'actor Other' })).toBeNull()
    expect(editor.preview({ type: 'li.deleteItem', itemId: actor.entityId })).toBeNull()
    expect(editor.code).toBe(code)
  })

  it('adds an actor next to an actor with a fresh identifier', () => {
    const editor = new MermaidWysiwygEditor({ code })
    const actor = editor.result.lineItems!.items.find(item => item.label === 'Buyer')!
    expect(editor.dispatch({ type: 'li.addItem', after: actor.entityId })).toBeTruthy()
    expect(editor.code).toBe(code.replace('  actor Customer("Buyer")', '  actor Customer("Buyer")\n  actor NewActor("New actor")'))
    editor.undo()
    expect(editor.code).toBe(code)
  })

  it('connects two declared nodes without changing their identifiers', () => {
    const editor = new MermaidWysiwygEditor({ code })
    const actor = editor.result.lineItems!.items.find(item => item.label === 'Buyer')!
    const goal = editor.result.lineItems!.items.find(item => item.label === 'Pay')!
    expect(editor.dispatch({ type: 'li.connect', source: goal.entityId, target: actor.entityId })).toBeTruthy()
    expect(editor.code).toBe(code + 'Checkout --> Customer\n')
    editor.undo()
    expect(editor.code).toBe(code)
  })

  it('gives a bare actor a display label without renaming its references', () => {
    const source = 'usecase\nactor User\nGoal("Goal")\nUser --> Goal\n'
    const editor = new MermaidWysiwygEditor({ code: source })
    const actor = editor.result.lineItems!.items.find(item => item.label === 'User')!
    editor.dispatch({ type: 'li.setLabel', itemId: actor.entityId, label: 'Person' })
    expect(editor.code).toBe(source.replace('actor User\n', 'actor User("Person")\n'))
    editor.undo()
    expect(editor.code).toBe(source)
  })

  it('does not change a bare declaration when its label is unchanged', () => {
    const source = 'usecase\nactor User\n'
    const editor = new MermaidWysiwygEditor({ code: source })
    const actor = editor.result.lineItems!.items[0]
    editor.dispatch({ type: 'li.setLabel', itemId: actor.entityId, label: 'User' })
    expect(editor.code).toBe(source)
    expect(editor.canUndo).toBe(false)
  })

  it('refuses ambiguous declarations and multiline structures', () => {
    for (const source of [
      'usecase\nactor A("First")\nactor A("Second")\n',
      'usecase\nactor A("First")\nactor A@{ type: hollow }\n',
      'usecase\nactor A("Same")\nB("Same")\n',
      'usecase\nactor A("One")\njson Payload@{\n  "name": "One"\n}\n',
      'usecase\nactor A("One")@{ icon: "}"\n  type: normal\n}\n',
      'usecase\nNote("`Open "\nactor Ghost("Viewer")\nclose "`")\n',
      'usecase\nactor Order_system("Person")\nsystemBoundary "Order system"\n  Checkout("Pay")\nend\n',
    ]) {
      expect(new MermaidWysiwygEditor({ code: source }).result.lineItems!.items).toEqual([])
    }
  })

  it('does not expose a goal whose label is repeated on a relationship', () => {
    const source = 'usecase\nactor U\nG("Goal")\nU --> G("Goal")\n'
    const editor = new MermaidWysiwygEditor({ code: source })
    expect(editor.result.lineItems!.items.map(item => item.label)).toEqual(['U'])
    expect(editor.preview({ type: 'li.setLabel', itemId: 'item:2', label: 'Changed' })).toBeNull()
    expect(editor.code).toBe(source)
  })

  it('does not expose an actor repeated in an actor relationship or list', () => {
    for (const tail of ['actor A --> Goal', 'actor A, B']) {
      const source = `usecase\nactor A("Buyer")\nGoal("Pay")\n${tail}\n`
      const editor = new MermaidWysiwygEditor({ code: source })
      expect(editor.result.lineItems!.items.some(item => item.label === 'Buyer')).toBe(false)
      expect(editor.preview({ type: 'li.setLabel', itemId: 'item:1', label: 'Changed' })).toBeNull()
    }
  })

  it('keeps actor labels and stereotypes distinct from actor declarations', () => {
    const editor = new MermaidWysiwygEditor({ code: 'usecase\nactor Customer(Customer service)\nactor Analyst(*Analyst*)\nactor A <<Customer>>\n' })
    expect(editor.result.lineItems!.items.map(item => item.label)).toEqual(['Customer service', '*Analyst*', 'A'])
  })

  it('refuses a bare goal also declared with metadata on a relationship', () => {
    for (const tail of ['G <<Core>>', 'G@{ business: true }', 'G:::important', 'U --> G@{ business: true }', 'U --> G <<Core>>']) {
      const editor = new MermaidWysiwygEditor({ code: `usecase\nactor U\nG\n${tail}\n` })
      expect(editor.result.lineItems!.items.some(item => item.label === 'G')).toBe(false)
    }
  })

  it('ignores quoted comment text when adding an actor', () => {
    const editor = new MermaidWysiwygEditor({ code: 'usecase\n%% "Research & Development"\nactor A("Buyer")\n' })
    const actor = editor.result.lineItems!.items[0]
    expect(editor.preview({ type: 'li.addItem', after: actor.entityId })).not.toBeNull()
  })

  it('chooses fresh identifiers and labels when similar names already exist', () => {
    const source = 'usecase\nactor A("Buyer")\nactor NewActor("New  actor")\nsystemBoundary Store["Shop"]\n  NewUseCase("New use case")\nend\n'
    const editor = new MermaidWysiwygEditor({ code: source })
    const actor = editor.result.lineItems!.items.find(item => item.label === 'Buyer')!
    editor.dispatch({ type: 'li.addItem', after: actor.entityId })
    expect(editor.code).toContain('actor NewActor2("New actor 2")')
    const boundary = editor.result.lineItems!.items.find(item => item.label === 'Shop')!
    editor.dispatch({ type: 'li.addItem', childOf: boundary.entityId })
    expect(editor.code).toContain('NewUseCase2("New use case 2")')
  })

  it('refuses additions when markup makes rendered labels ambiguous', () => {
    const source = 'usecase\nactor A("Buyer")\nactor B("New<br/>actor")\n'
    const editor = new MermaidWysiwygEditor({ code: source })
    const actor = editor.result.lineItems!.items.find(item => item.label === 'Buyer')!
    expect(editor.preview({ type: 'li.addItem', after: actor.entityId })).toBeNull()
    expect(editor.code).toBe(source)
  })

  it('preserves CRLF when adding inside a boundary', () => {
    const source = code.replaceAll('\n', '\r\n')
    const editor = new MermaidWysiwygEditor({ code: source })
    const boundary = editor.result.lineItems!.items.find(item => item.label === 'Shop')!
    editor.dispatch({ type: 'li.addItem', childOf: boundary.entityId })
    expect(editor.code).toBe(source.replace('  end', '    NewUseCase("New use case")\r\n  end'))
    editor.undo()
    expect(editor.code).toBe(source)
  })

  it('preserves unquoted label whitespace and quotes reserved syntax', () => {
    const source = 'usecase\nactor A(  Buyer  )\nA --> Goal\n'
    const editor = new MermaidWysiwygEditor({ code: source })
    const actor = editor.result.lineItems!.items[0]
    editor.dispatch({ type: 'li.setLabel', itemId: actor.entityId, label: 'Shop -- customer' })
    expect(editor.code).toBe(source.replace('Buyer', '"Shop -- customer"'))
    editor.undo()
    expect(editor.code).toBe(source)
  })
})
