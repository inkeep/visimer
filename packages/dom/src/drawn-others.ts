import { MermaidWysiwygEditor, type ParseResult } from '@visimer/core'

const LOOSE = /[\s\u200b\u00ad\u2010-\u2015-]+/g

export type TaggedTexts = Array<[text: string, entity: string | null]>

const ROW = 'line:'

function ownerOf(text: Element) {
  const tagged = text.closest('[data-mw-entity], [data-mw-line-of]') ?? text.querySelector('[data-mw-entity]')
  const row = tagged?.getAttribute('data-mw-line-of')
  return row ? ROW + row : tagged?.getAttribute('data-mw-entity') ?? null
}

export function taggedTexts(svg: SVGSVGElement, ignores?: (text: Element) => boolean) {
  const texts: TaggedTexts = []
  let editing = false
  for (const el of svg.querySelectorAll('foreignObject, text')) {
    if ((el.localName !== 'foreignObject' && el.closest('foreignObject')) || el.closest('[data-mw-held-label]') || ignores?.(el)) continue
    if (el.localName === 'text' && el.closest('switch')?.querySelector('foreignObject')) continue
    if (el.querySelector('[contenteditable=true]')) editing = true
    else texts.push([el.textContent ?? '', ownerOf(el)])
  }
  return { texts, editing }
}

function loose(text: string, type: string | undefined) {
  let value = text
  if (type === 'gitgraph') value = value.replace(/\b\d+-[0-9a-f]{7}\b/g, '')
  if (type === 'sequence') value = value.trimStart().replace(/^\d+/, '')
  if (type === 'pie' || type === 'treemap' || type === 'sankey' || type === 'xychart' || type === 'radar' || type === 'gantt') value = value.replace(/[\d.,%:]+/g, '')
  if (type === 'c4') value = value.replace(/^\d+:?/, '')
  return value.replace(LOOSE, '').replace(/\u2026$/, '')
}

function sameHoweverWrapped(before: string[], after: string[]) {
  return before.join('') === after.join('')
}

function dropOne(texts: string[], text: string) {
  const index = texts.indexOf(text)
  if (index >= 0) texts.splice(index, 1)
}

export function keepsOtherTexts(before: TaggedTexts, after: TaggedTexts, edited: { before: string | null; after: string | null },
  original: string, display: string, parsed: ParseResult) {
  const type = parsed.typeInfo?.id
  const from = loose(original, type)
  const to = loose(display, type)
  const own = (owner: string | null, id: string | null) => !!owner && owner === id
  const cut = (text: string) => /^(.*?)(?:\u2026|\.\.\.)$/.exec(text.trim())?.[1].trimEnd()
  const shortOf = (text: string, whole: string) => { const head = cut(text); return !!head && head.length < whole.length && whole.startsWith(head) }
  const pool = before.filter(([, id]) => !own(edited.before, id))
    .map(([text]) => loose(shortOf(text, original) ? original : text, type)).filter(Boolean)
  const drawn = after.filter(([, id]) => !own(edited.after, id))
    .map(([text]) => loose(shortOf(text, display) ? display : text, type)).filter(Boolean)
  const ownBefore = before.filter(([text, id]) => own(edited.before, id) && loose(text, type)).length
  const ownAfter = after.filter(([text, id]) => own(edited.after, id) && loose(text, type)).length
  const copies = ownBefore || ownAfter || 1
  const untaggedBefore = ownBefore ? Math.max(0, ownAfter - ownBefore) : copies
  const untaggedAfter = ownAfter ? Math.max(0, ownBefore - ownAfter) : copies
  for (let i = 0; from && i < untaggedBefore; i++) dropOne(pool, from)
  for (let i = 0; to && i < untaggedAfter; i++) dropOne(drawn, to)
  if (sameHoweverWrapped(pool, drawn)) return true
  for (const text of drawn) {
    const index = pool.findIndex(prior => prior === text || (!!from && prior.split(from).join(to) === text))
    if (index < 0) return false
    pool.splice(index, 1)
  }
  return pool.length === 0
}

export function swapsOneLabel(before: TaggedTexts, after: TaggedTexts, edited: { before: string | null; after: string | null },
  original: string, display: string, parsed: ParseResult) {
  const type = loose(original, parsed.typeInfo?.id) && loose(display, parsed.typeInfo?.id) ? parsed.typeInfo?.id : undefined
  const from = loose(original, type)
  const to = loose(display, type)
  if (!from || !to || from === to) return false
  if (after.some(([text, id]) => !!edited.after && id === edited.after && loose(text, type) === from)) return false
  const copies = before.filter(([text, id]) => !!edited.before && id === edited.before && loose(text, type) === from).length || 1
  const counts = new Map<string, number>()
  for (const [text] of before) if (loose(text, type)) counts.set(loose(text, type), (counts.get(loose(text, type)) ?? 0) + 1)
  counts.set(from, (counts.get(from) ?? 0) - copies)
  counts.set(to, (counts.get(to) ?? 0) + copies)
  if ((counts.get(from) ?? 0) < 0) return false
  for (const [text] of after) if (loose(text, type)) counts.set(loose(text, type), (counts.get(loose(text, type)) ?? 0) - 1)
  return after.filter(([text]) => loose(text, type) === to).length > 1 && [...counts.values()].every(count => count === 0)
}

