// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '@visimer/core'
import { MermaidCodeMirror } from '../src'

it('highlights the Event Modeling header', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const editor = new MermaidCodeMirror(host, new MermaidWysiwygEditor({ code: 'eventmodeling\n tf 01 evt First' }))
  expect(host.querySelector('.tok-heading')?.textContent).toBe('eventmodeling')
  editor.destroy()
  host.remove()
})
