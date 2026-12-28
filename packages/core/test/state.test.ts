import { describe, expect, it } from 'vitest'
import { MermaidWysiwygEditor, parse } from '../src'

const ST = `stateDiagram-v2
  [*] --> Still
  Still --> [*]
  Still --> Moving
  Moving --> Still
  Moving --> Crash: too fast
  Crash --> [*]
`

describe('state parsing', () => {
  it('parses transitions, [*] pseudo-states, labels', () => {
    const r = parse(ST)
    expect(r.typeInfo?.id).toBe('state')
    const g = r.state!
    expect(g.states.map((s) => s.id).sort()).toEqual(['Crash', 'Moving', 'Still'])
    expect(g.transitions).toHaveLength(6)
    expect(g.transitions[0].source).toBe('[*]')
    expect(g.transitions[4].label).toBe('too fast')
  })

  it('parses declarations, descriptions, composites, notes', () => {
    const code = `stateDiagram-v2
  direction LR
  state "On the move" as Moving
  Idle: Waiting for input
  state Config {
    A --> B
  }
  note right of Idle
    a block note
  end note
  Idle --> Moving
`
    const g = parse(code).state!
    expect(g.direction?.value).toBe('LR')
    expect(g.stateById.get('Moving')!.label).toBe('On the move')
    expect(g.stateById.get('Idle')!.label).toBe('Waiting for input')
    expect(g.stateById.get('Config')!.isComposite).toBe(true)
    expect(g.stateById.get('A')!.parent).toBe('Config')
    // the note block body is preserved, not parsed as statements
    expect(g.transitions.map((t) => `${t.source}->${t.target}`)).toEqual(['A->B', 'Idle->Moving'])
  })
})

