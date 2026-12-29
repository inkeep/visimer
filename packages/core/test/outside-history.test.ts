import { expect, it, vi } from 'vitest'
import { MermaidWysiwygEditor } from '../src'

const code = 'flowchart TD\n A[First] --> B[End]\n B --> C[Last]\n'
const rename = (id: string, label: string) => ({ type: 'renameNode', id, label }) as const
const outside = (ed: MermaidWysiwygEditor, from: string, to: string) => {
  expect(ed.code).toContain(from)
  ed.setCode(ed.code.replace(from, to), 'external')
}

it('undoes and redoes the own edit and keeps the outside change that came after it', () => {
  const ed = new MermaidWysiwygEditor({ code })
  ed.dispatch(rename('C', 'Mine'))
  outside(ed, 'First', 'Written by Ann')
  const theirs = code.replace('First', 'Written by Ann')
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(theirs)
  expect(ed.canUndo).toBe(false)
  expect(ed.redo()).toBe(true)
  expect(ed.code).toBe(theirs.replace('Last', 'Mine'))
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(theirs)
})

it('has nothing to undo after an outside change alone', () => {
  const ed = new MermaidWysiwygEditor({ code })
  outside(ed, 'First', 'Theirs')
  expect(ed.canUndo).toBe(false)
  expect(ed.undo()).toBe(false)
  expect(ed.code).toContain('Theirs')
})

it('takes back several own steps one at a time around outside changes', () => {
  const ed = new MermaidWysiwygEditor({ code })
  ed.dispatch(rename('A', 'One'))
  outside(ed, 'Last', 'Ann 1')
  ed.dispatch(rename('B', 'Two'))
  ed.setCode(' %% note by Ann\n' + ed.code, 'external')
  ed.dispatch({ type: 'connect', source: 'A', target: 'C' })
  outside(ed, 'Ann 1', 'Ann 2')
  const theirs = ' %% note by Ann\n' + code.replace('Last', 'Ann 2')
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(theirs.replace('First', 'One').replace('End', 'Two'))
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(theirs.replace('First', 'One'))
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(theirs)
  expect(ed.undo()).toBe(false)
  for (let i = 0; i < 3; i++) expect(ed.redo()).toBe(true)
  expect(ed.result.flowchart?.edges.map(edge => edge.entityId)).toContain('edge:A->C#0')
  expect(ed.code).toContain('Ann 2')
})

it('drops the steps that an outside change to the same text makes unsafe', () => {
  const ed = new MermaidWysiwygEditor({ code })
  ed.dispatch(rename('B', 'Older'))
  ed.dispatch(rename('A', 'Mine'))
  ed.dispatch(rename('C', 'Newer'))
  outside(ed, 'Mine', 'Theirs')
  expect(ed.undo()).toBe(true)
  const kept = code.replace('First', 'Theirs').replace('End', 'Older')
  expect(ed.code).toBe(kept)
  expect(ed.canUndo).toBe(false)
  expect(ed.undo()).toBe(false)
  expect(ed.code).toBe(kept)
})

it.each([
  ['goes on with the same word', 'Minecraft', false],
  ['puts letters before the same word', 'Undermine', false],
  ['adds a sign after the word', 'Mine!', true],
  ['adds a word after it', 'Mine too', true],
])('undo after someone %s', (_, theirs, survives) => {
  const ed = new MermaidWysiwygEditor({ code })
  ed.dispatch(rename('C', theirs === 'Undermine' ? 'mine' : 'Mine'))
  outside(ed, theirs === 'Undermine' ? 'mine' : 'Mine', theirs)
  expect(ed.undo()).toBe(survives)
  expect(ed.code).toBe(code.replace('Last', survives ? theirs.replace('Mine', 'Last') : theirs))
})

it.each([
  ['finishes a word that the own edit changed at its start', 'Cat', 'Bat', 'Batman'],
  ['repeats the last letter of the word', 'sat', 'saa', 'saaa'],
  ['shortens the word', 'Catch', 'Batch', 'Bat'],
])('does not undo after someone %s', (_, opening, mine, theirs) => {
  const ed = new MermaidWysiwygEditor({ code: code.replace('Last', opening) })
  ed.dispatch(rename('C', mine))
  outside(ed, mine, theirs)
  expect(ed.undo()).toBe(false)
  expect(ed.code).toBe(code.replace('Last', theirs))
})

