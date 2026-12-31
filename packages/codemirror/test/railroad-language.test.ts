// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '@visimer/core'
import { MermaidCodeMirror } from '../src'

it.each(['railroad', 'railroad-ebnf', 'railroad-abnf', 'railroad-peg'].flatMap(name => [name, `${name}-beta`]))('highlights %s', header => {
  const host = document.createElement('div')
  document.body.append(host)
  const view = new MermaidCodeMirror(host, new MermaidWysiwygEditor({ code: `${header}\nrule = "old" ;` }))
  expect(host.querySelector('.tok-heading')?.textContent).toBe(header)
  view.destroy()
  host.remove()
})
