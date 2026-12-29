import { expect, it, vi } from 'vitest'
import { MermaidWysiwygEditor } from '../src'

const code = 'flowchart TD\nA[First] --> B[End]'

it('signals history availability even when Undo cancels without a source change', async () => {
  const ed = new MermaidWysiwygEditor({ code })
  const states: boolean[][] = []
  ed.on('historyChange', ({ canUndo, canRedo }) => states.push([canUndo, canRedo]))
  const changes: string[] = []
  ed.on('change', event => changes.push(event.code))
  ed.stageWrite({ current: () => true, cancel: () => {}, replay: () => false })
  await Promise.resolve()
  expect(ed.undo()).toBe(true)
  await Promise.resolve()
  expect(states).toEqual([[true, false], [false, true]])
  expect(changes).toEqual([])
})

it('orders synchronous history around the newest submitted canvas edit', () => {
  const ed = new MermaidWysiwygEditor({ code })
  ed.setCode(code.replace('First', 'Before'))
  const events: string[] = []
  const stage = () => ed.stageWrite({
    current: () => true,
    cancel() { events.push('cancel') },
    replay() {
      events.push('validate')
      stage()
      return true
    },
  })
  stage()
  expect(ed.canUndo).toBe(true)
  expect(ed.redo()).toBe(false)
  expect(ed.undo()).toBe(true)
  expect(ed.code).toContain('Before')
  expect(ed.canRedo).toBe(true)
  expect(ed.redo()).toBe(true)
  expect(events).toEqual(['cancel', 'validate'])
  expect(ed.code).toContain('Before')
  expect(ed.undo()).toBe(true)
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(code)
  expect(ed.redo()).toBe(true)
  expect(ed.code).toContain('Before')
  expect(ed.redo()).toBe(true)
  expect(events).toEqual(['cancel', 'validate', 'cancel', 'validate'])
})

it('keeps prior redo intact if a staged edit is refused', () => {
  const ed = new MermaidWysiwygEditor({ code })
  const future = code.replace('First', 'Future')
  ed.setCode(future)
  ed.undo()
  const finish = ed.stageWrite({ current: () => true, cancel: () => {}, replay: () => false })
  expect(ed.canRedo).toBe(false)
  expect(ed.redo()).toBe(false)
  expect(ed.code).toBe(code)
  finish.release()
  expect(ed.redo()).toBe(true)
  expect(ed.code).toBe(future)
})

it('ignores expired edits and keeps a headless editor synchronous', () => {
  const ed = new MermaidWysiwygEditor({ code })
  ed.stageWrite({ current: () => false, cancel: () => { throw Error('Expired write') }, replay: () => false })
  expect(ed.canUndo).toBe(false)
  expect(ed.undo()).toBe(false)
  const result = ed.dispatch({ type: 'duplicateNode', id: 'A' })
  expect(result?.created).toEqual(['node:C'])
  expect(ed.undo()).toBe(true)
  expect(ed.redo()).toBe(true)
})

it('never publishes a cancelled registration or loses a later redo when an earlier edit lands', () => {
  const ed = new MermaidWysiwygEditor({ code })
  const events: string[] = []
  const first = ed.stageWrite({ current: () => true, cancel() {}, replay: () => false })
  const second = ed.stageWrite({
    current: () => true,
    cancel() {},
    rebase: (_, event) => events.push(event.code),
    replay: () => { events.push('second'); return true },
  })
  expect(ed.undo()).toBe(true)
  expect(second.publish(() => ed.deleteEntities(['node:A']))).toBeNull()
  expect(first.publish(() => ed.dispatch({ type: 'renameNode', id: 'A', label: 'Saved' }))?.edits).toHaveLength(1)
  expect(ed.redo()).toBe(true)
  expect(events).toEqual([code.replace('First', 'Saved'), 'second'])
})

it('a host mutation clears a cancelled redo and returns its actual synchronous result', () => {
  const ed = new MermaidWysiwygEditor({ code })
  ed.stageWrite({ current: () => true, cancel: () => {}, replay: () => true })
  expect(ed.undo()).toBe(true)
  expect(ed.canRedo).toBe(true)
  expect(ed.dispatchBatch([{ type: 'renameNode', id: 'B', label: 'Done' }])?.edits).toHaveLength(1)
  expect(ed.redo()).toBe(false)
  expect(ed.code).toContain('B[Done]')
})

