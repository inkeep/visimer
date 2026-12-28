// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { parse } from '@visimer/core'
import { keepsOtherTexts, keepsOthersAfterDelete, swapsOneLabel, taggedTexts, type TaggedTexts } from '../src/drawn-others'

const flow = parse('flowchart LR\n  A[Start] --> B[Box]\n')

const untagged = (texts: string[]): Array<[string, string | null]> => texts.map(text => [text, null])
const none = { before: null, after: null }

describe('the drawing check keeps every other drawn text', () => {
  it('accepts an edit that changes only its own text', () => {
    expect(keepsOtherTexts(untagged(['Start', 'Box', 'go']), untagged(['Start', 'Crate', 'go']), none, 'Box', 'Crate', flow)).toBe(true)
  })

  it('refuses an edit that adds a drawn item', () => {
    expect(keepsOtherTexts(untagged(['Start', 'Box']), untagged(['Start', 'Crate', 'Box']), none, 'Box', 'Crate', flow)).toBe(false)
  })

  it('refuses an edit that changes or hides another text', () => {
    expect(keepsOtherTexts(untagged(['Start', 'Box']), untagged(['Sta', 'Crate']), none, 'Box', 'Crate', flow)).toBe(false)
    expect(keepsOtherTexts(untagged(['Start', 'Box']), untagged(['Crate']), none, 'Box', 'Crate', flow)).toBe(false)
  })

  it('accepts other places that show the same name', () => {
    const seq = parse('sequenceDiagram\n  participant Alice\n  Note over Alice: Alice waits\n')
    expect(keepsOtherTexts(untagged(['Alice', 'Alice', 'Alice waits']), untagged(['Ann', 'Ann', 'Ann waits']), none, 'Alice', 'Ann', seq)).toBe(true)
    const cls = parse('classDiagram\n  class Box~T~\n')
    expect(keepsOtherTexts(untagged(['Box<T>', 'Dog']), untagged(['Crate<T>', 'Dog']), none, 'Box', 'Crate', cls)).toBe(true)
  })

  describe('another text that wraps at a different place', () => {
    const seq = parse('sequenceDiagram\n  A->>B: One long message\n  B->>A: Two\n')
    const before: TaggedTexts = [['One long', 'event:1'], ['message', 'event:1'], ['Two', 'event:2']]
    const second = { before: 'event:2', after: 'event:2' }

    it('is no reason to refuse a rename', () => {
      expect(keepsOtherTexts(before, [['One', 'event:1'], ['long message', 'event:1'], ['Twelve', 'event:2']], second, 'Two', 'Twelve', seq)).toBe(true)
      expect(keepsOtherTexts(before, [['One', 'event:1'], ['long', 'event:1'], ['Twelve', 'event:2']], second, 'Two', 'Twelve', seq)).toBe(false)
    })

    it('is no reason to refuse a delete', () => {
      const rest = parse('sequenceDiagram\n  A->>B: One long message\n')
      expect(keepsOthersAfterDelete(before, [['One', 'event:1'], ['long message', 'event:1']], ['event:2'], rest, seq.code)).toBe(true)
      expect(keepsOthersAfterDelete(before, [['One', 'event:1'], ['long', 'event:1']], ['event:2'], rest, seq.code)).toBe(false)
    })
  })

  it('swaps a label that is only a number for another one of the same number', () => {
    const radar = parse('radar-beta\n  axis a["2024"], b["2025"], c["2026"]\n  curve x["Fox"]{1, 2, 3}\n')
    const axes = { before: 'item:1', after: 'item:1' }
    const before: TaggedTexts = [['2024', 'item:1'], ['2025', 'item:1'], ['2026', 'item:1'], ['Fox', 'item:2'], ['10', null]]
    expect(swapsOneLabel(before, [['2025', null], ['2025', null], ['2026', 'item:1'], ['Fox', 'item:2'], ['10', null]], axes, '2024', '2025', radar)).toBe(true)
    expect(swapsOneLabel(before, [['2025', null], ['2026', 'item:1'], ['Fox', 'item:2'], ['10', null]], axes, '2024', '2025', radar)).toBe(false)
  })

  it('matches a label drawn twice to the item that now carries a deleted id', () => {
    const opening = parse('journey\n  section Go\n    Same: 5: Me, Cat\n    Same: 3: Me\n')
    const rest = parse('journey\n  section Go\n    Same: 3: Me\n')
    const before: TaggedTexts = [['Cat', null], ['Me', null], ['Go', 'item:1'], ['Go', 'item:1'],
      ['Same', 'item:2'], ['Same', 'item:2'], ['Same', 'item:3'], ['Same', 'item:3']]
    const after: TaggedTexts = [['Me', null], ['Go', 'item:1'], ['Go', 'item:1'], ['Same', 'item:2'], ['Same', 'item:2']]
    expect(keepsOthersAfterDelete(before, after, ['item:2'], rest, opening)).toBe(true)
    expect(keepsOthersAfterDelete(before, after.slice(0, 3), ['item:2'], rest, opening)).toBe(false)
  })

  it('leaves the edited item to the label check, whatever it draws', () => {
    expect(keepsOtherTexts([['Start', 'node:A'], ['x2x^2', 'node:B']], [['Start', 'node:A'], ['y2y^2', 'node:B']],
      { before: 'node:B', after: 'node:B' }, '$$x^2$$', '$$y^2$$', flow)).toBe(true)
  })

  it('leaves the edited item to the label check when only one drawing shows text for it', () => {
    expect(keepsOtherTexts([['Start', 'node:A']], [['Start', 'node:A'], [' Z', 'node:B']],
      { before: 'node:B', after: 'node:B' }, '$$x^2$$', '$$x^2$$ Z', flow)).toBe(true)
    expect(keepsOtherTexts([['Start', 'node:A'], ['Box', 'node:B']], [['Start', 'node:A']],
      { before: 'node:B', after: 'node:B' }, 'Box', '$$x^2$$', flow)).toBe(true)
    expect(keepsOtherTexts([['Start', 'node:A']], [['Start', 'node:A'], [' Z', 'node:B'], ['Extra', null]],
      { before: 'node:B', after: 'node:B' }, '$$x^2$$', '$$x^2$$ Z', flow)).toBe(false)
  })

  describe('a new text that another item already shows', () => {
    const tagged = (pairs: Array<[string, string | null]>) => pairs
    const edges = parse('flowchart TD\n  A -->|Yes| B\n  A -->|No| C\n')
    const one = { before: 'edge:A->C#0', after: 'edge:A->C#0' }
    const cases: Array<[string, Array<[string, string | null]>, Array<[string, string | null]>, Array<[string, string | null]>]> = [
      ['tagged in both drawings', [['Yes', 'edge:A->B#0'], ['No', 'edge:A->C#0']], [['Yes', 'edge:A->B#0'], ['Yes', 'edge:A->C#0']], [['Yes', 'edge:A->C#0']]],
      ['tagged in neither drawing', [['Yes', null], ['No', null]], [['Yes', null], ['Yes', null]], [['Yes', null]]],
      ['tagged only before', [['Yes', 'edge:A->B#0'], ['No', 'edge:A->C#0']], [['Yes', 'edge:A->B#0'], ['Yes', null]], [['Yes', null]]],
      ['tagged only after', [['Yes', 'edge:A->B#0'], ['No', null]], [['Yes', 'edge:A->B#0'], ['Yes', 'edge:A->C#0']], [['Yes', 'edge:A->C#0']]],
    ]
    for (const [path, before, after, lost] of cases) {
      it(`is accepted when the edited label is ${path}, and refused when the other text goes`, () => {
        expect(keepsOtherTexts(tagged(before), tagged(after), one, 'No', 'Yes', edges)).toBe(true)
        expect(keepsOtherTexts(tagged(before), tagged(lost), one, 'No', 'Yes', edges)).toBe(false)
      })
    }

    it('counts every copy an item draws of its label when one drawing leaves it untagged', () => {
      const journey = parse('journey\n  section S\n    One: 5: Me\n    Two: 3: Me\n')
      const task = { before: 'item:3', after: 'item:3' }
      const before: Array<[string, string | null]> = [['One', 'item:2'], ['One', 'item:2'], ['Two', 'item:3'], ['Two', 'item:3']]
      expect(keepsOtherTexts(before, [['One', 'item:2'], ['One', 'item:2'], ['Three', null], ['Three', null]], task, 'Two', 'Three', journey)).toBe(true)
      expect(keepsOtherTexts(before, [['One', 'item:2'], ['Three', null], ['Three', null]], task, 'Two', 'Three', journey)).toBe(false)
      expect(keepsOtherTexts(before, [['One', 'item:2'], ['One', 'item:2'], ['Three', null], ['Three', null], ['Three', null]], task, 'Two', 'Three', journey)).toBe(false)
    })

    it('accepts a copy that only the new drawing tags, and refuses a real loss beside it', () => {
      const node = { before: 'node:B', after: 'node:B' }
      const before: Array<[string, string | null]> = [['Start', 'node:A'], ['Box', 'node:B'], ['Box', null]]
      expect(keepsOtherTexts(before, [['Start', 'node:A'], ['Crate', 'node:B'], ['Crate', 'node:B']], node, 'Box', 'Crate', flow)).toBe(true)
      expect(keepsOtherTexts(before, [['Crate', 'node:B'], ['Crate', 'node:B']], node, 'Box', 'Crate', flow)).toBe(false)
      expect(keepsOtherTexts(before, [['Start', 'node:A'], ['Crate', 'node:B']], node, 'Box', 'Crate', flow)).toBe(false)
    })

    it('is accepted when a label is cleared or filled beside another with the same text, and refused when that one goes', () => {
      const clear = { before: 'edge:A->C#0', after: null }
      expect(keepsOtherTexts([['ok', 'edge:A->B#0'], ['ok', 'edge:A->C#0']], [['ok', 'edge:A->B#0']], clear, 'ok', '', edges)).toBe(true)
      expect(keepsOtherTexts([['ok', 'edge:A->B#0'], ['ok', 'edge:A->C#0']], [], clear, 'ok', '', edges)).toBe(false)
      expect(keepsOtherTexts(untagged(['ok', 'ok']), untagged(['ok']), none, 'ok', '', edges)).toBe(true)
      expect(keepsOtherTexts(untagged(['ok', 'ok']), untagged([]), none, 'ok', '', edges)).toBe(false)
      const fill = { before: null, after: 'edge:A->C#0' }
      expect(keepsOtherTexts([['ok', 'edge:A->B#0']], [['ok', 'edge:A->B#0'], ['ok', 'edge:A->C#0']], fill, '', 'ok', edges)).toBe(true)
      expect(keepsOtherTexts([['ok', 'edge:A->B#0']], [['ok', 'edge:A->C#0']], fill, '', 'ok', edges)).toBe(false)
    })

    it('is accepted when the new text counts as empty, as leading numbers do in a sequence', () => {
      const seq = parse('sequenceDiagram\n  A->>B: ok\n  B->>A: ok\n')
      const msg = { before: 'event:1', after: 'event:1' }
      expect(keepsOtherTexts([['ok', 'event:1'], ['ok', 'event:2']], [['200', 'event:1'], ['ok', 'event:2']], msg, 'ok', '200', seq)).toBe(true)
      expect(keepsOtherTexts([['ok', 'event:1'], ['ok', 'event:2']], [['200', 'event:1']], msg, 'ok', '200', seq)).toBe(false)
    })
  })

  it('lets a label appear or disappear when it is added or cleared', () => {
    expect(keepsOtherTexts(untagged(['Start', 'Box']), untagged(['Start', 'Box', 'go']), none, '', 'go', flow)).toBe(true)
    expect(keepsOtherTexts(untagged(['Start', 'Box', 'go']), untagged(['Start', 'Box']), none, 'go', '', flow)).toBe(true)
  })

  it('ignores spacing, hyphenation, generated commit ids and chart values', () => {
    expect(keepsOtherTexts(untagged(['Sta rt', 'Box']), untagged(['Sta\u00adrt', 'Crate']), none, 'Box', 'Crate', flow)).toBe(true)
    const git = parse('gitGraph\n  commit\n  commit id: "two"\n')
    expect(keepsOtherTexts(untagged(['0-1a2b3c4', 'two']), untagged(['0-9f8e7d6', 'deux']), none, 'two', 'deux', git)).toBe(true)
    const pie = parse('pie\n  "Cats" : 3\n  "Dogs" : 1\n')
    expect(keepsOtherTexts(untagged(['Cats 75%', 'Dogs 25%']), untagged(['Cats 60%', 'Wolves 40%']), none, 'Dogs', 'Wolves', pie)).toBe(true)
  })

  it('reads every drawn text once with its item and leaves out an open label', () => {
    document.body.innerHTML = '<svg><g data-mw-entity="node:A"><text>St<tspan>art</tspan></text></g><foreignObject><div><p>Box</p></div></foreignObject>' +
      '<foreignObject><p contenteditable="true">Typing</p></foreignObject></svg>'
    expect(taggedTexts(document.querySelector('svg')!)).toEqual({ texts: [['Start', 'node:A'], ['Box', null]], editing: true })
  })
})

