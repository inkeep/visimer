import { labelDisplayText, literalLabel } from '../flowchart/label'
import type { LineInfo, Span, TextEdit } from '../types'

export interface GanttTask {
  entityId: string
  name: string
  /** raw metadata after the colon (ids, flags, dates, durations) */
  meta: string
  lineIndex: number
  nameSpan: Span
  metaSpan: Span
  section: string | null
}

export interface GanttGraph {
  headerLine: number
  tasks: GanttTask[]
  sections: Array<{ name: string; lineIndex: number }>
  lastContentLine: number
}

const KEYWORD_RE = /^(dateFormat|axisFormat|tickInterval|excludes|includes|todayMarker|title|weekday|inclusiveEndDates|topAxis|click|accTitle|accDescr)\b/
const SECTION_RE = /^section\s+(\S.*)$/
const TASK_RE = /^(.[^:]*):\s*(\S.*)$/

export function buildGanttGraph(lines: LineInfo[], headerIndex: number): GanttGraph {
  const tasks: GanttTask[] = []
  const sections: GanttGraph['sections'] = []
  let currentSection: string | null = null
  let lastContentLine = headerIndex

  for (const line of lines) {
    if (line.kind !== 'statement' || line.index === headerIndex) {
      if (line.index === headerIndex) lastContentLine = line.index
      continue
    }
    lastContentLine = line.index
    const t = line.text.trim()
    if (KEYWORD_RE.test(t)) continue
    const sec = SECTION_RE.exec(t)
    if (sec) {
      currentSection = labelDisplayText(sec[1])
      sections.push({ name: currentSection, lineIndex: line.index })
      continue
    }
    const task = TASK_RE.exec(t)
    if (task) {
      const nameStart = line.start + line.indent.length
      const colon = line.text.indexOf(':', line.indent.length + task[1].trimEnd().length - 1)
      const metaStart = line.start + colon + 1
      tasks.push({
        entityId: `task:${line.index}`,
        name: labelDisplayText(task[1].trimEnd()),
        meta: task[2].trim(),
        lineIndex: line.index,
        nameSpan: { start: nameStart, end: nameStart + task[1].trimEnd().length },
        metaSpan: { start: metaStart, end: line.end },
        section: currentSection,
      })
    }
  }
  return { headerLine: headerIndex, tasks, sections, lastContentLine }
}

export type GanttOp =
  | { type: 'gantt.setSectionName'; sectionLine: number; name: string }
  | { type: 'gantt.setTaskName'; taskId: string; name: string }
  | { type: 'gantt.setTaskMeta'; taskId: string; meta: string }
  | ({ type: 'gantt.addTask'; name?: string; meta?: string } & ({ section?: string; after?: never } | { after: string; section?: never }))
  | { type: 'gantt.deleteTask'; taskId: string }

export interface GanttOpContext {
  code: string
  lines: LineInfo[]
  graph: GanttGraph
}

function taskName(text: string, original = '') {
  const name = literalLabel(text, original)
  return KEYWORD_RE.test(name) || /^section\b/.test(name) ? '#' + name.charCodeAt(0) + ';' + name.slice(1) : name
}

function taskFields(task: GanttTask) {
  const fields = task.meta.split(',').map(field => field.trim())
  while (/^(active|done|crit|milestone|vert)$/.test(fields[0])) fields.shift()
  return fields.length === 3 ? { id: fields[0], start: fields[1] } : { id: null, start: null }
}

