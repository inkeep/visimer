import { deleteLines } from '../text'
import { unrootedBranches } from './git-history'
import { requirementEnds, requirementName, styledNames } from './label'
import type { TextEdit } from '../types'
import type { LineItem, LiOpContext } from './index'

export function itemLines(item: LineItem): number[] {
  return Array.from({ length: item.text.split('\n').length }, (_, offset) => item.lineIndex + offset)
}

function mindmap(ctx: LiOpContext, item: LineItem) {
  const { items } = ctx.graph
  const index = items.indexOf(item)
  if (index === 0 || item.text.startsWith('::')) return null
  const edits: TextEdit[] = []
  const doomed = new Set([item.lineIndex])
  const parent = ctx.lines[item.lineIndex]
  let shift = 0
  for (const child of items.slice(index + 1)) {
    if (child.text.startsWith('::') && !shift) {
      doomed.add(child.lineIndex)
      continue
    }
    const line = ctx.lines[child.lineIndex]
    if (line.indent.length <= parent.indent.length) break
    if (!shift) shift = line.indent.length - parent.indent.length
    if (line.indent.length < parent.indent.length + shift) return null
    edits.push({ start: line.start, end: line.start + shift, text: '' })
  }
  return [...deleteLines(ctx.lines, doomed), ...edits]
}

function unstyle(ctx: LiOpContext, ids: Set<string>, doomed: Set<number>) {
  const edits: TextEdit[] = []
  for (const row of ctx.graph.items) {
    const names = styledNames(row.text)
    const kept = names.filter(name => !ids.has(name.label))
    if (doomed.has(row.lineIndex) || kept.length === names.length) continue
    const line = ctx.lines[row.lineIndex]
    const base = line.start + line.indent.length
    const last = names[names.length - 1]
    if (!kept.length) doomed.add(row.lineIndex)
    else edits.push({ start: base + names[0].start, end: base + last.start + last.raw.length, text: kept.map(name => name.raw).join(',') })
  }
  return edits
}

function requirement(ctx: LiOpContext, item: LineItem) {
  const doomed = new Set([item.lineIndex])
  if (requirementEnds(item.text)) return deleteLines(ctx.lines, doomed)
  const declaration = requirementName(item.text)
  if (!declaration) return null
  const id = declaration.label
  let i = item.lineIndex
  while (++i < ctx.lines.length) {
    doomed.add(i)
    if (ctx.lines[i].text.trim() === '}') break
    if (ctx.lines[i].text.trim().endsWith('{')) return null
  }
  if (i === ctx.lines.length) return null
  for (const row of ctx.graph.items) {
    const match = requirementEnds(row.text)
    if (match?.some(end => end.label === id)) doomed.add(row.lineIndex)
    else if (!match && /->|<-/.test(row.text) && row.text.includes(id)) return null
  }
  const edits = unstyle(ctx, new Set([id]), doomed)
  return [...deleteLines(ctx.lines, doomed), ...edits]
}

