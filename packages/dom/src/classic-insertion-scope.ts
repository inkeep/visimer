import type { ParseResult } from '@visimer/core'
import { hasHiddenDirectiveStatement } from '@visimer/core/base'

function signature(result: ParseResult, id: string): string | null {
  const graph = result.lineItems
  if (hasHiddenDirectiveStatement(result.lines)) return null
  const item = graph?.items.find(row => row.entityId === id)
  if (!graph || !item) return null
  const type = graph.typeId
  if (type === 'architecture') {
    const parent = /\s+in\s+([\w-]+)\s*$/.exec(item.text)?.[1]
    if (!parent) return item.text
    const owners = new Map<string, string>()
    for (const line of result.lines) {
      const match = /^\s*group\s+([\w-]+)/.exec(line.text)
      if (!match) continue
      if (owners.has(match[1])) return null
      owners.set(match[1], line.text.trim())
    }
    const chain: string[] = []
    const seen = new Set<string>()
    let current: string | undefined = parent
    while (current) {
      if (seen.has(current)) return null
      seen.add(current)
      const owner = owners.get(current)
      if (!owner) return null
      chain.push(owner)
      current = /\s+in\s+([\w-]+)\s*$/.exec(owner)?.[1]
    }
    return JSON.stringify([item.text, chain])
  }
  if (type === 'requirement') {
    const lines: string[] = []
    for (const line of result.lines.slice(item.lineIndex)) {
      lines.push(line.text)
      if (line.text.trim() === '}') return JSON.stringify(lines)
    }
    return null
  }
  if (type !== 'block' && type !== 'c4') return null
  const stack: string[] = []
  let owner: string[] | undefined
  let compositeIndex = 0
  for (const line of result.lines.slice(graph.headerLine + 1)) {
    if (line.kind === 'directive') continue
    const text = line.text.trim()
    if (line.index === item.lineIndex) owner = [...stack, item.text]
    if (!text || text.startsWith('%%')) continue
    if (type === 'block') {
      if (/^block(?::[A-Za-z_][\w-]*(?:\["[^"\n]+"\]|\[[^\[\]\n]+\])?(?::\d+)?)?$/.test(text)) stack.push(text === 'block' ? `${compositeIndex++}:${text}` : text)
      else if (text === 'end') { if (!stack.length) return null; stack.pop() }
      else if (/^block:/.test(text)) return null
    } else {
      if (/^(?:(?:Enterprise|System|Container)_)?Boundary\s*\([^{}]*\)\s*\{$/i.test(text)) stack.push(text)
      else if (text === '}') { if (!stack.length) return null; stack.pop() }
      else if (/[{}]/.test(text)) return null
    }
  }
  return owner && !stack.length ? JSON.stringify(owner) : null
}

export function sameContextOwner(before: ParseResult, after: ParseResult, oldId: string, newId: string) {
  if (before.lineItems?.typeId !== after.lineItems?.typeId) return false
  const a = signature(before, oldId)
  return a !== null && a === signature(after, newId)
}
