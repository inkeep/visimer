import { gitBranch } from '@visimer/core/base'
import type { LineItemsGraph } from '@visimer/core'
import { astId, type Correlation } from './correlate'

export function correlateBareGitCommits(svg: SVGSVGElement, graph: LineItemsGraph, result: Correlation<Element>) {
  if (graph.items.some(item => /^cherry-pick\b/.test(item.text))) return result
  const rows = graph.items.filter(item => /^(?:commit|merge)\b/.test(item.text))
  const modern = [...svg.querySelectorAll('g.commit-bullet[data-ast]')]
  const legacy = [...svg.querySelectorAll('circle.commit:not(.commit-merge)')]
  const nodes = modern.length ? modern : legacy
  if (nodes.length !== rows.length) return result
  let commits = 0
  const merges = new Map<string, number>()
  const explicitIds = new Set<string>()
  for (const [index, item] of rows.entries()) {
    const node = nodes[index]
    const bare = /^commit\s*(?:%%[^\r\n]*)?$/.test(item.text)
    const isCommit = /^commit\b/.test(item.text)
    const ids = [...item.text.split('%%', 1)[0].matchAll(/\bid\s*:\s*(?:"([^"\\]*)"|([\w-]+))/g)]
    if (ids.length > 1 || (isCommit && !bare && ids.length !== 1)) return result
    const explicitId = ids[0]?.[1] ?? ids[0]?.[2]
    if (explicitId && (explicitIds.has(explicitId) || /^\d+-[0-9a-f]+$/i.test(explicitId))) return result
    if (explicitId) explicitIds.add(explicitId)
    if (modern.length) {
      let expected: string
      if (bare) expected = `c#${++commits}`
      else if (isCommit && explicitId) expected = `c:${astId(explicitId)}`
      else {
        const branch = gitBranch(item.text)?.label
        if (!branch) return result
        const count = (merges.get(branch) ?? 0) + 1
        merges.set(branch, count)
        expected = `m:${astId(branch)}#${count}`
      }
      if (node.getAttribute('data-ast') !== expected) return result
    } else {
      if (explicitId) {
        if (!node.getAttribute('class')?.startsWith(`commit ${explicitId} `)) return result
      } else {
        const token = [...node.classList].find(name => /^\d+-[0-9a-f]+$/i.test(name))
        if (!token || Number(token.split('-', 1)[0]) !== index) return result
      }
    }
  }
  for (const [index, item] of rows.entries()) {
    if (!/^commit\s*(?:%%[^\r\n]*)?$/.test(item.text) || result.nodes.has(item.entityId)) continue
    nodes[index].setAttribute('data-mw-entity', item.entityId)
    result.nodes.set(item.entityId, nodes[index])
    result.failed = result.failed.filter(id => id !== item.entityId)
  }
  return result
}
