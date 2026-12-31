import { editLabelSource, labelDisplayText, literalLabel } from './label'
import { diffText, mentions, withoutSemicolon } from '../text'
import type { LineInfo, TextEdit } from '../types'
import { animationFields, legacyAnimation } from './animation'
import { printAttributeLabel } from './attribute-label'
import { initCurve, type FlowGraph, type FlowEdge, type FlowNode, type GroupSpan } from './graph'
import { SHAPE_DELIMS, SHAPE_NAMES, type ChainStmt, type EdgeArrow, type EdgeLine, type EdgeSeg, type NodeRef, type ShapeId } from './parse'
import { linkNumbers, namesIn, unreadStatements } from './unread'
import { safeSwimlaneTarget } from './swimlane'
import { safeAgentflowFlowOp } from './agentflow-safety'

export type EdgeAnimation = 'none' | 'slow' | 'fast'
export type FlowCurve = 'basis' | 'natural' | 'linear' | 'step' | 'rounded'

export type FlowchartOp =
  | ({ type: 'addNode'; shape?: ShapeId; label?: string; id?: string }
    & ({ from?: never; line?: never; arrowEnd?: never } | { from: string; line?: EdgeLine; arrowEnd?: EdgeArrow }))
  | { type: 'connect'; source: string; target: string; line?: EdgeLine; arrowEnd?: EdgeArrow; label?: string }
  | { type: 'renameNode'; id: string; label: string }
  | { type: 'setNodeShape'; id: string; shape: ShapeId }
  | { type: 'setEdgeLabel'; edgeId: string; label: string }
  | { type: 'setEdgeStyle'; edgeId: string; line?: EdgeLine; arrowEnd?: EdgeArrow; arrowStart?: EdgeArrow }
  | { type: 'setDirection'; direction: string }
  | { type: 'deleteNode'; id: string }
  | { type: 'deleteEdge'; edgeId: string }
  | { type: 'renameSubgraph'; id: string; title: string }
  | { type: 'setNodeColor'; id: string; prop: 'fill' | 'stroke' | 'color'; value: string | null }
  | { type: 'setEdgeColor'; edgeId: string; value: string | null }
  | { type: 'setEdgeAnimation'; edgeId: string; value: EdgeAnimation }
  | { type: 'setFlowCurve'; value: FlowCurve }
  | { type: 'reverseEdge'; edgeId: string }
  | { type: 'duplicateNode'; id: string }

export interface CompiledOp {
  edits: TextEdit[]
  /** entity ids created by this op (e.g. the new node) */
  created?: string[]
}

export interface FlowOpContext {
  code: string
  lines: LineInfo[]
  graph: FlowGraph
}

// ---------- helpers ----------

