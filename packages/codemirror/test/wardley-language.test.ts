// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '@visimer/core'
import { MermaidCodeMirror } from '../src'

it.each(['wardley', 'wardley-beta'])('highlights %s', header => {
  const host = document.createElement('div')
  document.body.append(host)
  const view = new MermaidCodeMirror(host, new MermaidWysiwygEditor({ code: `${header}\ncomponent API [0.5, 0.4]` }))
  expect(host.querySelector('.tok-heading')?.textContent).toBe(header)
  view.destroy()
  host.remove()
})
