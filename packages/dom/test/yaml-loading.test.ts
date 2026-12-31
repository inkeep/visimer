import { expect, it } from 'vitest'
import { createEditor } from '../src'
import { createEditor as all } from '../src/all'
import { createEditor as slim, flowchart, yaml } from '../src/slim'

it.each(['yaml', 'yaml-beta'])('loads %s only when its editor is available', async header => {
  const code = `${header}\nrecord:\n  name: old\n`
  const op = { type: 'yaml.setScalar', path: 'record.name', value: 'new' } as const
  const omitted = slim({ code, diagrams: [flowchart] })
  expect(await omitted.prepare()).toBe(false)
  expect(omitted.dispatch(op)).toBeNull()
  const lazy = createEditor({ code })
  expect(lazy.result.yaml).toBeNull()
  const prepared: string[] = []
  lazy.on('prepared', result => prepared.push(result.typeInfo!.id))
  for (const editor of [lazy, slim({ code, diagrams: [yaml] }), all({ code })]) {
    expect(await editor.prepare()).toBe(true)
    expect(editor.dispatch(op)).not.toBeNull()
    expect(editor.dispatch({ type: 'yaml.addProperty', path: 'record', key: 'status', value: 'ready' })).not.toBeNull()
    expect(editor.code).toBe(`${header}\nrecord:\n  name: new\n  status: "ready"\n`)
    expect(editor.undo()).toBe(true)
    expect(editor.undo()).toBe(true)
    expect(editor.code).toBe(code)
  }
  expect(prepared).toEqual(['yaml'])
})
