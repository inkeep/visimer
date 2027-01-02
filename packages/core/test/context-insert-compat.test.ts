import { expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '../src'

it.each([
  ['quadrantChart\n A: [0.2, 0.2]', 'Custom: [0.8, 0.8]'],
  ['sankey-beta\nA,B,1', 'B,C,2'],
  ['gitGraph\n commit', 'commit id: "Custom"'],
])('keeps explicit custom line insertion for %s', (code, text) => {
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.result.lineItems!.addTemplate).not.toBe('')
  expect(editor.dispatch({ type: 'li.addItem', text })).not.toBeNull()
  expect(editor.code).toContain(text)
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('refuses a legacy append when a cherry-pick names the current branch commit', () => {
  const code = 'gitGraph\n commit id: "Root"\n cherry-pick id: "Root"'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).toBeNull()
  expect(editor.code).toBe(code)
})

it.each([
  ['quadrantChart\n A: [0.2, 0.2]', 'New point: [0.5, 0.5]'],
  ['sankey-beta\nA,B,1', 'Source,Target,10'],
  ['gitGraph\n commit', 'commit\n commit'],
])('preserves a safe unanchored legacy insertion for %s', (code, expected) => {
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.code).toContain(expected)
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it.each([
  'quadrantChart\n A: [0.2, 0.2]',
  'sankey-beta\nA,B,1',
  'gitGraph\n commit',
])('never treats an invalid supplied anchor as unanchored for %s', code => {
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem', after: 'item:999' })).toBeNull()
  expect(editor.dispatch({ type: 'li.addItem', after: '' })).toBeNull()
  expect(editor.code).toBe(code)
})

it.each([['quadrantChart', 'New point: [0.5, 0.5]'], ['gitGraph', 'commit']])('supports the first item in an empty %s', (code, expected) => {
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.code).toContain(expected)
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('keeps an unanchored GitGraph commit on the active branch', () => {
  const code = 'gitGraph\n commit\n branch dev\n commit'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.code).toBe(code + '\n commit')
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('keeps a legacy commit on the receiving branch after an unlabelled merge', () => {
  const code = 'gitGraph\n commit\n branch dev\n commit\n checkout main\n merge dev'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.code).toBe(code + '\n commit')
})

it('chooses unused legacy Sankey placeholders even when a prefix is occupied', () => {
  const code = 'sankey-beta\nSource 2024,Sales,1'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.code).toContain('Source2,Target2,10')
})

it.each([
  ['quadrantChart\n title Hello\n x-axis Low --> High\n y-axis Poor --> Great', 'New point: [0.5, 0.5]'],
  ['gitGraph\n branch dev', 'commit'],
  ['sankey-beta', 'Source,Target,10'],
])('adds a safe first legacy item after declarations in %s', (code, text) => {
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.code).toContain(text)
  expect(editor.code.startsWith(code)).toBe(true)
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('anchors legacy Quadrant insertion to a point, not a trailing class definition', () => {
  const code = 'quadrantChart\n A: [0.2, 0.2]\n classDef highlight color: #ff0000'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.code).toBe('quadrantChart\n A: [0.2, 0.2]\n New point: [0.5, 0.5]\n classDef highlight color: #ff0000')
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('keeps contextual insertion unavailable on a non-point or unborn branch', () => {
  const quadrant = new MermaidWysiwygEditor({ code: 'quadrantChart\n title Hello\n x-axis Low --> High' })
  expect(quadrant.dispatch({ type: 'quadrant.addPoint', after: 'item:1' })).toBeNull()
  const gitgraph = new MermaidWysiwygEditor({ code: 'gitGraph\n branch dev' })
  expect(gitgraph.dispatch({ type: 'gitgraph.addCommit', after: 'item:1' })).toBeNull()
})

it.each([
  '---\nconfig:\n  theme: default\n---\nquadrantChart\n A: [0.2, 0.2]',
  '%%{init: {"theme":"default"}}%%\nquadrantChart\n A: [0.2, 0.2]',
  'quadrantChart\n accTitle: Reach\n A: [0.2, 0.2]',
  'quadrantChart\n accDescr: Reach map\n A: [0.2, 0.2]',
  'gitGraph\n accTitle: History\n commit',
  'gitGraph\n accDescr: History map\n commit',
  'gitGraph\n commit id: "Root"\n branch dev\n commit id: "Work"\n checkout main\n cherry-pick id: "Work"',
  'sankey-beta\nR&D,Sales,1',
])('keeps safe legacy append with metadata or a recognized existing row: %s', code => {
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('does not reuse a Sankey placeholder pair', () => {
  const editor = new MermaidWysiwygEditor({ code: 'sankey-beta\nA,B,1' })
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.code).toContain('Source,Target,10')
  expect(editor.code).toContain('Source2,Target2,10')
})

it('chooses another quadrant position when the legacy center is occupied', () => {
  const code = 'quadrantChart\r\n A: [0.5, 0.5]'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.code).not.toContain('New point: [0.5, 0.5]')
  expect(editor.code).toContain('\r\n New point:')
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('refuses a legacy Sankey placeholder on an unsupported row', () => {
  const code = 'sankey-beta\nA,B,not-a-number'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).toBeNull()
  expect(editor.code).toBe(code)
})
