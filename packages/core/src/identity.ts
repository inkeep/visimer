import type { EditorOp, ParseResult } from './editor'
import { mapOffset } from './text'
import type { TextEdit } from './types'
import { sankeyNodeInventory } from './lineitems/label'
import { contextualOwners, hiddenContext } from './lineitems/contextual'

export type IdRemap = ReadonlyMap<string, string | null>

function connections(result: ParseResult) {
  return result.flowchart?.edges ?? result.classGraph?.relations ?? result.state?.transitions ?? result.er?.relations ?? []
}

type Connection = ReturnType<typeof connections>[number]

function groupConnections(edges: Connection[], position: (edge: Connection) => number) {
  const groups = new Map<number, Connection[]>()
  for (const edge of edges) {
    const at = position(edge)
    const group = groups.get(at)
    if (group) group.push(edge)
    else groups.set(at, [edge])
  }
  return groups
}

export function rows(result: ParseResult) {
  return result.sequence?.events ?? result.gantt?.tasks ?? result.pie?.slices ?? result.lineItems?.items ?? result.state?.notes ?? []
}

function named(r: ParseResult) {
  return r.flowchart?.nodes ?? r.sequence?.participants ?? r.classGraph?.classes ?? r.state?.states ?? r.er?.entities ?? []
}

function entityIds(r: ParseResult) {
  const sinks = r.lineItems?.typeId === 'sankey' ? [...sankeyNodeInventory(r.lineItems.items).shared].map(name => `sankey-node:${name}`) : []
  return [...[...named(r), ...(r.flowchart?.subgraphs ?? []), ...connections(r), ...rows(r)].map(e => e.entityId),
    ...sinks, ...((r.json ?? r.yaml)?.nodes.map(node => `json:${node.path}`) ?? []), ...(r.railroad?.terminals.map(item => item.id) ?? [])]
}

export function identity(result: ParseResult) {
  return new Map<string, string | null>(entityIds(result).map(id => [id, id]))
}

export function remapIds(ids: readonly string[], map: IdRemap) {
  return ids.flatMap(id => map.get(id) ?? [])
}

export function certainIds(before: ParseResult, after: ParseResult, map: IdRemap, edits: TextEdit[]): IdRemap {
  const [edit, ...others] = edits
  if (!['cynefin', 'wardley', 'journey', 'treemap'].includes(before.typeInfo?.id ?? '') && !others.length && edit && !(before.code.slice(edit.start, edit.end) + edit.text).includes('\n')) return map
  const text = (result: ParseResult, { lineIndex }: { lineIndex: number }) => result.lines[lineIndex]?.text.trim()
  const pair = (edge: Connection) => edge.source + '\n' + edge.target
  const pairs = [before, after].map(result => {
    const counts = new Map<string, number>()
    for (const edge of connections(result)) counts.set(pair(edge), (counts.get(pair(edge)) ?? 0) + 1)
    return counts
  })
  const certain = new Map(map)
  const keep = <T extends { entityId: string; lineIndex: number }>(was: readonly T[], now: readonly T[], same: (a: T, b: T) => boolean) => {
    const next = new Map(now.map(item => [item.entityId, item]))
    for (const item of was) {
      const match = next.get(map.get(item.entityId) ?? '')
      if (match && text(before, item) !== text(after, match) && !same(item, match)) certain.set(item.entityId, null)
    }
  }
  keep<Connection>(connections(before), connections(after), (a, b) =>
    pair(a) === pair(b) && pairs.every(counts => counts.get(pair(a)) === 1))
  keep<ReturnType<typeof rows>[number]>(rows(before), rows(after), () => false)
  if (['journey', 'treemap'].includes(before.lineItems?.typeId ?? '') && before.lineItems?.typeId === after.lineItems?.typeId) {
    const old = contextualOwners(before), next = contextualOwners(after)
    const uncertain = hiddenContext(after.lines)
    for (const [id, owner] of old) {
      const mapped = map.get(id)
      if (mapped && (next.get(mapped) !== owner || uncertain)) certain.set(id, null)
    }
  }
  if (before.lineItems?.typeId === 'wardley' && after.lineItems?.typeId === 'wardley') {
    const next = new Map(after.lineItems.items.map(item => [item.entityId, item]))
    for (const item of before.lineItems.items) {
      const id = map.get(item.entityId)
      const match = id && next.get(id)
      if (id && match && item.text.split('%%', 1)[0].trimEnd() === match.text.split('%%', 1)[0].trimEnd()) certain.set(item.entityId, id)
    }
  }
  if (before.lineItems?.typeId === 'cynefin' && after.lineItems?.typeId === 'cynefin') {
    const owners = (result: ParseResult) => {
      const byId = new Map<string, string>()
      let owner = ''
      for (const item of result.lineItems?.items ?? []) {
        if (/^(?:complex|complicated|clear|chaotic|confusion)$/.test(item.text)) owner = item.text
        byId.set(item.entityId, owner)
      }
      return byId
    }
    const was = owners(before)
    const now = owners(after)
    for (const [id, owner] of was) {
      const next = map.get(id)
      if (next && now.get(next) !== owner) certain.set(id, null)
    }
  }
  const labels = new Map(named(after).map(item => [item.entityId, item.label]))
  for (const { entityId, label } of named(before)) {
    if (labels.get(map.get(entityId) ?? '') !== label) certain.set(entityId, null)
  }
  return certain
}

