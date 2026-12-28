import { gitBranch } from './label'
import type { LineItem } from './index'

interface Commit {
  branch: string
  parents: Commit[]
  merge: boolean
}

export function unrootedBranches(rows: LineItem[]) {
  const initial = ''
  const heads = new Map<string, Commit | undefined>([[initial, undefined]])
  const named = new Map<string, Commit>()
  let current = initial
  let unrooted = 0
  for (const { text } of rows) {
    const keyword = /^[\w-]+/.exec(text)?.[0]
    const attribute = (name: string) => new RegExp(`\\b${name}\\s*:\\s*(["'])(.+?)\\1`).exec(text)?.[2] ?? ''
    const branch = gitBranch(text)?.label ?? initial
    const head = heads.get(current)
    const parents = head ? [head] : []
    if (keyword === 'branch') {
      if (!head) unrooted++
      heads.set(branch, head)
    }
    const target = heads.has(branch) ? branch : initial
    if (keyword === 'branch' || keyword === 'checkout' || keyword === 'switch') {
      current = target
      continue
    }
    if (keyword === 'merge') {
      const other = heads.get(target)
      if (!head || !other || head === other || head.branch === target || current === target) return null
      parents.push(other)
    } else if (keyword === 'cherry-pick') {
      const source = named.get(attribute('id'))
      const parent = attribute('parent')
      if (!head || !source || source.branch === current || (source.merge && !parent)) return null
      if (parent && !source.parents.some(commit => commit === named.get(parent))) return null
      parents.push(source)
    } else if (keyword !== 'commit') continue
    const commit = { branch: current, parents, merge: keyword === 'merge' }
    heads.set(current, commit)
    if (keyword !== 'cherry-pick' && attribute('id')) named.set(attribute('id'), commit)
  }
  return unrooted
}
