import { describe, expect, it } from 'vitest'
import { MermaidWysiwygEditor, parse } from '../src'

const SEQ = `sequenceDiagram
  participant Alice
  actor Bob
  Alice->>Bob: Hello Bob
  Bob-->>Alice: I am good
  Note over Alice: thinking
  Bob-)Alice: async bye
`

describe('sequence parsing', () => {
  it('parses participants, messages, notes', () => {
    const r = parse(SEQ)
    expect(r.typeInfo?.id).toBe('sequence')
    const g = r.sequence!
    expect(g.participants.map((p) => p.id)).toEqual(['Alice', 'Bob'])
    expect(g.participantById.get('Bob')!.ptype).toBe('actor')
    expect(g.events).toHaveLength(4)
    const [m1, m2, note, m3] = g.events
    expect(m1.kind).toBe('message')
    expect(m1.kind === 'message' && m1.stmt.op).toBe('->>')
    expect(m2.kind === 'message' && m2.stmt.op).toBe('-->>')
    expect(note.kind).toBe('note')
    expect(note.kind === 'note' && note.stmt.placement).toBe('over')
    expect(m3.kind === 'message' && m3.stmt.op).toBe('-)')
  })

  it('parses aliases, extended types, autonumber, implicit participants', () => {
    const code = `sequenceDiagram
  autonumber
  participant A as Alice Smith
  participant DB@{ "type" : "database" }
  A->>DB: query
  DB-->>C: forward
`
    const g = parse(code).sequence!
    expect(g.autonumber.enabled).toBe(true)
    expect(g.participantById.get('A')!.label).toBe('Alice Smith')
    expect(g.participantById.get('DB')!.ptype).toBe('database')
    expect(g.participantById.get('C')).toBeTruthy() // implicit
  })
})

