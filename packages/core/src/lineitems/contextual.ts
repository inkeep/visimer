import type { LineItem, LiOpContext } from './index'
import type { Place } from './add'
import type { ParseResult } from '../editor'
import type { LineInfo } from '../types'

export function hiddenContext(lines: LineInfo[]) {
  if (lines.some(line => /\r(?!$)/.test(line.text))) return true
  const code = lines.map(line => line.text).join('\n')
  let start = code.indexOf('%%{')
  while (start >= 0) {
    const close = code.indexOf('}%%', start + 3)
    if (close < 0) return true
    const lineStart = code.lastIndexOf('\n', start - 1) + 1
    const lineEnd = code.indexOf('\n', close)
    if (code.slice(lineStart, start).trim() || code.slice(close + 3, lineEnd < 0 ? code.length : lineEnd).trim()) return true
    start = code.indexOf('%%{', close + 3)
  }
  const descr = /\baccDescr\s*\{/ig
  for (let match = descr.exec(code); match; match = descr.exec(code)) {
    const close = code.indexOf('}', descr.lastIndex)
    if (close < 0) return true
    const end = code.indexOf('\n', close)
    const tail = code.slice(close + 1, end < 0 ? code.length : end).trim()
    if (tail && !tail.startsWith('%%')) return true
    descr.lastIndex = close + 1
  }
  return false
}

function treemapRow(text: string) {
  if (!text.startsWith('"')) return null
  const end = text.indexOf('"', 1)
  if (end < 0) return null
  const comment = text.indexOf('%%', end + 1)
  const source = text.slice(0, comment < 0 ? undefined : comment).trimEnd()
  const suffix = source.slice(end + 1).trimStart()
  return { source, leaf: /^[,:](?!:)/.test(suffix) }
}

export function contextualOwners(result: ParseResult) {
  const byId = new Map<string, string>()
  const stack: { indent: number; path: string }[] = []
  let section = ''
  for (const item of result.lineItems?.items ?? []) {
    if (result.lineItems?.typeId === 'journey') {
      if (/^section\s+/i.test(item.text)) section = item.text
      byId.set(item.entityId, section)
    } else {
      if (/^title\s/.test(item.text)) continue
      const indent = result.lines[item.lineIndex].indent.length
      while (stack.length && stack.at(-1)!.indent >= indent) stack.pop()
      const parent = stack.at(-1)?.path ?? ''
      byId.set(item.entityId, parent)
      const row = treemapRow(item.text)
      if (row && !row.leaf) stack.push({ indent, path: `${parent}\n${row.source}` })
    }
  }
  return byId
}

export function sameContextualLabel(before: ParseResult, after: ParseResult, oldId: string, newId: string) {
  const type = before.lineItems?.typeId
  if (!['journey', 'treemap'].includes(type ?? '') || after.lineItems?.typeId !== type) return false
  if (hiddenContext(before.lines) || hiddenContext(after.lines)) return false
  const old = before.lineItems?.items.find(row => row.entityId === oldId)
  const next = after.lineItems?.items.find(row => row.entityId === newId)
  if (!old?.label || old.label !== next?.label) return false
  if (before.lineItems!.items.filter(row => row.label === old.label).length !== 1 || after.lineItems!.items.filter(row => row.label === old.label).length !== 1) return false
  const kind = (text: string) => type === 'journey' ? /^section\s/i.test(text) ? 'section' : /^title\s/i.test(text) ? 'title' : 'task' : treemapRow(text)?.leaf ? 'leaf' : 'parent'
  return kind(old.text) === kind(next.text) && contextualOwners(before).get(oldId) === contextualOwners(after).get(newId)
}

export function contextualSlot(ctx: LiOpContext, place: Place, item: LineItem) {
  const { typeId } = ctx.graph
  if (typeId === 'journey' || typeId === 'treemap') {
    if (hiddenContext(ctx.lines) || ctx.code.includes('%%{') || /\baccDescr\s*\{/i.test(ctx.code)) return null
    const labels = ctx.graph.items.map(row => row.label).filter((label): label is string => label !== null)
    if (new Set(labels).size !== labels.length) return null
  }
  if (typeId === 'journey') {
    const rows = ctx.graph.items
    const index = rows.indexOf(item)
    const section = /^section\s+\S/i.test(item.text)
    const isTask = (text: string) => /^(?!title\b|section\b)[^:\r\n]+:[ \t]*[+-]?\d+(?:\.\d+)?(?:[ \t]*:[^:\r\n]*)?$/i.test(text)
    const task = !!item.label && isTask(item.text)
    if (place === 'childOf' ? !section : !task) return null
    const rest = section ? rows.slice(index + 1) : []
    const end = rest.findIndex(row => /^section\s+/i.test(row.text))
    const tasks = end < 0 ? rest : rest.slice(0, end)
    if (tasks.some(row => !row.label || !isTask(row.text))) return null
    const above = tasks.at(-1) ?? item
    return { above: above.lineIndex, indent: task ? ctx.lines[item.lineIndex].indent : tasks.length ? ctx.lines[tasks[0].lineIndex].indent : ctx.lines[item.lineIndex].indent + '  ', name: 'New task: 3' }
  }
  if (typeId === 'treemap') {
    if (ctx.lines.some(line => line.kind === 'blank' && /[ \t]/.test(line.text))) return null
    const rows = ctx.graph.items.filter(row => !/^title\s/.test(row.text))
    if (rows.some(row => /[ \t]$/.test(ctx.lines[row.lineIndex].text.replace(/\r$/, '')) || /%%/.test(row.text))) return null
    if (rows.some(row => !/^"[^"\n]+"(?:[ \t]*[:,][ \t]*\d+(?:\.\d+)?)?[ \t]*$/.test(row.text))) return null
    if (rows.some((row, i) => /^"[^"\n]+"\s*[:,]/.test(row.text) && rows[i + 1] && ctx.lines[rows[i + 1].lineIndex].indent.length > ctx.lines[row.lineIndex].indent.length)) return null
    const index = rows.indexOf(item)
    if (index < 0) return null
    const indent = ctx.lines[item.lineIndex].indent
    if (place === 'childOf' && /^"[^"\n]+"\s*[:,]/.test(item.text)) return null
    const rest = rows.slice(index + 1)
    const end = rest.findIndex(row => ctx.lines[row.lineIndex].indent.length <= indent.length)
    const children = end < 0 ? rest : rest.slice(0, end)
    if (rows.some(row => ctx.lines[row.lineIndex].indent.includes('\t')) || children.some(row => !ctx.lines[row.lineIndex].indent.startsWith(indent))) return null
    const childIndent = children.length ? children.map(row => ctx.lines[row.lineIndex].indent).reduce((a, b) => a.length <= b.length ? a : b) : indent + '  '
    return { above: (children.at(-1) ?? item).lineIndex, indent: place === 'childOf' ? childIndent : indent, name: '"New item": 10' }
  }
  return null
}
