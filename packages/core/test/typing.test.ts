import { expect, it } from 'vitest'
import { applyEdits, editLabelSource, labelDisplayText, MermaidWysiwygEditor, type EditorOp } from '../src'

const code = 'flowchart LR\nA[Customer order] --> B'
const rename = (label: string): EditorOp => ({ type: 'renameNode', id: 'A', label })

it('streams live edits, then undoes and redoes the entire rename at once', () => {
  const ed = new MermaidWysiwygEditor({ code, coalesceMs: 0 })
  let pane = code
  const changes: string[] = []
  ed.on('change', e => {
    pane = applyEdits(pane, e.edits).text
    changes.push(pane)
    expect(pane).toBe(e.code)
  })
  const edit = ed.beginEdit()
  edit.update(rename('First (draft)'))
  edit.update(rename('Final'))
  expect(edit.commit()).toBe(true)
  const final = 'flowchart LR\nA[Final] --> B'
  expect(changes).toEqual(['flowchart LR\nA["First (draft)"] --> B', final])
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(code)
  expect(ed.canUndo).toBe(false)
  expect(ed.redo()).toBe(true)
  expect(ed.code).toBe(final)
  expect(edit.abort()).toBe(false)
})

it.each(['abort', 'reset'] as const)('removes abandoned previews and restores prior undo/redo on %s', outcome => {
  const ed = new MermaidWysiwygEditor({ code })
  ed.dispatch(rename('Earlier'))
  ed.dispatch(rename('Future'))
  ed.undo()
  ed.setSelection(['node:A'])
  const edit = ed.beginEdit()
  edit.update(rename('Earlier abandoned'))
  expect(ed.code).toContain('Earlier abandoned')
  if (outcome === 'abort') expect(edit.abort()).toBe(true)
  else {
    edit.update(null)
    edit.commit()
  }
  expect(ed.selection).toEqual(['node:A'])
  expect(ed.code).toContain('A[Earlier]')
  ed.undo()
  expect(ed.code).toBe(code)
  ed.redo()
  ed.redo()
  expect(ed.code).toContain('A[Future]')
  expect(ed.canRedo).toBe(false)
})

it('invalidates live edits on a host change or another session, even after undo', () => {
  const ed = new MermaidWysiwygEditor({ code })
  const first = ed.beginEdit()
  const second = ed.beginEdit()
  expect(first.update(rename('stale'))).toBeNull()
  second.update(rename('live'))
  ed.setCode(ed.code + '\nB --> Host')
  expect(second.abort()).toBe(false)
  expect(ed.code).toContain('Host')
  ed.undo()
  expect(second.update(rename('stale'))).toBeNull()
  expect(ed.code).toContain('A[live]')
  ed.undo()
  expect(ed.code).toBe(code)
})

it.each([
  ['classDiagram', 'cl.renameClass', 'class Duck', 'Duck --> Fish', '+fly()'],
  ['erDiagram', 'er.renameEntity', 'Duck', 'Duck ||--o{ Fish : sees', 'string name'],
] as const)('keeps spaces in %s names and edits the alias again without renaming references', (header, type, decl, rel, child) => {
  for (const block of ['', '\n' + decl + ' {\n  ' + child + '\n}']) {
    const source = header + '\n' + rel + block
    const ed = new MermaidWysiwygEditor({ code: source })
    ed.dispatch({ type, id: 'Duck', name: 'Duck plus several more words' })
    expect(ed.code).toContain(decl + '["Duck plus several more words"]')
    expect(ed.code).toContain(rel)
    const label = () => ed.result.classGraph?.classById.get('Duck')?.label ?? ed.result.er?.entityById.get('Duck')?.label
    expect(label()).toBe('Duck plus several more words')
    ed.dispatch({ type, id: 'Duck', name: 'Drake' })
    expect(label()).toBe('Drake')
    expect(ed.code).toContain(decl + '["Drake"]')
    expect(ed.code).toContain(rel)
    if (block) expect(ed.code).toContain(child)
    ed.undo()
    ed.undo()
    expect(ed.code).toBe(source)
  }
})

it.each([
  ['classDiagram\nclass Duck', 'cl.renameClass'],
  ['erDiagram\nDuck', 'er.renameEntity'],
] as const)('refuses unrepresentable %s names instead of stripping characters', (source, type) => {
  const ed = new MermaidWysiwygEditor({ code: source })
  expect(ed.dispatch({ type, id: 'Duck', name: 'Duck"]\nBad' })).toBeNull()
  expect(ed.code).toBe(source)
})

it.each([
  ['He said #quot;hi#quot; & left', 'He said "hi" & left', 'He said "hey" & left', 'He said #quot;hey#quot; & left'],
  ['Fish &amp; chips #9829;', 'Fish & chips ♥', 'More Fish & chips ♥!', 'More Fish &amp; chips #9829;!'],
  ['<b>Bold</b> and <i>it</i>', 'Bold and it', 'Bold and it now', '<b>Bold</b> and <i>it</i> now'],
  ['<strong>Bold</strong> and <em>it</em>', 'Bold and it', 'Gold and it', '<strong>Gold</strong> and <em>it</em>'],
  ['  padded  label  ', 'padded label', 'padded label!', '  padded  label!  '],
  ['one<br />two', 'one\ntwo', 'one\ntwo\nthree', 'one<br />two<br/>three'],
  ['Go &#x1F680;', 'Go 🚀', 'Go ♥', 'Go ♥'],
  ['Test', 'Test', 'Test "it"', 'Test #quot;it#quot;'],
])('edits the displayed text of %s without normalizing untouched markup', (source, display, edited, expected) => {
  expect(labelDisplayText(source)).toBe(display)
  expect(editLabelSource(source, display, display)).toBe(source)
  const encoded = editLabelSource(source, display, edited)
  expect(encoded).toBe(expected)
  expect(labelDisplayText(encoded)).toBe(edited)
})

it('retains both formatting boundaries when replacing text across runs', () => {
  const source = '<b>First</b> then <i>Second</i>'
  const encoded = editLabelSource(source, 'First then Second', 'Fir plus cond')
  expect(encoded).toContain('</b>')
  expect(encoded).toContain('<i>')
  expect(labelDisplayText(encoded)).toBe('Fir plus cond')
})

it('emits only the changed source range inside a quoted label', () => {
  const source = 'flowchart LR\nA["Say #quot;yes#quot;"] --> B'
  const ed = new MermaidWysiwygEditor({ code: source })
  const result = ed.dispatch(rename('Say #quot;yes!#quot;'))
  const start = source.indexOf('yes') + 3
  expect(result?.edits).toEqual([{ start, end: start, text: '!' }])
  expect(ed.code).toBe(source.replace('yes', 'yes!'))
})

it('retains formatted words between two independent edits', () => {
  const source = '<b>Bold</b> and <i>it</i>'
  expect(editLabelSource(source, 'Bold and it', 'Now Bold and it too')).toBe('Now <b>Bold</b> and <i>it</i> too')
  expect(editLabelSource(source, 'Bold and it', 'Cold and is')).toBe('<b>Cold</b> and <i>is</i>')
})