describe('sequence ops', () => {
  it('adds a typed participant before its alias and selects the id, not the displayed name', () => {
    const ed = new MermaidWysiwygEditor({ code: 'sequenceDiagram' })
    const added = ed.dispatch({ type: 'seq.addParticipant', name: 'H as Human', ptype: 'database' })
    expect(ed.code).toBe('sequenceDiagram\n  participant H@{ "type" : "database" } as Human')
    expect(added?.created).toEqual(['participant:H'])
  })

  it('keeps an inline alias when switching between extended and plain participants', () => {
    const code = 'sequenceDiagram\n  participant H@{ "alias": "Human, Reader", "type": "database" }\n  H->>B: hello'
    const ed = new MermaidWysiwygEditor({ code })
    ed.dispatch({ type: 'seq.setParticipantType', id: 'H', ptype: 'queue' })
    expect(ed.code).toBe(code.replace('database', 'queue'))
    ed.dispatch({ type: 'seq.setParticipantType', id: 'H', ptype: 'actor' })
    expect(ed.code).toBe(code.replace('participant', 'actor').replace(', "type": "database"', ''))
    expect(ed.result.sequence!.participantById.get('H')).toMatchObject({ ptype: 'actor', label: 'Human, Reader' })
    ed.dispatch({ type: 'seq.setParticipantType', id: 'H', ptype: 'control' })
    expect(ed.result.sequence!.participantById.get('H')).toMatchObject({ ptype: 'control', label: 'Human, Reader' })
    ed.dispatch({ type: 'seq.renameParticipant', id: 'H', name: 'Reader' })
    expect(ed.code).toContain('"alias": "Reader"')
    expect(ed.code).toContain('H->>B: hello')
  })

  it('keeps the alias and stable participant id when adding, changing and removing a type', () => {
    const code = 'sequenceDiagram\n  participant H  as  Human Reader\n  H->>B: hello'
    const ed = new MermaidWysiwygEditor({ code })
    ed.dispatch({ type: 'seq.setParticipantType', id: 'H', ptype: 'database' })
    expect(ed.code).toBe(code.replace('H  as', 'H@{ "type" : "database" }  as'))
    expect(ed.result.sequence!.participantById.get('H')).toMatchObject({ label: 'Human Reader', ptype: 'database' })
    ed.dispatch({ type: 'seq.setParticipantType', id: 'H', ptype: 'queue' })
    expect(ed.code).toBe(code.replace('H  as', 'H@{ "type" : "queue" }  as'))
    ed.dispatch({ type: 'seq.setParticipantType', id: 'H', ptype: 'participant' })
    expect(ed.code).toBe(code)
  })

  it('setParticipantType swaps keyword and attrs', () => {
    const ed = new MermaidWysiwygEditor({ code: SEQ })
    ed.dispatch({ type: 'seq.setParticipantType', id: 'Alice', ptype: 'actor' })
    expect(ed.code).toContain('actor Alice')
    ed.dispatch({ type: 'seq.setParticipantType', id: 'Alice', ptype: 'database' })
    expect(ed.code).toContain('participant Alice@{ "type" : "database" }')
    ed.dispatch({ type: 'seq.setParticipantType', id: 'Alice', ptype: 'participant' })
    expect(ed.code).toContain('participant Alice\n')
    expect(ed.code).not.toContain('@{')
  })

  it('addMessage inserts after a given event (lifeline + insertion point)', () => {
    const ed = new MermaidWysiwygEditor({ code: SEQ })
    const first = ed.result.sequence!.events[0]
    ed.dispatch({ type: 'seq.addMessage', source: 'Alice', target: 'Alice', afterEvent: first.entityId, text: 'self check' })
    const lines = ed.code.split('\n')
    expect(lines[4]).toBe('  Alice->>Alice: self check')
    expect(lines[5]).toBe('  Bob-->>Alice: I am good')
  })

  it('addNote and toggleAutonumber', () => {
    const ed = new MermaidWysiwygEditor({ code: SEQ })
    ed.dispatch({ type: 'seq.addNote', participant: 'Bob', placement: 'right of', text: 'hmm' })
    expect(ed.code).toContain('Note right of Bob: hmm')
    ed.dispatch({ type: 'seq.toggleAutonumber' })
    expect(ed.code.split('\n')[1]).toBe('  autonumber')
    ed.dispatch({ type: 'seq.toggleAutonumber' })
    expect(ed.code).not.toContain('autonumber')
  })

  it('setMessageOp and reverseMessage rewrite in place', () => {
    const ed = new MermaidWysiwygEditor({ code: SEQ })
    const first = ed.result.sequence!.events[0]
    ed.dispatch({ type: 'seq.setMessageOp', eventId: first.entityId, op: '--x' })
    expect(ed.code).toContain('Alice--xBob: Hello Bob')
    const again = ed.result.sequence!.events[0]
    ed.dispatch({ type: 'seq.reverseMessage', eventId: again.entityId })
    expect(ed.code).toContain('Bob--xAlice: Hello Bob')
  })

  it('setEventText edits message and note text', () => {
    const ed = new MermaidWysiwygEditor({ code: SEQ })
    const note = ed.result.sequence!.events[2]
    ed.dispatch({ type: 'seq.setEventText', eventId: note.entityId, text: 'pondering deeply' })
    expect(ed.code).toContain('Note over Alice: pondering deeply')
  })

  it('deleteParticipant removes decl, messages, notes, and self from shared notes', () => {
    const code = `sequenceDiagram
  participant A
  participant B
  A->>B: one
  B->>A: two
  Note over A,B: both
  activate A
  deactivate A
`
    const ed = new MermaidWysiwygEditor({ code })
    ed.dispatch({ type: 'seq.deleteParticipant', id: 'A' })
    expect(ed.code).toBe(`sequenceDiagram
  participant B
  Note over B: both
`)
  })

  it('renameParticipant rewrites all reference sites', () => {
    const ed = new MermaidWysiwygEditor({ code: SEQ })
    ed.dispatch({ type: 'seq.renameParticipant', id: 'Bob', name: 'Robert' })
    expect(ed.code).toContain('actor Robert')
    expect(ed.code).toContain('Alice->>Robert: Hello Bob')
    expect(ed.code).toContain('Robert-)Alice: async bye')
  })

  it('addParticipant declares after the last declaration', () => {
    const ed = new MermaidWysiwygEditor({ code: SEQ })
    const res = ed.dispatch({ type: 'seq.addParticipant', ptype: 'queue' })
    expect(res?.created).toEqual(['participant:P1'])
    const lines = ed.code.split('\n')
    expect(lines[3]).toBe('  participant P1@{ "type" : "queue" }')
  })

  it('moveEvent reorders statements in both directions', () => {
    const ed = new MermaidWysiwygEditor({ code: SEQ })
    // move the last message before the first event
    const last = ed.result.sequence!.events[3]
    ed.dispatch({ type: 'seq.moveEvent', eventId: last.entityId, afterEvent: null })
    expect(ed.code.split('\n')[3]).toBe('  Bob-)Alice: async bye')
    expect(ed.code.split('\n')[4]).toBe('  Alice->>Bob: Hello Bob')
    // move it back down after the note
    const moved = ed.result.sequence!.events[0]
    const note = ed.result.sequence!.events.find((e) => e.kind === 'note')!
    ed.dispatch({ type: 'seq.moveEvent', eventId: moved.entityId, afterEvent: note.entityId })
    expect(ed.code).toBe(SEQ)
    // dropping in place is a no-op
    const first = ed.result.sequence!.events[0]
    const res = ed.dispatch({ type: 'seq.moveEvent', eventId: first.entityId, afterEvent: null })
    expect(res?.edits).toEqual([])
  })

  it('wrapInFragment wraps the event line in a block', () => {
    const ed = new MermaidWysiwygEditor({ code: SEQ })
    const first = ed.result.sequence!.events[0]
    ed.dispatch({ type: 'seq.wrapInFragment', eventId: first.entityId, kind: 'loop' })
    const lines = ed.code.split('\n')
    expect(lines[3]).toBe('  loop Repeat')
    expect(lines[4]).toBe('    Alice->>Bob: Hello Bob')
    expect(lines[5]).toBe('  end')
    // the wrapped message is still an editable event at its new line
    expect(ed.selection).toEqual([ed.entityAt(ed.code.indexOf('Hello Bob'))])
  })

  it('entity selection sync works for sequence', () => {
    const ed = new MermaidWysiwygEditor({ code: SEQ })
    const offset = ed.code.indexOf('Hello Bob')
    expect(ed.entityAt(offset)).toMatch(/^event:/)
    ed.setSelection(['participant:Alice'])
    expect(ed.selectionSpans().length).toBeGreaterThan(1)
  })
})