describe('state ops', () => {
  it.each([
    'note right of Idle: remove',
    'note right of Idle\n  remove\n  second line\nend note',
  ])('deletes a complete note at EOF without changing its owner: %s', note => {
    const kept = 'stateDiagram-v2\n[*] --> Idle\nIdle --> Busy\nnote left of Busy: keep'
    const code = kept + '\n' + note
    const ed = new MermaidWysiwygEditor({ code })
    const noteId = 'note:Idle:right:0'
    expect(ed.entityExists(noteId)).toBe(true)
    expect(ed.canDeleteEntities([noteId])).toBe(true)
    expect(ed.code).toBe(code)
    expect(ed.canUndo).toBe(false)
    ed.dispatch({ type: 'st.deleteNote', noteId })
    expect(ed.code).toBe(kept)
    expect(ed.dispatch({ type: 'st.deleteNote', noteId })).toBeNull()
    ed.undo()
    expect(ed.code).toBe(code)
  })

  it('deletes notes and their selected owner once, preserving the other states and history', () => {
    const kept = 'stateDiagram-v2\n[*] --> Idle'
    const code = kept + '\nnote right of Idle: first\nIdle --> Busy\nnote left of Busy\n  second\nend note'
    const ed = new MermaidWysiwygEditor({ code })
    const ids = ['note:Idle:right:0', 'state:Busy', 'note:Busy:left:0']
    ed.setSelection(ids)
    expect(ed.canDeleteEntities(ids)).toBe(true)
    ed.deleteEntities(ids)
    expect(ed.code).toBe(kept)
    expect(ed.selection).toEqual([])
    ed.undo()
    expect(ed.code).toBe(code)
    expect(ed.selection).toEqual(ids)
    expect(ed.canUndo).toBe(false)
    ed.redo()
    expect(ed.code).toBe(kept)
  })

  it('does not transfer selection to a later note on the same side', () => {
    const code = 'stateDiagram-v2\n[*] --> Idle\nnote right of Idle: first\nnote right of Idle: second'
    const ed = new MermaidWysiwygEditor({ code })
    const [first, second] = ed.result.state!.notes
    ed.setSelection([first.entityId])
    ed.deleteEntities(ed.selection)
    expect(ed.code).toBe(code.replace('note right of Idle: first\n', ''))
    expect(ed.selection).toEqual([])
    expect(ed.result.state?.notes[0].entityId).toBe(second.entityId)
    ed.undo()
    expect(ed.selection).toEqual([first.entityId])
    ed.redo()
    expect(ed.entityExists(first.entityId)).toBe(false)
  })

  it('renames a composite on its opening declaration without adding a child state', () => {
    const code = 'stateDiagram-v2\n  state Processing {\n    A --> B\n  }\n  Processing --> Finished'
    const ed = new MermaidWysiwygEditor({ code })
    ed.dispatch({ type: 'st.setStateLabel', id: 'Processing', label: 'In progress' })
    expect(ed.code).toBe(code.replace('state Processing', 'state "In progress" as Processing'))
    ed.undo()
    expect(ed.code).toBe(code)
  })

  it('gives an unconnected state a visible description by default', () => {
    const ed = new MermaidWysiwygEditor({ code: 'stateDiagram-v2\n  A --> B' })
    ed.dispatch({ type: 'st.addState' })
    expect(ed.code).toBe('stateDiagram-v2\n  A --> B\n  s1: s1')
  })

  it('addState and connect', () => {
    const ed = new MermaidWysiwygEditor({ code: ST })
    const res = ed.dispatch({ type: 'st.addState', label: 'Parked' })
    expect(res?.created).toEqual(['state:s1'])
    expect(ed.code).toContain('  s1: Parked')
    ed.dispatch({ type: 'st.connect', source: 'Still', target: 's1' })
    const lines = ed.code.trim().split('\n')
    expect(lines[lines.length - 1]).toBe('  Still --> s1')
  })

  it('setStateLabel declares or edits a description', () => {
    const ed = new MermaidWysiwygEditor({ code: ST })
    ed.dispatch({ type: 'st.setStateLabel', id: 'Still', label: 'Standing still' })
    expect(ed.code).toContain('  Still: Standing still')
    ed.dispatch({ type: 'st.setStateLabel', id: 'Still', label: 'At rest' })
    expect(ed.code).toContain('  Still: At rest')
    expect(ed.code).not.toContain('Standing still')
  })

  it('keeps the lines of a note block that an edit does not touch', () => {
    const code = 'stateDiagram-v2\n  A --> B\n  note right of A\n      One<br>and\n        two\n    three\n  end note'
    const ed = new MermaidWysiwygEditor({ code })
    const note = ed.result.state!.notes[0]
    expect(note.text).toBe('One\nand\ntwo\nthree')
    ed.dispatch({ type: 'st.setNoteText', noteId: note.entityId, text: 'One\nand\ntwo!\nthree\nfour' })
    expect(ed.code).toBe(code.replace('two', 'two!').replace('three', 'three<br/>four'))
    expect(ed.dispatch({ type: 'st.setNoteText', noteId: note.entityId, text: 'One\nend note' })).toBeNull()
  })

  it('titles a state with its first description and edits each one on its own line', () => {
    const code = 'stateDiagram-v2\n  L : first\n  state "Second" as L\n  L : third<br/>line\n  A --> L'
    const ed = new MermaidWysiwygEditor({ code })
    const state = ed.result.state!.stateById.get('L')!
    expect(state.label).toBe('first')
    expect(state.descriptions.map(({ lineIndex, text }) => [lineIndex, text])).toEqual([[1, 'first'], [2, 'Second'], [3, 'third\nline']])
    ed.dispatch({ type: 'st.setStateLabel', id: 'L', label: 'Title' })
    expect(ed.code).toBe(code.replace('first', 'Title'))
    ed.dispatch({ type: 'st.setDescriptionText', id: 'L', descLine: 2, text: 'Quoted' })
    ed.dispatch({ type: 'st.setDescriptionText', id: 'L', descLine: 3, text: 'last' })
    expect(ed.code).toBe(code.replace('first', 'Title').replace('Second', 'Quoted').replace('third<br/>line', 'last'))
    expect(ed.dispatch({ type: 'st.setDescriptionText', id: 'L', descLine: 3, text: ' ' })).toBeNull()
    expect(ed.dispatch({ type: 'st.setDescriptionText', id: 'L', descLine: 4, text: 'x' })).toBeNull()
  })

  it('setTransitionLabel adds, edits, and removes', () => {
    const ed = new MermaidWysiwygEditor({ code: ST })
    const t = ed.result.state!.transitions[2] // Still --> Moving
    ed.dispatch({ type: 'st.setTransitionLabel', transId: t.entityId, label: 'accelerate' })
    expect(ed.code).toContain('Still --> Moving: accelerate')
    const t2 = ed.result.state!.transitions[2]
    ed.dispatch({ type: 'st.setTransitionLabel', transId: t2.entityId, label: '' })
    expect(ed.code).toContain('Still --> Moving\n')
  })

  it('deleteState removes declarations and touching transitions', () => {
    const ed = new MermaidWysiwygEditor({ code: ST })
    ed.dispatch({ type: 'st.deleteState', id: 'Moving' })
    expect(ed.code).toBe(`stateDiagram-v2
  [*] --> Still
  Still --> [*]
  Crash --> [*]
`)
  })

  it('deleteState refuses composites (brace safety)', () => {
    const code = `stateDiagram-v2
  state Config {
    A --> B
  }
`
    const ed = new MermaidWysiwygEditor({ code })
    const res = ed.dispatch({ type: 'st.deleteState', id: 'Config' })
    expect(res).toBeNull()
    expect(ed.code).toBe(code)
  })

  it('setDirection inserts or rewrites the direction statement', () => {
    const ed = new MermaidWysiwygEditor({ code: ST })
    ed.dispatch({ type: 'st.setDirection', direction: 'LR' })
    expect(ed.code.split('\n')[1]).toBe('  direction LR')
    ed.dispatch({ type: 'st.setDirection', direction: 'BT' })
    expect(ed.code.split('\n')[1]).toBe('  direction BT')
  })
})

