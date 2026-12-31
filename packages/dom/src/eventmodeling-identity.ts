import { eventFrame } from '@visimer/core/base'
import type { IdRemap, ParseResult } from '@visimer/core'

function frameIndex(result: ParseResult) {
  const items = result.lineItems?.typeId === 'eventmodeling' ? result.lineItems.items : []
  const byId = new Map(items.map(item => [item.entityId, eventFrame(item.text)]))
  const counts = new Map<string, number>()
  for (const frame of byId.values()) if (frame) counts.set(frame.number, (counts.get(frame.number) ?? 0) + 1)
  return { byId, counts }
}

export function certainEventFrames(before: ParseResult, after: ParseResult, ids: IdRemap): IdRemap {
  const old = frameIndex(before)
  const next = frameIndex(after)
  const result = new Map(ids)
  for (const [id, a] of old.byId) {
    const target = ids.get(id)
    const b = target ? next.byId.get(target) : null
    if (!a || !b || a.keyword !== b.keyword || a.number !== b.number || a.kind !== b.kind || a.identifier !== b.identifier ||
      old.counts.get(a.number) !== 1 || next.counts.get(b.number) !== 1) result.set(id, null)
  }
  return result
}

export function sameEventFrame(before: ParseResult, after: ParseResult, oldId: string, newId: string) {
  return certainEventFrames(before, after, new Map([[oldId, newId]])).get(oldId) === newId
}