describe('a delete removes its item and nothing else', () => {
  const before: Array<[string, string | null]> = [['Start', 'node:A'], ['Mid', 'node:B'], ['End', 'node:C'], ['go', 'edge:A->B#0'], ['Title', null]]
  const flowAfter = parse('---\ntitle: Title\n---\nflowchart LR\n  A[Start]\n  C[End]\n')
  const flowBefore = parse('---\ntitle: Title\n---\nflowchart LR\n  A[Start] -->|go| B[Mid]\n  B --> C[End]\n')

  it('accepts losing the item and its own links', () => {
    expect(keepsOthersAfterDelete(before, [['Start', 'node:A'], ['End', 'node:C'], ['Title', null]], ['node:B'], flowAfter, flowBefore)).toBe(true)
  })

  it('refuses when a cut link text is drawn as new nodes', () => {
    const opening = parse('flowchart LR\n  A[Start] ---|yes no| B[Next]\n')
    const start: TaggedTexts = [['Start', 'node:A'], ['yes no', null], ['Next', 'node:B']]
    const split = parse('flowchart LR\n  yes\n  no --> B[Next]\n')
    expect(keepsOthersAfterDelete(start, [['yes', 'node:yes'], ['no', 'node:no'], ['Next', 'node:B']], ['node:A'], split, opening)).toBe(false)
    const whole = parse('flowchart LR\n  yesno[yes no] --> B[Next]\n')
    expect(keepsOthersAfterDelete(start, [['yes no', 'node:yesno'], ['Next', 'node:B']], ['node:A'], whole, opening)).toBe(false)
  })

  it('accepts a second link of the same nodes that moves up, and a group left as a node', () => {
    const opening = parse('flowchart LR\n  A --> B\n  A -->|two| B\n')
    const rest = parse('flowchart LR\n  A -->|two| B\n')
    const start: TaggedTexts = [['A', 'node:A'], ['B', 'node:B'], ['two', 'edge:A->B#1']]
    expect(keepsOthersAfterDelete(start, [['A', 'node:A'], ['B', 'node:B'], ['two', 'edge:A->B#0']], ['edge:A->B#0'], rest, opening)).toBe(true)
    const grouped = parse('flowchart LR\n  X --> S\n  subgraph S [Title]\n    A\n  end\n')
    const emptied = parse('flowchart LR\n  X --> S\n  subgraph S [Title]\n  end\n')
    expect(keepsOthersAfterDelete([['X', 'node:X'], ['Title', 'subgraph:S'], ['A', 'node:A']], [['X', 'node:X'], ['Title', 'node:S']], ['node:A'], emptied, grouped)).toBe(true)
  })

  it('accepts an item the source already had when the drawing marks it only after the delete', () => {
    const opening = parse('classDiagram\n  bar ()-- foo\n')
    const rest = parse('classDiagram\n  class bar\n')
    expect(keepsOthersAfterDelete([['bar', null], ['foo', 'class:foo']], [['bar', 'class:bar']], ['class:foo'], rest, opening)).toBe(true)
  })

  it('refuses when the item is still drawn', () => {
    expect(keepsOthersAfterDelete(before, [['Start', 'node:A'], ['Mid', null], ['End', 'node:C'], ['Title', null]], ['node:B'], flowAfter, flowBefore)).toBe(false)
  })

  it('matches a text that moved to another item before using the copies of the deleted item', () => {
    const seqBefore = parse('sequenceDiagram\n  participant A as same\n  participant B as other\n  A->>B: same\n  B->>B: same\n')
    const seqAfter = parse('sequenceDiagram\n  participant B as other\n  B->>B: same\n')
    const drawnBefore: Array<[string, string | null]> = [['same', 'participant:A'], ['other', 'participant:B'], ['same', 'event:3'], ['same', 'event:4']]
    expect(keepsOthersAfterDelete(drawnBefore, [['other', 'participant:B'], ['same', 'event:2']], ['participant:A'], seqAfter, seqBefore)).toBe(true)
    expect(keepsOthersAfterDelete(drawnBefore, [['same', 'event:2']], ['participant:A'], seqAfter, seqBefore)).toBe(false)
  })

  it('accepts losing the heading of a section the delete left empty, and nothing else', () => {
    const journeyBefore = parse('journey\n  section A\n    One: 5: Me\n  section B\n    Two: 3: Me\n')
    const journeyAfter = parse('journey\n  section A\n  section B\n    Two: 3: Me\n')
    const drawnBefore: Array<[string, string | null]> = [['A', null], ['One', 'item:2'], ['B', null], ['Two', 'item:4']]
    expect(keepsOthersAfterDelete(drawnBefore, [['B', null], ['Two', 'item:4']], ['item:2'], journeyAfter, journeyBefore)).toBe(true)
    expect(keepsOthersAfterDelete(drawnBefore, [['Two', 'item:4']], ['item:2'], journeyAfter, journeyBefore)).toBe(false)
    const keptBefore = parse('journey\n  section A\n    One: 5: Me\n    Three: 1: Me\n  section B\n    Two: 3: Me\n')
    const kept = parse('journey\n  section A\n    Three: 1: Me\n  section B\n    Two: 3: Me\n')
    expect(keepsOthersAfterDelete([['A', null], ['One', 'item:2'], ['Three', 'item:3'], ['B', null], ['Two', 'item:5']],
      [['Three', 'item:3'], ['B', null], ['Two', 'item:5']], ['item:2'], kept, keptBefore)).toBe(false)
    const ganttBefore = parse('gantt\n  dateFormat YYYY-MM-DD\n  section S\n  Plan :a1, 2026-01-01, 9d\n  section T\n  Build :a2, 2026-01-02, 9d\n')
    const ganttAfter = parse('gantt\n  dateFormat YYYY-MM-DD\n  section S\n  section T\n  Build :a2, 2026-01-02, 9d\n')
    expect(keepsOthersAfterDelete([['S', null], ['Plan', 'task:3'], ['T', null], ['Build', 'task:5']], [['T', null], ['Build', 'task:4']], ['task:3'], ganttAfter, ganttBefore)).toBe(true)
  })

  it('refuses when another item disappears or a new text appears', () => {
    expect(keepsOthersAfterDelete(before, [['Start', 'node:A'], ['Title', null]], ['node:B'], flowAfter, flowBefore)).toBe(false)
    expect(keepsOthersAfterDelete(before, [['Start', 'node:A'], ['End', 'node:C'], ['Title', null], ['B', null]], ['node:B'], flowAfter, flowBefore)).toBe(false)
  })

  it('lets a block label go when the source keeps its letters only inside another word', () => {
    const before: Array<[string, string | null]> = [['Alice', 'participant:Alice'], ['Bob', 'participant:Bob'], ['par', null], ['Hello', 'event:2']]
    const after = parse('sequenceDiagram\n    participant Bob\n')
    const opening = parse('sequenceDiagram\n    par Alice to Bob\n    Alice->>Bob: Hello\n    end\n')
    expect(keepsOthersAfterDelete(before, [['Bob', 'participant:Bob']], ['participant:Alice'], after, opening)).toBe(true)
    expect(keepsOthersAfterDelete(before, [['Bob', 'participant:Bob']], ['participant:Alice'], parse('sequenceDiagram\n    participant Bob\n    Note over Bob: par\n'), opening)).toBe(false)
  })

  it('lets untagged copies go as far as the source lost them', () => {
    const before: Array<[string, string | null]> = [['IdCard', 'class:IdCard'], ['1', null], ['1', null], ['1', null], ['1', null], ['Bike', 'class:Bike'], ['Student', 'class:Student']]
    const opening = parse('classDiagram\n  Student "1" --o "1" IdCard\n  Student "1" --o "1" Bike\n')
    const after: Array<[string, string | null]> = [['1', null], ['1', null], ['Bike', 'class:Bike'], ['Student', 'class:Student']]
    expect(keepsOthersAfterDelete(before, after, ['class:IdCard'], parse('classDiagram\n  Student "1" --o "1" Bike\n'), opening)).toBe(true)
    expect(keepsOthersAfterDelete(before, after, ['class:IdCard'], parse('classDiagram\n  Student "1" --o "1" IdCard2\n  Student "1" --o "1" Bike\n'), opening)).toBe(false)
  })

  it('lets a value label go whose letters and digits the check ignores', () => {
    const rows: Array<[string, string | null]> = [['Budget', 'item:1'], ['$1,500,000', null], ['Ops', 'item:2'], ['$700,000', null]]
    const opening = parse('---\nconfig:\n  treemap:\n    valueFormat: \'$0,0\'\n---\ntreemap\n"Budget"\n  "Ops"\n    "Pay": 700000\n')
    const after = parse('---\nconfig:\n  treemap:\n    valueFormat: \'$0,0\'\n---\ntreemap\n  "Ops"\n    "Pay": 700000\n')
    expect(keepsOthersAfterDelete(rows, [['Ops', 'item:1'], ['$700,000', null]], ['item:1'], after, opening)).toBe(true)
  })

  it('follows items whose ids shift after the delete', () => {
    const rows: Array<[string, string | null]> = [['one', 'item:1'], ['two', 'item:2'], ['three', 'item:3']]
    expect(keepsOthersAfterDelete(rows, [['one', 'item:1'], ['three', 'item:2']], ['item:2'], parse('pie\n  "one" : 1\n  "three" : 1\n'), 'pie\n  "one" : 1\n  "two" : 1\n  "three" : 1\n')).toBe(true)
  })
})

