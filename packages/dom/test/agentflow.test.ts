// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { parse } from '@visimer/core'
import { correlateAgentflow } from '../src/agentflow'

it('associates Mermaid 12 Agentflow nodes by unique rendered identity', () => {
  const parsed = parse('agentflow-beta\n  a["Task"]\n  b["Task"]')
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.id = 'render'
  svg.innerHTML = '<g class="node" id="render-agentflow-b-1"></g><g class="node" id="render-agentflow-a-0"></g>'
  const result = correlateAgentflow(svg, parsed.flowchart!, parsed.lines)
  expect(result.nodes.get('node:a')?.id).toBe('render-agentflow-a-0')
  expect(result.nodes.get('node:b')?.id).toBe('render-agentflow-b-1')
})

it('refuses to guess between repeated edge endpoints in Mermaid 13', () => {
  const parsed = parse('agentflow\n  a["Task"] -->|one| b["Tool"]\n  a -->|two| b')
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('data-mermaid-version', '13.0.0')
  svg.innerHTML = '<path data-ast="e:a>b" data-id="L_a_b_0"/><path data-ast="e:a>b@2" data-id="L_a_b_1"/><g class="edgeLabel" data-id="L_a_b_0"></g><g class="edgeLabel" data-id="L_a_b_1"></g>'
  const result = correlateAgentflow(svg, parsed.flowchart!, parsed.lines)
  expect(result.edges.size).toBe(0)
  expect(svg.querySelector('[data-mw-entity^="edge:"]')).toBeNull()
})

it('does not associate a duplicate rendered edge label id with either path', () => {
  const parsed = parse('agentflow\n  a["One"] -->|yes| b["Two"]\n  c["Three"] --> d["Four"]')
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('data-mermaid-version', '13.0.0')
  svg.innerHTML = '<path data-ast="e:a>b" data-id="same"/><path data-ast="e:c>d" data-id="same"/><g class="edgeLabel" data-id="same">yes</g>'
  const result = correlateAgentflow(svg, parsed.flowchart!, parsed.lines)
  expect(result.edges.size).toBe(2)
  expect(result.edgeLabels.size).toBe(0)
})

it('refuses a rendered duplicate pair even when one source statement was not parsed', () => {
  const parsed = parse('agentflow\n  a -- one --> b %% note\n  a -- two --> b')
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('data-mermaid-version', '13.0.0')
  svg.innerHTML = '<path data-ast="e:a>b" data-id="L_a_b_0"/><path data-ast="e:a>b@2" data-id="L_a_b_1"/><g class="edgeLabel" data-id="L_a_b_0">one</g><g class="edgeLabel" data-id="L_a_b_1">two</g>'
  const result = correlateAgentflow(svg, parsed.flowchart!, parsed.lines)
  expect(result.edges.size).toBe(0)
  expect(result.edgeLabels.size).toBe(0)
  expect(svg.querySelector('[data-mw-entity^="edge:"]')).toBeNull()
})

it.each(['@2', '#2'])('removes a first-pass match when another rendered occurrence %s has no source match', suffix => {
  const parsed = parse('agentflow\n  a -- one --> b %% note\n  a -- two --> b')
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('data-mermaid-version', '13.0.0')
  svg.innerHTML = `<g data-ast="e:a>b" data-id="L_a_b_0"><path/></g><g data-ast="e:a>b${suffix}" data-id="L_a_b_1"><path/></g><g class="edgeLabel" data-id="L_a_b_0">one</g>`
  const result = correlateAgentflow(svg, parsed.flowchart!, parsed.lines)
  expect(result.edges.size).toBe(0)
  expect(result.edgeLabels.size).toBe(0)
  expect(svg.querySelector('[data-mw-entity^="edge:"]')).toBeNull()
})