it('keeps the one line that is left when someone deletes the own copy of it', () => {
  const ed = new MermaidWysiwygEditor({ code: 'flowchart TD\n%% x\n' })
  ed.setCode(ed.code + '%% x\n', 'api')
  ed.applyEdits([{ start: 18, end: 23, text: '' }], 'external')
  expect(ed.code).toBe('flowchart TD\n%% x\n')
  expect(ed.undo()).toBe(false)
  expect(ed.code).toBe('flowchart TD\n%% x\n')
})

it('has nothing to redo after an outside change', () => {
  const ed = new MermaidWysiwygEditor({ code })
  ed.dispatch(rename('C', 'Mine'))
  ed.undo()
  outside(ed, 'First', 'Theirs')
  expect(ed.canRedo).toBe(false)
  expect(ed.redo()).toBe(false)
  expect(ed.code).toBe(code.replace('First', 'Theirs'))
})

it('drops the redo of a cancelled canvas edit on an outside change', () => {
  const ed = new MermaidWysiwygEditor({ code })
  const replay = vi.fn(() => true)
  ed.stageWrite({ current: () => true, cancel: () => {}, replay, rebase: () => { throw Error('Rebased') } })
  ed.undo()
  outside(ed, 'First', 'Theirs')
  expect(ed.redo()).toBe(false)
  expect(replay).not.toHaveBeenCalled()
})

it('restores a deleted message in place, and later edits find the right rows', () => {
  const sequence = 'sequenceDiagram\n A->>B: One\n B->>A: Two\n A->>B: Three\n'
  const ed = new MermaidWysiwygEditor({ code: sequence })
  const two = ed.result.sequence?.events[1].entityId ?? ''
  ed.deleteEntities([two])
  ed.setCode(ed.code.replace(' A->>B: One\n', ' A->>B: Zero by Ann\n A->>B: One\n'), 'external')
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(sequence.replace(' A->>B: One\n', ' A->>B: Zero by Ann\n A->>B: One\n'))
  const events = ed.result.sequence?.events ?? []
  expect(new Set(events.map(event => event.entityId)).size).toBe(4)
  ed.deleteEntities([events[2].entityId])
  expect(ed.code).not.toContain('Two')
  expect(ed.code).toContain('Three')
})

it('takes back a refused early write after an outside change', () => {
  const ed = new MermaidWysiwygEditor({ code })
  const write = ed.stageWrite({ current: () => true, cancel: () => {}, replay: () => false })
  write.publish(() => ed.dispatch(rename('C', 'Refused')), { unchecked: true })
  outside(ed, 'First', 'Theirs')
  expect(write.takeBack()).toBe(true)
  expect(ed.code).toBe(code.replace('First', 'Theirs'))
  expect(ed.canUndo).toBe(false)
})

function missingRows(ed: MermaidWysiwygEditor) {
  const missing: string[] = []
  ed.on('change', ({ idRemap, result }) => {
    const ids = new Set(result.sequence?.events.map(event => event.entityId))
    for (const next of idRemap.values()) if (next?.startsWith('event:') && !ids.has(next)) missing.push(next)
  })
  return missing
}

it('offers no redo after taking back an early write that an outside change followed', () => {
  const ed = new MermaidWysiwygEditor({ code })
  ed.dispatch(rename('A', 'Mine'))
  ed.undo()
  const write = ed.stageWrite({ current: () => true, cancel: () => {}, replay: () => false })
  write.publish(() => ed.dispatch(rename('B', 'Refused')), { unchecked: true })
  outside(ed, 'First', 'Theirs')
  expect(write.takeBack()).toBe(true)
  expect(ed.redo()).toBe(false)
  expect(ed.code).toBe(code.replace('First', 'Theirs'))
})

