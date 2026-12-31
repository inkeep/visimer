import { expect, it } from 'vitest'
import { createEditor } from '../src'
import { createEditor as all } from '../src/all'
import { createEditor as slim, eventmodeling, flowchart } from '../src/slim'

it('loads Event Modeling in lazy, selected and all editors', async () => {
  const code = 'eventmodeling\n tf 01 evt First'
  const op = { type: 'li.setLabel', itemId: 'item:1', label: 'Changed' } as const
  const omitted = slim({ code, diagrams: [flowchart] })
  expect(await omitted.prepare()).toBe(false)
  expect(omitted.dispatch(op)).toBeNull()
  const lazy = createEditor({ code })
  const selected = slim({ code, diagrams: [eventmodeling] })
  const eager = all({ code })
  expect(lazy.result.lineItems).toBeNull()
  expect(eager.dispatch(op)).not.toBeNull()
  expect(await lazy.prepare()).toBe(true)
  expect(await selected.prepare()).toBe(true)
  for (const editor of [lazy, selected]) {
    expect(editor.dispatch(op)).not.toBeNull()
    expect(editor.code).toBe(eager.code)
    expect(editor.undo()).toBe(true)
    expect(editor.code).toBe(code)
  }
})