for (const confirmed of [false, true]) {
  it(confirmed ? 'redoes a confirmed write directly' : 'replays a write published before its check when Undo comes first', () => {
    const ed = new MermaidWysiwygEditor({ code })
    const checks: string[] = []
    const cancels: string[] = []
    const write = ed.stageWrite({ current: () => true, cancel(reason) { cancels.push(String(reason)) }, replay() { checks.push(ed.code); return true } })
    write.publish(() => ed.dispatch({ type: 'renameNode', id: 'A', label: 'Draft' }), { unchecked: true })
    const draft = code.replace('First', 'Draft')
    expect(ed.code).toBe(draft)
    if (confirmed) write.confirm()
    expect(ed.undo()).toBe(true)
    expect(ed.code).toBe(code)
    expect(ed.redo()).toBe(true)
    expect({ code: ed.code, checks, cancels }).toEqual(confirmed ? { code: draft, checks: [], cancels: [] } : { code, checks: [code], cancels: ['undo'] })
  })
}

it('a throwing listener still lets every listener run, and throws to a host that called the editor', () => {
  const ed = new MermaidWysiwygEditor({ code })
  const heard: string[] = []
  ed.on('change', () => { throw Error('first listener') })
  ed.on('change', event => heard.push(event.code))
  expect(() => ed.dispatch({ type: 'renameNode', id: 'A', label: 'Host' })).toThrow('first listener')
  const renamed = code.replace('First', 'Host')
  expect({ code: ed.code, heard }).toEqual({ code: renamed, heard: [renamed] })
})

it('inside isolateListeners a throwing listener is reported from a microtask instead', () => {
  const queued: (() => void)[] = []
  vi.stubGlobal('queueMicrotask', (callback: () => void) => queued.push(callback))
  try {
    const ed = new MermaidWysiwygEditor({ code })
    const heard: string[] = []
    ed.on('change', () => { throw Error('host listener') })
    ed.on('change', event => heard.push(event.code))
    const result = ed.isolateListeners(() => ed.isolateListeners(() => ed.dispatch({ type: 'renameNode', id: 'A', label: 'Canvas' })))
    expect(result?.edits.length).toBeGreaterThan(0)
    expect(heard).toEqual([code.replace('First', 'Canvas')])
    expect(queued).toHaveLength(1)
    expect(queued[0]).toThrow('host listener')
  } finally {
    vi.unstubAllGlobals()
  }
})

it('takes back exactly an unchecked write and restores the redo it cleared', () => {
  const ed = new MermaidWysiwygEditor({ code })
  const future = code.replace('First', 'Future')
  ed.setCode(future)
  ed.undo()
  const write = ed.stageWrite({ current: () => true, cancel: () => {}, replay: () => false })
  write.publish(() => ed.setCode(code.replace('First', 'Bad'), 'canvas'), { unchecked: true })
  expect(ed.canRedo).toBe(false)
  expect(write.takeBack()).toBe(true)
  expect(ed.code).toBe(code)
  expect(ed.redo()).toBe(true)
  expect(ed.code).toBe(future)
})

it('takes back an unchecked write without touching a write the host staged after it', () => {
  const ed = new MermaidWysiwygEditor({ code })
  const write = ed.stageWrite({ current: () => true, cancel: () => {}, replay: () => false })
  const host = vi.fn()
  ed.stageWrite({ current: () => true, cancel: host, replay: () => false })
  write.publish(() => ed.setCode(code.replace('First', 'Bad'), 'canvas'), { unchecked: true })
  expect(write.takeBack()).toBe(true)
  expect(ed.code).toBe(code)
  expect(host).not.toHaveBeenCalled()
  expect(ed.undo()).toBe(true)
  expect(host).toHaveBeenCalledWith('undo')
})

it('leaves an unchecked write when another change landed on top of it', () => {
  const ed = new MermaidWysiwygEditor({ code })
  const write = ed.stageWrite({ current: () => true, cancel: () => {}, replay: () => false })
  write.publish(() => ed.setCode(code.replace('First', 'Bad'), 'canvas'), { unchecked: true })
  ed.setCode(ed.code.replace('End', 'Later'), 'canvas')
  expect(write.takeBack()).toBe(false)
  expect(ed.code).toBe(code.replace('First', 'Bad').replace('End', 'Later'))
})

