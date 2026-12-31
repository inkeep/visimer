import { expect, it } from 'vitest'
import { DIAGRAM_TYPES } from '@visimer/core'
import { cases } from '../../../tests/browser/samples'
import { createEditor } from '../src'
import { createEditor as all } from '../src/all'
import { createEditor as slim, c4beta, cynefin, flowchart, ishikawa, json, mindmap, treeview, usecase, venn, wardley, zenuml } from '../src/slim'
import { loadDiagram } from '../src/load'

const code = 'flowchart LR\n  A[Before] --> B'
const other = 'sequenceDiagram\n  Alice->>Bob: Hello'
const rename = { type: 'renameNode', id: 'A', label: 'After' } as const

it('loads Wardley editing in lazy, selected and all builds', async () => {
  const code = 'wardley-beta\n component API [0.5, 0.4]\n'
  const omitted = slim({ code, diagrams: [flowchart] })
  expect(await omitted.prepare()).toBe(false)
  const unsupported = createEditor({ code: 'wardley-beta\n component API [0.5, 0.4]\n pipeline API {\n component Item [0.5]\n }' })
  expect(await unsupported.prepare()).toBe(false)
  expect(unsupported.result.typeInfo?.capability).toBe('render')
  for (const editor of [createEditor({ code }), slim({ code, diagrams: [wardley] }), all({ code })]) {
    expect(await editor.prepare()).toBe(true)
    expect(editor.dispatch({ type: 'li.setLabel', itemId: 'item:1', label: 'Service' })).not.toBeNull()
    expect(editor.code).toBe(code.replace('API', 'Service'))
  }
})

it('can load each editable diagram from the core registry', async () => {
  for (const { id, capability } of DIAGRAM_TYPES) {
    if (capability === 'edit') expect((await loadDiagram(id))?.engine.id, id).toBe(id)
  }
})

it('preserves TreeView edits in lazy, slim and all builds', async () => {
  const code = 'treeView\n  project/\n    src/\n      index.ts'
  for (const editor of [createEditor({ code }), slim({ code, diagrams: [treeview] }), all({ code })]) {
    expect(await editor.prepare()).toBe(true)
    expect(editor.dispatch({ type: 'li.setLabel', itemId: 'item:2', label: 'lib' })).not.toBeNull()
    expect(editor.code).toBe(code.replace('src/', 'lib/'))
    expect(editor.previewDelete(['item:2'])).toBeNull()
  }
})

it('loads Ishikawa editing in lazy, selected and all builds', async () => {
  const code = 'ishikawa-beta\n  Problem\n  Cause\n    Detail'
  const omitted = slim({ code, diagrams: [flowchart] })
  expect(await omitted.prepare()).toBe(false)
  for (const editor of [createEditor({ code }), slim({ code, diagrams: [ishikawa] }), all({ code })]) {
    expect(await editor.prepare()).toBe(true)
    expect(editor.dispatch({ type: 'li.setLabel', itemId: 'item:2', label: 'Method' })).not.toBeNull()
    expect(editor.code).toBe(code.replace('Cause', 'Method'))
    expect(editor.dispatch({ type: 'li.addItem', childOf: 'item:2' })).not.toBeNull()
    expect(editor.code).toContain('    Detail\n    New cause')
    expect(editor.undo()).toBe(true)
    expect(editor.code).toBe(code.replace('Cause', 'Method'))
  }
})

it('loads Venn editing in lazy, selected and all builds', async () => {
  const code = 'venn-beta\n  set A["Alpha"]\n  set B["Beta"]'
  const omitted = slim({ code, diagrams: [flowchart] })
  expect(await omitted.prepare()).toBe(false)
  for (const editor of [createEditor({ code }), slim({ code, diagrams: [venn] }), all({ code })]) {
    expect(await editor.prepare()).toBe(true)
    expect(editor.dispatch({ type: 'li.setLabel', itemId: 'item:1', label: 'First' })).not.toBeNull()
    expect(editor.code).toBe(code.replace('Alpha', 'First'))
    expect(editor.dispatch({ type: 'li.addItem', childOf: 'item:1' })).not.toBeNull()
    expect(editor.code).toContain('union A,B["New overlap"]')
  }
})

it('loads Cynefin editing in lazy, selected and all builds', async () => {
  const code = 'cynefin-beta\n  complex\n    "Investigate"\n  clear\n    "Restart"'
  const omitted = slim({ code, diagrams: [flowchart] })
  expect(await omitted.prepare()).toBe(false)
  for (const editor of [createEditor({ code }), slim({ code, diagrams: [cynefin] }), all({ code })]) {
    expect(await editor.prepare()).toBe(true)
    expect(editor.dispatch({ type: 'li.setLabel', itemId: 'item:2', label: 'Observe' })).not.toBeNull()
    expect(editor.code).toBe(code.replace('Investigate', 'Observe'))
    expect(editor.dispatch({ type: 'li.addItem', childOf: 'item:1' })).not.toBeNull()
    expect(editor.code).toContain('    "Observe"\n    "New item"')
  }
})

