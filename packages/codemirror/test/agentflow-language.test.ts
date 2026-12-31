// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '@visimer/core'
import { MermaidCodeMirror } from '../src'

it.each(['agentflow', 'agentflow-beta'])('highlights the full %s header', header => {
  const host = document.createElement('div')
  document.body.append(host)
  const editor = new MermaidCodeMirror(host, new MermaidWysiwygEditor({ code: `${header} LR` }))
  expect(host.querySelector('.tok-heading')?.textContent).toBe(header)
  editor.destroy()
  host.remove()
})