function nameOf(entity: string) {
  return entity.slice(entity.indexOf(':') + 1)
}

const linkOf = (entity: string) => nameOf(entity).replace(/#\d+$/, '')

const NUMBERED = /^(?:event|item|slice|task):/

function drawsNewItem(before: readonly (readonly [string, string | null])[], after: readonly (readonly [string, string | null])[], opening: ParseResult) {
  const names = new Set(before.map(([, id]) => id && linkOf(id)))
  const marked = after.flatMap(([, id]) => id && !NUMBERED.test(id) && !names.has(linkOf(id)) ? [id] : [])
  if (!marked.length) return false
  const source = new MermaidWysiwygEditor({ code: opening.code })
  return marked.some(id => !source.entityExists(id))
}

function joins(entity: string, removed: string) {
  const name = nameOf(removed)
  const ends = linkOf(entity).split('->')
  return ends.length === 2 && ends.includes(name)
}

export function keepsOthersAfterDelete(before: TaggedTexts, after: TaggedTexts, deleted: readonly string[], parsed: ParseResult, opening: ParseResult) {
  const type = parsed.typeInfo?.id
  const owned = ([text, id]: TaggedTexts[number]) => [loose(text, type), id?.startsWith(ROW) ? id.slice(ROW.length) : id] as const
  const pool = before.map(owned).filter(([text]) => text)
  const drawn = after.map(owned).filter(([text]) => text)
  if (drawsNewItem(pool, drawn, opening)) return false
  const count = (texts: readonly (readonly [string, string | null])[], text: string) => texts.filter(([t]) => t === text).length
  for (const [text, id] of pool) {
    if (type !== 'sankey' && id && deleted.includes(id) && count(drawn, text) >= count(pool, text)) return false
  }
  const goes = (id: string | null) => !!id && (deleted.includes(id) || deleted.some(removed => joins(id, removed)))
  if (sameHoweverWrapped(pool.filter(([, id]) => !goes(id)).map(([text]) => text), drawn.map(([text]) => text))) return true
  const left = [...pool]
  for (const [text, id] of drawn) {
    const index = left.findIndex(([prior, owner]) => prior === text && owner === id && !(owner && deleted.includes(owner)))
    const kept = left.findIndex(([prior, owner]) => prior === text && !(owner && deleted.includes(owner)))
    const any = index >= 0 ? index : kept >= 0 ? kept : left.findIndex(([prior]) => prior === text)
    if (any < 0) return false
    left.splice(any, 1)
  }
  const was = mentioner(opening.code)
  const now = mentioner(parsed.code)
  const spare = new Map<string, number>()
  const headings = emptiedSections(opening, parsed, deleted).map(name => loose(name, type))
  return left.every(([text, id]) => {
    if (goes(id)) return true
    if (headings.includes(text)) {
      headings.splice(headings.indexOf(text), 1)
      return true
    }
    if (!WORD.test(text)) return true
    const before = was(text)
    if (!before) return true
    const free = spare.get(text) ?? before - now(text)
    spare.set(text, free - 1)
    return free > 0
  })
}

const WORD = /[\p{L}\p{N}_]/u

interface Section {
  name: string
  members: string[]
}

function sections(result: ParseResult): Section[] {
  const groups: Section[] = []
  if (result.gantt) {
    for (const section of result.gantt.sections) groups.push({ name: section.name, members: [] })
    for (const task of result.gantt.tasks) [...groups].reverse().find(group => group.name === task.section)?.members.push(task.entityId)
    return groups
  }
  const type = result.lineItems?.typeId
  if (type !== 'journey' && type !== 'timeline') return groups
  for (const item of result.lineItems!.items) {
    if (/^section\s/i.test(item.text)) groups.push({ name: item.label ?? '', members: [] })
    else if (!/^(?:title|acc(?:Title|Descr))\b/i.test(item.text)) groups.at(-1)?.members.push(item.entityId)
  }
  return groups
}

function emptiedSections(before: ParseResult, after: ParseResult, deleted: readonly string[]) {
  const now = sections(after)
  return sections(before).filter(group => group.members.some(id => deleted.includes(id)))
    .filter(group => now.filter(next => next.name === group.name).every(next => next.members.length === 0))
    .map(group => group.name)
}

function mentioner(code: string) {
  const at: number[] = []
  let squeezed = ''
  for (let index = 0; index < code.length; index++) {
    if (!code[index].replace(LOOSE, '')) continue
    squeezed += code[index]
    at.push(index)
  }
  const word = (index: number) => WORD.test(code[index] ?? '')
  return (text: string) => {
    let count = 0
    for (let found = squeezed.indexOf(text); found >= 0; found = squeezed.indexOf(text, found + 1)) {
      const start = at[found]
      const end = at[found + text.length - 1]
      if (!(word(start - 1) && word(start)) && !(word(end) && word(end + 1))) count++
    }
    return count
  }
}