export function changedIds(map: IdRemap) {
  const changes = new Map<string, string | null>()
  for (const [id, next] of map) {
    if (id !== next) changes.set(id, next)
  }
  return changes
}

export function compose(first: IdRemap, second: IdRemap): IdRemap {
  const map = new Map<string, string | null>()
  for (const [id, next] of first) {
    const target = next === null ? null : second.get(next)
    map.set(id, target === undefined ? next : target)
  }
  return map
}

export function extendChanges(changes: IdRemap, step: IdRemap) {
  const combined = changedIds(step)
  for (const [id, next] of compose(changes, step)) {
    if (id === next) combined.delete(id)
    else combined.set(id, next)
  }
  return combined
}

export function invert(after: ParseResult, forward: IdRemap): IdRemap {
  const back = new Map<string, string | null>(entityIds(after).map(id => [id, null]))
  for (const [id, next] of forward) {
    if (next !== null) back.set(next, id)
  }
  return back
}

export function sourceReplaced(before: ParseResult, after: ParseResult, edits: TextEdit[]) {
  if (before.typeInfo?.id !== after.typeInfo?.id) return true
  if (named(before).length && named(after).length) {
    const current = new Set(named(after).map(e => e.entityId))
    if (!named(before).some(e => current.has(e.entityId))) return true
  }
  if (edits.length !== 1) return false
  const [edit] = edits
  const body = before.lines.filter(l => l.kind === 'statement')
  const last = body.at(-1)
  if (!last || edit.start > body[0].start + body[0].indent.length) return false
  if (edit.end < last.end && !/^[\s\])}"';]*$/.test(before.code.slice(edit.end, last.end))) return false
  const retained = new Set(body.map(line => line.text.trim()))
  return !after.lines.some(line => line.kind === 'statement' && retained.has(line.text.trim()))
}

export function matchLines(before: ParseResult, after: ParseResult, edits: TextEdit[], semantic = false) {
  const offsets = new Map(after.lines.map(line => [line.start, line.index]))
  const matches = new Map<number, number>()
  const used = new Set<number>()
  const pending = new Map<number, number | undefined>()
  for (const line of before.lines) {
    if (line.kind !== 'statement') continue
    if (edits.some(e => e.start <= line.start && e.end >= line.end && !e.text)) {
      pending.set(line.index, undefined)
      continue
    }
    const offset = mapOffset(line.start, edits)
    const index = offsets.get(offset) ?? (before.lines.length === after.lines.length ? line.index : undefined)
    if (index !== undefined && after.lines[index].text === line.text && !used.has(index)) {
      matches.set(line.index, index)
      used.add(index)
    } else pending.set(line.index, index)
  }
  const moved = new Map<string, number[]>()
  for (const line of after.lines) {
    if (line.kind !== 'statement' || used.has(line.index)) continue
    const indices = moved.get(line.text) ?? []
    indices.push(line.index)
    moved.set(line.text, indices)
  }
  for (const index of pending.keys()) {
    const next = moved.get(before.lines[index].text)?.shift()
    if (next === undefined) continue
    matches.set(index, next)
    used.add(next)
    pending.delete(index)
  }
  if (!semantic && sourceReplaced(before, after, edits)) return matches
  for (const [index, next] of pending) {
    if (next === undefined || used.has(next)) continue
    matches.set(index, next)
    used.add(next)
  }
  return matches
}

