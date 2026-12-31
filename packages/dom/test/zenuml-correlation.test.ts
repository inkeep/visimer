// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '@visimer/core'
import { correlateZenUml } from '../src/zenuml'

const editor = () => new MermaidWysiwygEditor({ code: 'zenuml\nA\nB\nA->B: First\nA->B: Second\n' })
const svg = (content: string, native = true) => {
  const root = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  if (native) root.classList.add('mermaid-zenuml')
  root.innerHTML = content
  return root
}
const native = '<g class="zenuml-participant" data-id="A"><text class="zenuml-actor-label">A</text></g><g class="zenuml-participant" data-id="B"><text class="zenuml-actor-label">B</text></g><g class="zenuml-message" data-id="m:A&gt;B"><text class="zenuml-message-label">First</text></g><g class="zenuml-message" data-id="m:A&gt;B#2"><text class="zenuml-message-label">Second</text></g>'

it('binds native repeated endpoints only with the correct occurrence identities', () => {
  const result = correlateZenUml(svg(native), editor().result)
  expect([...result.nodes.keys()]).toEqual(['item:1', 'item:2', 'item:3', 'item:4'])
  expect(result.failed).toEqual([])
  const wrongSvg = svg(native.replace('m:A&gt;B#2', 'm:A&gt;B'))
  const wrong = correlateZenUml(wrongSvg, editor().result)
  expect(wrong.nodes.size).toBe(0)
  expect(wrong.failed).toHaveLength(4)
  expect(wrongSvg.querySelectorAll('[data-mw-entity]')).toHaveLength(0)
})

it('matches a self-message drawn after a later ordinary message', () => {
  const source = new MermaidWysiwygEditor({ code: 'zenuml\nA\nB\nA->A: First\nA->B: Second\n' })
  const drawing = svg('<g class="zenuml-participant" data-id="A"><text class="zenuml-actor-label">A</text></g><g class="zenuml-participant" data-id="B"><text class="zenuml-actor-label">B</text></g><g class="zenuml-message" data-id="m:A&gt;B"><text class="zenuml-message-label">Second</text></g><g class="zenuml-message" data-id="m:A&gt;A"><text class="zenuml-message-label">First</text></g>')
  const result = correlateZenUml(drawing, source.result)
  expect(result.nodes.get('item:3')?.textContent).toBe('First')
  expect(result.nodes.get('item:4')?.textContent).toBe('Second')
})

it('refuses a mismatched or incomplete plugin drawing rather than guessing', () => {
  const plugin = '<g class="participant" data-participant="A"><text class="participant-label">A</text></g><g class="participant" data-participant="B"><text class="participant-label">B</text></g><g class="message"><text class="message-label">First</text></g><g class="message"><text class="message-label">Second</text></g>'
  expect(correlateZenUml(svg(plugin, false), editor().result).nodes.size).toBe(4)
  expect(correlateZenUml(svg(plugin.replace('First', 'Wrong'), false), editor().result).nodes.size).toBe(0)
  expect(correlateZenUml(svg(plugin.replace('data-participant="B"', 'data-participant="A"'), false), editor().result).nodes.size).toBe(0)
})
