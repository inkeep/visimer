import type { LineItem, LiOpContext } from './index'

const number = /^(?:0|[1-9]\d*|\d+\.\d+)$/
const id = '[A-Za-z_][A-Za-z0-9_-]*'
const axis = new RegExp(`^(${id})(?:[ \\t]*\\["([^"\\r\\n]*)"\\])?$`)
const curve = new RegExp(`^(${id})(?:[ \\t]*\\["([^"\\r\\n]*)"\\])?\\s*\\{([^{}]*)\\}$`, 's')
const safeCaption = (text: string) => !/[&#<>`]/.test(text)
export interface RadarTarget { entityId: string; caption: string; secondary: boolean }

function parts(source: string) {
  const out: string[] = []
  let start = 0
  let depth = 0
  let quoted = false
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]
    if (ch === '\\') return null
    if (ch === '"') quoted = !quoted
    else if (!quoted && (ch === '[' || ch === '{')) depth++
    else if (!quoted && (ch === ']' || ch === '}')) { if (--depth < 0) return null }
    else if (!quoted && depth === 0 && ch === ',') { out.push(source.slice(start, i).trim()); start = i + 1 }
  }
  if (quoted || depth !== 0) return null
  out.push(source.slice(start).trim())
  return out
}

function frontTitle(lines: LiOpContext['lines'], header: number): string | null {
  let title = ''
  let afterTitle = false
  for (const line of lines.slice(0, header)) {
    if (line.kind !== 'frontmatter') continue
    const text = line.text.trimEnd()
    if (!text.trim() || /^\s*(?:---|#)/.test(text)) continue
    if (/[&*!\\]/.test(text) || /^\s*<<\s*:/.test(text)) return null
    if (/^[ \t]/.test(text)) {
      if (afterTitle || /^[ \t]+(?:title|"title"|'title')[ \t]*:/.test(text)) return null
      continue
    }
    if (/^[?:]/.test(text)) return null
    const field = /^(title|"title"|'title')[ \t]*:[ \t]*(.*)$/.exec(text)
    if (!field) {
      afterTitle = false
      if (!/^[A-Za-z_][\w-]*[ \t]*:/.test(text) || /^title\b/.test(text)) return null
      continue
    }
    afterTitle = true
    const raw = field[2].trim()
    if (!raw) { title = ''; continue }
    const quoted = /^(?:"([^"\r\n]*)"|'([^'\r\n]*)')$/.exec(raw)
    if (!quoted && (/^[\[{>|]/.test(raw) || /[#:"']/.test(raw))) return null
    title = (quoted ? quoted[1] ?? quoted[2] : raw).replace(/\s+/g, ' ').trim()
    if (!safeCaption(title)) return null
  }
  return title
}

function inspectRadar({ code, graph, lines }: LiOpContext, anchor?: LineItem) {
  if ((anchor && (!graph.items.includes(anchor) || !/^(?:axis|curve)\s/.test(anchor.text))) || code.includes('%%{')) return null
  for (let i = 0; i < code.length; i++) if (code[i] === '\r' && code[i + 1] !== '\n') return null
  if (!/^radar(?:-beta)?(?:[ \t]*:)?$/.test(lines[graph.headerLine].text.trim())) return null
  const axes = new Set<string>()
  const names = new Set<string>()
  const labels = new Set<string>()
  const entriesByCurve: string[][] = []
  const targets: RadarTarget[] = []
  const rows = new Map(graph.items.map(item => [item.lineIndex, item]))
  const values: number[] = []
  let min = 0
  let minText = '0'
  let max: number | undefined
  const front = frontTitle(lines, graph.headerLine)
  if (front === null) return null
  const titles = new Set(front ? [front] : [])
  let last = graph.headerLine
  for (let i = graph.headerLine + 1; i < lines.length; i++) {
    const line = lines[i]
    const text = line.text.trim()
    if (!text || text.startsWith('%%')) continue
    const chunks = [text]
    if (/^curve\s/.test(text)) {
      let depth = 0
      let quoted = false
      for (;;) {
        for (const ch of chunks.at(-1)!) {
          if (ch === '\\') return null
          if (ch === '"') quoted = !quoted
          else if (!quoted && (ch === '[' || ch === '{')) depth++
          else if (!quoted && (ch === ']' || ch === '}')) { if (--depth < 0) return null }
        }
        if (!quoted && depth === 0) break
        if (i + 1 >= lines.length) return null
        chunks.push(lines[++i].text.trim())
      }
    }
    const statement = chunks.join('\n')
    last = i
    if (/^axis\s/.test(statement)) {
      const group = parts(statement.replace(/^axis\s+/, ''))
      if (!group) return null
      const row = rows.get(line.index)
      if (!row) return null
      for (const [index, part] of group.entries()) {
        const found = axis.exec(part)
        if (!found || axes.has(found[1])) return null
        axes.add(found[1])
        const label = (found[2] ?? found[1]).replace(/\s+/g, ' ').trim()
        if (!label || !safeCaption(label) || labels.has(label)) return null
        labels.add(label)
        targets.push({ entityId: row.entityId, caption: label, secondary: index > 0 || found[2] === undefined })
      }
    } else if (/^curve\s/.test(statement)) {
      const group = parts(statement.replace(/^curve\s+/, ''))
      if (!group) return null
      const row = rows.get(line.index)
      if (!row) return null
      for (const [index, part] of group.entries()) {
        const found = curve.exec(part)
        if (!found || names.has(found[1])) return null
        names.add(found[1])
        const label = (found[2] ?? found[1]).replace(/\s+/g, ' ').trim()
        if (!label || !safeCaption(label) || labels.has(label)) return null
        labels.add(label)
        targets.push({ entityId: row.entityId, caption: label, secondary: index > 0 || found[2] === undefined })
        const entries = found[3].split(',').map(entry => entry.trim())
        entriesByCurve.push(entries)
      }
    } else if (/^(?:min|max|ticks|showLegend|graticule)\s/.test(statement)) {
      const options = parts(statement)
      if (!options) return null
      for (const option of options) {
        const found = /^(min|max|ticks|showLegend|graticule)[ \t]+(\S+)$/.exec(option)
        if (!found) return null
        if (found[1] === 'showLegend') { if (found[2] !== 'true') return null }
        else if (found[1] === 'graticule') { if (!['circle', 'polygon'].includes(found[2])) return null }
        else {
          if (!number.test(found[2]) || !Number.isFinite(Number(found[2]))) return null
          if (found[1] === 'min') { min = Number(found[2]); minText = found[2] }
          else if (found[1] === 'max') max = Number(found[2])
          else if (!Number.isInteger(Number(found[2])) || Number(found[2]) < 1 || Number(found[2]) > 32) return null
        }
      }
    } else if (/^title[ \t]/.test(statement)) {
      if (statement.includes('%%') || statement.includes('\\') || !safeCaption(statement)) return null
      const title = statement.slice(5).trim().replace(/^(?:"([^"]*)"|'([^']*)')$/, '$1$2').replace(/\s+/g, ' ').trim()
      if (title) titles.add(title)
    } else if (!/^acc(?:Title|Descr):[^\r\n]*$/.test(statement)) return null
  }
  if (!axes.size || axes.size > 256) return null
  for (const title of titles) {
    if (labels.has(title)) return null
    labels.add(title)
  }
  for (const entries of entriesByCurve) {
    if (entries.length !== axes.size) return null
    const used = new Set<string>()
    for (const entry of entries) {
      const colon = entry.indexOf(':')
      const separator = colon >= 0 ? colon : entry.search(/\s/)
      const name = separator < 0 ? undefined : entry.slice(0, separator).trim()
      const token = separator < 0 ? entry : entry.slice(separator + 1).trim()
      if (!number.test(token) || !Number.isFinite(Number(token))) return null
      if (name !== undefined) {
        if (!axes.has(name) || used.has(name)) return null
        used.add(name)
      }
      values.push(Number(token))
    }
    if (used.size !== 0 && used.size !== axes.size) return null
  }
  if (min === 0 && /[1-9]/.test(minText)) return null
  if (max === undefined && !values.length && !Number.isSafeInteger(min)) return null
  const upper = max ?? (values.length ? values.reduce((largest, value) => Math.max(largest, value), -Infinity) : min + 1)
  if (!Number.isFinite(upper) || min >= upper) return null
  const initial = max === undefined && !values.length ? String(upper) : min === 0 ? '0' : minText
  let suffix = 1
  while (names.has(`new${suffix}`) || axes.has(`new${suffix}`) || labels.has(suffix === 1 ? 'New series' : `New series ${suffix}`)) suffix++
  const name = suffix === 1 ? 'New series' : `New series ${suffix}`
  const line = lines[last]
  const previous = code.lastIndexOf('\n', line.end - 1)
  const newline = code[line.end - 1] === '\r' || (line.end === code.length && previous > 0 && code[previous - 1] === '\r') ? '\r\n' : '\n'
  const at = code[line.end - 1] === '\r' ? line.end - 1 : line.end
  const text = `curve new${suffix}["${name}"]{${Array(axes.size).fill(initial).join(', ')}}`
  return { edits: [{ start: at, end: at, text: `${newline}${line.indent}${text}` }], created: [`item:${line.index + 1}`], targets }
}

export function addRadarSeries(ctx: LiOpContext, anchor?: LineItem) {
  const result = inspectRadar(ctx, anchor)
  return result && { edits: result.edits, created: result.created }
}

export function radarTargets(ctx: LiOpContext): readonly RadarTarget[] {
  return inspectRadar(ctx)?.targets ?? []
}
