import { literalLabel } from '../flowchart/label'
import { deleteLines, mentions, survivingDeclarations, withoutSemicolon } from '../text'
import type { LineInfo, Span, TextEdit } from '../types'
import type { SequenceGraph, SeqEvent } from './graph'
import { metadataFields } from '../metadata'
import type { MessageOp, NotePlacement, ParticipantType, SeqStmt } from './parse'

export type FragmentKind = 'loop' | 'alt' | 'opt' | 'par' | 'critical' | 'break' | 'rect'

const FRAGMENT_HEADERS: Record<FragmentKind, string> = {
  loop: 'loop Repeat',
  alt: 'alt Condition',
  opt: 'opt Optional',
  par: 'par Parallel',
  critical: 'critical Required',
  break: 'break Break',
  rect: 'rect rgb(107, 114, 148, 0.25)',
}

export type SequenceOp =
  | { type: 'seq.addParticipant'; ptype?: ParticipantType; name?: string }
  | { type: 'seq.renameParticipant'; id: string; name: string }
  | { type: 'seq.setParticipantType'; id: string; ptype: ParticipantType }
  | { type: 'seq.deleteParticipant'; id: string }
  | {
      type: 'seq.addMessage'
      source: string
      target: string
      text?: string
      op?: MessageOp
      /** insert after this event (entity id); omit = append after last event */
      afterEvent?: string | null
    }
  | { type: 'seq.addNote'; participant: string; placement: NotePlacement; text?: string; afterEvent?: string | null }
  | { type: 'seq.setMessageOp'; eventId: string; op: MessageOp }
  | { type: 'seq.reverseMessage'; eventId: string }
  | { type: 'seq.setEventText'; eventId: string; text: string }
  | { type: 'seq.deleteEvent'; eventId: string }
  | { type: 'seq.moveEvent'; eventId: string; afterEvent: string | null }
  | { type: 'seq.wrapInFragment'; eventId: string; kind: FragmentKind }
  | { type: 'seq.toggleAutonumber' }

export interface SeqOpContext {
  code: string
  lines: LineInfo[]
  graph: SequenceGraph
}

export interface SeqOpResult {
  edits: TextEdit[]
  created?: string[]
}

function findEvent(graph: SequenceGraph, eventId: string): SeqEvent | null {
  return graph.events.find((e) => e.entityId === eventId) ?? null
}

function bodyIndent(ctx: SeqOpContext): string {
  for (const line of ctx.lines) {
    if (line.kind === 'statement' && line.index !== ctx.graph.headerLine && line.text.trim() !== '') {
      return line.indent
    }
  }
  return '  '
}

function insertAfterLine(ctx: SeqOpContext, lineIndex: number, texts: string[]): TextEdit {
  const line = ctx.lines[lineIndex]
  return { start: line.end, end: line.end, text: texts.map((t) => `\n${t}`).join('') }
}

function deleteLine(ctx: SeqOpContext, lineIndex: number): TextEdit {
  const line = ctx.lines[lineIndex]
  if (line.end < ctx.code.length) return { start: line.start, end: line.end + 1, text: '' }
  if (line.start > 0) return { start: line.start - 1, end: line.end, text: '' }
  return { start: line.start, end: line.end, text: '' }
}

/** Line to insert an event after, honoring `afterEvent` (null/undefined = append). */
function eventAnchor(ctx: SeqOpContext, afterEvent: string | null | undefined): { lineIndex: number; indent: string } {
  const { graph } = ctx
  if (afterEvent) {
    const ev = findEvent(graph, afterEvent)
    if (ev) return { lineIndex: ev.lineIndex, indent: ctx.lines[ev.lineIndex].indent }
  }
  if (afterEvent === null && graph.events.length > 0) {
    // insert before the FIRST event
    const first = graph.events[0]
    return { lineIndex: first.lineIndex - 1, indent: ctx.lines[first.lineIndex].indent }
  }
  const last = graph.events[graph.events.length - 1]
  if (last) return { lineIndex: last.lineIndex, indent: ctx.lines[last.lineIndex].indent }
  return { lineIndex: graph.lastContentLine, indent: bodyIndent(ctx) }
}

