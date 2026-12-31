// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { parse } from '@visimer/core'
import { correlateLineItems } from '../src/correlate'

it('never binds a goal to a matching note outside its renderer identity', () => {
  const graph = parse('usecase\nactor A("User")\nG("Pay") <<Core>>\nnote for A "Pay"\nA --> G\n').lineItems!
  for (const [version, owner, note, goalText, mapped] of [
    ['12.4.1', 'data-usecase-id="G" data-usecase-kind="usecase"', 'data-usecase-id="N" data-usecase-kind="note"', '«Core» Pay', false],
    ['13.0.0', 'data-id="G" data-ast="usecase:G"', 'data-id="N" data-ast="note:N"', 'Pay', true],
  ] as const) {
    const host = document.createElement('div')
    host.innerHTML = `<svg data-mermaid-version="${version}"><g ${owner}><text>${goalText}</text></g><g ${note}><text>Pay</text></g></svg>`
    const svg = host.querySelector('svg')!
    const result = correlateLineItems(svg, graph)
    expect(result.nodes.has('item:2')).toBe(mapped)
    expect(svg.querySelector('g:nth-child(2)')?.hasAttribute('data-mw-entity')).toBe(false)
    expect(svg.querySelector('g:nth-child(2) text')?.hasAttribute('data-mw-entity')).toBe(false)
  }
})
