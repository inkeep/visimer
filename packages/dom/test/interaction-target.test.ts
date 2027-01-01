// @vitest-environment jsdom
import { MermaidWysiwygEditor } from '@visimer/core'
import { expect, it } from 'vitest'
import { MermaidCanvasView } from '../src'

it('keeps a shared toolbar registered until both views release it', async () => {
  const editor = new MermaidWysiwygEditor({ code: 'flowchart LR\n A[First]\n' })
  const renderer = { id: 'pele' as const, async render() { return { svg: '<svg></svg>' } } }
  const first = new MermaidCanvasView({ editor, renderer, container: document.createElement('div') })
  const second = new MermaidCanvasView({ editor, renderer, container: document.createElement('div') })
  const button = document.createElement('button')
  document.body.append(button)
  const releaseFirst = first.registerInteractionTarget(button)
  const releaseSecond = second.registerInteractionTarget(button)
  try {
    await Promise.all([first.render(), second.render()])
    releaseFirst()
    editor.setSelection(['node:A'], 'api')
    button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    expect(editor.selection).toEqual(['node:A'])
    releaseSecond()
    button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    await first.whenWritesSettle()
    expect(editor.selection).toEqual([])
  } finally {
    first.destroy()
    second.destroy()
    button.remove()
  }
})

it('releases its toolbar registration when the view is destroyed', async () => {
  const editor = new MermaidWysiwygEditor({ code: 'flowchart LR\n A[First]\n' })
  const renderer = { id: 'pele' as const, async render() { return { svg: '<svg></svg>' } } }
  const first = new MermaidCanvasView({ editor, renderer, container: document.createElement('div') })
  const second = new MermaidCanvasView({ editor, renderer, container: document.createElement('div') })
  const button = document.createElement('button')
  document.body.append(button)
  first.registerInteractionTarget(button)
  try {
    await Promise.all([first.render(), second.render()])
    first.destroy()
    editor.setSelection(['node:A'], 'api')
    button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    await second.whenWritesSettle()
    expect(editor.selection).toEqual([])
  } finally {
    first.destroy()
    second.destroy()
    button.remove()
  }
})
