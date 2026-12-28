import { expect, it } from 'vitest'
import { editLabelSource, labelDisplayText, MermaidWysiwygEditor, type EditorOp } from '../src'

const required: [string, EditorOp][] = [
  ['flowchart LR\nA[Title] --> B', { type: 'renameNode', id: 'A', label: '' }],
  ['flowchart LR\nA --> B', { type: 'renameNode', id: 'A', label: '   ' }],
  ['flowchart LR\nsubgraph group [Title]\nA\nend', { type: 'renameSubgraph', id: 'group', title: '' }],
  ['flowchart LR\nsubgraph group\nA\nend', { type: 'renameSubgraph', id: 'group', title: '  ' }],
]

const edgeLabel: EditorOp = { type: 'setEdgeLabel', edgeId: 'edge:A->B#0', label: '' }
it.each<[string, EditorOp, string]>([
  ['flowchart LR\nA -->|yes| B', edgeLabel, 'flowchart LR\nA --> B'],
  ['flowchart LR\nA ---->|yes| B', edgeLabel, 'flowchart LR\nA ----> B'],
  ['flowchart LR\nA -- yes ---> B', edgeLabel, 'flowchart LR\nA ---> B'],
  ['flowchart LR\nA -. "yes" ..-> B', edgeLabel, 'flowchart LR\nA -..-> B'],
  ['flowchart LR\nA <== yes ==> B', edgeLabel, 'flowchart LR\nA <==> B'],
  ['flowchart LR\nA e1@-->|yes| B --> C', edgeLabel, 'flowchart LR\nA e1@--> B --> C'],
  ['stateDiagram-v2\nA --> B : go', { type: 'st.setTransitionLabel', transId: 'trans:A->B#0', label: '' }, 'stateDiagram-v2\nA --> B'],
  ['classDiagram\nA "1" --> "*" B : eats', { type: 'cl.setRelationLabel', relId: 'rel:A->B#0', label: '' }, 'classDiagram\nA "1" --> "*" B'],
  ['sequenceDiagram\nA->>+B: hi', { type: 'seq.setEventText', eventId: 'event:1', text: '' }, 'sequenceDiagram\nA->>+B: '],
  ['erDiagram\nA ||--o{ B : knows', { type: 'er.setRelationLabel', relId: 'erel:A->B#0', label: '' }, 'erDiagram\nA ||--o{ B : ""'],
])('clears the optional label in %s and restores it with one undo', (code, op, cleared) => {
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.dispatch(op)).not.toBeNull()
  expect(ed.code).toBe(cleared)
  expect(ed.dispatch('text' in op ? { ...op, text: 'again' } : { ...op, label: 'again' } as EditorOp)).not.toBeNull()
  expect(ed.code).toContain('again')
  ed.undo()
  ed.undo()
  expect(ed.code).toBe(code)
})

it.each(required)('refuses a blank required label in %s without history', (code, op) => {
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.dispatch(op)).toBeNull()
  expect(ed.code).toBe(code)
  expect(ed.canUndo).toBe(false)
})

it.each([
  ['<b>not bold</b>', '#lt;b#gt;not bold#lt;/b#gt;'],
  ['#quot;', '#35;quot;'],
  ['&amp;', '#38;amp;'],
  ['&#9829;', '#38;#35;9829;'],
])('prints typed %s literally alongside existing markup', (literal, escaped) => {
  const source = '<b>Bold</b> #quot;hello#quot; &amp; #9829;'
  const display = 'Bold "hello" & ♥'
  const next = display + ' ' + literal
  const result = editLabelSource(source, display, next)
  expect(result).toBe(source + ' ' + escaped)
  expect(labelDisplayText(result)).toBe(next)
  expect(editLabelSource(result, next, next + '!')).toBe(result + '!')
})

it.each(['$$x^2$$', 'Before $$y^{3}$$ after', 'fa:fa-car Car', 'fas:fa-bell Bell'])('keeps inline syntax in a subgraph title: %s', title => {
  const code = 'flowchart TD\n subgraph S["Caption"]\n A\n end'
  const editor = new MermaidWysiwygEditor({ code })
  editor.dispatch({ type: 'renameSubgraph', id: 'S', title })
  expect(editor.code).toBe(code.replace('Caption', () => title))
})

it.each([
  ['X&Y', 'X&regY', 'X#38;regY'],
  ['R&D', 'R&copyD', 'R#38;copyD'],
  ['a&co py', 'a&copy', 'a#38;copy'],
  ['R&regal', 'R&reg', 'R#38;reg'],
  ['R&D', 'R&D team', 'R&D team'],
  ['R&D team', 'R&D', 'R&D'],
  ['R&D', 'Our R&D', 'Our R&D'],
  ['R& D', 'R& big D', 'R& big D'],
  ['$$a&b$$', '$$a&cb$$', '$$a&cb$$'],
])('writes an ampersand of %s as a code only where the edit joins it: %s', (source, edited, written) => {
  expect(editLabelSource(source, source, edited)).toBe(written)
})

