// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '@visimer/core'
import { MermaidCodeMirror } from '../src'

it.each(['swimlane', 'swimlane-beta', 'usecase', 'usecase-beta'])('highlights the full %s header', header => {
  const host = document.createElement('div')
  document.body.append(host)
  const cm = new MermaidCodeMirror(host, new MermaidWysiwygEditor({ code: `${header} LR` }))
  expect(host.querySelector('.tok-heading')?.textContent).toBe(header)
  cm.destroy()
  host.remove()
})
