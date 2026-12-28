import type { LineItemsGraph, ParseResult } from '@visimer/core'
import { uniqueBy, type Correlation } from './correlate'
import { renderedMermaidMajor } from './mermaid-version'

interface Tile {
  entityId: string
  label: string
  path: string
  value: number
  children: Tile[]
}

function tiles(graph: LineItemsGraph, lines: ParseResult['lines']) {
  const all: Tile[] = []
  const root: Tile = { entityId: '', label: '', path: '', value: 0, children: [] }
  const counts = new Map<string, number>()
  const stack: { indent: number; tile: Tile; base: string }[] = []
  for (const { entityId, text, label, lineIndex } of graph.items) {
    const raw = /^"([^"]+)"/.exec(text)?.[1]
    if (!raw) continue
    const indent = lines[lineIndex].indent.length
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop()
    const parent = stack.at(-1)
    const name = raw.replace(/#(\w+);/g, (_, key: string) => /^\d+$/.test(key) ? `&#${key};` : `&${key};`)
      .replace(/[%/@]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())
    const base = (parent ? parent.base + '/' : 'node:') + name
    const count = (counts.get(base) ?? 0) + 1
    counts.set(base, count)
    const tile: Tile = {
      entityId, label: label ?? raw, path: count === 1 ? base : base + '@' + count,
      value: Number(/^"[^"]+"\s*[:,]\s*([\d.]+)/.exec(text)?.[1] ?? 0), children: [],
    }
    for (const { tile: section } of stack) section.value += tile.value
    ;(parent?.tile ?? root).children.push(tile)
    all.push(tile)
    stack.push({ indent, tile, base })
  }
  return { root, all }
}

function drawnOrder(root: Tile) {
  const largest = (tile: Tile) => [...tile.children].sort((a, b) => b.value - a.value)
  const sections: Tile[] = []
  for (let level = largest(root); level.length; level = level.flatMap(largest)) {
    sections.push(...level.filter(tile => tile.children.length))
  }
  const leaves = (tile: Tile): Tile[] => tile.children.length ? largest(tile).flatMap(leaves) : [tile]
  return { sections, leaves: leaves(root) }
}

export function shortened(text: string, expected: string) {
  const prefix = /^(.*?)(?:…|\.\.\.)$/.exec(text)?.[1]
  return prefix !== undefined && prefix.length < expected.length && expected.startsWith(prefix)
}

export function correlateTreemap(svg: SVGSVGElement, graph: LineItemsGraph, lines: ParseResult['lines']): Correlation {
  const nodes = new Map<string, SVGGElement>()
  const failed: string[] = []
  const groups = [...svg.querySelectorAll<SVGGElement>('g.treemapSection, g.treemapLeafGroup')]
  const { root, all } = tiles(graph, lines)
  const paths = (renderedMermaidMajor(svg) ?? 0) >= 13 ? new Map(all.map(tile => [tile.entityId, tile.path])) : null
  const byKey = uniqueBy(groups, group => group.getAttribute('data-ast'))
  const legacy = new Map<string, SVGGElement | null>()
  const drawnLabel = (group: Element) => group.querySelector('.treemapLabel, .treemapSectionLabel')?.textContent?.trim()
  const { sections, leaves } = drawnOrder(root)
  const ordered = [root, ...sections, ...leaves]
  if (!paths && groups.length === ordered.length && groups.every((group, i) => {
    const label = drawnLabel(group)
    return !label || label === ordered[i].label || shortened(label, ordered[i].label)
  })) {
    ordered.forEach(({ entityId }, i) => legacy.set(entityId, groups[i]))
  } else if (!paths) {
    for (const group of groups) {
      const label = drawnLabel(group)
      if (!label) continue
      const matches = graph.items.filter(item => item.label && (item.label === label || shortened(label, item.label)))
      if (matches.length !== 1) continue
      const id = matches[0].entityId
      legacy.set(id, legacy.has(id) ? null : group)
    }
  }
  for (const { entityId } of graph.items) {
    const group = paths ? byKey.get(paths.get(entityId) ?? '') : legacy.get(entityId)
    if (!group) {
      failed.push(entityId)
      continue
    }
    group.setAttribute('data-mw-entity', entityId)
    nodes.set(entityId, group)
  }
  return { nodes, failed, edges: new Map(), edgeLabels: new Map() }
}
