import { expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '../src'

const source = 'wardley-beta\n  title Strategy\n  anchor Customer [0.90, 0.95]\n  component API [0.60, 0.40] (build)\n  component Database [0.30, 0.75]\n  Customer -> API\n  API -> Database\n  evolve API 0.80\n'
const editor = (code = source) => new MermaidWysiwygEditor({ code })
const item = (ed: MermaidWysiwygEditor, label: string) => ed.result.lineItems!.items.find(row => row.label === label)!.entityId

it.each(['wardley-beta', 'wardley'])('recognizes %s', header => {
  expect(editor(source.replace('wardley-beta', header)).result.typeInfo?.id).toBe('wardley')
  expect(editor(source.replace('wardley-beta', `${header}%% note`)).result.typeInfo?.id).toBe('wardley')
})

it('renames only the selected component and its exact dependencies and evolution references', () => {
  const ed = editor()
  expect(ed.dispatch({ type: 'li.setLabel', itemId: item(ed, 'API'), label: 'Service' })).not.toBeNull()
  expect(ed.code).toBe(source.replace('component API ', 'component Service ').replace('Customer -> API', 'Customer -> Service').replace('API -> Database', 'Service -> Database').replace('evolve API ', 'evolve Service '))
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(source)
  expect(ed.redo()).toBe(true)
  expect(ed.code).toBe(source.replace('component API ', 'component Service ').replace('Customer -> API', 'Customer -> Service').replace('API -> Database', 'Service -> Database').replace('evolve API ', 'evolve Service '))
})

it('adds a valid component at a nearby position without touching links or evolution', () => {
  const ed = editor()
  expect(ed.dispatch({ type: 'li.addItem', after: item(ed, 'API') })).not.toBeNull()
  expect(ed.code).toBe(source.replace('  component API [0.60, 0.40] (build)\n', '  component API [0.60, 0.40] (build)\n  component New component [0.75, 0.55]\n'))
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(source)
})

it('chooses a different position when a nearby component occupies the first choice', () => {
  const code = source.replace('  component Database', '  component Cache [0.75, 0.55]\n  component Database')
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.addItem', after: item(ed, 'API') })).not.toBeNull()
  expect(ed.code).toContain('  component New component [0.45, 0.55]')
})

it('avoids the current evolution marker when placing a new component', () => {
  const code = source + '  component Other [0.75, 0.10]\n  evolve Other 0.55\n'
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.addItem', after: item(ed, 'API') })).not.toBeNull()
  expect(ed.code).toContain('component New component [0.45, 0.55]')
})

it('ignores superseded evolution markers and uses an available position', () => {
  const code = source + '  component Other [0.75, 0.10]\n  evolve Other 0.55\n  evolve Other 0.90\n'
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.addItem', after: item(ed, 'API') })).not.toBeNull()
  expect(ed.code).toContain('component New component [0.75, 0.55]')
})

it('uses a clear cardinal position when diagonals are unavailable', () => {
  const code = 'wardley-beta\n  component A [0.05, 0.05]\n  component B [0.20, 0.20]\n'
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.addItem', after: item(ed, 'A') })).not.toBeNull()
  expect(ed.code).toContain('component New component [0.05, 0.20]')
})

it('refuses insertion when every nearby position is occupied', () => {
  const code = source + '  component One [0.75, 0.55]\n  component Two [0.45, 0.55]\n  component Three [0.75, 0.25]\n  component Four [0.45, 0.25]\n  component Five [0.60, 0.55]\n  component Six [0.60, 0.25]\n  component Seven [0.75, 0.40]\n  component Eight [0.45, 0.40]\n'
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.addItem', after: item(ed, 'API') })).toBeNull()
  expect(ed.code).toBe(code)
})

it('chooses an unused generated component name', () => {
  const code = source + '  component New component [0.10, 0.10]\n  component New component2 [0.10, 0.30]\n'
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.addItem', after: item(ed, 'API') })).not.toBeNull()
  expect(ed.code).toContain('component New component3 [0.75, 0.55]')
})

it('refuses ambiguous names, unsupported pipelines and unrestricted deletion', () => {
  const duplicate = editor(source + '  component API [0.20, 0.20]\n')
  expect(duplicate.result.lineItems).toBeNull()
  expect(editor(source + '  pipeline API {\n    component X [0.5]\n  }\n').result.lineItems).toBeNull()
  const ed = editor()
  expect(ed.dispatch({ type: 'li.setLabel', itemId: item(ed, 'API'), label: 'Database' })).toBeNull()
  expect(ed.dispatch({ type: 'li.deleteItem', itemId: item(ed, 'API') })).toBeNull()
  expect(ed.code).toBe(source)
})

it('preserves quoting, comments, similar names and CRLF while updating exact references', () => {
  const code = ['wardley-beta', '  title API', '  component "API" [0.60, 0.40] %% API stays in comment', '  component APIClient [0.30, 0.75]', '  "API" -> APIClient; API is a label', '  evolve API 0.80', ''].join('\r\n')
  const ed = editor(code)
  expect(ed.result.lineItems!.items.find(row => row.label === 'API')?.text).toBe('component "API" [0.60, 0.40] %% API stays in comment')
  expect(ed.dispatch({ type: 'li.setLabel', itemId: item(ed, 'API'), label: 'Service' })).not.toBeNull()
  expect(ed.code).toBe(code.replace('component "API"', 'component "Service"').replace('"API" -> APIClient', '"Service" -> APIClient').replace('evolve API ', 'evolve Service '))
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(code)
})

it('preserves CRLF on insertion and refuses names that would change grammar', () => {
  const code = source.replace(/\n/g, '\r\n')
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.setLabel', itemId: item(ed, 'API'), label: 'Invalid -> name' })).toBeNull()
  expect(ed.dispatch({ type: 'li.addItem', after: item(ed, 'API') })).not.toBeNull()
  expect(ed.code).toBe(code.replace('  component API [0.60, 0.40] (build)\r\n', '  component API [0.60, 0.40] (build)\r\n  component New component [0.75, 0.55]\r\n'))
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(code)
})

it('maps source offsets to the component and refuses unsafe coordinates and statements', () => {
  const ed = editor()
  expect(ed.entityAt(source.indexOf('component API') + 10)).toBe(item(ed, 'API'))
  expect(editor(source.replace('[0.60, 0.40]', '[1.60, 0.40]')).result.lineItems).toBeNull()
  expect(editor(source + '  note "API" [0.5, 0.5]\n').result.lineItems).toBeNull()
  expect(editor(source + '  accDescr {\n    API\n  }\n').result.lineItems).toBeNull()
  expect(editor(source.replace('title Strategy', 'title Strategy\rAPI -> Customer')).result.lineItems).toBeNull()
})

it('does not spend quadratic time scanning long whitespace before a delimiter', () => {
  const code = `wardley-beta\n component API${' '.repeat(20000)}[0.5, 0.4]\n`
  expect(editor(code).result.lineItems?.items).toHaveLength(1)
}, 1000)

it.each(['buyer', 'build', 'marketplace', 'notebook', 'accTitle'])('quotes the lexer-sensitive name %s in every reference', label => {
  const code = source.replace('Customer -> API', 'Customer -> "API"')
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.setLabel', itemId: item(ed, 'API'), label })).not.toBeNull()
  expect(ed.code).toBe(code.replace('component API ', `component "${label}" `).replace('Customer -> "API"', `Customer -> "${label}"`).replace('API -> Database', `"${label}" -> Database`).replace('evolve API ', `evolve "${label}" `))
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(code)
})

it('handles internal hyphens without confusing arrows', () => {
  const code = source.replace('API', 'end-user').replace('Customer -> API', 'Customer -> end-user').replace('API -> Database', 'end-user -> Database').replace('evolve API', 'evolve end-user')
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.setLabel', itemId: item(ed, 'end-user'), label: 'real-time processing' })).not.toBeNull()
  expect(ed.code).toBe(code.replaceAll('end-user', 'real-time processing'))
})

it('refuses compact arrows whose unquoted source absorbs a dash', () => {
  const code = 'wardley-beta\n component A-Team [0.5, 0.4]\n component B [0.3, 0.7]\n A-Team-->B\n'
  const ed = editor(code)
  expect(ed.result.lineItems).toBeNull()
  expect(ed.code).toBe(code)
})

it('accepts ordinary names beginning with wardley inside the map', () => {
  const code = 'wardley-beta\n component wardleyService [0.5, 0.4]\n'
  expect(editor(code).result.lineItems?.items[0]?.label).toBe('wardleyService')
})

it('refuses directives inside the map rather than losing hidden statements', () => {
  const code = source + '%%{init: {}}%% API -> Customer\n'
  const ed = editor(code)
  expect(ed.result.lineItems).toBeNull()
  expect(ed.dispatch({ type: 'li.setLabel', itemId: 'item:3', label: 'Service' })).toBeNull()
  expect(ed.code).toBe(code)
  expect(editor(source.replace('wardley-beta', 'wardley-beta %%{init: {}}%% API -> Customer')).result.lineItems).toBeNull()
  expect(editor(source.replace('component API [0.60, 0.40] (build)', 'component API [0.60, 0.40] (build) %%{init: {}}%% API -> Customer')).result.lineItems).toBeNull()
})

it('keeps arrows in title and evolution metadata distinct from dependencies', () => {
  const code = source.replace('title Strategy', 'title Now -> API\n  evolution Genesis -> API')
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.setLabel', itemId: item(ed, 'API'), label: 'Service' })).not.toBeNull()
  expect(ed.code).toContain('title Now -> API\n  evolution Genesis -> API')
})

it('preserves tab indentation when inserting a component', () => {
  const code = source.replaceAll('  ', '\t')
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.addItem', after: item(ed, 'API') })).not.toBeNull()
  expect(ed.code).toBe(code.replace('\tcomponent API [0.60, 0.40] (build)\n', '\tcomponent API [0.60, 0.40] (build)\n\tcomponent New component [0.75, 0.55]\n'))
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(code)
})

it('adds a dependency only between distinct unconnected declared nodes', () => {
  const ed = editor()
  const api = item(ed, 'API'), customer = item(ed, 'Customer'), database = item(ed, 'Database')
  expect(ed.dispatch({ type: 'li.connect', source: api, target: api })).toBeNull()
  expect(ed.dispatch({ type: 'li.connect', source: api, target: database })).toBeNull()
  expect(ed.dispatch({ type: 'li.connect', source: database, target: customer })).not.toBeNull()
  expect(ed.code).toBe(source + 'Database -> Customer\n')
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(source)
})

it('retains quoted endpoints and CRLF when connecting', () => {
  const code = ['wardley-beta', '  component "buyer" [0.6, 0.4]', '  component Database [0.3, 0.7]', ''].join('\r\n')
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.connect', source: item(ed, 'buyer'), target: item(ed, 'Database') })).not.toBeNull()
  expect(ed.code).toBe(code + '"buyer" -> Database\r\n')
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(code)
})

it('connects after a source without a final newline', () => {
  const code = 'wardley-beta\n component A [0.5, 0.4]\n component B [0.3, 0.7]'
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.connect', source: item(ed, 'A'), target: item(ed, 'B') })).not.toBeNull()
  expect(ed.code).toBe(code + '\nA -> B')
})

it('ignores frontmatter when checking dependencies and evolution positions', () => {
  const code = '---\ntitle: |\n  A -> B\n  evolve A 0.55\n---\nwardley-beta\n component A [0.60, 0.40]\n component B [0.30, 0.75]\n B -> A\n'
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.connect', source: item(ed, 'A'), target: item(ed, 'B') })).not.toBeNull()
  expect(ed.code).toBe(code + 'A -> B\n')
  const placement = editor('---\ntitle: |\n  evolve B 0.55\n---\nwardley-beta\n component A [0.60, 0.40]\n component B [0.75, 0.10]\n')
  expect(placement.dispatch({ type: 'li.addItem', after: item(placement, 'A') })).not.toBeNull()
  expect(placement.code).toContain('component New component [0.75, 0.55]')
})

it('refuses connections between coincident components', () => {
  const code = 'wardley-beta\n component A [0.5, 0.5]\n component B [0.50, 0.50] label [20, 10]\n'
  const ed = editor(code)
  expect(ed.result.lineItems?.connectable).toBe(false)
  expect(ed.dispatch({ type: 'li.connect', source: item(ed, 'A'), target: item(ed, 'B') })).toBeNull()
  expect(ed.code).toBe(code)
})

it('reports when no new connection can be created', () => {
  expect(editor('wardley-beta\n component A [0.5, 0.5]\n').result.lineItems?.connectable).toBe(false)
  const code = 'wardley-beta\n component A [0.5, 0.5]\n component B [0.6, 0.6]\n A -> B\n B -> A\n'
  expect(editor(code).result.lineItems?.connectable).toBe(false)
  expect(editor(code.replace(' B -> A\n', '')).result.lineItems?.connectable).toBe(true)
})

it('changes one coordinate without modifying references or other component data', () => {
  const ed = editor()
  const id = item(ed, 'API')
  expect(ed.dispatch({ type: 'li.setPosition', itemId: id, axis: 'visibility', value: '0.75' })).not.toBeNull()
  expect(ed.code).toBe(source.replace('[0.60, 0.40]', '[0.75, 0.40]'))
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(source)
  expect(ed.dispatch({ type: 'li.setPosition', itemId: id, axis: 'evolution', value: '1' })).not.toBeNull()
  expect(ed.code).toBe(source.replace('[0.60, 0.40]', '[0.60, 1.0]'))
  expect(ed.undo()).toBe(true)
  for (const value of ['-0.1', '1.1', 'NaN', '0.5, 0.2', '']) {
    expect(ed.dispatch({ type: 'li.setPosition', itemId: id, axis: 'visibility', value })).toBeNull()
  }
  expect(ed.dispatch({ type: 'li.setPosition', itemId: id, axis: 'visibility', value: 0.75 as unknown as string })).toBeNull()
  expect(ed.code).toBe(source)
})

it('refuses position changes that hide a dependency or evolution marker', () => {
  const code = 'wardley-beta\n component A [0.5, 0.4]\n component B [0.5, 0.7]\n A -> B\n evolve A 0.8\n'
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.setPosition', itemId: item(ed, 'A'), axis: 'evolution', value: '0.7' })).toBeNull()
  expect(ed.dispatch({ type: 'li.setPosition', itemId: item(ed, 'A'), axis: 'evolution', value: '0.8' })).toBeNull()
  expect(ed.code).toBe(code)
})

it('changes a quoted component coordinate without touching its offset or comment', () => {
  const code = 'wardley-beta\n component "API Gateway" [0.60, 0.40] label [-20, 10] (buy) %% keep\n'
  const ed = editor(code)
  expect(ed.dispatch({ type: 'li.setPosition', itemId: item(ed, 'API Gateway'), axis: 'evolution', value: '0.8' })).not.toBeNull()
  expect(ed.code).toBe(code.replace('[0.60, 0.40]', '[0.60, 0.8]'))
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(code)
})
