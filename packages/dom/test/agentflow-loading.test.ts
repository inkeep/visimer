import { expect, it } from 'vitest'
import { createEditor } from '../src'
import { createEditor as all } from '../src/all'
import { createEditor as slim, agentflow, flowchart } from '../src/slim'

it.each(['agentflow', 'agentflow-beta'])('loads %s in lazy, selected and all editors', async header => {
  const code = `${header}\n  flow work["Work"]\n    a["Task"]@{ shape: task }\n  end`
  const op = { type: 'agentflow.addTask', flow: 'work' } as const
  const omitted = slim({ code, diagrams: [flowchart] })
  expect(await omitted.prepare()).toBe(false)
  expect(omitted.dispatch(op)).toBeNull()
  const lazy = createEditor({ code })
  const selected = slim({ code, diagrams: [agentflow] })
  const eager = all({ code })
  expect(lazy.result.flowchart).toBeNull()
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
