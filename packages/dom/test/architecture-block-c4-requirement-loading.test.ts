import { expect, it } from 'vitest'
import { createEditor } from '../src'
import { createEditor as all } from '../src/all'
import { createEditor as slim, architecture, block, c4, requirement, flowchart } from '../src/slim'

for (const [name, code, diagram, operation] of [
  ['architecture', 'architecture-beta\ngroup api(cloud)[API]\n', architecture, { type: 'li.addItem', childOf: 'item:1' }],
  ['block', 'block-beta\nA["Alpha"]\n', block, { type: 'li.addItem', after: 'item:1' }],
  ['c4', 'C4Context\nPerson(user, "User")\n', c4, { type: 'li.addC4', anchor: 'item:1', kind: 'system' }],
  ['requirement', 'requirementDiagram\nelement sys {\n type: document\n}\n', requirement, { type: 'li.addRequirement', after: 'item:1', kind: 'requirement' }],
] as const) it(`loads ${name} insertion in lazy, slim and all builds`, async () => {
  expect(await slim({ code, diagrams: [flowchart] }).prepare()).toBe(false)
  for (const editor of [createEditor({ code }), slim({ code, diagrams: [diagram] }), all({ code })]) {
    expect(await editor.prepare()).toBe(true)
    expect(editor.dispatch(operation)).not.toBeNull()
    expect(editor.code).not.toBe(code)
    expect(editor.undo()).toBe(true)
    expect(editor.code).toBe(code)
  }
})
