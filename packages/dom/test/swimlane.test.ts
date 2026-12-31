// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { parse } from '@visimer/core'
import { correlateSwimlane } from '../src/swimlane'

it('correlates duplicate handoff captions by edge identity, not label text', () => {
  const parsed = parse('swimlane-beta\n A -->|Same| B\n A -->|Same| B')
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.innerHTML = `<g class="edgePaths"><path data-id="L_A_B_0"/><path data-id="L_A_B_2"/></g>
    <g class="nodes"><g class="label edgeLabel" id="edge-label-A-B-L_A_B_0">Same</g>
    <g class="label edgeLabel" id="edge-label-A-B-L_A_B_2">Same</g></g>`
  const result = correlateSwimlane(svg, parsed.flowchart!, parsed.lines)
  expect(result.edgeLabels.get('edge:A->B#0')?.id).toBe('edge-label-A-B-L_A_B_0')
  expect(result.edgeLabels.get('edge:A->B#1')?.id).toBe('edge-label-A-B-L_A_B_2')
})

it('does not tag ambiguous duplicated rendered caption ids', () => {
  const parsed = parse('swimlane-beta\n A -->|Same| B')
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.innerHTML = `<g class="edgePaths"><path data-id="L_A_B_0"/></g><g class="nodes">
    <g class="label edgeLabel" id="edge-label-A-B-L_A_B_0">Same</g>
    <g class="label edgeLabel" id="edge-label-A-B-L_A_B_0">Same</g></g>`
  expect(correlateSwimlane(svg, parsed.flowchart!, parsed.lines).edgeLabels.size).toBe(0)
  expect(svg.querySelectorAll('.edgeLabel[data-mw-entity]')).toHaveLength(0)
})

it.each(['Customer Team', '"Customer Team"'])('correlates a unique implicit lane %s without trusting draw order', heading => {
  const parsed = parse(`swimlane\n  subgraph ${heading}\n    A[Work]\n  end\n  subgraph Other Team\n    B[Work]\n  end`)
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('data-mermaid-version', '13.0.0')
  svg.innerHTML = '<g class="cluster" id="subGraph1" data-ast="s:subGraph1"><g class="cluster-label"><text>Other Team</text></g></g><g class="cluster" id="subGraph0" data-ast="s:subGraph0"><g class="cluster-label"><text>Customer Team</text></g></g>'
  const result = correlateSwimlane(svg, parsed.flowchart!, parsed.lines)
  expect(result.nodes.get(`subgraph:${heading}`)?.id).toBe('subGraph0')
  expect(result.nodes.get('subgraph:Other Team')?.id).toBe('subGraph1')
})

it('refuses to associate duplicate implicit headings', () => {
  const parsed = parse('swimlane\n subgraph Customer Team\n A\n end\n subgraph "Customer Team"\n B\n end')
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('data-mermaid-version', '13.0.0')
  svg.innerHTML = '<g class="cluster" id="subGraph0" data-ast="s:subGraph0"><g class="cluster-label"><text>Customer Team</text></g></g><g class="cluster" id="subGraph1" data-ast="s:subGraph1"><g class="cluster-label"><text>Customer Team</text></g></g>'
  expect(correlateSwimlane(svg, parsed.flowchart!, parsed.lines).nodes.size).toBe(0)
})

it('correlates a quoted one-word lane by its renderer identity', () => {
  const parsed = parse('swimlane-beta\n subgraph "Customer"\n A[Work]\n end')
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('data-mermaid-version', '13.0.0')
  svg.innerHTML = '<g class="cluster" id="Customer" data-ast="s:Customer"><g class="cluster-label"><text>Customer</text></g></g>'
  expect(correlateSwimlane(svg, parsed.flowchart!, parsed.lines).nodes.get('subgraph:"Customer"')?.id).toBe('Customer')
})

it.each(['subGraph0', '"subGraph0"'])('does not tag a merged generated lane colliding with %s', id => {
  const parsed = parse(`swimlane-beta\n subgraph Customer Team\n A\n end\n subgraph ${id} [Other]\n B\n end`)
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.innerHTML = '<g class="cluster" id="subGraph0"><g class="cluster-label"><text>Customer Team</text></g></g>'
  expect(correlateSwimlane(svg, parsed.flowchart!, parsed.lines).nodes.size).toBe(0)
  expect(svg.querySelector('[data-mw-entity^="subgraph:"]')).toBeNull()
})