describe('a diagram embedded in a state', () => {
  const inComposite = 'stateDiagram-v2\n  [*] --> Checkout\n  state Checkout {\n    [*] --> Cart\n    Cart --> order\n    mermaid order {\n      classDiagram\n        class Order {\n          +id: string\n        }\n        Order --> LineItem\n    }\n    order --> [*]\n  }\n  Checkout --> [*]\n  class order dashed\n'
  const folded = 'stateDiagram-v2\n  [*] --> Checkout\n  state Checkout {\n    [*] --> cart\n    mermaid cart["Cart"] {\n      flowchart LR\n        Add --> Review\n    }\n    cart@{ view: collapsed }\n    cart --> pay\n    mermaid pay["Payment"] {\n      flowchart LR\n        Card --> Done\n    }\n  }\n  Checkout --> [*]\n'
  const topLevel = 'stateDiagram\n    [*] --> Idle\n    Idle --> checkout : Begin order\n    mermaid checkout["Checkout Pipeline"] {\n      flowchart LR\n        Cart --> Pay --> Receipt\n    }\n    checkout --> [*] : Complete\n'

  it.each([
    ['in a composite state', inComposite, [['Checkout', null, false], ['Cart', 'Checkout', false], ['order', 'Checkout', true]],
      ['[*]->Checkout', '[*]->Cart', 'Cart->order', 'order->[*]', 'Checkout->[*]']],
    ['folded in a composite state', folded, [['Checkout', null, false], ['cart', 'Checkout', true], ['pay', 'Checkout', true]],
      ['[*]->Checkout', '[*]->cart', 'cart->pay', 'Checkout->[*]']],
    ['at the top level', topLevel, [['Idle', null, false], ['checkout', null, true]], ['[*]->Idle', 'Idle->checkout', 'checkout->[*]']],
  ])('reads the host state and skips the embedded diagram %s', (_, code, states, transitions) => {
    const graph = parse(code).state!
    expect(graph.states.map(s => [s.id, s.parent, !!s.embedded])).toEqual(states)
    expect(graph.transitions.map(t => `${t.source}->${t.target}`)).toEqual(transitions)
  })

  it('leaves the host state to its embedded diagram', () => {
    const ed = new MermaidWysiwygEditor({ code: inComposite })
    expect(ed.dispatch({ type: 'st.setStateLabel', id: 'order', label: 'Basket' })).toBeNull()
    expect(ed.dispatch({ type: 'st.deleteState', id: 'order' })).toBeNull()
    ed.dispatch({ type: 'st.setStateLabel', id: 'Cart', label: 'Basket' })
    expect(ed.code).toBe(inComposite.replace('[*] --> Cart\n', '[*] --> Cart\n    Cart: Basket\n'))
  })
})