function attrsForType(ptype: ParticipantType): { keyword: 'participant' | 'actor'; attrs: string | null } {
  if (ptype === 'actor') return { keyword: 'actor', attrs: null }
  if (ptype === 'participant') return { keyword: 'participant', attrs: null }
  return { keyword: 'participant', attrs: `@{ "type" : "${ptype}" }` }
}

const RESERVED = /^(?:participant|actor|end|loop|alt|opt|par|par_over|and|else|option|critical|break|rect|box|title|links?|properties|details|note|over|activate|deactivate|as|create|destroy|autonumber|off|accTitle|accDescr|sequenceDiagram)\b/i

function participantId(name: string) {
  return /^[A-Za-z_]\w*$/.test(name) && !RESERVED.test(name)
}

function spacedParticipantId(name: string) {
  const words = name.split(' ')
  return !/^\d[\d.]*$/.test(words[0]) && !RESERVED.test(words[0]) &&
    words.every(word => /^[\p{L}\p{N}_.']+(?:-(?!x)[\p{L}\p{N}_.']+)*$/iu.test(word) && !/^as$/i.test(word))
}

function placeName(ctx: SeqOpContext, span: Span, name: string): TextEdit {
  const gap = /^\d[\d.]*$/.test(name) ? /^[ \t]*/.exec(ctx.code.slice(span.end))?.[0].length ?? 0 : 0
  return { start: span.start, end: span.end + gap, text: name }
}

