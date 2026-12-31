import { expect, it } from 'vitest'
import { createEditor } from '../src'
import { createEditor as all } from '../src/all'
import { createEditor as slim, flowchart, swimlane } from '../src/slim'

it.each(['swimlane-beta', 'swimlane'])('loads and edits %s only with its editor', async header => {
  const code = `${header} LR\n  subgraph support [Support]\n    triage[Triage]\n  end`
  const omitted = slim({ code, diagrams: [flowchart] })
  expect(await omitted.prepare()).toBe(false)
  expect(omitted.dispatch({ type: 'swimlane.addStep', lane: 'support' })).toBeNull()
  const lazy = createEditor({ code })
  const selected = slim({ code, diagrams: [swimlane] })
  const eager = all({ code })
  expect(lazy.result.flowchart).toBeNull()
  expect(eager.dispatch({ type: 'swimlane.addStep', lane: 'support' })).not.toBeNull()
  expect(await lazy.prepare()).toBe(true)
  expect(await selected.prepare()).toBe(true)
  for (const editor of [lazy, selected]) {
    expect(editor.dispatch({ type: 'swimlane.addStep', lane: 'support' })).not.toBeNull()
    expect(editor.code).toBe(eager.code)
    expect(editor.undo()).toBe(true)
    expect(editor.code).toBe(code)
  }
})
