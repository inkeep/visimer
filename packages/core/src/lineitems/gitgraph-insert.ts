import type { LiOpContext } from './index'
import { gitBranch, gitCaptionItems } from './label'
import { mainBranch } from './git-main'
import { unrootedBranches } from './git-history'

export type GitGraphInsertOp = { type: 'gitgraph.addCommit'; after: string; branch?: string }

export function addGitGraphCommit(ctx: LiOpContext, op: GitGraphInsertOp, allowUnborn = false, currentBranch = false) {
  if (ctx.graph.typeId !== 'gitgraph' || !/^\s*gitGraph(?:\s+(?:LR|TB|BT))?\s*:?\s*(?:%%[^\r\n]*)?$/i.test(ctx.lines[ctx.graph.headerLine].text)) return null
  const setting = mainBranch(ctx)
  if (!setting) return null
  const main = setting.name ?? 'main'
  if (currentBranch && ctx.graph.items.some(item => /^cherry-pick\b/.test(item.text)) && unrootedBranches(ctx.graph.items) === null) return null
  const validBranch = (name: string) => /^[A-Za-z0-9_./ -]+$/.test(name)
  if (!validBranch(main)) return null
  const heads = new Map<string, number>([[main, 0]])
  const names = new Set<string>()
  const captionOwners = new Set(gitCaptionItems(ctx.graph).map(item => item.entityId))
  let current = main, selected: string | null = null, counter = 0
  const rows = new Map(ctx.graph.items.map(item => [item.lineIndex, item]))
  let last = ctx.graph.headerLine
  for (const line of ctx.lines) {
    if (line.index <= ctx.graph.headerLine || line.kind === 'blank') continue
    if (line.kind === 'comment') { if (!/^\s*%%(?!\{)/.test(line.text)) return null; continue }
    if (line.kind !== 'statement' || /^\s/u.test(line.text.slice(line.indent.length))) return null
    if (/^acc(?:Title|Descr)\s*:/i.test(line.text.trim())) { last = line.index; continue }
    const item = rows.get(line.index)
    if (!item) return null
    const text = item.text.split('%%', 1)[0].trimEnd()
    const branch = gitBranch(text)?.label
    if (branch && !validBranch(branch)) return null
    const keyword = /^(branch|checkout|switch|merge|commit|cherry-pick)\b/.exec(text)?.[1]
    if (!keyword) return null
    if (keyword === 'branch') {
      if (!branch || heads.has(branch) || !/^branch\s+(?:"(?:\\.|[^"\\])+"|[^\s"]+)(?:\s+order\s*:\s*\d+)?$/.test(text)) return null
      heads.set(branch, heads.get(current)!)
      current = branch
    } else if (keyword === 'checkout' || keyword === 'switch') {
      if (!branch || !heads.has(branch) || !/^(?:checkout|switch)\s+(?:"(?:\\.|[^"\\])+"|[^\s"]+)$/.test(text)) return null
      current = branch
    } else if (keyword === 'merge') {
      if (!branch || !heads.has(branch) || branch === current || !heads.get(current) || !heads.get(branch) || heads.get(current) === heads.get(branch) || !/^merge\s+(?:"(?:\\.|[^"\\])+"|[^\s"]+)(?:\s+(?:(?:id|tag)\s*:\s*"[^"]*"|type\s*:\s*\w+))*$/.test(text)) return null
      heads.set(current, ++counter)
    } else if (keyword === 'cherry-pick') {
      const pick = /^cherry-pick\s+id\s*:\s*"([^"]+)"(?:\s+parent\s*:\s*"([^"]+)")?$/.exec(text)
      if (!currentBranch || !pick || !names.has(pick[1]) || (pick[2] && !names.has(pick[2])) || !heads.get(current)) return null
      heads.set(current, ++counter)
    } else {
      if (!/^commit(?:\s+(?:(?:id|tag)\s*:\s*"[^"]*"|type\s*:\s*\w+))*$/.test(text)) return null
      heads.set(current, ++counter)
    }
    for (const match of keyword === 'cherry-pick' ? [] : text.matchAll(/\bid\s*:\s*"([^"]*)"/g)) {
      if (names.has(match[1])) return null
      names.add(match[1])
    }
    if (item.entityId === op.after) {
      if (op.branch !== undefined) {
        if (currentBranch || keyword !== 'merge' || !captionOwners.has(item.entityId) || /\b(?:id|tag)\s*:/.test(text) || branch !== op.branch) return null
        selected = op.branch
      } else selected = current
    }
    last = line.index
  }
  if (!selected || (!allowUnborn && !heads.get(selected))) return null
  let name = 'New commit'
  for (let n = 2; names.has(name); n++) name = `New commit ${n}`
  const quote = (name: string) => /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(name) && !/^(?:branch|checkout|switch|merge|commit|cherry-pick|gitGraph|id|tag|type|order|normal|reverse|highlight|lr|tb|bt)$/i.test(name) ? name : `"${name.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
  const line = ctx.lines[last]
  const suffix = line.text.endsWith('\r') ? '\r' : ''
  const newline = suffix ? '\n' : ctx.code.includes('\r\n') ? '\r\n' : '\n'
  const indent = line.indent
  const switchFirst = selected !== current
  const statements = [...switchFirst ? [`checkout ${quote(selected)}`] : [], `commit id: "${name}"`, ...switchFirst ? [`checkout ${quote(current)}`] : []]
  return { edits: [{ start: line.end, end: line.end, text: statements.map(statement => `${newline}${indent}${statement}${suffix}`).join('') }], created: [`item:${last + (switchFirst ? 2 : 1)}`] }
}