it.each(['"Public API"', "'Public API'", 'Public API', "O'Brien"])('quotes YAML on rename of inline alias %s', (alias) => {
  const code = `sequenceDiagram\n  participant A@{ "alias": ${alias}, "type": "boundary" }\n  A->>B: hello`
  const ed = new MermaidWysiwygEditor({ code })
  const name = 'Say "hi", then go'
  ed.dispatch({ type: 'seq.renameParticipant', id: 'A', name })
  expect(ed.code).toBe(code.replace(alias, JSON.stringify(name)))
  expect(ed.result.sequence!.participantById.get('A')).toMatchObject({ label: name, ptype: 'boundary' })
  ed.dispatch({ type: 'seq.setParticipantType', id: 'A', ptype: 'database' })
  expect(ed.code).toBe(code.replace(alias, JSON.stringify(name)).replace('boundary', 'database'))
  ed.dispatch({ type: 'seq.renameParticipant', id: 'A', name: 'Updated' })
  expect(ed.code).toContain('"alias": "Updated"')
})

describe('every Mermaid message arrow', () => {
  const arrows = ['->>', '<<->>', '-->>', '<<-->>', '->', '-->', '-x', '--x', '-)', '--)',
    '-|\\', '-|/', '--|\\', '--|/', '/|-', '\\|-', '/|--', '\\|--', '-\\\\', '-//', '--\\\\', '--//', '\\\\-', '//-', '\\\\--', '//--']

  it('reads each arrow, with and without central connections', () => {
    for (const arrow of arrows) {
      for (const [before, after] of [['', ''], [' ()', ''], ['', '() '], ['()', '()'], [' () ', ' () ']]) {
        const code = `sequenceDiagram\n  Alice${before}${arrow}${after}Bob: hi\n`
        const message = parse(code).sequence!.events.find(e => e.kind === 'message')
        expect(message && { source: message.stmt.source, target: message.stmt.target, op: message.stmt.op }, code).toEqual({ source: 'Alice', target: 'Bob', op: arrow })
      }
    }
  })

  it('renames a participant in every message and keeps the arrows', () => {
    const code = 'sequenceDiagram\n  participant Alice\n  Alice <<->> Bob: both\n  Alice ()->>() Bob: around\n  Bob -|\\ Alice: half\n'
    const ed = new MermaidWysiwygEditor({ code })
    ed.dispatch({ type: 'seq.renameParticipant', id: 'Alice', name: 'Ann' })
    expect(ed.code).toBe('sequenceDiagram\n  participant Ann\n  Ann <<->> Bob: both\n  Ann ()->>() Bob: around\n  Bob -|\\ Ann: half\n')
  })

  it('changes the message type inside central connections', () => {
    const ed = new MermaidWysiwygEditor({ code: 'sequenceDiagram\n  Alice ()->>() Bob: around\n' })
    const id = ed.result.sequence!.events.find(e => e.kind === 'message')!.entityId
    ed.dispatch({ type: 'seq.setMessageOp', eventId: id, op: '-->' })
    expect(ed.code).toBe('sequenceDiagram\n  Alice ()-->() Bob: around\n')
  })
})