it('offers no redo of an edit undone between an outside change and the refusal of an early write', () => {
  const ed = new MermaidWysiwygEditor({ code })
  const write = ed.stageWrite({ current: () => true, cancel: () => {}, replay: () => false })
  write.publish(() => ed.dispatch(rename('A', 'Much longer')), { unchecked: true })
  ed.setCode(ed.code + ' D[Theirs]\n', 'external')
  ed.dispatch(rename('C', 'Mine'))
  ed.undo()
  expect(write.takeBack()).toBe(true)
  expect(ed.redo()).toBe(false)
  expect(ed.code).toBe(code + ' D[Theirs]\n')
})

it.each(['cannot be repeated', 'is refused when repeated'])('offers no redo that builds on an unconfirmed edit which %s', how => {
  const ed = new MermaidWysiwygEditor({ code })
  const stage = (replay: () => boolean) => ed.stageWrite({ current: () => true, cancel: () => {}, replay })
  const write = stage(() => {
    if (how === 'cannot be repeated') return false
    stage(() => false).release()
    return true
  })
  write.publish(() => ed.dispatch(rename('A', 'Much longer')), { unchecked: true })
  ed.dispatch(rename('C', 'Mine'))
  ed.undo()
  ed.undo()
  expect(ed.redo()).toBe(how !== 'cannot be repeated')
  expect(ed.canRedo).toBe(false)
  expect(ed.redo()).toBe(false)
  expect(ed.code).toBe(code)
})

it('takes a refused label back to its opening text when an outside change came in between', () => {
  const ed = new MermaidWysiwygEditor({ code })
  const session = ed.beginEdit('canvas')
  session.update(rename('C', 'Saved'))
  const write = ed.stageWrite({ current: () => true, cancel: () => {}, replay: () => false })
  write.publish(() => session.update(rename('C', 'Bad')), { unchecked: true })
  outside(ed, 'First', 'Theirs')
  expect(write.takeBack()).toBe(true)
  expect(ed.code).toBe(code.replace('First', 'Theirs'))
  expect(ed.canUndo).toBe(false)
})

it('keeps the own character when an outside edit deletes one just like it', () => {
  const ed = new MermaidWysiwygEditor({ code: 'flowchart TD\n A[aa]' })
  ed.applyEdits([{ start: 18, end: 18, text: 'a' }], 'canvas')
  expect(ed.code).toBe('flowchart TD\n A[aaa]')
  ed.applyEdits([{ start: 18, end: 19, text: '' }], 'external')
  ed.undo()
  expect(ed.code).toBe('flowchart TD\n A[aa]')
})

it('undoes edits that an outside deletion brings to the same place', () => {
  const ed = new MermaidWysiwygEditor({ code: '%% a b c' })
  ed.applyEdits([{ start: 3, end: 4, text: '' }, { start: 7, end: 8, text: 'X' }], 'canvas')
  expect(ed.code).toBe('%%  b X')
  ed.applyEdits([{ start: 3, end: 6, text: '' }], 'external')
  expect(ed.code).toBe('%% X')
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe('%% ac')
})

it.each(['dispatchBatch', 'beginEdit', 'deleteEntities'] as const)('applies an external %s without making it a step', how => {
  const ed = new MermaidWysiwygEditor({ code })
  ed.dispatch(rename('B', 'Mine'))
  const edits: unknown[] = []
  ed.on('change', event => edits.push(event.edits))
  if (how === 'dispatchBatch') ed.dispatchBatch([rename('A', 'Theirs, longer')], 'external')
  else if (how === 'deleteEntities') ed.deleteEntities(['node:A'], 'external')
  else {
    const session = ed.beginEdit('external')
    session.update(rename('A', 'Theirs'))
    session.update(rename('A', 'Theirs, longer'))
    session.commit()
  }
  const theirs = ed.code
  expect(theirs).not.toContain('First')
  expect(edits).not.toHaveLength(0)
  expect(edits.every(list => Array.isArray(list) && list.length > 0)).toBe(true)
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(theirs.replace('Mine', 'End'))
  expect(ed.undo()).toBe(false)
})

