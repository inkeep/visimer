// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { MermaidWysiwygEditor, type ChangeEvent } from '@visimer/core'
import { rebaseEdit } from '../src/canvas-edit'
import { correlateCynefin } from '../src/cynefin'

it('correlates only unique domain labels and visible item badges', () => {
  const editor = new MermaidWysiwygEditor({ code: 'cynefin-beta\n title Clear\n complex\n  "Clear"\n confusion\n  "One"\n  "Two"\n  "Three"\n  "Hidden"\n complex --> confusion : "New item"\n' })
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.innerHTML = '<text>Clear</text><text class="cynefinDomainLabel">Clear</text><text class="cynefinDomainLabel">Complex</text><text class="cynefinDomainLabel">Confusion</text><g><rect class="cynefinItem"/><text class="cynefinItemText">Clear</text></g><g><rect class="cynefinItemOverflow"/><text class="cynefinItemText">Hidden</text></g><text>New item</text>'
  const result = correlateCynefin(svg, editor.result.lineItems!)
  expect(result.nodes.get('item:2')?.textContent).toBe('Complex')
  expect(result.nodes.get('item:3')?.querySelector('.cynefinItemText')?.textContent).toBe('Clear')
  expect(result.nodes.has('item:8')).toBe(false)
  expect(svg.querySelectorAll('[data-mw-entity]')).toHaveLength(3)
})

it('refuses all targeting when formatted labels could alias a hidden plain label', () => {
  const editor = new MermaidWysiwygEditor({ code: 'cynefin-beta\n confusion\n  "`**Ship**`"\n  "Two"\n  "Three"\n  "Ship"\n' })
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.innerHTML = '<g><rect class="cynefinItem"/><text class="cynefinItemText">Ship</text></g>'
  expect(correlateCynefin(svg, editor.result.lineItems!).nodes.size).toBe(0)
})

it.each(['#83;hip', '<b>Ship</b>'])('never assigns a hidden confusion item when %s draws as Ship', first => {
  const editor = new MermaidWysiwygEditor({ code: `cynefin-beta\n confusion\n  "${first}"\n  "Two"\n  "Three"\n  "Ship"\n` })
  const hidden = editor.result.lineItems!.items.find(item => item.label === 'Ship')!.entityId
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.innerHTML = '<g><rect class="cynefinItem"/><text class="cynefinItemText">Ship</text></g><g><rect class="cynefinItem"/><text class="cynefinItemText">Two</text></g><g><rect class="cynefinItem"/><text class="cynefinItemText">Three</text></g>'
  expect(correlateCynefin(svg, editor.result.lineItems!).nodes.has(hidden)).toBe(false)
})

it('never maps a fourth confusion row even when a matching badge exists', () => {
  const editor = new MermaidWysiwygEditor({ code: 'cynefin-beta\n confusion\n  "One"\n  "Two"\n  "Three"\n  "Ship"\n' })
  const hidden = editor.result.lineItems!.items.find(item => item.label === 'Ship')!.entityId
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.innerHTML = '<g><rect class="cynefinItem"/><text class="cynefinItemText">Ship</text></g>'
  expect(correlateCynefin(svg, editor.result.lineItems!).nodes.has(hidden)).toBe(false)
})

it('keeps ordinary underscore identifiers selectable', () => {
  const editor = new MermaidWysiwygEditor({ code: 'cynefin-beta\n complex\n  "snake_case"\n' })
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.innerHTML = '<g><rect class="cynefinItem"/><text class="cynefinItemText">snake_case</text></g>'
  expect(correlateCynefin(svg, editor.result.lineItems!).nodes.has('item:2')).toBe(true)
})

it.each(['external', 'code', 'api'] as const)('refuses queued edits when %s changes the owner', origin => {
  const code = 'cynefin-beta\n  complex\n    "Investigate"\n  clear\n    "Restart"\n'
  const editor = new MermaidWysiwygEditor({ code })
  const before = editor.result
  let change: ChangeEvent | undefined
  editor.on('change', event => { change = event })
  editor.setCode(code.replace('  complex\n', '  chaotic\n'), origin)
  expect(change).toBeDefined()
  expect(rebaseEdit({ op: { type: 'li.addItem', childOf: 'item:1' } }, before, change!)).toBeNull()
  expect(rebaseEdit({ op: { type: 'li.addItem', after: 'item:2' } }, before, change!)).toBeNull()
  expect(rebaseEdit({ op: { type: 'li.setLabel', itemId: 'item:2', label: 'Changed' } }, before, change!)).toBeNull()
})
