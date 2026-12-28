// @vitest-environment jsdom
import { parse } from '@visimer/core'
import { afterEach, expect, test, vi } from 'vitest'
import { correlateLineItems } from '../src/correlate'

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

function readsToMatch(commits: number) {
  const ids = Array.from({ length: commits }, (_, i) => 'feat_' + i)
  const { lineItems } = parse('gitGraph\n' + ids.map(id => `  commit id: "${id}"`).join('\n'))
  if (!lineItems) throw Error('Missing items')
  document.body.innerHTML = `<svg><g class="commit-labels">${ids.map(id => `<g><text class="commit-label">${id}</text></g>`).join('')}</g></svg>`
  const svg = document.querySelector('svg')
  if (!svg) throw Error('Missing drawing')
  const read = vi.spyOn(svg, 'textContent', 'get')
  const { nodes, failed } = correlateLineItems(svg, lineItems)
  expect([...nodes.values()].map(node => node.textContent)).toEqual(ids)
  expect(failed).toEqual([])
  return read.mock.calls.length
}

test('matching a Git graph on Mermaid 11 reads the whole drawing once per commit', () => {
  expect(readsToMatch(20)).toBeLessThanOrEqual(20)
  expect(readsToMatch(40)).toBeLessThanOrEqual(40)
})
