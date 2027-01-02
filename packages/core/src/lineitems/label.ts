import { eventLabel, itemLabel, labelDisplayText } from '../flowchart/label'
import { diffText } from '../text'
import { mainBranch } from './git-main'
import type { TextEdit } from '../types'
import type { LiOpContext, LineItem, LineItemsGraph } from './index'

type Format = 'quoted' | 'point' | 'node' | 'bare' | 'mindmap' | 'event' | 'journey' | 'caption'
  | 'c4' | 'architecture' | 'commit' | 'tag' | 'branch' | 'requirement' | 'csv'

interface Field {
  start: number
  raw: string
  value: string
  label: string
  format: Format
}

function field(match: RegExpExecArray | null, format: Format, group = 1): Field | null {
  const bounds = match?.indices?.[group]
  if (!match || !bounds) return null
  const raw = match[group]
  const unquoted = format === 'event' || format === 'journey' || format === 'caption'
    ? raw : raw.replace(format === 'architecture' ? /^(["'])([\s\S]*)\1$/ : /^(")([\s\S]*)"$/, '$2')
  const value = format === 'branch' ? unquoted.replace(/\\(["\\])/g, '$1') : unquoted
  const label = format === 'csv' ? value.replaceAll('""', '"') : labelDisplayText(value).trim()
  return { start: bounds[0], raw, value, label, format }
}

const trimmed = (excluded: string) => String.raw`[^\s${excluded}](?:[^${excluded}]*[^\s${excluded}])?`
const CSV = `"(?:[^"]|"")*"|${trimmed(',"')}`
const SANKEY_ROW = new RegExp(String.raw`^\s*(${CSV})\s*,\s*(${CSV})\s*,\s*[^\s,][^,]*$`, 'd')
const REQUIREMENT_NAME = new RegExp(String.raw`^(?:\w*requirement|element|interface|designConstraint)\s+("[^"]+"|${trimmed('"{}:')})(?::::[\w-]+)?\s*\{(?:\s*#.*)?$`, 'di')
const REQUIREMENT_ENDS = new RegExp(String.raw`^("[^"]+"|${trimmed('"')})\s+(?:-\s+\w+\s+->|<-\s+\w+\s+-)\s+("[^"]+"|[^\s"][^"]*)$`, 'd')
const POINT = new RegExp(String.raw`^("[^"]*"|${trimmed(':"')})(?::::[\w-]+)?\s*:\s*\[`, 'd')
const JOURNEY_TASK = new RegExp(String.raw`^(${trimmed(':')})\s*:\s*\d+`, 'd')
const ARGUMENT = `"[^"]*"|${trimmed('",()')}`
const C4_INDEXED = new RegExp(String.raw`^\w+\s*\(\s*[^\s,][^,]*,\s*[\w.-]+\s*,\s*[\w.-]+\s*,\s*("[^"]*")`, 'd')
const C4_RELATION = new RegExp(String.raw`^\w+\s*\(\s*[\w.-]+\s*,\s*[\w.-]+\s*,\s*(${ARGUMENT})\s*[,)]`, 'd')
const C4_ELEMENT = new RegExp(String.raw`^(?!Update)\w+\s*\(\s*[\w.-]+\s*,\s*(${ARGUMENT})\s*[,)]`, 'd')

function sankeyFields(text: string) {
  const match = SANKEY_ROW.exec(text)
  const source = field(match, 'csv')
  const target = field(match, 'csv', 2)
  return source && target && [source, target]
}

export function parseSankeyRow(text: string) {
  const fields = sankeyFields(text)
  return fields && { source: fields[0].label, target: fields[1].label }
}

export function sankeyNodeInventory(items: readonly LineItem[]) {
  const sources = new Set<string>()
  const targets = new Map<string, LineItem[]>()
  for (const item of items) {
    const row = parseSankeyRow(item.text)
    if (!row) continue
    sources.add(row.source)
    const incoming = targets.get(row.target) ?? []
    incoming.push(item)
    targets.set(row.target, incoming)
  }
  const shared = new Set([...targets].filter(([name, incoming]) => incoming.length > 1 && !sources.has(name)).map(([name]) => name))
  return { sources, targets, shared }
}

export function sankeyTargetField(text: string) {
  return sankeyFields(text)?.[1] ?? null
}

export function requirementName(text: string) {
  return field(REQUIREMENT_NAME.exec(text), 'requirement')
}

export function requirementEnds(text: string) {
  const match = REQUIREMENT_ENDS.exec(text)
  const source = field(match, 'requirement')
  const target = field(match, 'requirement', 2)
  return source && target && [source, target]
}

export function styledNames(text: string) {
  const head = /^(?:class|style)\s+/.exec(text)?.[0].length
  if (head === undefined) return []
  const names = []
  const next = /("[^"]+"|[^\s",]+)(\s*,\s*)?/dy
  next.lastIndex = head
  for (let match = next.exec(text); match; match = match[2] ? next.exec(text) : null) {
    const name = field(match, 'requirement')
    if (name) names.push(name)
  }
  return names
}

export function gitBranch(text: string) {
  return field(/^(?:branch|checkout|switch|merge)\s+("(?:\\.|[^"\\])+"|[^\s"]+)/d.exec(text), 'branch')
}