const NEEDS_QUOTE = /[[\]{}()|<>\\/&%#;@]|~~~|^[\s-]|[\s-]$/

function printLabel(label: string, forceQuote: boolean): string {
  const clean = label.replaceAll('"', '#quot;')
  if (forceQuote || NEEDS_QUOTE.test(clean)) return `"${clean}"`
  return clean
}

function copiedLabel({ label, attrLabel, labelRef }: FlowNode) {
  return printLabel(label, /^`[\s\S]*`$/.test(label) && !!(attrLabel || labelRef?.quoted))
}

function holdsComment(ctx: FlowOpContext, span: { start: number; end: number }) {
  return ctx.lines.some((line) => line.kind === 'comment' && line.start > span.start && line.end < span.end)
}

function replaceLabel(ctx: FlowOpContext, span: { start: number; end: number }, text: string): CompiledOp | null {
  if (holdsComment(ctx, span)) return null
  const diff = diffText(slice(ctx, span), text)
  if (!diff) return { edits: [] }
  return { edits: [{ start: span.start + diff.start, end: span.start + diff.end, text: diff.text }] }
}

function printEdgeLabel(label: string, forceQuote: boolean): string {
  return printLabel(label.replaceAll('|', '#124;'), forceQuote)
}

function subgraphTitle(text: string, original: string) {
  const parts = text.split(/(\$\$[^"\n\r<>[\];]+?\$\$|fa[bdklrs]?:fa-[\w-]+)/)
  if (parts.length > 1 && parts.every((part, i) => i % 2 || !/[(){}\[\]:;%*~`$]/.test(part))) {
    return editLabelSource(original, labelDisplayText(original), text)
  }
  return literalLabel(text, original).replace(/[()]/g, c => '#' + c.charCodeAt(0) + ';')
}

// Mermaid uses `<` for the arrow head on the source side; `x`/`o` are the
// same characters as their end-side counterparts. `open` means no head.
function startHead(arrowStart: EdgeArrow) {
  return arrowStart === 'arrow' ? '<' : arrowStart === 'cross' ? 'x' : arrowStart === 'circle' ? 'o' : ''
}

function edgeOpString(line: EdgeLine, arrowEnd: EdgeArrow, arrowStart: EdgeArrow = 'open'): string {
  const end = arrowEnd === 'arrow' ? '>' : arrowEnd === 'cross' ? 'x' : arrowEnd === 'circle' ? 'o' : ''
  const start = startHead(arrowStart)
  switch (line) {
    case 'thick':
      // `x==` doesn't tokenize as an edge — the "solid arrow at end" path
      // requires a `>`/`x`/`o` on the end when the start carries a head, so
      // callers should only set `arrowStart` alongside a non-`open` `arrowEnd`
      if (start && !end) return `${start}==>`
      return end ? `${start}==${end}` : '==='
    case 'dotted':
      if (start && !end) return `${start}-.->`
      return end ? `${start}-.-${end}` : '-.-'
    case 'invisible':
      return '~~~'
    default:
      if (start && !end) return `${start}-->`
      return end ? `${start}--${end}` : '---'
  }
}

function separate(ctx: FlowOpContext, link: string, at: number, next = ctx.code[at]) {
  return /[-=.]$/.test(link) && /^[xo]/.test(next ?? '') ? link + ' ' : link
}

function linkGap(seg: EdgeSeg, source: string, link: string, sourceEnd: number) {
  if (seg.prefixSpan || seg.span.start !== sourceEnd) return ''
  return /^[xo]/.test(link) || /(?:^|[^\w.+-])\d*[xo]$/.test(source) ? ' ' : ''
}

function joinsLink(before: string, label: string, after: string) {
  return before !== '|' && (/[-=.]/.test(label) || /^\S[xo>]/.test(before + label) || /[xo<]\S$/.test(label + after))
}

function withoutLabel(code: string, seg: EdgeSeg) {
  const { span, labelSpan } = seg
  const raw = code.slice(span.start, span.end)
  const head = startHead(seg.arrowStart)
  const tail = labelSpan ? code.slice(labelSpan.end, span.end).replace(/^["`\s]*[<xo]?/, '') : ''
  const kept = tail.startsWith('|') ? raw.slice(0, raw.indexOf('|')).trim() : tail.startsWith('.') ? head + '-' + tail : head + tail
  return /^[<xo]?(?:-{2,}[->xo]|={2,}[=>xo]|-\.+-[>xo]?)$/.test(kept) ? kept : edgeOpString(seg.line, seg.arrowEnd, seg.arrowStart)
}

function bodyIndent(ctx: FlowOpContext): string {
  for (const line of ctx.lines) {
    if (line.kind === 'statement' && line.index !== ctx.graph.headerLine && line.text.trim() !== '') {
      return line.indent
    }
  }
  return '  '
}

function statementEnd(ctx: FlowOpContext, lineIndex: number): number {
  const through = lineIndex === ctx.graph.headerLine ? ctx.graph.headerEndLine : ctx.graph.statements.get(lineIndex)?.endLine
  return ctx.lines[through ?? lineIndex].end
}

function insertLinesAfter(ctx: FlowOpContext, lineIndex: number, texts: string[]): TextEdit {
  const end = statementEnd(ctx, lineIndex)
  return { start: end, end, text: texts.map((t) => `\n${t}`).join('') }
}

function deleteLineEdit(ctx: FlowOpContext, lineIndex: number): TextEdit {
  const line = ctx.lines[lineIndex]
  return { start: Math.max(0, line.start - 1), end: statementEnd(ctx, lineIndex), text: '' }
}

function replaceLineEdit(ctx: FlowOpContext, lineIndex: number, texts: string[]): TextEdit {
  const line = ctx.lines[lineIndex]
  const end = statementEnd(ctx, lineIndex)
  const comments = ctx.lines.slice(lineIndex + 1, (ctx.graph.statements.get(lineIndex)?.endLine ?? lineIndex) + 1)
    .filter(({ kind, text }) => (kind === 'comment' || kind === 'directive') && !texts.some((kept) => kept.includes(text)))
  if (texts.length + comments.length === 0) return deleteLineEdit(ctx, lineIndex)
  return { start: line.start, end, text: [...comments.map(({ text }) => text), ...texts].join('\n') }
}

function slice(ctx: FlowOpContext, span: { start: number; end: number }): string {
  return ctx.code.slice(span.start, span.end)
}

function usedIds(graph: FlowGraph) {
  const ids = new Set([...graph.nodeById.keys(), ...graph.unparsedMetadata])
  for (const sub of graph.subgraphs) ids.add(sub.id)
  for (const edge of graph.edges) if (edge.id) ids.add(edge.id)
  return ids
}

function takenNames(ctx: FlowOpContext) {
  const names = usedIds(ctx.graph)
  for (const statement of ctx.graph.statements.values()) {
    if ('ids' in statement && statement.kind !== 'direction') for (const id of statement.ids) names.add(id)
  }
  for (const name of unreadNames(ctx)) names.add(name)
  return names
}

function unreadNames(ctx: FlowOpContext) {
  return new Set(unreadStatements(ctx.lines, ctx.graph).flatMap(namesIn))
}

function generateNodeId(ctx: FlowOpContext, preferred?: string): string {
  const { graph } = ctx
  const existing = takenNames(ctx)
  if (preferred && !existing.has(preferred)) return preferred
  const standalone = graph.nodes.filter(node => node.embedded || node.refs.some(ref => graph.statements.get(ref.lineIndex)?.kind === 'chain'))
  const allLetters = standalone.length > 0 && standalone.every(node => /^[A-Z]$/.test(node.id))
  if (allLetters) {
    for (let i = 0; i < 26; i++) {
      const c = String.fromCharCode(65 + i)
      if (!existing.has(c)) return c
    }
  }
  let i = 1
  while (existing.has(`n${i}`)) i++
  return `n${i}`
}

function lastRefLine(graph: FlowGraph, ids: string[]): number {
  let last = graph.lastContentLine
  let found = -1
  for (const id of ids) {
    const n = graph.nodeById.get(id)
    if (!n) continue
    for (const r of n.refs) found = Math.max(found, r.lineIndex)
  }
  return found === -1 ? last : found
}

const isWithin = (group: GroupSpan, lineIndex: number) => lineIndex > group.openLine && lineIndex < group.endLine
const holds = (group: GroupSpan, node: FlowNode) => node.refs.some(site => isWithin(group, site.lineIndex))
const innermostFirst = (graph: FlowGraph) => [...graph.groupSpans].sort((a, b) => a.endLine - b.endLine)

function lineOutsideGroups(graph: FlowGraph, lineIndex: number, nodes: FlowNode[]) {
  let line = lineIndex
  for (const group of innermostFirst(graph)) {
    if (isWithin(group, line) && !nodes.every(node => holds(group, node))) line = group.endLine
  }
  return line
}

function linkedRefs(graph: FlowGraph, dropped: (edge: FlowEdge) => boolean) {
  const refs = new Set<NodeRef>()
  for (const edge of graph.edges) if (!dropped(edge)) refs.add(edge.sourceRef).add(edge.targetRef)
  return refs
}

function losesItsPlace(graph: FlowGraph, node: FlowNode, ref: NodeRef, lineIndex: number, rebuilt: Set<number>, linked: Set<NodeRef>) {
  const group = innermostFirst(graph).find(sub => holds(sub, node))
  const sites = group && isWithin(group, lineIndex) ? node.refs.filter(site => isWithin(group, site.lineIndex)) : node.refs
  const stays = ({ lineIndex, ref }: FlowNode['refs'][number]) => !rebuilt.has(lineIndex) || !!ref.attrsRaw || ref.classNames.length > 0 ||
    ref === node.labelRef || ref === node.primary?.ref || linked.has(ref)
  return sites[0].ref === ref && !sites.some(stays)
}

function namedLinkGap(source: NodeRef, gap: string): string {
  return source.attrsRaw && !source.classNames.length ? '' : gap || ' '
}

/**
 * Rebuild a chain statement without a node and/or without one specific edge.
 * Returns replacement line texts ([] = drop the line). Preserves the exact
 * source text of surviving refs and edge segments.
 */
function rebuildChain(
  ctx: FlowOpContext,
  lineIndex: number,
  chain: ChainStmt,
  opts: { dropNodeId?: string; rebuilt?: Set<number>; linked?: Set<NodeRef>; dropEdge?: FlowEdge; name?: { edge: FlowEdge; id: string } },
): string[] {
  const line = ctx.lines[lineIndex]
  const indent = line.indent

  const dropped = (e: FlowEdge) => e === opts.dropEdge || e.source === opts.dropNodeId || e.target === opts.dropNodeId
  const linked = opts.linked ?? linkedRefs(ctx.graph, dropped)
  const kept = ctx.graph.edges.filter((e) => e.lineIndex === lineIndex && !dropped(e))

  // re-chain greedily: A-->B-->C stays one line where the refs connect
  const out: string[] = []
  let current = ''
  let lastB: NodeRef | null = null
  for (const e of kept) {
    const id = opts.name?.edge === e ? opts.name.id : e.id
    const segText = (id ? namedLinkGap(e.sourceRef, ' ') + id + '@' : ' ') + slice(ctx, e.seg.span)
    if (lastB === e.sourceRef && current) {
      current += `${segText} ${slice(ctx, e.targetRef.span)}`
    } else {
      if (current) out.push(indent + current)
      current = `${slice(ctx, e.sourceRef.span)}${segText} ${slice(ctx, e.targetRef.span)}`
    }
    lastB = e.targetRef
  }
  if (current) out.push(indent + current)

  for (const group of chain.groups) {
    for (const ref of group) {
      if (ref.id === opts.dropNodeId) continue
      if (linked.has(ref)) continue
      const node = ctx.graph.nodeById.get(ref.id)
      if (!node) continue
      const needsDeclaration = losesItsPlace(ctx.graph, node, ref, lineIndex, opts.rebuilt ?? new Set([lineIndex]), linked)
      if (ref.attrsRaw || ref.classNames.length || ref === node.labelRef || ref === node.primary?.ref || needsDeclaration) {
        out.push(indent + slice(ctx, ref.span))
      }
    }
  }

  return out
}

function findEdge(graph: FlowGraph, edgeId: string): FlowEdge | null {
  const edge = graph.edges.find((e) => e.entityId === edgeId)
  if (!edge || (edge.id && graph.unparsedMetadata.has(edge.id))) return null
  return edge
}

/**
 * `linkStyle <n>` addresses edges by render order, so structural ops that
 * change edge order must renumber (or drop) the affected statements.
 * `map` returns the new index for an old one, or null to delete the line.
 */
function renumberLinkStyles(ctx: FlowOpContext, through: number, map: (index: number) => number | null): TextEdit[] | null {
  const { knownAt, styles } = linkNumbers(ctx.lines, ctx.graph)
  if (styles.length && !knownAt(through)) return null
  const edits: TextEdit[] = []
  for (const [lineIndex, stmt] of ctx.graph.statements) {
    if (stmt.kind !== 'linkStyle') continue
    const line = ctx.lines[lineIndex]
    const m = /^(\s*linkStyle\s+)(\d+(?:,\d+)*)\b/.exec(line.text)
    if (!m) continue
    const indices = m[2].split(',').map(Number).map(map).filter((n) => n !== null)
    if (!indices.length) {
      edits.push(deleteLineEdit(ctx, lineIndex))
    } else if (indices.join(',') !== m[2]) {
      const numStart = line.start + m[1].length
      edits.push({ start: numStart, end: numStart + m[2].length, text: indices.join(',') })
    }
  }
  return edits
}

function nodeOf(graph: FlowGraph, id: string): FlowNode | null {
  const node = graph.nodeById.get(id)
  return node && !node.embedded ? node : null
}

/**
 * Merge-patch the `linkStyle N` declarations for a given edge — parses the
 * existing k:v pairs, applies `patch` (a null value deletes the key), and
 * rewrites or inserts the line. Prevents callers from stomping unrelated
 * declarations (e.g. setting animation shouldn't drop the stroke color).
 */
function patchEdgeLinkStyle(
  ctx: FlowOpContext,
  graph: FlowGraph,
  edgeId: string,
  patch: Record<string, string | null>,
): CompiledOp | null {
  const edge = findEdge(graph, edgeId)
  if (!edge) return null
  const { knownAt, styles } = linkNumbers(ctx.lines, ctx.graph)
  if (!knownAt(edge.lineIndex)) {
    const untouched = Object.entries(patch).every(([key, value]) =>
      value === null && !styles.some(text => new RegExp(`(?<![\\w-])${key}\\s*:`).test(text)))
    return untouched ? { edits: [] } : null
  }
  let linkLine = -1
  for (const [lineIndex, stmt] of graph.statements) {
    if (stmt.kind !== 'linkStyle') continue
    const m = /^linkStyle\s+(\d+)\s/.exec(ctx.lines[lineIndex].text.trim())
    if (m && Number(m[1]) === edge.order) {
      linkLine = lineIndex
      break
    }
  }
  const props = new Map<string, string>()
  if (linkLine >= 0) {
    const rest = withoutSemicolon(ctx.lines[linkLine].text.trim().replace(/^linkStyle\s+\d+\s*/, ''))
    for (const pair of rest.split(/(?<!\\),/)) {
      const i = pair.indexOf(':')
      if (i > 0) props.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim())
    }
  }
  if (Object.entries(patch).every(([key, value]) => (props.get(key) ?? null) === value)) return { edits: [] }
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) props.delete(key)
    else props.set(key, value)
  }
  if (props.size === 0) {
    if (linkLine === -1) return { edits: [] }
    return { edits: [deleteLineEdit(ctx, linkLine)] }
  }
  const indent = linkLine >= 0 ? ctx.lines[linkLine].indent : bodyIndent(ctx)
  const text = `${indent}linkStyle ${edge.order} ${[...props].map(([k, v]) => `${k}:${v}`).join(',')}`
  if (linkLine >= 0) return { edits: [replaceLineEdit(ctx, linkLine, [text])] }
  return { edits: [insertLinesAfter(ctx, graph.lastContentLine, [text])] }
}

/**
 * Absolute offset to insert a directive at — after any YAML frontmatter
 * block, at document start otherwise. `LineInfo.end` is BEFORE the newline,
 * so `+ 1` lands us at the start of the following line.
 */
function frontmatterInsertOffset(ctx: FlowOpContext): number {
  let lastFrontmatter = -1
  for (const line of ctx.lines) {
    if (line.kind === 'frontmatter') lastFrontmatter = line.index
    else if (lastFrontmatter >= 0) break
  }
  if (lastFrontmatter < 0) return 0
  return ctx.lines[lastFrontmatter].end + 1
}

function patchFlowInitCurve(ctx: FlowOpContext, value: FlowCurve): CompiledOp {
  const curve = ctx.graph.curve
  if (curve) return { edits: [{ ...curve.span, text: value }] }
  const init = initCurve(ctx.lines)
  if (init) {
    const field = `"curve": "${value}"`
    const text = (init.nested ? field : `"flowchart": {${field}}`) + (init.empty ? '' : ', ')
    return { edits: [{ start: init.at, end: init.at, text }] }
  }
  const at = frontmatterInsertOffset(ctx)
  const text = `%%{init: {'flowchart': {'curve': '${value}'}}}%%\n`
  return { edits: [{ start: at, end: at, text }] }
}

function setAnimation(ctx: FlowOpContext, edge: FlowEdge, value: EdgeAnimation): CompiledOp | null {
  const edits: TextEdit[] = []
  const { knownAt } = linkNumbers(ctx.lines, ctx.graph)
  for (const [index, stmt] of ctx.graph.statements) {
    if (stmt.kind !== 'linkStyle') continue
    const legacy = legacyAnimation(ctx.lines[index].text)
    if (legacy && !knownAt(edge.lineIndex)) return null
    if (legacy?.order !== edge.order) continue
    edits.push(legacy.cleaned ? replaceLineEdit(ctx, index, [legacy.cleaned]) : deleteLineEdit(ctx, index))
  }
  let id = edge.id
  if (id && unreadNames(ctx).has(id)) return null
  if (!id) {
    if (value === 'none') return { edits }
    const ids = takenNames(ctx)
    let n = 1
    while (ids.has(`e${n}`)) n++
    id = `e${n}`
    if (ctx.graph.edges.some((e) => e !== edge && e.seg === edge.seg)) {
      const chain = ctx.graph.statements.get(edge.lineIndex)
      if (chain?.kind !== 'chain') return null
      const texts = rebuildChain(ctx, edge.lineIndex, chain, { name: { edge, id } })
      edits.push(replaceLineEdit(ctx, edge.lineIndex, texts))
    } else if (edge.seg.prefixSpan) {
      edits.push({ ...edge.seg.prefixSpan, text: id + '@' })
    } else {
      const start = edge.sourceRef.span.end
      const end = edge.seg.span.start
      const gap = namedLinkGap(edge.sourceRef, ctx.code.slice(start, end))
      edits.push({ start, end, text: `${gap}${id}@` })
    }
  }
  const sites = edge.metadata.map(({ content, attrsRaw, lineIndex }) => ({
    ...content,
    fields: animationFields(attrsRaw),
    block: attrsRaw.includes('\n'),
    lineIndex,
  }))
  const last = sites.filter((s) => s.fields.some((f) => f.key)).at(-1) ?? sites.at(-1)
  for (const site of sites) {
    const { start, end, fields } = site
    const animated = fields.filter((f) => f.key)
    const write = site === last && value !== 'none'
    if (write && animated.length === 1 && animated[0].key === 'animation' && animated[0].value) {
      const at = start + animated[0].end
      edits.push({ start: at - animated[0].value.length, end: at, text: value })
      continue
    }
    if (!animated.length && !write) continue
    const parts = fields.filter((f) => !f.key && f.part.trim()).map((f) => f.part)
    if (site.block && (write || parts.length)) {
      for (const field of animated) {
        const at = start + field.offset
        if (write && field === animated[0]) {
          edits.push({ start: at + field.part.search(/\S/), end: start + field.end + field.quote.length, text: `animation: ${value}` })
        } else {
          edits.push({ start: at, end: at + field.part.length + 1, text: '' })
        }
      }
      if (write && !animated.length) {
        const indent = /^[ \t]*/.exec(parts[0] ?? '')?.[0] ?? ''
        const at = ctx.code.lastIndexOf('\n', end - 1)
        edits.push({ start: at, end: at, text: `\n${indent}animation: ${value}` })
      }
      continue
    }
    const kept = parts.join(',').trim()
    if (!kept && !write) edits.push(deleteLineEdit(ctx, site.lineIndex))
    else {
      const text = write ? [kept, `animation: ${value}`].filter(Boolean).join(', ') : kept
      edits.push({ start, end, text: ` ${text} ` })
    }
  }
  if (!last && value !== 'none') {
    const indent = ctx.lines[edge.lineIndex].indent
    edits.unshift(insertLinesAfter(ctx, edge.lineIndex, [`${indent}${id}@{ animation: ${value} }`]))
  }
  return { edits }
}

export function compileFlowchartOp(ctx: FlowOpContext, op: FlowchartOp): CompiledOp | null {
  if (ctx.graph.keyword.startsWith('agentflow') && !safeAgentflowFlowOp(ctx, op)) return null
  if (ctx.graph.keyword.startsWith('swimlane')) {
    if (['addNode', 'duplicateNode', 'deleteNode', 'setFlowCurve'].includes(op.type)) return null
    if (op.type === 'renameSubgraph') {
      const group = ctx.graph.subgraphs.find(group => group.id === op.id)
      if (group && !group.titleSpan && (/\s/.test(group.id) || group.id.startsWith('"'))) return null
    }
    if ('id' in op && typeof op.id === 'string' && !safeSwimlaneTarget(ctx, op.id)) return null
    if ('id' in op && op.type !== 'renameSubgraph' && ctx.graph.subgraphs.some(group => group.id === op.id)) return null
    if (op.type === 'connect' && (!safeSwimlaneTarget(ctx, op.source) || !safeSwimlaneTarget(ctx, op.target))) return null
    if ('edgeId' in op) {
      const edge = ctx.graph.edges.find(edge => edge.entityId === op.edgeId)
      if (!edge || !safeSwimlaneTarget(ctx, edge.source) || !safeSwimlaneTarget(ctx, edge.target)) return null
      if (op.type === 'deleteEdge' && ctx.graph.subgraphs.some(group => group.id === edge.source || group.id === edge.target)) return null
    }
  }
  const compiled = compile(ctx, op)
  if (!compiled?.edits.length) return compiled
  const pointEdit = op.type === 'renameNode' || op.type === 'setNodeShape' || op.type === 'setEdgeLabel' || op.type === 'setEdgeStyle'
  for (const { start, end, statement } of unreadStatements(ctx.lines, ctx.graph)) {
    const line = ctx.lines[statement.lineIndex]
    const boundary = statement.kind === 'subgraphOpen' || statement.kind === 'end'
    if (op.type === 'connect' && (boundary || ctx.graph.statements.get(line.index)?.kind === 'subgraphOpen')) {
      const anchor = lastRefLine(ctx.graph, [op.source, op.target])
      if (anchor >= line.index && ctx.graph.groupSpans.some(group =>
        group.openLine === line.index && (group.endLine < 0 || anchor < group.endLine))) return null
    }
    const unsafeAnchor = start > line.start && (boundary || statement.kind === 'unknown' || statementEnd(ctx, line.index) > line.end)
    for (const edit of compiled.edits) {
      if (unsafeAnchor && edit.start === statementEnd(ctx, line.index) && edit.text.startsWith('\n')) return null
      if (edit.start >= end || edit.end <= start) continue
      if (pointEdit && statement.kind === 'chain' && edit.start >= start && edit.end <= end) continue
      return null
    }
  }
  return compiled
}

function compile(ctx: FlowOpContext, op: FlowchartOp): CompiledOp | null {
  const { graph } = ctx
  if ('id' in op && op.id && graph.unparsedMetadata.has(op.id)) return null
  if (op.type === 'connect' && (graph.unparsedMetadata.has(op.source) || graph.unparsedMetadata.has(op.target))) return null

  switch (op.type) {
    case 'addNode': {
      const id = generateNodeId(ctx, op.id)
      const shape = op.shape ?? 'rect'
      if (op.label !== undefined && !op.label.trim()) return null
      const label = editLabelSource('', '', op.label ?? id)
      const { open, close } = SHAPE_DELIMS[shape]
      const text = `${id}${open}${printLabel(label, false)}${close}`
      if (op.from === undefined) {
        const edit = insertLinesAfter(ctx, graph.lastContentLine, [bodyIndent(ctx) + text])
        return { edits: [edit], created: [`node:${id}`] }
      }
      const from = nodeOf(graph, op.from)
      const group = from && innermostFirst(graph).find(sub => holds(sub, from))
      const above = group ? from.refs.find(site => isWithin(group, site.lineIndex))?.lineIndex
        : from?.primary?.lineIndex ?? from?.refs[0]?.lineIndex
      if (!from || above === undefined) return null
      const indent = ctx.lines[above].kind === 'statement' ? ctx.lines[above].indent : bodyIndent(ctx)
      const order = graph.edges.filter(e => e.lineIndex <= above).length
      const styles = renumberLinkStyles(ctx, above, i => i >= order ? i + 1 : i)
      if (!styles) return null
      return {
        edits: [
          insertLinesAfter(ctx, above, [`${indent}${op.from} ${edgeOpString(op.line ?? 'solid', op.arrowEnd ?? 'arrow')} ${text}`]),
          ...styles,
        ],
        created: [`node:${id}`, `edge:${op.from}->${id}#0`],
      }
    }

    case 'connect': {
      const src = graph.nodeById.get(op.source)
      const tgt = graph.nodeById.get(op.target)
      if (!src || !tgt) return null
      const opStr = edgeOpString(op.line ?? 'solid', op.arrowEnd ?? 'arrow')
      const cleanLabel = editLabelSource('', '', op.label ?? '')
      const label = cleanLabel ? `|${printLabel(cleanLabel, false)}|` : ''
      const after = lineOutsideGroups(graph, lastRefLine(graph, [op.source, op.target]), [src, tgt])
      const indent = ctx.lines[after].kind === 'statement' ? ctx.lines[after].indent : bodyIndent(ctx)
      const text = `${indent}${op.source} ${opStr}${label} ${op.target}`
      const occ = graph.edges.filter((e) => e.source === op.source && e.target === op.target).length
      // the new edge takes the order index of the first edge on a later line
      const newOrder = graph.edges.filter((e) => e.lineIndex <= after).length
      const styles = renumberLinkStyles(ctx, after, (i) => (i >= newOrder ? i + 1 : i))
      if (!styles) return null
      return {
        edits: [
          insertLinesAfter(ctx, after, [text]),
          ...styles,
        ],
        created: [`edge:${op.source}->${op.target}#${occ}`],
      }
    }

    case 'renameNode': {
      const node = nodeOf(graph, op.id)
      if (!node || !op.label.trim()) return null
      if (node.attrLabel) {
        const { text, span } = node.attrLabel
        return text === null ? null : replaceLabel(ctx, span, printAttributeLabel(op.label, slice(ctx, span)))
      }
      const ref = node.labelRef
      if (ref?.labelSpan) {
        const label = ref.quoted ? op.label.replaceAll('"', '#quot;') : printLabel(op.label, false)
        return replaceLabel(ctx, ref.labelSpan, label)
      }
      // implicit node: attach a rect declaration at its first reference
      const first = node.refs[0]
      if (!first) return null
      const at = first.ref.idSpan.end
      return { edits: [{ start: at, end: at, text: `[${printLabel(op.label, false)}]` }] }
    }

    case 'setNodeShape': {
      const node = nodeOf(graph, op.id)
      if (!node) return null
      const attr = node.primary?.ref.shapeAttrSpan
      if (attr) return { edits: [{ ...attr, text: SHAPE_NAMES[op.shape] }] }
      const { open, close } = SHAPE_DELIMS[op.shape]
      if (node.primary && node.primary.ref.labelSpan) {
        const ref = node.primary.ref
        const oldDelims = SHAPE_DELIMS[ref.shape!]
        const q = ref.quoted ? 1 : 0
        const openStart = ref.idSpan.end
        const openEnd = ref.labelSpan!.start - q
        const closeStart = ref.labelSpan!.end + q
        const closeEnd = closeStart + oldDelims.close.length
        return {
          edits: [
            { start: openStart, end: openEnd, text: open },
            { start: closeStart, end: closeEnd, text: close },
          ],
        }
      }
      const first = node.refs[0]
      if (!first) return null
      const at = first.ref.idSpan.end
      return { edits: [{ start: at, end: at, text: `${open}${copiedLabel(node)}${close}` }] }
    }

    case 'setEdgeLabel': {
      const edge = findEdge(graph, op.edgeId)
      if (!edge) return null
      const clean = op.label.replaceAll('|', '#124;')
      if (edge.seg.labelSpan) {
        if (clean === '') {
          if (holdsComment(ctx, edge.seg.labelSpan)) return null
          const { span } = edge.seg
          const link = withoutLabel(ctx.code, edge.seg)
          const gap = linkGap(edge.seg, slice(ctx, edge.sourceRef.span), link, edge.sourceRef.span.end)
          return { edits: [{ ...span, text: gap + separate(ctx, link, span.end) }] }
        }
        const { start, end } = edge.seg.labelSpan
        const label = edge.seg.labelQuoted ? clean.replaceAll('"', '#quot;') : printLabel(clean, joinsLink(ctx.code[start - 1], clean, ctx.code[end]))
        return replaceLabel(ctx, edge.seg.labelSpan, label)
      }
      if (clean === '') return { edits: [] }
      return { edits: [{ start: edge.seg.span.end, end: edge.seg.span.end, text: `|${printLabel(clean, false)}|` }] }
    }

    case 'setEdgeStyle': {
      const edge = findEdge(graph, op.edgeId)
      if (!edge) return null
      let line = op.line ?? edge.seg.line
      const arrowEnd = op.arrowEnd ?? edge.seg.arrowEnd
      const arrowStart = op.arrowStart ?? edge.seg.arrowStart
      // Invisible links (`~~~`) render as a layout hint with no visible edge —
      // mermaid ignores head markers on them, and `edgeOpString` therefore
      // returns `'~~~'` unconditionally. If a caller sets a head on what's
      // currently invisible, promote the line to `solid` so the head can
      // actually render; otherwise the dispatch would silently no-op.
      if (!op.line && line === 'invisible' && (arrowEnd !== 'open' || arrowStart !== 'open')) {
        line = 'solid'
      }
      const opStr = edgeOpString(line, arrowEnd, arrowStart)
      const label = edge.seg.labelSpan ? `|${printEdgeLabel(slice(ctx, edge.seg.labelSpan), edge.seg.labelQuoted)}|` : ''
      const gap = linkGap(edge.seg, slice(ctx, edge.sourceRef.span), opStr, edge.sourceRef.span.end)
      const edits = [{ start: edge.seg.span.start, end: edge.seg.span.end, text: gap + separate(ctx, opStr + label, edge.seg.span.end) }]
      if (op.line) {
        const style = patchEdgeLinkStyle(ctx, graph, op.edgeId, { 'stroke-width': null })
        if (!style) return null
        edits.push(...style.edits)
      }
      return { edits }
    }

    case 'setDirection': {
      if (graph.directionSpan) {
        return { edits: [{ start: graph.directionSpan.start, end: graph.directionSpan.end, text: op.direction }] }
      }
      const header = ctx.lines[graph.headerLine]
      const kwEnd = header.start + header.indent.length + graph.keyword.length
      return { edits: [{ start: kwEnd, end: kwEnd, text: ` ${op.direction}` }] }
    }

    case 'deleteEdge': {
      const edge = findEdge(graph, op.edgeId)
      if (!edge) return null
      const stmt = graph.statements.get(edge.lineIndex)
      if (!stmt || stmt.kind !== 'chain') return null
      const texts = rebuildChain(ctx, edge.lineIndex, stmt, {
        dropEdge: edge,
      })
      if (edge.id && unreadNames(ctx).has(edge.id)) return null
      const removed = edge.order
      const styles = renumberLinkStyles(ctx, edge.lineIndex, (i) => (i === removed ? null : i > removed ? i - 1 : i))
      if (!styles) return null
      return {
        edits: [
          replaceLineEdit(ctx, edge.lineIndex, texts),
          ...edge.metadata.map((site) => deleteLineEdit(ctx, site.lineIndex)),
          ...styles,
        ],
      }
    }

    case 'deleteNode': {
      const node = nodeOf(graph, op.id)
      if (!node) return null
      const removed = graph.edges.filter((e) => e.source === op.id || e.target === op.id)
      if (removed.some((e) => e.id && graph.unparsedMetadata.has(e.id))) return null
      const unread = unreadStatements(ctx.lines, graph)
      const unreadIds = unreadNames(ctx)
      if (removed.some((e) => e.id && unreadIds.has(e.id))) return null
      if (unread.some(part => {
        const named = namesIn(part).includes(op.id)
        if (part.statement.kind !== 'unknown') return named
        return /[-=~.]{2}|:::|@\{|&/.test(part.text) && (named || mentions([part.text], op.id))
      })) return null
      const edits: TextEdit[] = []
      const emptied = new Set<number>()
      const chainLines = new Set<number>()
      for (const r of node.refs) chainLines.add(r.lineIndex)
      const linked = linkedRefs(graph, (e) => e.source === op.id || e.target === op.id)
      for (const lineIndex of chainLines) {
        const stmt = graph.statements.get(lineIndex)
        if (!stmt || stmt.kind !== 'chain') continue
        const texts = rebuildChain(ctx, lineIndex, stmt, { dropNodeId: op.id, rebuilt: chainLines, linked })
        if (!texts.length) emptied.add(lineIndex)
        edits.push(replaceLineEdit(ctx, lineIndex, texts))
      }
      const removedIds = new Set([op.id])
      for (const sub of [...graph.subgraphs].reverse()) {
        const inside = (index: number) => index > sub.openLine && index < sub.endLine
        if (![...emptied].some(inside)) continue
        const contents = [...graph.statements.values()].filter(stmt => inside(stmt.lineIndex))
        if (contents.some(stmt => !emptied.has(stmt.lineIndex) &&
          ['chain', 'subgraphOpen', 'unknown'].includes(stmt.kind))) continue
        if (unread.some(({ statement }) => inside(statement.lineIndex) || statement.lineIndex === sub.openLine)) continue
        if (graph.subgraphs.some(other => other !== sub && other.id === sub.id)) continue
        if (ctx.lines.some(line => inside(line.index) && /^\s*mermaid\s/.test(line.text))) continue
        if (graph.nodeById.has(sub.id) || graph.unparsedMetadata.has(sub.id) || unreadIds.has(sub.id)) continue
        removedIds.add(sub.id)
        emptied.add(sub.openLine)
        edits.push(deleteLineEdit(ctx, sub.openLine), deleteLineEdit(ctx, sub.endLine))
        for (const site of sub.metadata) edits.push(deleteLineEdit(ctx, site.lineIndex))
      }
      for (const stmt of graph.statements.values()) {
        if (stmt.kind === 'direction' && graph.subgraphs.some(sub => removedIds.has(sub.id) &&
          stmt.lineIndex > sub.openLine && stmt.lineIndex < sub.endLine)) edits.push(deleteLineEdit(ctx, stmt.lineIndex))
      }
      // clean up class/style/click statements that reference the node
      for (const [lineIndex, stmt] of graph.statements) {
        if (stmt.kind === 'classAssign' && stmt.ids.some(id => removedIds.has(id)) && stmt.idsSpan) {
          const remaining = stmt.ids.filter((i) => !removedIds.has(i))
          if (remaining.length === 0) edits.push(deleteLineEdit(ctx, lineIndex))
          else edits.push({ start: stmt.idsSpan.start, end: stmt.idsSpan.end, text: remaining.join(',') })
        } else if ((stmt.kind === 'style' || stmt.kind === 'click') && removedIds.has(stmt.ids[0])) {
          edits.push(deleteLineEdit(ctx, lineIndex))
        }
      }
      for (const edge of removed) {
        for (const site of edge.metadata) edits.push(deleteLineEdit(ctx, site.lineIndex))
      }
      if (!removed.length) return { edits }
      const removedOrders = removed.map((e) => e.order)
      const styles = renumberLinkStyles(ctx, Math.max(...removed.map((e) => e.lineIndex)), (i) => {
        if (removedOrders.includes(i)) return null
        return i - removedOrders.filter((r) => r < i).length
      })
      if (!styles) return null
      edits.push(...styles)
      return { edits }
    }

    case 'duplicateNode': {
      const node = nodeOf(graph, op.id)
      if (!node) return null
      const newId = generateNodeId(ctx)
      const { open, close } = SHAPE_DELIMS[node.shape]
      const classes = node.classes.length ? `:::${node.classes[0]}` : ''
      const anchor = node.primary?.lineIndex ?? node.refs[0]?.lineIndex ?? graph.lastContentLine
      const indent = ctx.lines[anchor].kind === 'statement' ? ctx.lines[anchor].indent : bodyIndent(ctx)
      const text = `${indent}${newId}${open}${copiedLabel(node)}${close}${classes}`
      return {
        edits: [insertLinesAfter(ctx, anchor, [text])],
        created: [`node:${newId}`],
      }
    }

    case 'reverseEdge': {
      const edge = findEdge(graph, op.edgeId)
      if (!edge) return null
      const stmt = graph.statements.get(edge.lineIndex)
      // only safe on a simple `A --> B` statement — in chains/fans, swapping
      // the two refs would silently rewire the neighbors
      if (!stmt || stmt.kind !== 'chain' || stmt.groups.length !== 2) return null
      if (stmt.groups[0].length !== 1 || stmt.groups[1].length !== 1) return null
      const srcRaw = slice(ctx, edge.sourceRef.span)
      const link = ctx.code.slice(edge.seg.span.start, edge.targetRef.span.start)
      const sourceEnd = edge.seg.prefixSpan?.start ?? edge.sourceRef.span.end
      const target = slice(ctx, edge.targetRef.span)
      const gap = edge.seg.prefixSpan
        ? namedLinkGap(edge.targetRef, ctx.code.slice(edge.sourceRef.span.end, sourceEnd))
        : linkGap(edge.seg, target, link, sourceEnd)
      const tgtRaw = target + gap
      const occurrence = graph.edges.slice(0, edge.order).filter(
        e => e.source === edge.target && e.target === edge.source,
      ).length
      return {
        created: [`edge:${edge.target}->${edge.source}#${occurrence}`],
        edits: [
          { start: edge.sourceRef.span.start, end: sourceEnd, text: tgtRaw },
          { start: edge.targetRef.span.start, end: edge.targetRef.span.end, text: separate(ctx, link, edge.targetRef.span.start, srcRaw).slice(link.length) + srcRaw },
        ],
      }
    }

    case 'setNodeColor': {
      const node = nodeOf(graph, op.id)
      if (!node) return null
      if (unreadStatements(ctx.lines, graph).some(({ statement }) => statement.kind === 'style' && statement.ids.includes(op.id))) return null
      let styleLine = -1
      for (const [lineIndex, stmt] of graph.statements) {
        if (stmt.kind === 'style' && stmt.ids[0] === op.id) {
          styleLine = lineIndex
          break
        }
      }
      const props = new Map<string, string>()
      if (styleLine >= 0) {
        const rest = withoutSemicolon(ctx.lines[styleLine].text.trim().replace(/^style\s+\S+\s*/, ''))
        for (const pair of rest.split(',')) {
          const i = pair.indexOf(':')
          if (i > 0) props.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim())
        }
      }
      if (op.value === null) props.delete(op.prop)
      else props.set(op.prop, op.value)
      // a readable stroke needs some width; keep mermaid's default otherwise
      if (props.has('stroke') && !props.has('stroke-width')) props.set('stroke-width', '2px')
      if (!props.has('stroke')) props.delete('stroke-width')

      const text = `${styleLine >= 0 ? ctx.lines[styleLine].indent : bodyIndent(ctx)}style ${op.id} ${[...props].map(([k, v]) => `${k}:${v}`).join(',')}`
      if (styleLine >= 0) {
        return { edits: [props.size === 0 ? deleteLineEdit(ctx, styleLine) : replaceLineEdit(ctx, styleLine, [text])] }
      }
      if (props.size === 0) return { edits: [] }
      return { edits: [insertLinesAfter(ctx, graph.lastContentLine, [text])] }
    }

    case 'setEdgeColor': {
      return patchEdgeLinkStyle(ctx, graph, op.edgeId, { stroke: op.value })
    }

    case 'setEdgeAnimation': {
      const edge = findEdge(graph, op.edgeId)
      return edge ? setAnimation(ctx, edge, op.value) : null
    }

    case 'setFlowCurve': {
      return patchFlowInitCurve(ctx, op.value)
    }

    case 'renameSubgraph': {
      const sg = graph.subgraphs.find((s) => s.id === op.id)
      if (!sg || !op.title.trim()) return null
      const original = sg.titleSpan ? slice(ctx, sg.titleSpan) : ''
      const markdown = (text: string) => text.length > 1 && text.startsWith('`') && text.endsWith('`')
      const title = markdown(op.title) && markdown(original) ? op.title.replaceAll('"', '#quot;') : subgraphTitle(op.title, original)
      if (sg.titleSpan) {
        return { edits: [{ start: sg.titleSpan.start, end: sg.titleSpan.end, text: title }] }
      }
      const line = ctx.lines[sg.openLine]
      const idEnd = line.text.indexOf(sg.id, line.indent.length + 'subgraph'.length) + sg.id.length
      const gap = /^(?:(\s*);|\s*$)/.exec(line.text.slice(idEnd))
      if (!gap) return null
      const start = line.start + idEnd
      return { edits: [{ start, end: start + (gap[1]?.length ?? 0), text: ` [${title}]` }] }
    }
  }
}
