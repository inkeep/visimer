import { describe, expect, it } from 'vitest'
import { detectDiagramType, MermaidWysiwygEditor } from '../src'

describe('C4 beta', () => {
  const code = 'c4-beta container\nperson customer "Customer"\nsoftwareSystem bank "Bank" {\n  container api "API" "Service"\n}\ncustomer --> api : "Uses" "HTTPS"\n'

  it('recognizes the beta header without treating classic C4 as beta', () => {
    expect(detectDiagramType('c4-beta')?.id).toBe('c4beta')
    expect(detectDiagramType('c4-beta context')?.id).toBe('c4beta')
    expect(detectDiagramType('c4-beta%% comment')?.id).toBe('c4beta')
    expect(detectDiagramType('c4-beta-other')).toBeNull()
    expect(detectDiagramType('C4Context')?.id).toBe('c4')
  })

  it('reads a label adjacent to its identifier', () => {
    const editor = new MermaidWysiwygEditor({ code: 'c4-beta%% comment\nperson buyer"Buyer"\n' })
    expect(editor.result.lineItems!.items[0].label).toBe('Buyer')
    editor.dispatch({ type: 'li.setLabel', itemId: 'item:1', label: 'Customer' })
    expect(editor.code).toBe('c4-beta%% comment\nperson buyer"Customer"\n')
  })

  it('renames only the display label, preserving identifiers, references and undo', () => {
    const editor = new MermaidWysiwygEditor({ code })
    const item = editor.result.lineItems!.items.find(row => row.label === 'API')!
    expect(editor.dispatch({ type: 'li.setLabel', itemId: item.entityId, label: 'Service API' })).not.toBeNull()
    expect(editor.code).toBe(code.replace('"API"', '"Service API"'))
    editor.undo()
    expect(editor.code).toBe(code)
  })

  it('adds an element inside the selected system boundary and undoes it', () => {
    const editor = new MermaidWysiwygEditor({ code })
    const item = editor.result.lineItems!.items.find(row => row.label === 'Bank')!
    expect(editor.dispatch({ type: 'li.addItem', childOf: item.entityId })).not.toBeNull()
    expect(editor.code).toBe(code.replace('}', '  container newContainer "New container"\n}'))
    editor.undo()
    expect(editor.code).toBe(code)
  })

  it('refuses generic deletion and line replacement', () => {
    const editor = new MermaidWysiwygEditor({ code })
    const item = editor.result.lineItems!.items.find(row => row.label === 'API')!
    expect(editor.preview({ type: 'li.deleteItem', itemId: item.entityId })).toBeNull()
    expect(editor.preview({ type: 'li.setLine', itemId: item.entityId, text: 'container other "Other"' })).toBeNull()
  })

  it('adds a person beside a person and connects declared elements', () => {
    const editor = new MermaidWysiwygEditor({ code })
    const person = editor.result.lineItems!.items.find(row => row.label === 'Customer')!
    expect(editor.dispatch({ type: 'li.addItem', after: person.entityId })).not.toBeNull()
    expect(editor.code).toContain('person newPerson "New person"')
    editor.undo()
    const target = editor.result.lineItems!.items.find(row => row.label === 'API')!
    expect(editor.preview({ type: 'li.connect', source: person.entityId, target: target.entityId })).toBeNull()
    expect(editor.dispatch({ type: 'li.connect', source: target.entityId, target: person.entityId })).not.toBeNull()
    expect(editor.code).toBe(code + 'api --> customer\n')
    editor.undo()
    expect(editor.code).toBe(code)
  })

  it('keeps classic C4 separately editable', () => {
    const editor = new MermaidWysiwygEditor({ code: 'C4Context\nPerson(user, "User")\n' })
    expect(editor.result.typeInfo?.id).toBe('c4')
    expect(editor.result.lineItems?.items[0].label).toBe('User')
  })

  it('preserves quotes, metadata and comments and refuses duplicate identities', () => {
    const source = "c4-beta context\n  person user 'User' 'Description' :::external %% comment\n  softwareSystem app \"App\"\n  user --> app : \"Uses\"\n"
    const editor = new MermaidWysiwygEditor({ code: source })
    const user = editor.result.lineItems!.items.find(item => item.label === 'User')!
    editor.dispatch({ type: 'li.setLabel', itemId: user.entityId, label: 'Buyer' })
    expect(editor.code).toBe(source.replace("'User'", "'Buyer'"))
    editor.undo()
    expect(editor.code).toBe(source)
    const duplicate = new MermaidWysiwygEditor({ code: 'c4-beta\nperson a "One"\nperson a "Two"\n' })
    expect(duplicate.result.lineItems!.items).toEqual([])
    const collision = new MermaidWysiwygEditor({ code: 'c4-beta\nperson a "One"\nperson b "Two"\n' })
    expect(collision.preview({ type: 'li.setLabel', itemId: 'item:1', label: 'Two' })).toBeNull()
  })

  it('adds at the end of a nested boundary without moving surrounding text', () => {
    const source = 'c4-beta container\nsoftwareSystem sys "System" {\n  group web "Web" {\n    container api "API"\n  }\n}\n'
    const editor = new MermaidWysiwygEditor({ code: source })
    const group = editor.result.lineItems!.items.find(item => item.label === 'Web')!
    editor.dispatch({ type: 'li.addItem', childOf: group.entityId })
    expect(editor.code).toBe(source.replace('  }', '    container newContainer "New container"\n  }'))
    editor.undo()
    expect(editor.code).toBe(source)
  })

  it.each([
    ['context', 'softwareSystem', 'New system'],
    ['container', 'container', 'New container'],
    ['component', 'component', 'New component'],
    ['dynamic', 'softwareSystem', 'New system'],
    ['deployment', 'infrastructureNode', 'New infrastructure'],
  ])('adds a view-appropriate child in %s', (view, kind, label) => {
    const code = `c4-beta ${view}\ngroup parent "Parent" {\n}\n`
    const editor = new MermaidWysiwygEditor({ code })
    const parent = editor.result.lineItems!.items[0]
    expect(editor.dispatch({ type: 'li.addItem', childOf: parent.entityId })).not.toBeNull()
    expect(editor.code).toContain(`${kind} new${kind[0].toUpperCase() + kind.slice(1)} "${label}"`)
    editor.undo()
    expect(editor.code).toBe(code)
  })

  it('refuses edits to stale, unknown or ambiguous targets', () => {
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.preview({ type: 'li.setLabel', itemId: 'item:999', label: 'Wrong' })).toBeNull()
    expect(editor.preview({ type: 'li.addItem', childOf: 'item:3' })).toBeNull()
    expect(editor.preview({ type: 'li.connect', source: 'item:1', target: 'item:999' })).toBeNull()
    expect(editor.code).toBe(code)
  })

  it('retains the quote delimiter and permits the other quote', () => {
    const source = 'c4-beta\nperson user "Buyer"\n'
    const editor = new MermaidWysiwygEditor({ code: source })
    expect(editor.dispatch({ type: 'li.setLabel', itemId: 'item:1', label: "Bank's customer" })).not.toBeNull()
    expect(editor.code).toBe(source.replace('Buyer', "Bank's customer"))
    editor.undo()
    expect(editor.code).toBe(source)
  })

  it('chooses children from the parent kind and copies sibling indentation', () => {
    const source = 'c4-beta component\nsoftwareSystem sys "System" {\n\tcontainer api "API"\n}\n'
    const editor = new MermaidWysiwygEditor({ code: source })
    expect(editor.dispatch({ type: 'li.addItem', childOf: 'item:1' })).not.toBeNull()
    expect(editor.code).toBe(source.replace('}', '\tcontainer newContainer "New container"\n}'))
  })

  it('allows repeated interactions in dynamic views', () => {
    const source = 'c4-beta dynamic\ncontainer a "A"\ncontainer b "B"\n1: a --> b : "Asks"\n'
    const editor = new MermaidWysiwygEditor({ code: source })
    expect(editor.dispatch({ type: 'li.connect', source: 'item:1', target: 'item:2' })).not.toBeNull()
    expect(editor.code).toBe(source + 'a --> b\n')
  })

  it('recognizes reverse and bidirectional existing relations', () => {
    for (const relation of ['b <-- a', 'b <--> a', 'b --- a']) {
      const source = `c4-beta\nperson a "A"\nsoftwareSystem b "B"\n${relation}\n`
      const editor = new MermaidWysiwygEditor({ code: source })
      expect(editor.preview({ type: 'li.connect', source: 'item:1', target: 'item:2' })).toBeNull()
    }
  })

  it.each(['group g "Group" {}', 'group g "Group"'])('adds the first child to %s', line => {
    const source = `c4-beta container\n${line}\n`
    const editor = new MermaidWysiwygEditor({ code: source })
    expect(editor.dispatch({ type: 'li.addItem', childOf: 'item:1' })).not.toBeNull()
    expect(editor.code).toBe('c4-beta container\ngroup g "Group" {\n  container newContainer "New container"\n}\n')
    editor.undo()
    expect(editor.code).toBe(source)
  })

  it('adds inside a boundary with a comment on its closing brace', () => {
    const source = 'c4-beta container\ngroup g "Group" {\n} %% end\n'
    const editor = new MermaidWysiwygEditor({ code: source })
    editor.dispatch({ type: 'li.addItem', childOf: 'item:1' })
    expect(editor.code).toBe(source.replace('} %% end', '  container newContainer "New container"\n} %% end'))
  })

  it('does not expose labels ambiguous after whitespace normalization', () => {
    const editor = new MermaidWysiwygEditor({ code: 'c4-beta\nperson a "Buyer"\nperson b " Buyer "\n' })
    expect(editor.result.lineItems!.items).toEqual([])
  })

  it('adds two children after a nested group with fresh names', () => {
    const source = 'c4-beta container\nsoftwareSystem sys "System" {\n  group web "Web" {\n    container api "API"\n  }\n}\n'
    const editor = new MermaidWysiwygEditor({ code: source })
    editor.dispatch({ type: 'li.addItem', childOf: 'item:1' })
    editor.dispatch({ type: 'li.addItem', childOf: 'item:1' })
    expect(editor.code).toBe(source.replace('\n}\n', '\n  container newContainer "New container"\n  container newContainer2 "New container 2"\n}\n'))
    editor.undo(); editor.undo()
    expect(editor.code).toBe(source)
  })
})