it('follows a class through the undo and redo of its rename after an outside change', () => {
  const ed = new MermaidWysiwygEditor({ code: 'classDiagram\n class Box' })
  ed.dispatch({ type: 'cl.renameClass', id: 'Box', name: 'Crate' })
  ed.setCode(ed.code + '\n %% Ann', 'external')
  ed.setSelection(['class:Crate'])
  const seen: unknown[] = []
  ed.on('change', ({ idRemap, sourceReplaced }) => seen.push([idRemap.get('class:Crate') ?? idRemap.get('class:Box'), sourceReplaced]))
  ed.undo()
  expect(ed.selection).toEqual(['class:Box'])
  ed.redo()
  expect(ed.selection).toEqual(['class:Crate'])
  expect(seen).toEqual([['class:Box', false], ['class:Crate', false]])
})

it('follows two classes that swapped names through undo and redo after an outside change', () => {
  const ed = new MermaidWysiwygEditor({ code: 'classDiagram\n class A\n class B' })
  ed.dispatch({ type: 'cl.addClass', name: 'Extra' })
  ed.setCode(ed.code + '\n %% Ann', 'external')
  const swap = [['A', 'Temp'], ['B', 'A'], ['Temp', 'B']].map(([id, name]) => ({ type: 'cl.renameClass', id, name }) as const)
  ed.setSelection(['class:A'])
  expect(ed.dispatchBatch(swap)?.idRemap.get('class:A')).toBe('class:B')
  for (const step of ['undo', 'undo', 'redo', 'redo'] as const) expect(ed[step]()).toBe(true)
  expect(ed.selection).toEqual(['class:B'])
})

it('reports a kept diagram when undo of a replaced source leaves the outside part of it', () => {
  const ed = new MermaidWysiwygEditor({ code: 'flowchart TD\n A' })
  ed.setCode('flowchart TD\n B', 'api')
  ed.setCode(ed.code + '\n C[Theirs]', 'external')
  const seen: boolean[] = []
  ed.on('change', ({ sourceReplaced }) => seen.push(sourceReplaced))
  ed.undo()
  expect(ed.code).toBe('flowchart TD\n A\n C[Theirs]')
  expect(seen).toEqual([false])
})

it('keeps the selected connection selected when undo follows an outside insertion above it', () => {
  const links = 'flowchart LR\n A -->|one| B\n'
  const ed = new MermaidWysiwygEditor({ code: links })
  ed.setSelection(['edge:A->B#0'])
  ed.dispatch({ type: 'setEdgeLabel', edgeId: 'edge:A->B#0', label: 'mine' })
  ed.setCode(ed.code.replace(' A -->|mine| B\n', ' A -->|Ann| B\n A -->|mine| B\n'), 'external')
  expect(ed.selection).toEqual(['edge:A->B#1'])
  ed.undo()
  expect(ed.code).toContain('|Ann|')
  expect(ed.selection).toEqual(['edge:A->B#1'])
})

it('names only rows that exist while steps around an outside change are redone', () => {
  const ed = new MermaidWysiwygEditor({ code: 'sequenceDiagram\n A->>B: One\n' })
  const add = (text: string) => ed.dispatch({ type: 'seq.addMessage', source: 'A', target: 'B', text, afterEvent: null })
  add('Two')
  ed.setCode(ed.code + ' Note over A: Ann\n', 'external')
  add('Three')
  const stale = missingRows(ed)
  const all = ed.code
  for (const step of ['undo', 'undo', 'redo', 'redo'] as const) expect(ed[step]()).toBe(true)
  expect(ed.code).toBe(all)
  expect(stale).toEqual([])
})

function randomFrom(seed: number) {
  return (n: number) => {
    seed = (seed * 48271) % 2147483647
    return seed % n
  }
}

const flowOps = [
  () => rename('A', 'mine'), () => rename('B', 'yours'),
  () => ({ type: 'connect', source: 'A', target: 'C' }) as const,
  () => ({ type: 'setNodeColor', id: 'B', prop: 'fill', value: '#ef4444' }) as const,
  () => ({ type: 'addNode', shape: 'rect', label: 'New' }) as const,
  () => ({ type: 'deleteNode', id: 'C' }) as const,
]
const sequenceOps = [
  () => ({ type: 'seq.renameParticipant', id: 'A', name: 'mine' }) as const,
  () => ({ type: 'seq.addMessage', source: 'A', target: 'B', text: 'mine', afterEvent: null }) as const,
]

