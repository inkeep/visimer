// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '@visimer/core'
import { MermaidCodeMirror } from '../src'

describe('YAML header highlighting', () => {
  it.each(['yaml', 'yaml-beta'])('highlights %s', header => {
    const host = document.createElement('div')
    document.body.append(host)
    const view = new MermaidCodeMirror(host, new MermaidWysiwygEditor({ code: `${header}\na: 1` }))
    expect(host.querySelector('.tok-heading')?.textContent).toBe(header)
    view.destroy()
    host.remove()
  })
})
