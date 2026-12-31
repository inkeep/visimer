import type { ParseResult } from '@visimer/core'
import { uniqueBy, type Correlation } from './correlate'

export function correlateJson(svg: SVGSVGElement, parsed: ParseResult): Correlation<Element> {
  const nodes = new Map<string, Element>()
  const failed: string[] = []
  const elements = svg.querySelectorAll('g.json-box, g.json-row')
  const keyOf = (element: Element) => {
    const ast = element.getAttribute('data-ast')
    return ast === null ? null : `${element.classList.contains('json-box') ? 'box' : 'row'}:${ast}`
  }
  const lookup = uniqueBy(elements, keyOf)
  for (const element of elements) {
    const ast = element.getAttribute('data-ast')
    if (ast !== null && (lookup.get(`box:${ast}`) === null || lookup.get(`row:${ast}`) === null)) {
      element.setAttribute('data-mw-entity', 'uneditable-json')
    }
  }
  for (const node of (parsed.json ?? parsed.yaml)?.nodes ?? []) {
    const id = `json:${node.path}`
    const box = lookup.get(`box:${node.path}`)
    const row = lookup.get(`row:${node.path}`)
    if (box === null || row === null) { failed.push(id); continue }
    row?.setAttribute('data-mw-entity', id)
    const owner = node.kind === 'object' && box ? box : row
    const target = node.kind === 'object' && box
      ? owner?.querySelector('.json-header') ?? owner
      : owner?.querySelector('.json-value') ?? owner
    if (!target) { failed.push(id); continue }
    target.setAttribute('data-mw-entity', id)
    nodes.set(id, target)
  }
  return { nodes, failed, edges: new Map(), edgeLabels: new Map() }
}