describe('a quoted state declaration with a description on the same line', () => {
  const code = 'stateDiagram-v2\n  [*] --> S1\n  state "Some long name" as S1: The description\n'

  it('reads the title and the description', () => {
    const s = parse(code).state!.stateById.get('S1')!
    expect([s.label, s.descriptions.map(d => d.text)]).toEqual(['Some long name', ['Some long name', 'The description']])
  })

  it('edits the title and the description apart', () => {
    const titled = new MermaidWysiwygEditor({ code })
    titled.dispatch({ type: 'st.setStateLabel', id: 'S1', label: 'Short' })
    expect(titled.code).toBe(code.replace('Some long name', 'Short'))
    const described = new MermaidWysiwygEditor({ code })
    described.dispatch({ type: 'st.setDescriptionText', id: 'S1', descLine: 2, text: 'Other words' })
    expect(described.code).toBe(code.replace('The description', 'Other words'))
  })
})

describe('state lines read as Mermaid reads them', () => {
  const read = (code: string) => {
    const graph = parse(code).state!
    return {
      states: graph.states.map(s => [s.id, s.parent, s.descriptions.map(d => d.text)]),
      transitions: graph.transitions.map(t => `${t.source}>${t.target}`),
    }
  }

  it('drops a comment after a transition but keeps one in a description', () => {
    expect(read('stateDiagram\n  Moving --> Still %% another comment\n  Still: calm %% why')).toEqual({
      states: [['Moving', null, []], ['Still', null, ['calm %% why']]], transitions: ['Moving>Still'],
    })
  })

  it('reads a class after a state in a transition and on its own', () => {
    expect(read('stateDiagram\n  Crash:::bad --> [*]\n  Idle:::calm\n  classDef bad fill:red')).toEqual({
      states: [['Crash', null, []], ['Idle', null, []]], transitions: ['Crash>[*]'],
    })
  })

  it('does not read accessibility lines as states', () => {
    expect(read('stateDiagram\n  accTitle: A title\n  accDescr: A description\n  accDescr {\n    more\n  }\n  A --> B')).toEqual({
      states: [['A', null, []], ['B', null, []]], transitions: ['A>B'],
    })
  })

  it('opens a composite state whose brace is on the next line', () => {
    expect(read('stateDiagram-v2\n  state Outer\n  {\n  inner\n  }\n  Outer --> Next')).toEqual({
      states: [['Outer', null, []], ['inner', 'Outer', []], ['Next', null, []]], transitions: ['Outer>Next'],
    })
  })
})

it.each([
  ['stateDiagram-v2\nA --> B:::hot : go', '', 'stateDiagram-v2\nA --> B:::hot'],
  ['stateDiagram-v2\nA --> B:::hot', 'go', 'stateDiagram-v2\nA --> B:::hot: go'],
  ['stateDiagram-v2\nA --> B:::hot : go', 'stop', 'stateDiagram-v2\nA --> B:::hot : stop'],
])('keeps the class after a transition target when its label changes: %s', (code, label, expected) => {
  const ed = new MermaidWysiwygEditor({ code })
  ed.dispatch({ type: 'st.setTransitionLabel', transId: 'trans:A->B#0', label })
  expect(ed.code).toBe(expected)
})

it('leaves an empty composite state when its only state is deleted, for the drawing check to judge', () => {
  const ed = new MermaidWysiwygEditor({ code: 'stateDiagram-v2\nstate Active {\n  [*] --> Child\n}\nActive --> Done' })
  ed.dispatch({ type: 'st.deleteState', id: 'Child' })
  expect(ed.code).toBe('stateDiagram-v2\nstate Active {\n}\nActive --> Done')
})

it('shows no description for a line Mermaid ignores, and removes the line with its state', () => {
  const code = 'stateDiagram-v2\n  [*] --> State1\n  State1 --> State2\n  state State1: Description 1\n  state State2: Description 2'
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.result.state!.states.map((s) => [s.label, s.descriptions])).toEqual([['State1', []], ['State2', []]])
  expect(ed.canDeleteEntities(['state:State1'])).toBe(true)
  ed.dispatch({ type: 'st.deleteState', id: 'State1' })
  expect(ed.code).toBe('stateDiagram-v2\n  State2\n  state State2: Description 2')
})
