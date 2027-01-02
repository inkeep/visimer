import { expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '../src'
import { SAMPLES } from '../../../apps/js-playground/src/samples'

it('adds distinct series sized to the shipped six-axis Radar sample', () => {
  const code = SAMPLES.find(sample => sample.typeId === 'radar')!.code
  const editor = new MermaidWysiwygEditor({ code })
  const itemId = editor.result.lineItems!.items.find(item => item.text.startsWith('curve '))!.entityId
  const added = editor.dispatch({ type: 'li.addRadarSeries', itemId })
  expect(added?.created).toEqual([editor.result.lineItems!.items.at(-1)!.entityId])
  expect(editor.code).toContain('curve new1["New series"]{0, 0, 0, 0, 0, 0}')
  expect(editor.dispatch({ type: 'li.addRadarSeries', itemId })).not.toBeNull()
  expect(editor.code).toContain('curve new2["New series 2"]{0, 0, 0, 0, 0, 0}')
  expect(editor.undo()).toBe(true)
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('supports grouped axes and multiline curves within configured bounds', () => {
  const code = 'radar-beta\r\n  axis a["A"], b["B"]\r\n  axis c["C"], d["D"]\r\n  curve old["Old"]{\r\n    2, 3,\r\n    4, 5\r\n  }\r\n  min 2\r\n  max 8\r\n'
  const editor = new MermaidWysiwygEditor({ code })
  const itemId = editor.result.lineItems!.items.find(item => item.text.startsWith('axis '))!.entityId
  expect(editor.dispatch({ type: 'li.addRadarSeries', itemId })).not.toBeNull()
  expect(editor.code).toBe(code + '  curve new1["New series"]{2, 2, 2, 2}\r\n')
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('refuses ambiguous axes and unanchored defaults', () => {
  const code = 'radar-beta\naxis a["A"], a["Again"]\ncurve x["X"]{1, 2}\n'
  const editor = new MermaidWysiwygEditor({ code })
  const itemId = editor.result.lineItems!.items[0].entityId
  expect(editor.dispatch({ type: 'li.addItem' })).toBeNull()
  expect(editor.dispatch({ type: 'li.addRadarSeries', itemId })).toBeNull()
  expect(editor.code).toBe(code)
})

it('preserves safe bare defaults, explicit text and invalid-anchor refusal', () => {
  const code = 'radar-beta\naxis a["A"], b["B"], c["C"], d["D"]\nmin 0\nmax 4\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.result.lineItems?.addTemplate).toBe('curve new1["New series"]{0, 0, 0, 0}')
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.code).toContain('curve new2["New series 2"]{0, 0, 0, 0}')
  expect(editor.dispatch({ type: 'li.addItem', after: '' })).toBeNull()
  expect(editor.dispatch({ type: 'li.addItem', childOf: '' })).toBeNull()
  expect(editor.dispatch({ type: 'li.addItem', after: 'item:999' })).toBeNull()
  expect(editor.dispatch({ type: 'li.addItem', text: 'curve custom["Custom"]{1, 1, 1, 1}' })).not.toBeNull()
  expect(editor.code).toContain('curve custom["Custom"]{1, 1, 1, 1}')
})

it.each([
  'radar-beta\naxis a["A"], b["B"]\ncurve x["X"]{1}\n',
  'radar-beta\naxis a["A"], b["A"]\n',
  'radar-beta\naxis a["A"], b["B"]\n%% note\raxis c["C"]\n',
  'radar-beta\naxis a["A"], b["B"]\n%%{init: {}}%% axis c["C"]\n',
  'radar-beta\naxis a["A"], b["B"]\nmin 5\nmax 2\n',
  'radar-beta\naxis a["A"], b["B"]\nmin -3\nmax 4\n',
  'radar-beta\naxis a["A"], b["B"]\ncurve x["X"]{01, 2}\n',
  'radar-beta\naxis a["A"], b["B"]\nshowLegend false\n',
  'radar-beta\naxis a["A"], b["B"]\naccDescr { description } axis c["C"]\n',
  'radar-beta\naxis a["A"], b["B"]\ncurve x["#78;ew series"]{1, 2}\n',
])('refuses ambiguous Radar source: %s', code => {
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.result.lineItems?.addTemplate).toBe('')
  expect(editor.dispatch({ type: 'li.addItem' })).toBeNull()
  expect(editor.code).toBe(code)
})

it('accepts named values and grouped curves without changing existing bytes', () => {
  const code = 'radar\naxis a["A"], b["B"], c["C"]\ncurve x["X"]{a: 1, b: 2, c: 3}, y["Y"]{1, 2, 3}\n'
  const editor = new MermaidWysiwygEditor({ code })
  const itemId = editor.result.lineItems!.items[0].entityId
  expect(editor.dispatch({ type: 'li.addRadarSeries', itemId })).not.toBeNull()
  expect(editor.code).toBe(code + 'curve new1["New series"]{0, 0, 0}\n')
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('accepts whitespace-separated named values without guessing joined tokens', () => {
  const code = 'radar-beta\naxis a["A"], b["B"], c["C"]\ncurve x["X"]{a 1, b 2, c 3}\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.code).toBe(code + 'curve new1["New series"]{0, 0, 0}\n')
})

it.each(['a1, b2, c3', `${'a'.repeat(100_000)} b c, 2, 3`])('refuses malformed named values without guessing: %.30s', entries => {
  const code = `radar-beta\naxis a["A"], b["B"], c["C"]\ncurve x["X"]{${entries}}\n`
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).toBeNull()
  expect(editor.code).toBe(code)
})

it('creates a nonzero scale when an axis-only Radar has no maximum', () => {
  const code = 'radar-beta\naxis a["A"], b["B"], c["C"]\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.code).toBe(code + 'curve new1["New series"]{1, 1, 1}\n')
})

it('does not give a new series the title caption', () => {
  const code = 'radar-beta\ntitle New series\naxis a["A"], b["B"], c["C"]\ncurve x["X"]{1, 2, 3}\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.code).toBe(code + 'curve new2["New series 2"]{0, 0, 0}\n')
})

it('avoids a frontmatter title while retaining unrelated frontmatter', () => {
  const code = '---\ntitle: New series\nconfig:\n  theme: default\n---\nradar-beta\naxis a["A"], b["B"], c["C"]\ncurve x["X"]{1, 2, 3}\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.code).toBe(code + 'curve new2["New series 2"]{0, 0, 0}\n')
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('refuses a complex frontmatter title rather than guessing its caption', () => {
  const code = '---\ntitle: >-\n  New series\n---\nradar-beta\naxis a["A"], b["B"], c["C"]\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).toBeNull()
  expect(editor.code).toBe(code)
})

it('refuses an inline frontmatter mapping with an unscanned title', () => {
  const code = '---\n{ title: New series }\n---\nradar-beta\naxis a["A"], b["B"], c["C"]\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).toBeNull()
  expect(editor.code).toBe(code)
})

it.each(['  title: New series', 'title:\n  New series', 'title: New\n  series'])('refuses an ambiguous frontmatter title: %s', title => {
  const code = `---\n${title}\n---\nradar-beta\naxis a["A"], b["B"], c["C"]\ncurve x["X"]{1, 2, 3}\n`
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).toBeNull()
  expect(editor.code).toBe(code)
})

it('honors grouped Radar options when initializing values', () => {
  const code = 'radar-beta\naxis a["A"], b["B"], c["C"]\nmin 2, max 10, ticks 5, showLegend true\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.code).toBe(code + 'curve new1["New series"]{2, 2, 2}\n')
})

it('retains the exact minimum token rather than rounding a positive bound', () => {
  const code = 'radar-beta\naxis a["A"], b["B"], c["C"]\nmin 0.1000000000000000001, max 1\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.code).toBe(code + 'curve new1["New series"]{0.1000000000000000001, 0.1000000000000000001, 0.1000000000000000001}\n')
})

it('accepts a grouped curve whose later values span lines', () => {
  const code = 'radar-beta\naxis a["A"], b["B"], c["C"]\ncurve x["X"]{1, 2, 3}, y["Y"]{\n  2, 3,\n  4\n}\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.code).toBe(code + 'curve new1["New series"]{0, 0, 0}\n')
})

it('accepts distinct axis and curve namespaces and spaced labels', () => {
  const code = 'radar-beta\naxis a ["Art"], b ["Biology"], c ["Chemistry"]\ncurve a ["Alice"]{1, 2, 3}\n'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).not.toBeNull()
  expect(editor.code).toBe(code + 'curve new1["New series"]{0, 0, 0}\n')
})