it('preserves Use Case edits in lazy, slim and all builds', async () => {
  const code = 'usecase\nactor A("Buyer")\nG("Pay")\nA --> G\n'
  for (const editor of [createEditor({ code }), slim({ code, diagrams: [usecase] }), all({ code })]) {
    expect(await editor.prepare()).toBe(true)
    expect(editor.dispatch({ type: 'li.setLabel', itemId: 'item:1', label: 'Customer' })).not.toBeNull()
    expect(editor.code).toBe(code.replace('Buyer', 'Customer'))
    expect(editor.undo()).toBe(true)
    expect(editor.code).toBe(code)
  }
})

it('preserves C4 beta edits in lazy, slim and all builds', async () => {
  const code = 'c4-beta context\nperson user "User"\nsoftwareSystem app "App"\nuser --> app\n'
  for (const editor of [createEditor({ code }), slim({ code, diagrams: [c4beta] }), all({ code })]) {
    expect(await editor.prepare()).toBe(true)
    expect(editor.dispatch({ type: 'li.setLabel', itemId: 'item:1', label: 'Customer' })).not.toBeNull()
    expect(editor.code).toBe(code.replace('"User"', '"Customer"'))
    expect(editor.undo()).toBe(true)
    expect(editor.code).toBe(code)
  }
})

it('loads ZenUML only when its editor is selected or available', async () => {
  const code = 'zenuml\nAlice\nBob\nAlice->Bob: Hi\n'
  expect(await slim({ code, diagrams: [flowchart] }).prepare()).toBe(false)
  for (const editor of [createEditor({ code }), slim({ code, diagrams: [zenuml] }), all({ code })]) {
    expect(await editor.prepare()).toBe(true)
    expect(editor.dispatch({ type: 'li.setLabel', itemId: 'item:3', label: 'Hello' })).not.toBeNull()
    expect(editor.code).toBe(code.replace('Hi', 'Hello'))
    expect(editor.undo()).toBe(true)
    expect(editor.code).toBe(code)
  }
})

it('edits JSON scalars and properties only when the JSON editor is available', async () => {
  const code = 'json\n{"a":1}'
  const rename = { type: 'json.setScalar', path: 'a', value: '2' } as const
  const omitted = slim({ code, diagrams: [flowchart] })
  expect(await omitted.prepare()).toBe(false)
  expect(omitted.dispatch(rename)).toBeNull()
  for (const editor of [createEditor({ code }), slim({ code, diagrams: [json] }), all({ code })]) {
    expect(await editor.prepare()).toBe(true)
    expect(editor.dispatch(rename)).not.toBeNull()
    expect(editor.dispatch({ type: 'json.addProperty', path: '$', key: 'b', value: 'two' })?.created).toEqual(['json:b'])
    expect(editor.entityAt(editor.code.indexOf('two'))).toBe('json:b')
    expect(editor.code).toBe('json\n{"a":2, "b": "two"}')
    expect(editor.undo()).toBe(true)
    expect(editor.code).toBe('json\n{"a":2}')
  }
})

for (const sample of cases) {
  const { name, code, edit } = sample
  if (!edit) continue
  it(`loads the same ${name} edits and source ranges as the synchronous editor`, async () => {
    const lazy = createEditor({ code })
    const eager = all({ code })
    await lazy.prepare()
    expect(lazy.entityRanges(edit.entity)).toEqual(eager.entityRanges(edit.entity))
    expect(lazy.dispatch(edit.op)).not.toBeNull()
    expect(eager.dispatch(edit.op)).not.toBeNull()
    expect(lazy.code).toEqual(eager.code)
    expect(lazy.code).not.toEqual(code)
  })
}

it('loads the current editor without replacing the source or adding undo steps', async () => {
  const editor = createEditor({ code })
  const prepared: string[] = []
  editor.on('prepared', result => prepared.push(result.typeInfo!.id))
  const changes: string[] = []
  editor.on('change', change => changes.push(change.code))
  expect(editor.result.flowchart).toBeNull()
  expect(await editor.prepare()).toBe(true)
  expect(await editor.prepare()).toBe(true)
  expect(prepared).toEqual(['flowchart'])
  expect(changes).toEqual([])
  expect(editor.result.flowchart?.nodes.length).toBe(2)
  expect(editor.canUndo).toBe(false)
  expect(editor.dispatch(rename)).not.toBeNull()
  editor.setCode(other)
  await editor.prepare()
  expect(prepared).toEqual(['flowchart', 'sequence'])
  expect(editor.result.sequence?.participants.length).toBe(2)
  editor.undo()
  expect(editor.result.flowchart?.nodeById.get('A')?.label).toBe('After')
})

