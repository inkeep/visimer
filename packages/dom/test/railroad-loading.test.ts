import { expect, it } from 'vitest'
import { createEditor } from '../src'
import { createEditor as all } from '../src/all'
import { createEditor as slim, flowchart, railroad } from '../src/slim'

it.each(['railroad', 'railroad-ebnf', 'railroad-abnf', 'railroad-peg'])('loads %s in default, selected and synchronous editors', async header => {
  const code = `${header}\nrule ${header.endsWith('peg') ? '<-' : '='} ${header === 'railroad' ? 'terminal("old")' : '"old"'} ;\n`
  const op = { type: 'railroad.setTerminal', id: 'railroad:rule:0', value: 'new' } as const
  const omitted = slim({ code, diagrams: [flowchart] })
  expect(await omitted.prepare()).toBe(false)
  expect(omitted.dispatch(op)).toBeNull()
  const lazy = createEditor({ code })
  expect(lazy.result.railroad).toBeNull()
  for (const editor of [lazy, slim({ code, diagrams: [railroad] }), all({ code })]) {
    expect(await editor.prepare()).toBe(true)
    expect(editor.dispatch(op)).not.toBeNull()
    expect(editor.code).toBe(code.replace('old', 'new'))
    expect(editor.undo()).toBe(true)
    expect(editor.code).toBe(code)
  }
})