it('keeps the ampersand a bracket is typed after', () => {
  const ed = new MermaidWysiwygEditor({ code: 'gitGraph\n  commit id: "p&q"' })
  ed.dispatch({ type: 'li.setLabel', itemId: 'item:1', label: 'p&](q' })
  expect(ed.code).toBe('gitGraph\n  commit id: "p#38;#93;(q"')
})

it.each(['`Edit **me** now x`', '`New *it **both** it* end`', '`Say "hi" **now**`', '`a &amp; **b**<br>two`', '`q #quot;x#quot;`'])('writes a Markdown subgraph title as Markdown: %s', title => {
  const code = 'flowchart TD\n subgraph S["`Edit **me** now`"]\n A\n end'
  const editor = new MermaidWysiwygEditor({ code })
  editor.dispatch({ type: 'renameSubgraph', id: 'S', title })
  expect(editor.code).toBe(code.replace('`Edit **me** now`', () => title.replaceAll('"', '#quot;')))
  expect(editor.canUndo).toBe(true)
})

const er = 'erDiagram\n  CUSTOMER {\n    string   email PK "Full name"\n    date created\n  }'

it.each([
  ['type', 'varchar(50)', 'varchar(50)   email PK "Full name"'],
  ['name', 'address', 'string   address PK "Full name"'],
  ['key', 'FK, UK', 'string   email FK, UK "Full name"'],
  ['key', '', 'string   email "Full name"'],
  ['comment', 'Personal address', 'string   email PK "Personal address"'],
  ['comment', 'a"b', 'string   email PK "a#quot;b"'],
  ['comment', '', 'string   email PK'],
] as const)('edits the ER %s cell alone to %s', (cell, value, row) => {
  const ed = new MermaidWysiwygEditor({ code: er })
  const entity = () => ed.result.er!.entities[0]
  expect(entity().attributes[0].cells).toEqual({ type: 'string', name: 'email', key: 'PK', comment: 'Full name' })
  ed.dispatch({ type: 'er.setAttributeCell', id: 'CUSTOMER', attrLine: 2, cell, value })
  expect(ed.code).toBe(er.replace('string   email PK "Full name"', row))
  expect(entity().attributes).toHaveLength(2)
  expect(entity().attributes[0].cells?.[cell]).toBe(value)
  ed.undo()
  expect(ed.code).toBe(er)
})

it('adds absent key and comment cells in grammar order', () => {
  const ed = new MermaidWysiwygEditor({ code: er })
  const row = { type: 'er.setAttributeCell', id: 'CUSTOMER', attrLine: 3 } as const
  ed.dispatch({ ...row, cell: 'comment', value: 'Creation date' })
  ed.dispatch({ ...row, cell: 'key', value: 'UK' })
  expect(ed.code).toBe(er.replace('date created', 'date created UK "Creation date"'))
})

it.each([
  ['name', 'email with spaces'], ['name', ''], ['type', 'int extra'], ['type', 'FK'],
  ['key', 'none'], ['key', 'PK with spaces'], ['comment', 'full\nname'],
] as const)('rejects an invalid ER %s cell %s without creating another row', (cell, value) => {
  const ed = new MermaidWysiwygEditor({ code: er })
  expect(ed.dispatch({ type: 'er.setAttributeCell', id: 'CUSTOMER', attrLine: 2, cell, value })).toBeNull()
  expect(ed.code).toBe(er)
  expect(ed.canUndo).toBe(false)
})

it('rejects raw attribute edits that would parse as multiple attributes', () => {
  const ed = new MermaidWysiwygEditor({ code: er })
  expect(ed.dispatch({ type: 'er.setAttributeText', id: 'CUSTOMER', attrLine: 2, text: 'string email PK with spaces' })).toBeNull()
  expect(ed.code).toBe(er)
})

it.each(['class Bank {\n  +deposit(amount) bool\n}', 'Bank : +deposit(amount) bool'])(
  'keeps display punctuation out of class method source in %s', body => {
    const code = 'classDiagram\n' + body
    const ed = new MermaidWysiwygEditor({ code })
    const member = ed.result.classGraph!.classes[0].members[0]
    ed.dispatch({ type: 'cl.setMemberText', id: 'Bank', memberLine: member.lineIndex, text: '+deposit(amount) : bool with spaces' })
    expect(ed.code).toBe(code.replace('bool', 'bool with spaces'))
    expect(member.displayText).toBe('+deposit(amount) : bool')
    expect(ed.result.classGraph!.classes[0].members[0].displayText).toBe('+deposit(amount) : bool with spaces')
  },
)