describe('an edited label the renderer shortens or hides', () => {
  const after = parse('treemap-beta\n"Root"\n  "Short": 15\n  "Chairs": 10\n')
  it('accepts a rename when the old label was drawn shortened', () => {
    expect(keepsOtherTexts([['Tables ZZZZ…', null], ['Chairs', 'item:3']], [['Short', null], ['Chairs', 'item:3']], none,
      'Tables ' + 'Z'.repeat(40), 'Short', after)).toBe(true)
  })
  it('accepts a rename when the old label was not drawn at all', () => {
    expect(keepsOtherTexts([['Chairs', 'item:3']], [['Short', null], ['Chairs', 'item:3']], none, 'Tables ' + 'Z'.repeat(40), 'Short', after)).toBe(true)
  })
  it('still refuses a rename that loses another label', () => {
    expect(keepsOtherTexts([['Tables ZZZZ…', null], ['Chairs', 'item:3']], [['Short', null]], none, 'Tables ' + 'Z'.repeat(40), 'Short', after)).toBe(false)
  })
})

describe('a label turned into a text another item shows', () => {
  const radar = parse('radar-beta\n  axis a["Speed"], b["Power"]\n')
  const axis = { before: 'item:2', after: 'item:2' }

  it('is accepted when only that label changed into the new text', () => {
    expect(swapsOneLabel([['Speed', 'item:2'], ['Power', null]], [['Power', null], ['Power', null]], axis, 'Speed', 'Power', radar)).toBe(true)
    expect(swapsOneLabel([['Speed', null], ['Power', null]], [['Power', null], ['Power', null]], { before: null, after: null }, 'Speed', 'Power', radar)).toBe(true)
  })

  it('is accepted when the edited item draws other texts beside its label', () => {
    const c4 = parse('C4Context\n  Person(a, "Ann", "x")\n  Person(b, "Bob", "y")\n')
    const person = { before: 'item:2', after: 'item:2' }
    const drawnBefore: Array<[string, string | null]> = [['<<person>>', 'item:1'], ['Ann', 'item:1'], ['x', 'item:1'], ['<<person>>', 'item:2'], ['Bob', 'item:2'], ['y', 'item:2']]
    const untagged: Array<[string, string | null]> = [['<<person>>', null], ['Ann', null], ['x', null], ['<<person>>', null], ['Ann', null], ['y', null]]
    expect(swapsOneLabel(drawnBefore, untagged, person, 'Bob', 'Ann', c4)).toBe(true)
    expect(swapsOneLabel(drawnBefore, untagged.filter(([text]) => text !== 'y'), person, 'Bob', 'Ann', c4)).toBe(false)
  })

  it('is refused when anything else changed, the text is not shown twice, or two items merged', () => {
    expect(swapsOneLabel([['Speed', 'item:2'], ['Power', null], ['Range', null]], [['Power', null], ['Power', null]], axis, 'Speed', 'Power', radar)).toBe(false)
    expect(swapsOneLabel([['Speed', 'item:2'], ['Power', null]], [['Power', null], ['Power', null], ['Power', null]], axis, 'Speed', 'Power', radar)).toBe(false)
    expect(swapsOneLabel([['Speed', 'item:2'], ['Power', null]], [['Power', null]], axis, 'Speed', 'Power', radar)).toBe(false)
    expect(swapsOneLabel([['Speed', 'item:2'], ['Speed', 'item:2'], ['Power', null]], [['Power', null], ['Power', null], ['Speed', null]], axis, 'Speed', 'Power', radar)).toBe(false)
    expect(swapsOneLabel([['Speed', 'item:2'], ['Power', null]], [['Power', null], ['Power', null]], axis, 'Speed', '', radar)).toBe(false)
    expect(swapsOneLabel([['Speed', 'item:2'], ['Power', null], ['Power', null]], [['Speed', 'item:2'], ['Power', null], ['Power', null]], axis, 'Speed', 'Power', radar)).toBe(false)
  })
})
