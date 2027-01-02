import { expect, it } from 'vitest'
import { MermaidWysiwygEditor, type ChangeEvent, type EditorOp } from '@visimer/core'
import { rebaseEdit } from '../src/canvas-edit'

it.each(['external', 'api', 'code', 'canvas'] as const)('refuses contextual insertions after a source change from %s', origin => {
  const cases: { code: string; replacement: string; op: EditorOp }[] = [
    { code: 'quadrantChart\n A: [0.3, 0.6]\n B: [0.8, 0.1]', replacement: 'quadrantChart\n A: [0.4, 0.6]\n B: [0.8, 0.1]', op: { type: 'quadrant.addPoint', after: 'item:1' } },
    { code: 'sankey-beta\nA,B,1\nB,C,2', replacement: 'sankey-beta\nZ,B,1\nB,C,2', op: { type: 'sankey.addFlow', source: 'A', target: 'C', value: 1 } },
    { code: 'gitGraph\n commit\n branch dev\n commit', replacement: 'gitGraph\n commit\n branch new\n commit', op: { type: 'gitgraph.addCommit', after: 'item:2' } },
  ]
  for (const { code, replacement, op } of cases) {
    const editor = new MermaidWysiwygEditor({ code })
    const before = editor.result
    let event: ChangeEvent | undefined
    editor.on('change', change => { event = change })
    editor.setCode(replacement, origin)
    expect(event?.sourceReplaced).toBe(false)
    expect(rebaseEdit({ op }, before, event!)).toBeNull()
  }
})

it.each(['external', 'api', 'code', 'canvas'] as const)('refuses an insertion when an earlier checkout changes via %s', origin => {
  const code = 'gitGraph\n commit\n branch dev\n commit\n checkout main\n commit'
  const editor = new MermaidWysiwygEditor({ code })
  const before = editor.result
  let event: ChangeEvent | undefined
  editor.on('change', change => { event = change })
  editor.setCode(code.replace('checkout main', 'checkout dev'), origin)
  expect(event?.sourceReplaced).toBe(false)
  expect(rebaseEdit({ op: { type: 'gitgraph.addCommit', after: 'item:5' } }, before, event!)).toBeNull()
})
