import { expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '../src'
import { SAMPLES } from '../../../apps/js-playground/src/samples'
import { quadrantPoint } from '../src/lineitems/quadrant-insert'

it('rejects long incomplete numeric coordinates and point-shaped titles', () => {
  expect(quadrantPoint.test(`A: [${'1'.repeat(4000)},${'1'.repeat(4000)}`)).toBe(false)
  expect(quadrantPoint.test(`A${' '.repeat(40000)}broken`)).toBe(false)
  const title = new MermaidWysiwygEditor({ code: 'quadrantChart\n title X: [0.3, 0.4]\n A: [0.2, 0.2]' })
  expect(title.dispatch({ type: 'quadrant.addPoint', after: 'item:1' })).toBeNull()
})

it('does not treat a point name or comment containing radius as a radius setting', () => {
  const code = 'quadrantChart\n OuterRadius: [0.2, 0.2]\n %% radius: is only a comment'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'quadrant.addPoint', after: 'item:1' })).not.toBeNull()
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('inserts a distinct point near the selected point and undoes exactly', () => {
  const code = 'quadrantChart\r\n  x-axis Low --> High\r\n  Alpha: [0.5, 0.5]\r\n'
  const editor = new MermaidWysiwygEditor({ code })
  const id = editor.result.lineItems!.items.find(item => item.label === 'Alpha')!.entityId
  const result = editor.dispatch({ type: 'quadrant.addPoint', after: id })
  expect(result).not.toBeNull()
  expect(editor.result.lineItems!.items.find(item => item.entityId === result!.created![0])?.label).toBe('New point')
  expect(editor.code).not.toContain('New point: [0.5, 0.5]')
  expect(editor.code).toContain('Alpha: [0.5, 0.5]')
  const added = editor.code
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
  expect(editor.redo()).toBe(true)
  expect(editor.code).toBe(added)
})

it('adds near a point in the shipped Quadrant sample', () => {
  const code = SAMPLES.find(sample => sample.typeId === 'quadrant')!.code
  const editor = new MermaidWysiwygEditor({ code })
  const id = editor.result.lineItems!.items.find(item => item.label === 'Campaign A')!.entityId
  expect(editor.dispatch({ type: 'quadrant.addPoint', after: id })).not.toBeNull()
  expect(editor.code).toContain('New point: [0.1, 0.6]')
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('refuses the selected point when its nearby positions are crowded', () => {
  const code = 'quadrantChart\n  A: [0.5, 0.5]\n  B: [0.7, 0.5]\n  C: [0.3, 0.5]\n  D: [0.5, 0.7]\n  E: [0.5, 0.3]'
  const editor = new MermaidWysiwygEditor({ code })
  const id = editor.result.lineItems!.items.find(item => item.label === 'A')!.entityId
  expect(editor.dispatch({ type: 'quadrant.addPoint', after: id })).toBeNull()
  expect(editor.dispatch({ type: 'quadrant.addPoint', after: id, x: 0.5, y: 0.5 })).toBeNull()
  expect(editor.code).toBe(code)
})

it('uses a nearby in-bounds coordinate and preserves a CRLF final line', () => {
  const code = 'quadrantChart\r\n  A: [1, 1]'
  const editor = new MermaidWysiwygEditor({ code })
  const id = editor.result.lineItems!.items.find(item => item.label === 'A')!.entityId
  expect(editor.dispatch({ type: 'quadrant.addPoint', after: id })).not.toBeNull()
  expect(editor.code).toBe(code + '\r\n  New point: [0.8, 1]')
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('refuses ambiguous names and custom point radii rather than guessing', () => {
  for (const code of ['quadrantChart\n A: [0.1, 0.1]\n A: [0.8, 0.8]', 'quadrantChart\n A: [0.1, 0.1] radius: 100', 'quadrantChart\n A: [0.1, 0.1]; B: [0.2, 0.1]', 'quadrantChart\n A: [0.1, 0.1]\n accDescr { hidden } B: [0.2, 0.1]']) {
    const editor = new MermaidWysiwygEditor({ code })
    const id = editor.result.lineItems!.items.find(item => item.label === 'A')!.entityId
    expect(editor.dispatch({ type: 'quadrant.addPoint', after: id })).toBeNull()
    expect(editor.code).toBe(code)
  }
})

it('prefers a nearby position in the same quadrant', () => {
  const code = 'quadrantChart\n A: [0.49, 0.6]'
  const editor = new MermaidWysiwygEditor({ code })
  const id = editor.result.lineItems!.items.find(item => item.label === 'A')!.entityId
  expect(editor.dispatch({ type: 'quadrant.addPoint', after: id })).not.toBeNull()
  expect(editor.code).toContain('New point: [0.29, 0.6]')
})

it('allocates distinct names and positions on repeated additions', () => {
  const editor = new MermaidWysiwygEditor({ code: 'quadrantChart\n A: [0.5, 0.5]' })
  expect(editor.dispatch({ type: 'quadrant.addPoint', after: 'item:1' })).not.toBeNull()
  expect(editor.dispatch({ type: 'quadrant.addPoint', after: 'item:1' })).not.toBeNull()
  expect(editor.code).toContain('New point 2: [0.5, 0.7]')
})

it('uses explicitly chosen coordinates and refuses collisions or out-of-range values', () => {
  const code = 'quadrantChart\n A: [0.3, 0.6]\n B: [0.8, 0.1]'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'quadrant.addPoint', after: 'item:1', x: 0.7, y: 0.7 })).not.toBeNull()
  expect(editor.code).toContain('New point: [0.7, 0.7]')
  editor.undo()
  expect(editor.dispatch({ type: 'quadrant.addPoint', after: 'item:1', x: 0.8, y: 0.1 })).toBeNull()
  expect(editor.dispatch({ type: 'quadrant.addPoint', after: 'item:1', x: 1.1, y: 0.5 })).toBeNull()
  expect(editor.code).toBe(code)
})