export function gitCaptionItems(graph: LineItemsGraph) {
  if (graph.typeId !== 'gitgraph') return graph.items
  const branches = new Set(graph.items.filter(item => /^branch\s/.test(item.text)).map(item => item.label))
  return graph.items.filter(item => {
    if (item.text.startsWith('cherry-pick')) return false
    if (!/^(checkout|switch|merge)\s/.test(item.text) || /\b(id|tag)\s*:\s*"/.test(item.text)) return true
    if (branches.has(item.label)) return false
    branches.add(item.label)
    return true
  })
}

function node(text: string) {
  const match = /^[\p{L}\p{N}_.-]*?(?:<\[|\[\[?|\(\(?|\{\{?|\)\)?)("[^"]*"|[^\[\](){}"]+?)(?:\]\]?|\)\)?|\}\}?|\(\(?)(?:>\(\w+\))?(?::\d+)?(?:\s*@\{.*\})?(?:\s+%%.*)?$/du.exec(text)
  return field(match, 'node')
}

export function labelField(type: string, text: string): Field | null {
  switch (type) {
    case 'quadrant':
      return field(POINT.exec(text), 'point')
    case 'treemap':
      return field(/^("[^"]+")/d.exec(text), 'quoted')
    case 'packet':
      return field(/^(?:\d+(?:-\d+)?|\+\d+)\s*:\s*("[^"]+")/d.exec(text), 'quoted')
    case 'kanban':
      return node(text) ?? field(/^([\w-]+)(?:\s*@\{.*\})?$/d.exec(text), 'bare') ?? field(/^([^\[\](){}@%:]+?)$/d.exec(text), 'mindmap')
    case 'block':
      if (/^(?:block|space|columns)\b/.test(text)) return null
      return node(text) ?? field(/^(\w+)(?::\d+)?$/d.exec(text), 'bare')
    case 'mindmap':
      return node(text) ?? field(/^(?!::)([^\[\](){}]+)$/d.exec(text), 'mindmap')
    case 'timeline':
      return field(/^(?:title|section)\s+(\S.*)$/di.exec(text), 'caption')
        ?? field(/:\s*([^\s:][^:]*)$/d.exec(text), 'event')
        ?? field(/^([^:]+)$/d.exec(text), 'event')
    case 'journey':
      return field(/^(?:title|section)\s+(\S.*)$/di.exec(text), 'caption')
        ?? field(JOURNEY_TASK.exec(text), 'journey')
    case 'architecture':
      return field(/^(?:service|group)\s+[\w-]+(?:\([^)]*\)|\s*"[^"]*")?\[([^\]]+)\](?:\s+in\s+[\w-]+)?$/d.exec(text), 'architecture')
        ?? field(/^[\w-]+(?:\{group\})?\s*:\s*[LRTB]\s*<?-\[([^\]]+)\]->?\s*[LRTB]\s*:/d.exec(text), 'architecture')
    case 'c4':
      if (/^RelIndex\s*\(/i.test(text)) {
        return field(C4_INDEXED.exec(text), 'quoted')
      }
      if (/^(?:Bi)?Rel\w*\s*\(/i.test(text)) {
        return field(C4_RELATION.exec(text), 'quoted')
      }
      return field(C4_ELEMENT.exec(text), 'c4')
    case 'xychart':
      return field(/^title\s+("[^"]+"|[^\s"][^"]*)$/di.exec(text), 'quoted')
    case 'radar':
      return field(/^(?:curve|axis)\s+[\w-]+\s*\[("[^"]+")\]/di.exec(text), 'quoted')
    case 'requirement':
      return requirementName(text)
    case 'sankey':
      return sankeyFields(text)?.[0] ?? null
    case 'gitgraph':
      if (/^(?:commit|merge)\b/.test(text)) {
        const attr = /\b(id|tag)\s*:\s*("[^"]+")/d.exec(text)
        if (attr) return field(attr, attr[1] === 'id' ? 'commit' : 'tag', 2)
      }
      return gitBranch(text)
    default:
      return null
  }
}

const escapes: Record<string, string> = { '"': '#quot;', '<': '#lt;', '>': '#gt;', '&': '#amp;', '#': '#35;' }

function printLabel(target: Field, label: string): string | null {
  const { format, raw } = target
  if (/^`[\s\S]*`$/.test(target.value) && /^`[\s\S]*`$/.test(label)) return raw.startsWith('"') ? '"' + label.replaceAll('"', '#quot;') + '"' : label
  if (format === 'csv') {
    if (/[^\x20-\x7e]|[<>]|[&#]\w+;/.test(label)) return null
    const markdown = /^`[\s\S]*`$/.test(label)
    if (markdown && /[",]/.test(label)) return null
    return (raw.startsWith('"') && !markdown) || /[",]/.test(label) ? '"' + label.replaceAll('"', '""') + '"' : label
  }
  if (format === 'architecture') {
    if (/[\[\]<>`*]|[&#]\w+;|^"|\b_\S.*_\b/.test(label)) return null
    const lines = label.replaceAll('\n', /<br\s*\/?>/i.exec(raw)?.[0] ?? '<br>')
    const quote = /^["']/.exec(raw)?.[0]
    return quote && raw !== target.value && !label.includes(quote) ? quote + lines + quote : lines
  }
  if (format === 'c4') {
    if (/["`#]|&\w+;|direction\s+(?:TB|BT|LR|RL)/i.test(label)) return null
    const lines = label.replace(target.value.includes('&') ? /[<>]/g : /[<>&]/g, char => escapes[char]).replaceAll('\n', /<br\s*\/?>/i.exec(raw)?.[0] ?? '<br/>')
    return '"' + lines + '"'
  }
  if (format === 'event' || format === 'journey' || format === 'caption') {
    return eventLabel(label, target.value)
  }
  const encoded = itemLabel(target.value, target.label, label, format === 'bare' || format === 'node' || format === 'point')
  switch (format) {
    case 'bare':
      return raw + '["' + encoded + '"]'
    case 'mindmap':
      return /[\[\](){}:]|^%/.test(label) ? '["' + encoded + '"]' : encoded
    case 'point':
    case 'node': {
      const keyword = format === 'point' && /\b(?:title|accTitle|accDescr|quadrantChart|classDef)\b/i.test(label)
      if (!keyword && !raw.startsWith('"') && /^[\w ]+$/.test(encoded.replace(/<br\s*\/?>/gi, ''))) return encoded
      return '"' + encoded + '"'
    }
  }
  return '"' + encoded + '"'
}

function references(format: Format, text: string): Field[] {
  switch (format) {
    case 'csv': return sankeyFields(text) ?? []
    case 'requirement': return requirementEnds(text) ?? styledNames(text)
    case 'branch': {
      const branch = gitBranch(text)
      return branch ? [branch] : []
    }
    case 'commit':
      if (!text.startsWith('cherry-pick ')) return []
      return [...text.matchAll(/\b(?:id|parent)\s*:\s*("[^"]+")/dg)].flatMap(m => {
        const ref = field(m, 'commit')
        return ref ? [ref] : []
      })
    default: return []
  }
}

function replace(ctx: LiOpContext, item: LineItem, target: Field, text: string): TextEdit[] {
  const diff = diffText(target.raw, text)
  if (!diff) return []
  const line = ctx.lines[item.lineIndex]
  const base = line.start + line.indent.length + target.start
  return [{ start: base + diff.start, end: base + diff.end, text: diff.text }]
}

export function editItemLabel(ctx: LiOpContext, item: LineItem, label: string): TextEdit[] | null {
  if (!label || label.includes('\r')) return null
  const target = labelField(ctx.graph.typeId, item.text)
  if (!target) return null
  if (target.label === label) return []
  const { format } = target
  const edits: TextEdit[] = []
  let text: string | null
  if (format === 'branch') {
    const main = mainBranch(ctx)
    if (!main || label === (main.name ?? 'main')) return null
    const declared = ctx.graph.items.some(row => /^branch\s/.test(row.text) && row.label === target.label)
    if (declared) text = printLabel(target, label)
    else {
      if (target.label !== (main.name ?? 'main') || /[<>=]|[&#]\w+;|%%\{|\}%%/.test(label)) return null
      text = JSON.stringify(label)
      edits.push(main.write(text))
    }
  } else text = printLabel(target, label)
  if (text === null) return null
  edits.push(...replace(ctx, item, target, text))
  if (!['commit', 'branch', 'requirement', 'csv'].includes(format)) return edits
  for (const row of ctx.graph.items) {
    const other = labelField(ctx.graph.typeId, row.text)
    if (other?.format === format && other.label === label) return null
    if (row === item && format !== 'csv') continue
    const refs = references(format, row.text)
    if (format === 'requirement' && !refs.length && /->|<-/.test(row.text) && row.text.includes(target.raw)) return null
    for (const ref of refs) {
      if (ref.label === label) return null
      if (ref.label !== target.label || (row === item && ref.start === target.start)) continue
      edits.push(...replace(ctx, row, ref, text))
    }
  }
  return edits
}