it('remaps the original message through undo and redo of an insertion made before loading', async () => {
  const editor = createEditor({ code: other })
  const pending = editor.prepare()
  editor.setCode(other.replace('  Alice', '  Bob->>Alice: New\n  Alice'))
  await pending
  const [inserted, original] = editor.result.sequence!.events
  const remaps: Map<string, string | null>[] = []
  editor.on('change', change => remaps.push(change.idRemap))
  expect(editor.undo()).toBe(true)
  const restored = editor.result.sequence!.events[0].entityId
  expect(remaps[0].get(inserted.entityId)).toBeNull()
  expect(remaps[0].get(original.entityId)).toBe(restored)
  expect(editor.redo()).toBe(true)
  expect(remaps[1].get(restored)).toBe(editor.result.sequence!.events[1].entityId)
})

it('projects the latest text when edits arrive during the first load', async () => {
  const editor = createEditor({ code })
  const pending = editor.prepare()
  editor.setCode(code.replace('Before', 'Updated'))
  await pending
  expect(editor.result.flowchart?.nodeById.get('A')?.label).toBe('Updated')
  expect(editor.result.typeInfo?.capability).toBe('edit')
})

it.each(['external', 'undo and redo'])('reserves the ids of rows added before the sequence editor loads (%s)', async update => {
  const editor = createEditor({ code: other })
  const pending = editor.prepare()
  const grown = other + '\n  Alice->>Bob: Two\n  Alice->>Bob: Three\n  Alice->>Bob: Four'
  editor.setCode(grown, update === 'external' ? 'external' : 'code')
  if (update === 'undo and redo') expect(editor.undo()).toBe(true)
  await pending
  if (update === 'undo and redo') expect(editor.redo()).toBe(true)
  const before = editor.result.sequence!.events.map(event => event.entityId)
  expect(before).toHaveLength(4)
  const added = editor.dispatch({ type: 'seq.addMessage', source: 'Alice', target: 'Bob', text: 'Five' })?.created
  expect(added).toHaveLength(1)
  const after = editor.result.sequence!.events.map(event => event.entityId)
  expect(after).toEqual(before.concat(added!))
  expect(new Set(after).size).toBe(5)
})

it('ignores a late load after the source switches diagram types', async () => {
  const editor = createEditor({ code })
  const first = editor.prepare()
  editor.setCode(other, 'external')
  expect(await Promise.all([first, editor.prepare()])).toEqual([false, true])
  expect(editor.code).toBe(other)
  expect(editor.result.flowchart).toBeNull()
  expect(editor.result.sequence?.events.length).toBe(1)
})

it('reports a render-only diagram if the loaded engine rejects the graph', async () => {
  const joined = (prefix: string) => Array.from({ length: 101 }, (_, i) => prefix + i).join(' & ')
  const editor = createEditor({ code: `flowchart TD\n  ${joined('a')} --> ${joined('b')}` })
  expect(await editor.prepare()).toBe(false)
  expect(editor.result.flowchart).toBeNull()
  expect(editor.result.typeInfo?.capability).toBe('render')
  editor.setCode(code)
  expect(await editor.prepare()).toBe(true)
  expect(editor.dispatch(rename)).not.toBeNull()
})

it('limits previews, edits, type switches and history to the selected types', async () => {
  const editor = slim({ code, diagrams: [flowchart, mindmap] })
  expect(editor.preview(rename)).toContain('After')
  expect(editor.dispatch(rename)).not.toBeNull()
  editor.setCode(other)
  expect(await editor.prepare()).toBe(false)
  expect(editor.result.sequence).toBeNull()
  expect(editor.result.typeInfo?.capability).toBe('render')
  expect(editor.dispatch({ type: 'seq.renameParticipant', id: 'Alice', name: 'Amy' })).toBeNull()
  editor.undo()
  expect(editor.code).toContain('After')
  editor.setCode('mindmap\n  Root\n    Label')
  expect(editor.result.lineItems?.items.length).toBe(2)
  editor.setCode('timeline\n  2001 : Started')
  expect(editor.result.lineItems).toBeNull()
})

it('makes every editor available synchronously in the all entry', () => {
  const editor = all({ code })
  expect(editor.dispatch(rename)).not.toBeNull()
  editor.setCode(other)
  expect(editor.result.sequence?.events.length).toBe(1)
})