it.each([
  ['flowchart', code, flowOps, (n: number) => ` %% Ann ${n}`],
  ['sequence diagram', 'sequenceDiagram\n participant A\n participant B\n A->>B: One\n B->>A: Two\n', sequenceOps, (n: number) => ` Note over B: Ann ${n}`],
] as const)('leaves only the outside lines in a %s once every own step is undone', (_, opening, ops, line) => {
  const random = randomFrom(11)
  const added = (text: string) => text.split('\n').filter(l => l.includes('Ann'))
  for (let round = 0; round < 300; round++) {
    const ed = new MermaidWysiwygEditor({ code: opening })
    const missing = missingRows(ed)
    let own = 0
    let theirs: string[] = []
    let early: ReturnType<MermaidWysiwygEditor['stageWrite']> | null = null
    for (let step = 0; step < 12; step++) {
      const kind = random(7)
      const before = ed.code
      if (kind < 3) {
        ed.dispatch(ops[random(ops.length)]())
        if (ed.code !== before) own++
      }
      else if (kind === 3 && ed.undo()) own--
      else if (kind === 4 && ed.redo()) own++
      else if (kind === 6 && early) {
        if (random(2)) early.confirm()
        else if (early.takeBack()) own--
        early = null
      }
      else if (kind === 6) {
        early = ed.stageWrite({ current: () => true, cancel: () => {}, replay: () => false })
        early.publish(() => ed.dispatch(ops[random(ops.length)]()), { unchecked: true })
        if (ed.code !== before) own++
      }
      else if (kind === 5) {
        const lines = ed.code.split('\n')
        lines.splice(1 + random(lines.length - 1), 0, line(step))
        ed.setCode(lines.join('\n'), 'external')
        theirs = added(lines.join('\n'))
      }
      expect(added(ed.code), `round ${round}, step ${step}`).toEqual(theirs)
      const ids = (ed.result.sequence?.events ?? []).map(event => event.entityId)
      expect(new Set(ids).size).toBe(ids.length)
    }
    while (ed.undo()) own--
    expect(added(ed.code), `round ${round}`).toEqual(theirs)
    expect(own, `round ${round}`).toBe(0)
    expect(missing, `round ${round}`).toEqual([])
    expect(ed.code.split('\n').filter(l => !l.includes('Ann')).join('\n'), `round ${round}`).toBe(opening)
  }
})

it('never removes or splits outside text, whatever the order of edits, undo and redo', () => {
  const random = randomFrom(7)
  for (let round = 0; round < 400; round++) {
    const ed = new MermaidWysiwygEditor({ code: 'flowchart TD\n A[aaaa]\n B[bbbb]\n C[cccc]\n D[dddd]\n', coalesceMs: 0 })
    let theirs: string[] = []
    for (let step = 0; step < 14; step++) {
      const kind = random(5)
      if (kind < 2) {
        ed.dispatch(rename('ABCD'[random(4)], 'mine' + step))
        theirs = theirs.filter(text => ed.code.includes(text))
      } else if (kind === 2) {
        const text = 'QZ' + 'GHJKLMNPRSTUVW'[step]
        const label = [...ed.code.matchAll(/\[(\w+)\]/g)][random(4)]
        const at = label.index + 1 + random(label[1].length + 1)
        if (theirs.some(t => { const i = ed.code.indexOf(t); return at > i && at < i + t.length })) continue
        ed.setCode(ed.code.slice(0, at) + text + ed.code.slice(at), 'external')
        theirs.push(text)
      } else {
        const before = ed.code
        if (kind === 3) ed.undo()
        else ed.redo()
        for (const text of theirs) if (before.includes(text)) expect(ed.code, `round ${round}, step ${step}`).toContain(text)
      }
    }
  }
})