function mapSourceConnections(map: Map<string, string | null>, before: ParseResult, after: ParseResult, edits: TextEdit[]) {
  const lines = matchLines(before, after, edits)
  const row = (edge: Connection) => edge.lineIndex
  const arrow = (edge: Connection) => ('seg' in edge ? edge.seg.span.start : 0)
  const drawn = groupConnections(connections(after), row)
  const flowAt = groupConnections(after.flowchart?.edges ?? [], arrow)
  const taken = new Set<Connection>()
  const pair = (edge: Connection, match: Connection | undefined) => {
    if (!match || taken.has(match) || map.get(edge.entityId) !== null) return
    taken.add(match)
    map.set(edge.entityId, match.entityId)
  }
  for (const edge of connections(before)) map.set(edge.entityId, null)
  for (const edge of before.flowchart?.edges ?? []) {
    const { start, end } = edge.seg.span
    if (edits.some(edit => edit.start < end && edit.end > start)) continue
    const candidates = flowAt.get(mapOffset(start, edits))
    const next = candidates?.find(e => !taken.has(e) && e.source === edge.source && e.target === edge.target)
    if (next && (before.lines[edge.lineIndex].text.includes(';') || after.lines[next.lineIndex].text.includes(';'))) pair(edge, next)
  }
  for (const [lineIndex, group] of groupConnections(connections(before), row)) {
    const line = lines.get(lineIndex)
    if (line === undefined) continue
    const next = drawn.get(line) ?? []
    const original = before.lines[lineIndex]
    if (!('seg' in group[0]) || (original.text === after.lines[line].text && group.every(e => arrow(e) < original.end))) {
      for (const [index, edge] of group.entries()) pair(edge, next[index])
      continue
    }
    for (const [start, fan] of groupConnections(group, arrow)) {
      const [{ seg }] = fan.filter(edge => 'seg' in edge)
      if (edits.some(e => !e.text && e.start <= seg.span.start && e.end >= seg.span.end)) continue
      const joined = (flowAt.get(mapOffset(start, edits)) ?? []).filter(candidate => candidate.lineIndex === line)
      for (const edge of fan) pair(edge, joined.find(e => !taken.has(e) && e.source === edge.source && e.target === edge.target))
      if (fan.length !== joined.length) continue
      for (const [index, edge] of fan.entries()) pair(edge, joined[index])
    }
  }
}

export function remap(before: ParseResult, after: ParseResult, edits: TextEdit[], op?: EditorOp, created?: string[]) {
  const map = identity(before)
  const present = new Set(before.typeInfo?.id === after.typeInfo?.id ? entityIds(after) : [])
  for (const id of map.keys()) {
    if (!present.has(id)) map.set(id, null)
    if ((id.startsWith('json:') || id.startsWith('railroad:')) && !op) map.set(id, null)
  }
  if (before.lineItems?.typeId === 'sankey' && after.lineItems?.typeId === 'sankey' && !sourceReplaced(before, after, edits)) {
    const matched = matchLines(before, after, edits)
    const was = sankeyNodeInventory(before.lineItems.items)
    const now = sankeyNodeInventory(after.lineItems.items)
    for (const id of map.keys()) {
      if (!id.startsWith('sankey-node:') || present.has(id)) continue
      const name = id.slice('sankey-node:'.length)
      const rows = now.targets.get(name) ?? []
      if (rows.length !== 1 || now.sources.has(name)) continue
      if (was.targets.get(name)?.some(item => matched.get(item.lineIndex) === rows[0].lineIndex)) map.set(id, rows[0].entityId)
    }
  }
  if (!op) {
    if (before.typeInfo?.id === after.typeInfo?.id && connections(before).length) {
      mapSourceConnections(map, before, after, edits)
    }
    return map
  }
  if (op.type === 'seq.moveEvent' || op.type === 'seq.wrapInFragment') {
    if (created?.[0]) map.set(op.eventId, created[0])
  }
  if (op.type === 'cl.renameClass' || op.type === 'er.renameEntity' || op.type === 'seq.renameParticipant') {
    const prefix = op.type === 'cl.renameClass' ? 'class:' : op.type === 'er.renameEntity' ? 'entity:' : 'participant:'
    if (!present.has(prefix + op.id) && present.has(prefix + op.name)) map.set(prefix + op.id, prefix + op.name)
  }
  const removed = op.type === 'deleteEdge' ? op.edgeId : op.type === 'st.deleteTransition' ? op.transId
    : op.type === 'cl.deleteRelation' || op.type === 'er.deleteRelation' ? op.relId : null
  const endpoint = op.type === 'deleteNode' || op.type === 'st.deleteState' ||
    op.type === 'cl.deleteClass' || op.type === 'er.deleteEntity' ? op.id : null
  const inserted = op.type === 'connect' || op.type === 'st.connect' ||
    op.type === 'er.connect' || op.type === 'cl.connect' ? created?.[0] : op.type === 'addNode' ? created?.[1] : null
  const retained = connections(after).filter(edge => edge.entityId !== inserted)
  let index = 0
  for (const edge of connections(before)) {
    const gone = edge.entityId === removed || edge.source === endpoint || edge.target === endpoint
    map.set(edge.entityId, gone ? null : retained[index++]?.entityId ?? null)
  }
  return map
}