it('edits only the selected state note, preserving owner, position and duplicate text', () => {
  const code = 'stateDiagram-v2\n[*] --> Idle\nIdle --> Busy\nnote right of Idle : waits here\nnote left of Busy\n  waits here\nend note'
  const ed = new MermaidWysiwygEditor({ code })
  const notes = ed.result.state!.notes
  expect(notes.map(n => [n.entityId, n.owner, n.side, n.text])).toEqual([
    ['note:Idle:right:0', 'Idle', 'right', 'waits here'],
    ['note:Busy:left:0', 'Busy', 'left', 'waits here'],
  ])
  const noteId = notes[1].entityId
  expect(ed.entityAt(code.lastIndexOf('waits'))).toBe(noteId)
  ed.setSelection([noteId])
  ed.dispatch({ type: 'st.setNoteText', noteId, text: 'working hard' })
  expect(ed.code).toBe(code.replace('  waits here', '  working hard'))
  expect(ed.selection).toEqual([noteId])
  expect(ed.dispatch({ type: 'st.setNoteText', noteId, text: 'end note\nIdle --> Lost' })).toBeNull()
  ed.undo()
  expect(ed.code).toBe(code)
  ed.dispatch({ type: 'st.setNoteText', noteId: notes[0].entityId, text: 'waiting' })
  expect(ed.code).toBe(code.replace(': waits here', ': waiting'))
})

it('edits only the label of a journey task, section and title', () => {
  const code = 'journey\n  title Day\n  section Work\n    Work  :  5: Me, Cat'
  const ed = new MermaidWysiwygEditor({ code })
  for (const [itemId, label] of [['item:1', 'Long day'], ['item:2', 'Office'], ['item:3', 'Write docs']]) {
    ed.dispatch({ type: 'li.setJourneyLabel', itemId, label })
  }
  expect(ed.code).toBe('journey\n  title Long day\n  section Office\n    Write docs  :  5: Me, Cat')
  expect(ed.dispatch({ type: 'li.setJourneyLabel', itemId: 'item:3', label: 'Task: 1' })).toBeNull()
})

it('quotes multiword ER relation labels, and reads the label without quoting', () => {
  const code = 'erDiagram\n C ||--o{ O : places\n O ||--|{ L : contains'
  const ed = new MermaidWysiwygEditor({ code })
  const relId = 'erel:O->L#0'
  ed.dispatch({ type: 'er.setRelationLabel', relId, label: 'contains many items' })
  expect(ed.code).toBe(code.replace('contains', '"contains many items"'))
  expect(ed.result.er?.relations[1].label).toBe('contains many items')
  ed.undo()
  ed.dispatch({ type: 'er.setRelationLabel', relId, label: 'Two"\nlines' })
  expect(ed.code).toBe(code.replace('contains', '"Two#quot;<br/>lines"'))
  ed.undo()
  expect(ed.code).toBe(code)
})

it.each(['many', 'one', 'to', '1'])('quotes ER relationship label %s even when it is a grammar token', label => {
  const ed = new MermaidWysiwygEditor({ code: 'erDiagram\nA ||--o{ B : places' })
  ed.dispatch({ type: 'er.setRelationLabel', relId: 'erel:A->B#0', label })
  expect(ed.code).toBe('erDiagram\nA ||--o{ B : "' + label + '"')
})

it('protects note delimiters and refuses injection into journey tasks', () => {
  const state = new MermaidWysiwygEditor({ code: 'stateDiagram-v2\n[*] --> Idle\nnote right of Idle: waits' })
  state.dispatch({ type: 'st.setNoteText', noteId: 'note:Idle:right:0', text: 'wait: more' })
  expect(state.code).toContain('note right of Idle: wait#58; more')
  expect(state.result.state?.notes[0].text).toBe('wait: more')
  const journey = new MermaidWysiwygEditor({ code: 'journey\nsection Work\nTask: 5: Me' })
  for (const label of ['%% hidden', 'Task #2', 'Title changed', 'Other: 1']) {
    expect(journey.dispatch({ type: 'li.setJourneyLabel', itemId: 'item:2', label })).toBeNull()
  }
})

it('escapes entity-looking text typed in ER cells and relationships', () => {
  const ed = new MermaidWysiwygEditor({ code: 'erDiagram\n A ||--o{ B : sees\n A {\n  string name "Old"\n }' })
  const text = 'Old #quot; &amp;'
  ed.dispatch({ type: 'er.setRelationLabel', relId: 'erel:A->B#0', label: text })
  ed.dispatch({ type: 'er.setAttributeCell', id: 'A', attrLine: 3, cell: 'comment', value: text })
  expect(ed.code.match(/Old #35;quot; #38;amp;/g)).toHaveLength(2)
  expect(ed.result.er?.relations[0].label).toBe(text)
  expect(ed.result.er?.entities[0].attributes[0].cells?.comment).toBe(text)
})

it('refuses adding a multi-row attribute through the raw API', () => {
  const ed = new MermaidWysiwygEditor({ code: er })
  expect(ed.dispatch({ type: 'er.addAttribute', id: 'CUSTOMER', text: 'string email PK with spaces' })).toBeNull()
  expect(ed.code).toBe(er)
})
