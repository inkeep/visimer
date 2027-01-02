import type { LiOpContext, LineItem } from './index'

const simple = /^[A-Za-z_][\w-]*(?:\["[^"\n]+"\]|\[[^\[\]\n]+\])?(?::\d+)?$/
export const isSimpleBlock = (item: LineItem) => simple.test(item.text) && !/^(?:space|end|columns|block)(?::\d+)?$/i.test(item.text)

function rowIds(text: string): string[] | null {
  const ids: string[] = []
  let at = 0
  while (at < text.length) {
    while (/\s/.test(text[at] ?? '') && at < text.length) at++
    if (at === text.length) break
    const name = /^[A-Za-z_][\w-]*/.exec(text.slice(at))?.[0]
    if (!name || /^(?:block|end|columns)$/i.test(name)) return null
    at += name.length
    if (name !== 'space') ids.push(name)
    while ('[({<'.includes(text[at] ?? '') && at < text.length) {
      const stack: string[] = []
      let quoted = false
      do {
        const char = text[at++]
        if (char === '\\') return null
        if (char === '"') quoted = !quoted
        else if (!quoted && '[({<'.includes(char)) stack.push({ '[': ']', '(': ')', '{': '}', '<': '>' }[char]!)
        else if (!quoted && '])}>'.includes(char) && stack.pop() !== char) return null
      } while (at < text.length && stack.length)
      if (stack.length || quoted) return null
    }
    if (text[at] === ':') {
      const width = /^:\d+/.exec(text.slice(at))?.[0]
      if (!width) return null
      at += width.length
    }
    if (at < text.length && !/\s/.test(text[at])) return null
  }
  return ids
}

export function addInitialBlock(ctx: LiOpContext) {
  if (ctx.lines.slice(ctx.graph.headerLine + 1).some(line => {
    if (line.kind === 'directive') return false
    const text = line.text.trim()
    return !!text && !text.startsWith('%%') && !/^columns\s+(?:\d+|auto)$/.test(text)
  })) return null
  const line = ctx.lines[ctx.graph.lastContentLine]
  const nl = ctx.code.includes('\r\n') ? '\r\n' : '\n'
  const at = line.end - (line.text.endsWith('\r') ? 1 : 0)
  return { edits: [{ start: at, end: at, text: `${nl}  newBlock["New Block"]` }], created: [`item:${line.index + 1}`] }
}

export function addBlock(ctx: LiOpContext, item?: LineItem) {
  if (item && !isSimpleBlock(item)) return null
  let depth = 0
  let anonymous = 0
  let anonymousDepth = 0
  const scopes: boolean[] = []
  let targetAnonymous = false
  let targetDepth = -1
  const labels = new Map<string, number>()
  for (const row of ctx.graph.items) {
    const label = row.label?.replace(/\s+/g, ' ').trim()
    if (label) labels.set(label, (labels.get(label) ?? 0) + 1)
  }
  const uniqueLabel = (row: LineItem) => !row.label || labels.get(row.label.replace(/\s+/g, ' ').trim()) === 1
  const rootItems = item ? null : new Map(ctx.graph.items.filter(row => isSimpleBlock(row) && uniqueLabel(row)).map(row => [row.lineIndex, row]))
  const ids = new Set<string>()
  for (const line of ctx.lines.slice(ctx.graph.headerLine + 1)) {
    if (line.kind === 'directive') continue
    const text = line.text.trim()
    if (item && line.index === item.lineIndex) { targetDepth = depth; targetAnonymous = anonymousDepth > 0 }
    if (rootItems && depth === 0 && rootItems.has(line.index)) { item = rootItems.get(line.index); targetDepth = 0; targetAnonymous = false }
    if (!text || text.startsWith('%%')) continue
    const composite = /^block(?::([A-Za-z_][\w-]*)(?:\["[^"\n]+"\]|\[[^\[\]\n]+\])?(?::\d+)?)?$/.exec(text)
    let declared: string[] = []
    if (composite) {
      const unnamed = !composite[1]
      if (unnamed) { anonymous++; anonymousDepth++ }
      scopes.push(unnamed)
      declared = composite[1] ? [composite[1]] : []
      depth++
    }
    else if (text === 'end') { if (--depth < 0) return null; if (scopes.pop()) anonymousDepth-- }
    else if (/^columns\s+(?:\d+|auto)$/.test(text) || /^(?:style|classDef|class)\s/.test(text) || /^[\w-]+\s*--[^\n]*-->\s*[\w-]+$/.test(text) || /^[\w-]+\s*-->\s*[\w-]+$/.test(text)) continue
    else {
      const row = rowIds(text)
      if (!row) return null
      declared = row
    }
    for (const id of declared) {
      if (ids.has(id)) return null
      ids.add(id)
    }
  }
  if (depth || targetDepth < 0 || !item || (targetAnonymous && anonymous > 1)) return null
  if (!uniqueLabel(item)) return null
  const taken = new Set(ctx.code.match(/[A-Za-z_][\w-]*/g) ?? [])
  let id = 'newBlock'
  for (let n = 2; taken.has(id); n++) id = `newBlock${n}`
  let label = 'New Block'
  for (let n = 2; labels.has(label); n++) label = `New Block ${n}`
  const line = ctx.lines[item.lineIndex]
  const newline = ctx.code.includes('\r\n') ? '\r\n' : '\n'
  const end = line.end - (line.text.endsWith('\r') ? 1 : 0)
  return { edits: [{ start: end, end, text: `${newline}${line.indent}${id}["${label}"]` }], created: [`item:${line.index + 1}`] }
}