function c4(ctx: LiOpContext, item: LineItem) {
  const call = /^(\w+)\s*\(\s*(?:\d+\s*,\s*(?=[\w.-]+\s*,))?([\w.-]+)\s*,\s*([\w.-]+)?/
  const link = /^(?:(?:Bi)?Rel(?:_\w+|Index)?|UpdateRelStyle)$/i
  const decl = call.exec(item.text)
  if (!decl || item.text.includes('{')) return null
  const doomed = new Set([item.lineIndex])
  if (!link.test(decl[1])) {
    const id = decl[2]
    for (const row of ctx.graph.items) {
      const match = call.exec(row.text)
      if (!match) continue
      if (link.test(match[1]) && (match[2] === id || match[3] === id)) doomed.add(row.lineIndex)
      if (match[1] === 'UpdateElementStyle' && match[2] === id) doomed.add(row.lineIndex)
    }
  }
  if (!ctx.graph.items.some(row => !doomed.has(row.lineIndex) && call.test(row.text))) return null
  return deleteLines(ctx.lines, doomed)
}

function architecture(ctx: LiOpContext, item: LineItem) {
  const decl = /^(group|service|junction)\s+([\w-]+)/.exec(item.text)
  if (!decl) return /^[\w-]+(?:\{group\})?\s*:\s*[LRTB]\b/.test(item.text) ? deleteLines(ctx.lines, new Set([item.lineIndex])) : null
  const id = decl[2]
  const parent = /\s+in\s+([\w-]+)$/
  const outer = parent.exec(item.text)?.[1]
  const edits: TextEdit[] = []
  const doomed = new Set([item.lineIndex])
  const promoted = new Set<string>()
  for (const row of ctx.graph.items) {
    const member = /^(?:group|service|junction)\s+([\w-]+)/.exec(row.text)
    const group = parent.exec(row.text)
    if (!member || group?.[1] !== id) continue
    promoted.add(member[1])
    const line = ctx.lines[row.lineIndex]
    const end = line.start + line.text.trimEnd().length
    edits.push({ start: end - group[0].length, end, text: outer ? ' in ' + outer : '' })
  }
  for (const row of ctx.graph.items) {
    const endpoints = [...row.text.matchAll(/^([\w-]+)(\{group\})?\s*:\s*[LRTB]\b|\b[LRTB]\s*:\s*([\w-]+)(\{group\})?$/g)]
    if (!endpoints.length) continue
    if (endpoints.some(m => (m[1] ?? m[3]) === id)) {
      doomed.add(row.lineIndex)
      continue
    }
    for (const m of endpoints) {
      if (!(m[2] || m[4]) || !promoted.has(m[1] ?? m[3])) continue
      const line = ctx.lines[row.lineIndex]
      const start = line.start + line.indent.length + m.index + m[0].indexOf('{group}')
      edits.push({ start, end: start + 7, text: '' })
    }
  }
  return [...deleteLines(ctx.lines, doomed), ...edits]
}

function block(ctx: LiOpContext, item: LineItem) {
  const node = /^([\w-]+)(?:\[[^\]]*\]|\(+[^)]*\)+|\{[^}]*\}|<\[[^\]]*\]>\([^)]+\))?(?::\d+)?$/
  const match = node.exec(item.text)
  if (!match || /^(?:end|block|space|columns)$/.test(match[1])) return null
  const ids = new Set([match[1]])
  const doomed = new Set([item.lineIndex])
  const stack: { line: number; id: string; populated: boolean }[] = []
  for (const line of ctx.lines) {
    if (line.kind !== 'statement' || doomed.has(line.index)) continue
    const text = line.text.trim()
    const open = /^block(?:\s*:\s*([\w-]+))?(?:\s*\[[^\]]*\])?(?::\d+)?$/.exec(text)
    if (open) {
      stack.push({ line: line.index, id: open[1], populated: false })
    } else if (text === 'end') {
      const closed = stack.pop()
      if (!closed) return null
      if (!closed.populated && item.lineIndex > closed.line && item.lineIndex < line.index) {
        doomed.add(closed.line)
        doomed.add(line.index)
        if (closed.id) ids.add(closed.id)
      } else if (stack.length) stack[stack.length - 1].populated = true
    } else if (stack.length && !/^(?:style|classDef|class)\s/.test(text)) {
      stack[stack.length - 1].populated = true
    }
  }
  if (stack.length) return null
  const edits = unstyle(ctx, ids, doomed)
  let left = false
  for (const row of ctx.graph.items) {
    if (doomed.has(row.lineIndex) || styledNames(row.text).length) continue
    const edge = /^(\w+)\s*<?(?:(?:--|==|-?\.)\s*"[^"]*"\s*)?[-.=]{2,}[>ox]?(?:\|[^|]*\|)?\s*(\w+)$/.exec(row.text)
    if (edge) {
      if (ids.has(edge[1]) || ids.has(edge[2])) doomed.add(row.lineIndex)
      continue
    }
    const names = row.text.replace(/"[^"]*"/g, '')
    if (!node.test(row.text) && names.split(/\W+/).some(word => ids.has(word))) return null
    left ||= !/^(?:block|classDef|columns)\b/.test(names) && /\S/.test(names.replace(/\bspace(?::\d+)?/g, ''))
  }
  return left ? [...deleteLines(ctx.lines, doomed), ...edits] : null
}

export function removeItem(ctx: LiOpContext, item: LineItem): TextEdit[] | null {
  const { items, typeId } = ctx.graph
  const next = items[items.indexOf(item) + 1]
  switch (typeId) {
    case 'requirement': return requirement(ctx, item)
    case 'c4': return c4(ctx, item)
    case 'architecture': return architecture(ctx, item)
    case 'block': return block(ctx, item)
    case 'mindmap': return mindmap(ctx, item)
    case 'sankey':
      if (!items.some(row => row !== item && row.label !== null)) return null
      break
    case 'xychart':
      if (!items.some(row => row !== item && /^(?:bar|line)\b/i.test(row.text))) return null
      break
    case 'gitgraph':
      if (!/^(commit|merge|cherry-pick)\b/.test(item.text) || items.length === 1) return null
      if (next) {
        const unrooted = unrootedBranches(items.filter(row => row !== item))
        if (unrooted === null || unrooted !== unrootedBranches(items)) return null
      }
      break
    case 'kanban': {
      const indent = (row: LineItem) => ctx.lines[row.lineIndex].indent.length
      const decorations = new Set<number>()
      for (let li = item.lineIndex + 1; li < ctx.lines.length && /^::/.test(ctx.lines[li].text.trim()); li++) decorations.add(li)
      const after = items.find(row => row.lineIndex > item.lineIndex && !decorations.has(row.lineIndex))
      if (items.length === 1 || (after && indent(after) > indent(item))) return null
      return deleteLines(ctx.lines, new Set([...itemLines(item), ...decorations]))
    }
    case 'packet':
      if (next || items.length === 1) return null
      break
    case 'timeline':
      if (!item.text.startsWith(':') && next?.text.startsWith(':')) return null
      break
    case 'journey': {
      const previous = items[items.indexOf(item) - 1]
      const section = (row: LineItem | undefined) => !!row && /^section\s/i.test(row.text)
      if (!section(item) && section(previous) && (!next || section(next))) return deleteLines(ctx.lines, new Set([previous.lineIndex, ...itemLines(item)]))
      break
    }
  }
  return deleteLines(ctx.lines, new Set(itemLines(item)))
}
