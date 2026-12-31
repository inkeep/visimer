import type { IdRemap, ParseResult } from '@visimer/core'

const message = /^([A-Za-z_]\w*)\s*->\s*([A-Za-z_]\w*)\s*:([\s\S]*)$/
const participant = /^(?:@([A-Za-z]+)\s+)?([A-Za-z_]\w*)(?:\s+as\s+(?:"([A-Za-z0-9_ .-]+)"|([A-Za-z_]\w*)))?$/

export function sameZenUmlTarget(before: string | undefined, after: string | undefined) {
  if (!before || !after) return false
  if (before === after) return true
  const a = message.exec(before)
  const b = message.exec(after)
  if (a && b) return a[1] === b[1] && a[2] === b[2] && a[3].trim() === b[3].trim()
  const p = participant.exec(before)
  const q = participant.exec(after)
  return !!p && !!q && p[1] === q[1] && p[2] === q[2] && (p[3] ?? p[4] ?? p[2]).trim() === (q[3] ?? q[4] ?? q[2]).trim()
}

export function keepZenUmlFormatting(before: ParseResult, after: ParseResult, ids: IdRemap, certain: IdRemap): IdRemap {
  const a = before.lineItems
  const b = after.lineItems
  if (a?.typeId !== 'zenuml' || b?.typeId !== 'zenuml' || !a.items.length || a.items.length !== b.items.length) return certain
  if (!a.items.every((item, i) => ids.get(item.entityId) === b.items[i].entityId && sameZenUmlTarget(item.text, b.items[i].text))) return certain
  const restored = new Map(certain)
  for (let i = 0; i < a.items.length; i++) restored.set(a.items[i].entityId, b.items[i].entityId)
  return restored
}