function unreadMention(ctx: SeqOpContext, id: string) {
  const unread = [...ctx.graph.statements.values()].flatMap(({ kind, lineIndex }) => {
    const text = ctx.lines[lineIndex].text
    if (kind === 'unknown') return [text]
    const next = text.replace(/[#&]#?\w+;/g, '').indexOf(';')
    return next < 0 ? [] : [text.replace(/[#&]#?\w+;/g, '').slice(next + 1)]
  })
  return mentions(unread, id)
}

function generateParticipantName(graph: SequenceGraph, preferred?: string): string {
  const existing = new Set(graph.participants.map((p) => p.id))
  if (preferred && !existing.has(preferred)) return preferred
  let i = 1
  while (existing.has(`P${i}`)) i++
  return `P${i}`
}

function removeEvents(
  ctx: SeqOpContext,
  doomed: Set<number>,
  options: { removed?: string; move?: { event: SeqEvent; after: number; indent: string } } = {},
): SeqOpResult | null {
  const { move, removed } = options
  const ordered = [...ctx.graph.statements.values()]
  if (move) {
    ordered.splice(ordered.indexOf(move.event.stmt), 1)
    const index = ordered.findIndex(stmt => stmt.lineIndex > move.after)
    ordered.splice(index < 0 ? ordered.length : index, 0, move.event.stmt)
  }

  const edits: TextEdit[] = []
  const active = new Map<string, SeqStmt[]>()
  for (const stmt of ordered) {
    if (stmt.kind !== 'activation' && !(stmt.kind === 'message' && stmt.activation)) continue
    const open = stmt.kind === 'message' ? stmt.activation === '+' : stmt.parts[0] === 'activate'
    const id = stmt.kind === 'message' ? (open ? stmt.target : stmt.source) : stmt.parts[1]
    const stack = active.get(id) ?? []
    if (open) {
      stack.push(stmt)
      active.set(id, stack)
      continue
    }
    const start = stack.pop()
    if (!start) return null
    if (move || doomed.has(start.lineIndex) === doomed.has(stmt.lineIndex)) continue
    const surviving = doomed.has(start.lineIndex) ? stmt : start
    if (surviving.kind === 'message') {
      const at = ctx.code.indexOf(surviving.activation ?? '', surviving.opSpan.end)
      edits.push({ start: at, end: at + 1, text: '' })
    } else doomed.add(surviving.lineIndex)
  }
  if (move && [...active.values()].some(stack => stack.length)) return null

  const survivors = ctx.graph.participants.filter(p => p.id !== removed && !p.decl)
  const declarations = survivingDeclarations(doomed, move ? [] : survivors, 'participant ')
  const blocks: { markers: number[]; box: boolean; populated: boolean }[] = []
  for (const stmt of ordered) {
    if (doomed.has(stmt.lineIndex) && stmt !== move?.event.stmt) continue
    const block = blocks.at(-1)
    if (stmt.kind === 'blockOpen') {
      blocks.push({ markers: [stmt.lineIndex], box: stmt.parts[0] === 'box', populated: false })
    } else if (stmt.kind === 'blockMid') {
      if (!block) return null
      block.markers.push(stmt.lineIndex)
    } else if (stmt.kind === 'end') {
      if (!block) return null
      blocks.pop()
      if (!block.populated && [...doomed].some(i => i > block.markers[0] && i < stmt.lineIndex)) {
        for (const index of block.markers) doomed.add(index)
        doomed.add(stmt.lineIndex)
        const names: string[] = []
        for (let i = block.markers[0] + 1; i < stmt.lineIndex; i++) {
          const at = declarations.get(i)
          if (at) names.push(...at)
          declarations.delete(i)
        }
        if (names.length) declarations.set(block.markers[0], names)
      } else if (blocks.length) blocks[blocks.length - 1].populated = true
    } else if (block && (block.box || stmt.kind !== 'participant')) block.populated = true
  }
  if (blocks.length) return null

  if (move) {
    const line = ctx.lines[move.event.lineIndex]
    edits.push(insertAfterLine(ctx, move.after, [move.indent + line.text.trim()]))
  }
  edits.push(...deleteLines(ctx.lines, doomed, declarations))
  if (!move) return { edits }
  const lineIndex = move.after + 1 - [...doomed].filter(i => i <= move.after).length
  return { edits, created: [`event:${lineIndex}`] }
}

function detailSites(ctx: SeqOpContext, id: string) {
  const sites: Array<{ lineIndex: number; start: number; end: number }> = []
  for (const [lineIndex, stmt] of ctx.graph.statements) {
    if (stmt.kind !== 'other') continue
    const line = ctx.lines[lineIndex]
    const match = /^(\s*destroy\s+)(\S.*)/.exec(line.text) ?? /^(\s*(?:links?|properties|details)\s+)([^\s:][^:]*):/.exec(line.text)
    if (match && withoutSemicolon(match[2]) === id) sites.push({ lineIndex, start: line.start + match[1].length, end: line.start + match[1].length + id.length })
  }
  return sites
}

export function compileSequenceOp(ctx: SeqOpContext, op: SequenceOp): SeqOpResult | null {
  const { graph, lines } = ctx

  switch (op.type) {
    case 'seq.addParticipant': {
      const explicit = /^(\w+)\s+as\s+(.+)$/.exec(op.name ?? '')
      const preferred = explicit?.[1] ?? op.name
      if (op.name !== undefined && !op.name.trim()) return null
      const name = generateParticipantName(graph, preferred && participantId(preferred) ? preferred : undefined)
      const label = explicit?.[2] ?? op.name
      const alias = label && label !== name ? ' as ' + literalLabel(label) : ''
      const { keyword, attrs } = attrsForType(op.ptype ?? 'participant')
      const text = `${bodyIndent(ctx)}${keyword} ${name}${attrs ?? ''}${alias}`
      return {
        edits: [insertAfterLine(ctx, graph.lastDeclLine, [text])],
        created: [`participant:${name}`],
      }
    }

    case 'seq.renameParticipant': {
      const p = graph.participantById.get(op.id)
      if (!p) return null
      if (!op.name.trim()) return null
      const name = literalLabel(op.name, p.decl?.alias ?? '')
      if (p.decl?.aliasSpan) {
        const { aliasSpan, attrsSpan } = p.decl
        const text = attrsSpan && aliasSpan.end <= attrsSpan.end ? JSON.stringify(name.replaceAll('#quot;', '"')) : name
        return { edits: [{ ...aliasSpan, text }] }
      }
      const spaced = /\s/.test(p.id)
      if (spaced && (!spacedParticipantId(name) || unreadMention(ctx, p.id))) return null
      if (!spaced && (!participantId(name) || unreadMention(ctx, p.id))) {
        if (p.decl) {
          const at = p.decl.attrsSpan?.end ?? p.decl.idSpan.end
          return { edits: [{ start: at, end: at, text: ' as ' + name }] }
        }
        return { edits: [insertAfterLine(ctx, graph.lastDeclLine, [bodyIndent(ctx) + 'participant ' + p.id + ' as ' + name])] }
      }
      if (graph.participantById.has(name)) return null
      // rewrite the id at every reference site
      const edits: TextEdit[] = []
      if (p.decl) edits.push({ start: p.decl.idSpan.start, end: p.decl.idSpan.end, text: name })
      for (const ev of graph.events) {
        if (ev.kind === 'message') {
          if (ev.stmt.source === op.id) edits.push({ ...ev.stmt.sourceSpan, text: name } as TextEdit)
          if (ev.stmt.target === op.id) edits.push({ ...ev.stmt.targetSpan, text: name } as TextEdit)
        } else if (ev.stmt.targets.includes(op.id)) {
          const newList = ev.stmt.targets.map((t) => (t === op.id ? name : t)).join(',')
          edits.push({ start: ev.stmt.targetsSpan.start, end: ev.stmt.targetsSpan.end, text: newList })
        }
      }
      for (const [lineIndex, stmt] of graph.statements) {
        if (stmt.kind === 'activation' && stmt.parts[1] === op.id) {
          const line = lines[lineIndex]
          const idStart = line.start + line.text.lastIndexOf(stmt.parts[1])
          edits.push({ start: idStart, end: idStart + stmt.parts[1].length, text: name })
        }
      }
      for (const site of detailSites(ctx, op.id)) edits.push({ ...site, text: name })
      return { edits: edits.map((e) => ({ start: e.start, end: e.end, text: e.text })) }
    }

    case 'seq.setParticipantType': {
      const p = graph.participantById.get(op.id)
      if (!p) return null
      const { keyword, attrs } = attrsForType(op.ptype)
      if (attrs && /\s/.test(p.id)) return null
      if (p.decl) {
        const { keywordSpan, attrsSpan, attrsRaw, idSpan } = p.decl
        const edits: TextEdit[] = []
        if (keyword !== p.decl.keyword) edits.push({ ...keywordSpan, text: keyword })
        if (attrsSpan && attrsRaw) {
          const fields = metadataFields(attrsRaw)
          const type = fields.find((f) => f.key === 'type')
          if (type && attrs) {
            const base = attrsSpan.start + 2
            edits.push({ start: base + type.start, end: base + type.end, text: op.ptype })
          } else if (attrs) {
            const body = attrsRaw.slice(2, -1).trimEnd()
            const at = attrsSpan.start + 2 + body.length
            const separator = body && !body.endsWith(',') ? ', ' : ' '
            edits.push({ start: at, end: at, text: `${separator}"type": "${op.ptype}"` })
          } else if (type) {
            const rest = fields.filter((f) => f !== type).map((f) => f.part).join(',').trim()
            if (rest) edits.push({ ...attrsSpan, text: `@{ ${rest} }` })
            else edits.push({ start: idSpan.end, end: attrsSpan.end, text: '' })
          }
        } else if (attrs) {
          edits.push({ start: idSpan.end, end: idSpan.end, text: attrs })
        }
        return { edits }
      }
      // implicit participant: create a declaration after the last decl / header
      const text = `${bodyIndent(ctx)}${keyword} ${op.id}${attrs ? attrs : ''}`
      return { edits: [insertAfterLine(ctx, graph.lastDeclLine, [text])] }
    }

    case 'seq.deleteParticipant': {
      const p = graph.participantById.get(op.id)
      if (!p || unreadMention(ctx, p.id)) return null
      const doomed = new Set<number>()
      if (p.decl) doomed.add(p.decl.lineIndex)
      const edits: TextEdit[] = []
      for (const ev of graph.events) {
        if (ev.kind === 'message') {
          if (ev.stmt.source === op.id || ev.stmt.target === op.id) doomed.add(ev.lineIndex)
        } else if (ev.stmt.targets.includes(op.id)) {
          if (ev.stmt.targets.length === 1) {
            doomed.add(ev.lineIndex)
          } else {
            const newList = ev.stmt.targets.filter((t) => t !== op.id).join(',')
            edits.push({ start: ev.stmt.targetsSpan.start, end: ev.stmt.targetsSpan.end, text: newList })
          }
        }
      }
      for (const [lineIndex, stmt] of graph.statements) {
        if (stmt.kind === 'activation' && stmt.parts[1] === op.id) doomed.add(lineIndex)
      }
      for (const site of detailSites(ctx, op.id)) doomed.add(site.lineIndex)
      const result = removeEvents(ctx, doomed, { removed: op.id })
      return result && { edits: [...edits, ...result.edits] }
    }

    case 'seq.addMessage': {
      const anchor = eventAnchor(ctx, op.afterEvent)
      const text = `${anchor.indent}${op.source}${op.op ?? '->>'}${op.target}: ${literalLabel(op.text ?? 'message')}`
      const newLineIndex = anchor.lineIndex + 1
      return {
        edits: [insertAfterLine(ctx, anchor.lineIndex, [text])],
        created: [`event:${newLineIndex}`],
      }
    }

    case 'seq.addNote': {
      const anchor = eventAnchor(ctx, op.afterEvent)
      const text = `${anchor.indent}Note ${op.placement} ${op.participant}: ${literalLabel(op.text ?? 'note')}`
      return {
        edits: [insertAfterLine(ctx, anchor.lineIndex, [text])],
        created: [`event:${anchor.lineIndex + 1}`],
      }
    }

    case 'seq.setMessageOp': {
      const ev = findEvent(graph, op.eventId)
      if (!ev || ev.kind !== 'message') return null
      return { edits: [{ start: ev.stmt.opSpan.start, end: ev.stmt.opSpan.end, text: op.op }] }
    }

    case 'seq.reverseMessage': {
      const ev = findEvent(graph, op.eventId)
      if (!ev || ev.kind !== 'message' || ev.stmt.activation) return null
      return {
        edits: [
          placeName(ctx, ev.stmt.sourceSpan, ev.stmt.target),
          placeName(ctx, ev.stmt.targetSpan, ev.stmt.source),
        ],
      }
    }

    case 'seq.setEventText': {
      const ev = findEvent(graph, op.eventId)
      if (!ev) return null
      const span = ev.stmt.textSpan
      const text = ' ' + literalLabel(op.text, ctx.code.slice(span.start, span.end).trim(), 'formulas and icons')
      return { edits: [{ start: span.start, end: span.end, text }] }
    }

    case 'seq.deleteEvent': {
      const ev = findEvent(graph, op.eventId)
      return ev && removeEvents(ctx, new Set([ev.lineIndex]))
    }

    case 'seq.moveEvent': {
      const ev = findEvent(graph, op.eventId)
      if (!ev || op.afterEvent === op.eventId) return null
      const anchor = eventAnchor(ctx, op.afterEvent)
      // dropping right above/below its current position is a no-op
      if (anchor.lineIndex === ev.lineIndex || anchor.lineIndex === ev.lineIndex - 1) return { edits: [] }
      return removeEvents(ctx, new Set([ev.lineIndex]), { move: { event: ev, after: anchor.lineIndex, indent: anchor.indent } })
    }

    case 'seq.wrapInFragment': {
      const ev = findEvent(graph, op.eventId)
      if (!ev) return null
      const line = lines[ev.lineIndex]
      const indent = line.indent
      const body = line.text.trim()
      const text = `${indent}${FRAGMENT_HEADERS[op.kind]}\n${indent}  ${body}\n${indent}end`
      return {
        edits: [{ start: line.start, end: line.end, text }],
        created: [`event:${ev.lineIndex + 1}`],
      }
    }

    case 'seq.toggleAutonumber': {
      if (graph.autonumber.enabled && graph.autonumber.lineIndex !== null) {
        return { edits: [deleteLine(ctx, graph.autonumber.lineIndex)] }
      }
      return { edits: [insertAfterLine(ctx, graph.headerLine, [`${bodyIndent(ctx)}autonumber`])] }
    }
  }
}