describe('participant names next to an arrow, read as Mermaid does', () => {
  const messages = (code: string) => {
    const graph = parse(code).sequence!
    return graph.events.flatMap(event => event.kind === 'message' ? [[event.stmt.source, event.stmt.target]] : [])
  }

  it.each([
    ['a-)b: x', ['a', 'b']],
    ['Big Box->>B: hi', ['Big Box', 'B']],
    ['a-b-->>c-d: x', ['a-b', 'c-d']],
    ['ax-xb: x', ['ax', 'b']],
    ['A->>+B: hi', ['A', 'B']],
    ['A(1)->>B/c: hi', ['A(1)', 'B/c']],
  ])('reads %s', (line, pair) => {
    expect(messages(`sequenceDiagram\n  ${line}`)).toEqual([pair])
  })

  it.each(['my-xray->>B: hi', 'a--b->>c: x', 'x-x-)y: z', 'A->>B--c: hi'])('does not read %s, which Mermaid refuses', line => {
    expect(messages(`sequenceDiagram\n  participant my-xray\n  ${line}`)).toEqual([])
  })
})

it.each([
  'participant DB@{ "type" : "database", "alias": "Internal DB" } AS External DB',
  'participant DB AS External DB',
  'actor DB As External DB',
])('reads the alias after an upper-case as in %s', line => {
  const graph = parse(`sequenceDiagram\n  ${line}\n  API->>DB: hi`).sequence!
  expect(graph.participants.map(p => [p.id, p.label])).toEqual([['DB', 'External DB'], ['API', 'API']])
})

describe('created participants and participant detail lines', () => {
  const created = 'sequenceDiagram\n  Alice->>Bob: Hello\n  create participant Carl\n  Alice->>Carl: Hi Carl!\n  create actor D as Donald\n  Carl->>D: Hi!\n  destroy Carl\n  Alice-xCarl: We are too many\n'
  const linked = 'sequenceDiagram\n  participant Alice\n  link Alice: Wiki @ https://wiki.example.com/alice\n  links Alice: {"Repo": "https://example.com/repo"}\n  properties Alice: {"class": "internal"}\n  details Alice: {"note": "x"}\n  Alice->>John: Hello\n'

  it('reads a created participant and its alias', () => {
    const graph = parse(created).sequence!
    expect(graph.participants.map(p => [p.id, p.label, p.ptype, p.decl?.lineIndex ?? null])).toEqual([
      ['Alice', 'Alice', 'participant', null], ['Bob', 'Bob', 'participant', null], ['Carl', 'Carl', 'participant', 2], ['D', 'Donald', 'actor', 4],
    ])
  })

  it('renames a created participant in its create, message and destroy lines', () => {
    const ed = new MermaidWysiwygEditor({ code: created })
    ed.dispatch({ type: 'seq.renameParticipant', id: 'Carl', name: 'Karl' })
    expect(ed.code).toBe(created.replaceAll('Carl', 'Karl').replace('Hi Karl!', 'Hi Carl!'))
  })

  it('changes the type of a created participant and keeps create', () => {
    const ed = new MermaidWysiwygEditor({ code: created })
    ed.dispatch({ type: 'seq.setParticipantType', id: 'Carl', ptype: 'actor' })
    expect(ed.code).toBe(created.replace('create participant Carl', 'create actor Carl'))
  })

  it('renames a participant in its link, links, properties and details lines', () => {
    const ed = new MermaidWysiwygEditor({ code: linked })
    ed.dispatch({ type: 'seq.renameParticipant', id: 'Alice', name: 'Ann' })
    expect(ed.code).toBe(linked.replaceAll('Alice', 'Ann').replace('wiki.example.com/ann', 'wiki.example.com/alice'))
  })

  it('deletes the detail lines of a deleted participant', () => {
    const ed = new MermaidWysiwygEditor({ code: linked + '  John->>Bob: Bye\n' })
    ed.dispatch({ type: 'seq.deleteParticipant', id: 'Alice' })
    expect(ed.code).toBe('sequenceDiagram\n  John->>Bob: Bye\n')
  })
})

