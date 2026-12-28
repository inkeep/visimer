function* flowParts(body: string) {
  let start = 0
  let quote = ''
  let depth = 0
  let previous = ''
  for (let i = 0; i < body.length; i++) {
    const c = body[i]
    if (quote) {
      if (quote === '"' && c === '\\') i++
      else if (quote === "'" && c === "'" && body[i + 1] === "'") i++
      else if (c === quote) quote = ''
      continue
    }
    if (/\s/.test(c)) continue
    if ((c === '"' || c === "'") && (!previous || /[:,[{]/.test(previous))) quote = c
    else if (c === '[' || c === '{') depth++
    else if (c === ']' || c === '}') depth--
    else if (c === ',' && depth === 0) {
      yield { part: body.slice(start, i), offset: start }
      start = i + 1
    }
    previous = c
  }
  yield { part: body.slice(start), offset: start }
}

export function yamlScalar(rest: string) {
  if (/^["']/.test(rest)) return /^("(?:\\.|[^"\\])*"|'(?:''|[^'])*')(?:\s+#.*)?\s*$/.exec(rest)?.[1] ?? null
  const text = rest.trimEnd()
  const lastLine = text.slice(0, text.lastIndexOf('\n') + 1).trimEnd().length
  const comment = text.slice(lastLine).search(/(?<!\s)\s+#/)
  return (comment < 0 ? text : text.slice(0, lastLine + comment)) || rest.slice(0, 1) || null
}

export function metadataFields(raw: string, flow = false) {
  const body = raw.slice(2, -1)
  const block = !flow && body.includes('\n')
  const parts = block
    ? Array.from(body.matchAll(/[^\n]+/g), (m) => ({ part: m[0], offset: m.index }))
    : [...flowParts(body)]
  const indent = block ? /^[ \t]*(?=[^ \t\r\n#])/m.exec(body)?.[0].length : undefined
  return parts.map(({ part, offset }) => {
    const nested = block && part.search(/\S/) !== indent
    const head = nested ? null : /^(\s*["']?([\w-]+)["']?\s*:)\s*/.exec(part)
    const from = head && Math.min(head[0].length, part.length - 1)
    const token = head && from !== null && from >= head[1].length ? yamlScalar(part.slice(from)) : null
    const quote = token?.startsWith('"') || token?.startsWith("'") ? token[0] : ''
    const value = (quote ? token?.slice(1, -1) : token) ?? ''
    const start = offset + (token === null ? 0 : from ?? 0) + quote.length
    return { part, offset, key: token === null ? undefined : head?.[2], value, quote, start, end: start + value.length }
  })
}
