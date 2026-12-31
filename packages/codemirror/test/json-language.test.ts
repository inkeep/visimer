// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '@visimer/core'
import { MermaidCodeMirror } from '../src'

describe('JSON header highlighting', () => {
  it.each(['json', 'json-beta'])('highlights %s', header => {
    const host = document.createElement('div')
    document.body.append(host)
    const view = new MermaidCodeMirror(host, new MermaidWysiwygEditor({ code: `${header}\n{"a":1}` }))
    expect(host.querySelector('.tok-heading')?.textContent).toBe(header)
    view.destroy()
    host.remove()
  })
})