export function compileGanttOp(
  ctx: GanttOpContext,
  op: GanttOp,
): { edits: TextEdit[]; created?: string[] } | null {
  const { graph, lines } = ctx
  const find = (id: string) => graph.tasks.find((t) => t.entityId === id) ?? null

  switch (op.type) {
    case 'gantt.setSectionName': {
      const section = graph.sections.find(s => s.lineIndex === op.sectionLine)
      if (!section || !op.name.trim()) return null
      const line = lines[section.lineIndex]
      const original = line.text.trim().slice('section'.length).trimStart()
      const start = line.start + line.text.lastIndexOf(original)
      return { edits: [{ start, end: start + original.length, text: literalLabel(op.name, original) }] }
    }
    case 'gantt.setTaskName': {
      const t = find(op.taskId)
      if (!t) return null
      if (!op.name.trim()) return null
      const name = taskName(op.name, ctx.code.slice(t.nameSpan.start, t.nameSpan.end))
      return { edits: [{ start: t.nameSpan.start, end: t.nameSpan.end, text: name }] }
    }
    case 'gantt.setTaskMeta': {
      const t = find(op.taskId)
      if (!t) return null
      const meta = op.meta.trim().replace(/:/g, '')
      if (!meta) return null
      return { edits: [{ start: t.metaSpan.start, end: t.metaSpan.end, text: ` ${meta}` }] }
    }
    case 'gantt.addTask': {
      const above = op.after ? find(op.after) : null
      const numbered = () => graph.tasks.some(t => /\btask\d+\b/.test(t.meta)) || lines.some(line => /^\s*click\s+(?:(?!\b(?:href|call)\b).)*\btask\d+\b/i.test(line.text))
      if (op.after && (!above || numbered())) return null
      const inSection = above ? [above] : op.section
        ? graph.tasks.filter((t) => t.section === op.section)
        : graph.tasks
      const anchorIndex = inSection.length
        ? inSection[inSection.length - 1].lineIndex
        : graph.sections.length
          ? graph.sections[graph.sections.length - 1].lineIndex
          : graph.lastContentLine
      const anchor = lines[anchorIndex]
      const indent = inSection.length ? anchor.indent : `${anchor.indent}  `
      const name = taskName(op.name ?? 'New task')
      const length = above?.meta.split(',').at(-1)?.trim() ?? ''
      const meta = (op.meta ?? (/^\d+(?:\.\d+)?(?:ms|[smhdwMy])$/.test(length) && parseFloat(length) ? length : '1d')).replace(/:/g, '')
      return {
        edits: [{ start: anchor.end, end: anchor.end, text: `\n${indent}${name} :${meta}` }],
        created: [`task:${anchorIndex + 1}`],
      }
    }
    case 'gantt.deleteTask': {
      const t = find(op.taskId)
      if (!t) return null
      if (graph.tasks.length === 1) return null
      const { id, start } = taskFields(t)
      const referenced = !id || graph.tasks.filter(task => taskFields(task).id === id).at(-1) === t
      const startAfter = start ? /^after\s+(.+)$/i.exec(start)?.[1].trim().split(/\s+/) ?? null : null
      const edits: TextEdit[] = []
      for (const other of graph.tasks) {
        if (other === t || !referenced) continue
        const meta = ctx.code.slice(other.metaSpan.start, other.metaSpan.end)
        for (const match of meta.matchAll(/(after|until)\s+([^,]+)/gi)) {
          const dependencies = match[2].trim().split(/\s+/)
          if (!id) {
            if (dependencies.some(dep => /^task\d+$/.test(dep))) return null
            continue
          }
          if (!dependencies.includes(id)) continue
          if (match[1].toLowerCase() === 'until' || !start) return null
          const from = match.index
          const kept = dependencies.filter(dep => dep !== id)
          const text = startAfter ? 'after ' + [...new Set([...kept, ...startAfter])].join(' ')
            : kept.length ? null : start
          if (text === null) return null
          edits.push({ start: other.metaSpan.start + from, end: other.metaSpan.start + from + match[0].trimEnd().length, text })
        }
      }
      const line = lines[t.lineIndex]
      if (line.end < ctx.code.length) return { edits: [...edits, { start: line.start, end: line.end + 1, text: '' }] }
      return { edits: [...edits, { start: Math.max(0, line.start - 1), end: line.end, text: '' }] }
    }
  }
}

export function ganttEntitySpans(graph: GanttGraph, lines: LineInfo[], entityId: string): Span[] {
  const t = graph.tasks.find((tk) => tk.entityId === entityId)
  if (!t) return []
  const line = lines[t.lineIndex]
  return [{ start: line.start + line.indent.length, end: line.end }]
}

export function ganttEntityAt(graph: GanttGraph, lines: LineInfo[], offset: number): string | null {
  for (const t of graph.tasks) {
    const line = lines[t.lineIndex]
    if (offset >= line.start && offset <= line.end) return t.entityId
  }
  return null
}
