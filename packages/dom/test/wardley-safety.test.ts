// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { MermaidWysiwygEditor, type ChangeEvent } from '@visimer/core'
import { rebaseEdit } from '../src/canvas-edit'
import { correlateWardley } from '../src/wardley'

it('matches only unique node labels, excluding evolved ghosts and notes', () => {
  const editor = new MermaidWysiwygEditor({ code: 'wardley-beta\n component API [0.5, 0.4]\n evolve API 0.8\n' })
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.innerHTML = '<text>API</text><g class="wardley-node"><text class="wardley-node-label">API</text></g><g class="wardley-node wardley-node--evolved"><text class="wardley-node-label">API</text></g>'
  const result = correlateWardley(svg, editor.result.lineItems!)
  expect(result.nodes.get('item:1')?.classList.contains('wardley-node')).toBe(true)
  expect(result.nodes.get('item:1')?.classList.contains('wardley-node--evolved')).toBe(false)
  expect(svg.querySelectorAll('[data-mw-entity]')).toHaveLength(1)
})

it.each(['external', 'code', 'api'] as const)('refuses queued changes on a replaced component from %s', origin => {
  const code = 'wardley-beta\n component API [0.5, 0.4]\n'
  const editor = new MermaidWysiwygEditor({ code })
  const before = editor.result
  let change: ChangeEvent | undefined
  editor.on('change', event => { change = event })
  editor.setCode(code.replace('API', 'Other'), origin)
  expect(rebaseEdit({ op: { type: 'li.setLabel', itemId: 'item:1', label: 'New' } }, before, change!)).toBeNull()
  expect(rebaseEdit({ op: { type: 'li.addItem', after: 'item:1' } }, before, change!)).toBeNull()
  expect(rebaseEdit({ op: { type: 'li.setPosition', itemId: 'item:1', axis: 'visibility', value: '0.7' } }, before, change!)).toBeNull()
})

it.each(['external', 'code', 'api'] as const)('refuses a queued connection when either endpoint changes via %s', origin => {
  const code = 'wardley-beta\n component API [0.5, 0.4]\n component DB [0.3, 0.7]\n'
  for (const replaced of ['API', 'DB']) {
    const editor = new MermaidWysiwygEditor({ code })
    const before = editor.result
    let change: ChangeEvent | undefined
    editor.on('change', event => { change = event })
    editor.setCode(code.replace(replaced, 'Other'), origin)
    expect(rebaseEdit({ op: { type: 'li.connect', source: 'item:1', target: 'item:2' } }, before, change!)).toBeNull()
  }
})

it('keeps a queued operation when only the declaration comment changes', () => {
  const code = 'wardley-beta\n component API [0.5, 0.4] %% before\n'
  const editor = new MermaidWysiwygEditor({ code })
  const before = editor.result
  let change: ChangeEvent | undefined
  editor.on('change', event => { change = event })
  editor.setCode(code.replace('before', 'after'), 'external')
  expect(rebaseEdit({ op: { type: 'li.setLabel', itemId: 'item:1', label: 'Service' } }, before, change!)).not.toBeNull()
})

it('rejects a pending coordinate write when a default-origin host write changes the same component', () => {
  const editor = new MermaidWysiwygEditor({ code: 'wardley-beta\n component API [0.6, 0.4]\n' })
  const before = editor.result
  let change: ChangeEvent | undefined
  editor.on('change', event => { change = event })
  expect(editor.dispatch({ type: 'li.setPosition', itemId: 'item:1', axis: 'visibility', value: '0.7' })).not.toBeNull()
  expect(rebaseEdit({ op: { type: 'li.setPosition', itemId: 'item:1', axis: 'visibility', value: '0.8' } }, before, change!)).toBeNull()
})

it('keeps a queued connection when an endpoint comment changes', () => {
  const code = 'wardley-beta\n component API [0.5, 0.4] %% before\n component DB [0.3, 0.7]\n'
  const editor = new MermaidWysiwygEditor({ code })
  const before = editor.result
  let change: ChangeEvent | undefined
  editor.on('change', event => { change = event })
  editor.setCode(code.replace('before', 'after'), 'external')
  expect(rebaseEdit({ op: { type: 'li.connect', source: 'item:1', target: 'item:2' } }, before, change!)).not.toBeNull()
})
