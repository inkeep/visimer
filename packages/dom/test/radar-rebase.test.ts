import { expect, it } from 'vitest'
import { MermaidWysiwygEditor, type ChangeEvent } from '@visimer/core'
import { rebaseEdit } from '../src/canvas-edit'

it('does not retarget a pending Radar series when its axes change', () => {
  const editor = new MermaidWysiwygEditor({ code: 'radar-beta\naxis a["A"], b["B"]\ncurve x["X"]{1, 2}\n' })
  const before = editor.result
  const itemId = before.lineItems!.items.find(item => item.text.startsWith('curve'))!.entityId
  let change: ChangeEvent | undefined
  editor.on('change', event => { change = event })
  editor.setCode('radar-beta\naxis a["A"], b["B"], c["C"]\ncurve x["X"]{1, 2}\n', 'external')
  expect(change).toBeDefined()
  expect(rebaseEdit({ op: { type: 'li.addRadarSeries', itemId } }, before, change!)).toBeNull()
})

it('refuses a queued delete when its Radar row gains another curve', () => {
  const editor = new MermaidWysiwygEditor({ code: 'radar-beta\naxis a["A"], b["B"]\ncurve x["X"]{1, 2}\n' })
  const before = editor.result
  const id = before.lineItems!.items.find(item => item.text.startsWith('curve'))!.entityId
  let change: ChangeEvent | undefined
  editor.on('change', event => { change = event })
  editor.setCode('radar-beta\naxis a["A"], b["B"]\ncurve x["X"]{1, 2}, y["Y"]{2, 1}\n', 'api')
  expect(rebaseEdit({ ids: [id] }, before, change!)).toBeNull()
})