it('does not mark an earlier transaction when a publish only folds a session away', () => {
  const ed = new MermaidWysiwygEditor({ code })
  ed.setCode(code.replace('End', 'Earlier'), 'canvas')
  const session = ed.beginEdit('canvas')
  session.update({ type: 'renameNode', id: 'A', label: 'Live' })
  const write = ed.stageWrite({ current: () => true, cancel: () => {}, replay: () => false })
  write.publish(() => session.update(null), { unchecked: true })
  expect(write.takeBack()).toBe(false)
  expect(ed.code).toBe(code.replace('End', 'Earlier'))
})

it('leaves an unchecked write when an edit made and undone after it waits for Redo', () => {
  const ed = new MermaidWysiwygEditor({ code })
  const write = ed.stageWrite({ current: () => true, cancel: () => {}, replay: () => false })
  write.publish(() => ed.setCode(code.replace('First', 'Bad'), 'canvas'), { unchecked: true })
  const bad = ed.code
  ed.setCode(bad.replace('End', 'Later'), 'canvas')
  ed.undo()
  const prepare = vi.fn()
  expect(write.takeBack(prepare)).toBe(false)
  expect(prepare).not.toHaveBeenCalled()
  expect(ed.code).toBe(bad)
  expect(ed.redo()).toBe(true)
  expect(ed.code).toBe(bad.replace('End', 'Later'))
})

it('lets a host edit made while a write is taken back clear the Redo it restored', () => {
  const ed = new MermaidWysiwygEditor({ code })
  ed.setCode(code.replace('End', 'Future'))
  ed.undo()
  const write = ed.stageWrite({ current: () => true, cancel: () => {}, replay: () => false })
  write.publish(() => ed.setCode(code.replace('First', 'Bad'), 'canvas'), { unchecked: true })
  const host = code.replace('First', 'Host first line that is longer')
  const off = ed.on('change', ({ origin }) => {
    if (origin !== 'history') return
    off()
    ed.setCode(host)
  })
  expect(write.takeBack()).toBe(true)
  expect(ed.code).toBe(host)
  expect(ed.redo()).toBe(false)
  expect(ed.code).toBe(host)
})

it('takes a refused write back to the text of the same session that passed before it', () => {
  const ed = new MermaidWysiwygEditor({ code })
  const session = ed.beginEdit('canvas')
  session.update({ type: 'renameNode', id: 'A', label: 'Saved' })
  const write = ed.stageWrite({ current: () => true, cancel: () => {}, replay: () => false })
  const order: string[] = []
  ed.on('change', () => order.push('change'))
  write.publish(() => session.update({ type: 'renameNode', id: 'A', label: 'Bad' }), { unchecked: true })
  order.length = 0
  expect(write.takeBack(() => order.push('prepare'))).toBe(true)
  expect(order).toEqual(['prepare', 'change'])
  expect(ed.code).toBe(code.replace('First', 'Saved'))
  expect(ed.undo()).toBe(true)
  expect(ed.code).toBe(code)
  expect(ed.redo()).toBe(true)
  expect(ed.code).toBe(code.replace('First', 'Saved'))
})

it('applies an external replacement even when an external listener throws', () => {
  const ed = new MermaidWysiwygEditor({ code })
  ed.on('external', () => { throw Error('host listener') })
  expect(() => ed.setCode(code.replace('First', 'Theirs'), 'external')).toThrow('host listener')
  expect(ed.code).toBe(code.replace('First', 'Theirs'))
})

it('cancels staged writes on an external change, except those that follow it', () => {
  const ed = new MermaidWysiwygEditor({ code })
  const cancelled: string[] = []
  const stage = (name: string, follows: boolean) => ed.stageWrite({
    current: () => true, cancel: () => { cancelled.push(name) }, replay: () => false, followsExternal: () => follows,
  })
  const label = stage('label', false)
  const color = stage('color', true)
  ed.setCode(code.replace('First', 'Theirs'), 'external')
  expect(cancelled).toEqual(['label'])
  expect(label.publish(() => true)).toBeNull()
  expect(color.publish(() => ed.dispatch({ type: 'renameNode', id: 'B', label: 'Mine' }))).not.toBeNull()
  expect(ed.code).toBe('flowchart TD\nA[Theirs] --> B[Mine]')
})

it('redoes a staged write implemented as a class with its own receiver', () => {
  const ed = new MermaidWysiwygEditor({ code })
  class Write {
    replays = 0
    current() { return true }
    cancel() {}
    replay() { this.replays++; return true }
  }
  const write = new Write()
  ed.stageWrite(write)
  expect(ed.undo()).toBe(true)
  expect(ed.redo()).toBe(true)
  expect(write.replays).toBe(1)
})