describe('wrap flags before message and note text', () => {
  const code = 'sequenceDiagram\n  Alice->>Bob:wrap: a long one\n  Alice->>Bob: nowrap: short\n  Note left of Alice:wrap: A long note\n'

  it('reads the text after the flag', () => {
    const events = parse(code).sequence!.events
    expect(events.map(event => event.stmt.text)).toEqual(['a long one', 'short', 'A long note'])
  })

  it('keeps the flag when the text changes', () => {
    const ed = new MermaidWysiwygEditor({ code })
    ed.dispatch({ type: 'seq.setEventText', eventId: ed.result.sequence!.events[0].entityId, text: 'changed' })
    ed.dispatch({ type: 'seq.setEventText', eventId: ed.result.sequence!.events[2].entityId, text: 'noted' })
    expect(ed.code).toBe('sequenceDiagram\n  Alice->>Bob:wrap: changed\n  Alice->>Bob: nowrap: short\n  Note left of Alice:wrap: noted\n')
  })

  it('reads and renames a participant description after the flag', () => {
    const code = 'sequenceDiagram\n  participant A as wrap:A long description\n  A->>A: hi\n'
    const ed = new MermaidWysiwygEditor({ code })
    expect(ed.result.sequence!.participantById.get('A')!.decl!.alias).toBe('A long description')
    ed.dispatch({ type: 'seq.renameParticipant', id: 'A', name: 'Shorter' })
    expect(ed.code).toBe('sequenceDiagram\n  participant A as wrap:Shorter\n  A->>A: hi\n')
  })
})

describe('an activation mark with spaces around it', () => {
  it.each(['A->>+B: First', 'A->> +B: First', 'A->>+ B: First', 'A->> + B: First', 'A ->>\t+B: First'])('reads %s', (line) => {
    const code = `sequenceDiagram\n  ${line}\n  B-->> -A: Second`
    const messages = parse(code).sequence!.events.flatMap((e) => (e.kind === 'message' ? [e.stmt] : []))
    expect(messages.map((m) => [m.source, m.activation, m.target, m.text])).toEqual([['A', '+', 'B', 'First'], ['B', '-', 'A', 'Second']])
    expect(messages.map((m) => code.slice(m.targetSpan.start, m.targetSpan.end))).toEqual(['B', 'A'])
  })

  it('removes the mark, not a space, when its other half is deleted', () => {
    const ed = new MermaidWysiwygEditor({ code: 'sequenceDiagram\n  A->> +B: First\n  B-->>-A: Second' })
    ed.dispatch({ type: 'seq.deleteEvent', eventId: 'event:2' })
    expect(ed.code).toBe('sequenceDiagram\n  A->> B: First')
  })

  it('keeps the mark when the arrow changes', () => {
    const ed = new MermaidWysiwygEditor({ code: 'sequenceDiagram\n  A->> +B: First\n  B-->>-A: Second' })
    ed.dispatch({ type: 'seq.setMessageOp', eventId: 'event:1', op: '-)' })
    expect(ed.code).toBe('sequenceDiagram\n  A-) +B: First\n  B-->>-A: Second')
  })
})

it('deletes a message in a diagram with a par_over block', () => {
  const ed = new MermaidWysiwygEditor({ code: 'sequenceDiagram\n  par_over Both\n    A->>B: x\n    B->>A: y\n  end' })
  ed.dispatch({ type: 'seq.deleteEvent', eventId: 'event:2' })
  expect(ed.code).toBe('sequenceDiagram\n  par_over Both\n    B->>A: y\n  end')
})
