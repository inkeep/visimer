import { expect, it } from 'vitest'
import { MermaidWysiwygEditor, type ChangeEvent } from '@visimer/core'
import { rebaseEdit } from '../src/canvas-edit'

it('refuses a queued insertion when an external edit replaces and reuses the flow id', () => {
  const code = 'agentflow\n  flow target["Original"]\n    a["Task"]\n  end\n  flow stable["Stable"]\n    b["Task"]\n  end'
  const editor = new MermaidWysiwygEditor({ code })
  const before = editor.result
  let event: ChangeEvent | undefined
  editor.on('change', change => { event = change })
  editor.setCode(code.replace('target["Original"]\n    a["Task"]', 'target["Replacement"]\n    z["Other"]'), 'external')
  expect(event?.sourceReplaced).toBe(false)
  expect(rebaseEdit({ op: { type: 'agentflow.addTask', flow: 'target' } }, before, event!)).toBeNull()
})
