import { labelDisplayText } from '../flowchart/label'
import { metadataFields } from '../metadata'
import type { LineInfo, Span } from '../types'
import { legacyAnimation, nativeAnimation } from './animation'
import type { EdgeAnimation } from './ops'
import {
  statementsFrom,
  type UnreadStatement,
  parseFlowStatement,
  flowStatementLine,
  nothingUnclosed,
  parseFlowHeader,
  type ChainStmt,
  type EdgeSeg,
  type FlowStmt,
  type NodeRef,
  type ShapeId,
} from './parse'

export interface NodeRefSite {
  lineIndex: number
  ref: NodeRef
}

export interface FlowMetadata {
  lineIndex: number
  span: Span
  attrsRaw: string
  content: Span
}

export interface FlowNode {
  embedded?: boolean
  /** entity id: `node:<mermaidId>` */
  entityId: string
  id: string
  /** display label (falls back to id) */
  label: string
  shape: ShapeId
  refs: NodeRefSite[]
  labelRef: NodeRef | null
  attrLabel: NodeRef['attrLabel'] | null
  primary: NodeRefSite | null
  classes: string[]
  subgraph: string | null
}

export interface FlowEdge {
  animation: EdgeAnimation
  id: string | null
  metadata: FlowMetadata[]
  /** entity id: `edge:<src>-><tgt>#<n>` */
  entityId: string
  source: string
  target: string
  lineIndex: number
  /** index into chain.edges */
  segIndex: number
  seg: EdgeSeg
  sourceRef: NodeRef
  targetRef: NodeRef
  label: string | null
  /** order in document (== mermaid render order) */
  order: number
}

export function edgeAnimationFor(edge: FlowEdge, major: number): EdgeAnimation {
  return major >= 13 ? nativeAnimation(edge.metadata) : edge.animation
}

export interface FlowSubgraph {
  metadata: FlowMetadata[]
  entityId: string
  id: string
  title: string | null
  titleSpan: Span | null
  openLine: number
  endLine: number
  parent: string | null
}

export interface GroupSpan {
  openLine: number
  endLine: number
}

export interface FlowGraph {
  groupSpans: GroupSpan[]
  unparsedMetadata: Set<string>
  curve: { value: string; span: Span } | null
  keyword: string
  direction: string | null
  directionSpan: Span | null
  headerLine: number
  headerEndLine?: number
  nodes: FlowNode[]
  edges: FlowEdge[]
  subgraphs: FlowSubgraph[]
  nodeById: Map<string, FlowNode>
  statements: Map<number, FlowStmt>
  /** index of last non-blank content line */
  lastContentLine: number
}

export function initCurve(lines: LineInfo[]) {
  const closes = new Array<number>(lines.length + 1).fill(-1)
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].kind !== 'directive') continue
    closes[i] = lines[i].text.includes('}%%') ? i : lines[i + 1]?.kind === 'directive' ? closes[i + 1] : -1
  }
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]
    if (line.kind !== 'directive' || closes[i] === -1) continue
    const open = /^\s*%%\{\s*init(?:ialize)?\s*:\s*\{/.exec(line.text)
    if (!open) continue
    const text = lines.slice(i, closes[i] + 1).map(part => part.text).join('\n')
    const config = text.slice(open[0].length - 1, text.lastIndexOf('}%%')).trimEnd()
    const start = line.start + open[0].length
    const flow = metadataFields('@' + config, true).find(field => field.key === 'flowchart')
    if (!flow) return { at: start, empty: !config.slice(1, -1).trim(), nested: false }
    const at = start + flow.start + 1
    const curve = metadataFields('@' + flow.value, true).find(field => field.key === 'curve')
    return {
      at,
      nested: true,
      empty: !flow.value.slice(1, -1).trim(),
      curve: curve && { value: curve.value, span: { start: at + curve.start, end: at + curve.end } },
    }
  }
}

function flowCurve(config: LineInfo[]): FlowGraph['curve'] {
  const directive = initCurve(config)
  if (directive?.curve) return directive.curve
  let result: FlowGraph['curve'] = null
  let inFlowchart = -1
  for (const line of config) {
    if (line.kind === 'frontmatter') {
      if (!line.text.trim() || line.text.trimStart().startsWith('#')) continue
      if (line.indent.length <= inFlowchart) inFlowchart = -1
      if (/^\s*flowchart\s*:/.test(line.text)) inFlowchart = line.indent.length
    } else continue
    const m = /['"]?\bflowchart['"]?\s*:\s*\{[^{}]*?['"]?\bcurve['"]?\s*:\s*['"]?(\w+)/.exec(line.text)
      ?? (inFlowchart >= 0 ? /^\s*curve\s*:\s*['"]?(\w+)/.exec(line.text) : null)
    if (m) {
      const end = line.start + m.index + m[0].length
      result = { value: m[1], span: { start: end - m[1].length, end } }
    }
  }
  return result
}

const MAX_EDGES = 10_000

export function buildFlowGraph(lines: LineInfo[], headerIndex: number): FlowGraph {
  const header = parseFlowHeader(lines[headerIndex])
  const nodes = new Map<string, FlowNode>()
  const edges: FlowEdge[] = []
  const subgraphs: FlowSubgraph[] = []
  const statements = new Map<number, FlowStmt>()
  const groupSpans: GroupSpan[] = []
  const sgStack: Array<GroupSpan & { id?: string }> = []
  const innermost = () => sgStack.filter(sg => sg.id !== undefined).at(-1)?.id ?? null
  const open = (sg: GroupSpan & { id?: string }) => {
    groupSpans.push(sg)
    sgStack.push(sg)
  }
  const close = (lineIndex: number) => {
    const sg = sgStack.pop()
    if (sg) sg.endLine = lineIndex
  }
  const edgeOccurrence = new Map<string, number>()
  const namedEdges = new Map<string, FlowEdge>()
  const config: LineInfo[] = []
  const unparsedMetadata = new Set<string>()
  let lastContentLine = headerIndex
  let headerEndLine = headerIndex

  const classesByNode = new Map<FlowNode, Set<string>>()
  const addClass = (node: FlowNode, name: string) => {
    const known = classesByNode.get(node) ?? new Set<string>()
    classesByNode.set(node, known)
    if (known.has(name)) return
    known.add(name)
    node.classes.push(name)
  }

  const getNode = (id: string): FlowNode => {
    let n = nodes.get(id)
    if (!n) {
      n = {
        entityId: `node:${id}`,
        id,
        label: id,
        shape: 'rect',
        refs: [],
        labelRef: null,
        attrLabel: null,
        primary: null,
        classes: [],
        subgraph: innermost(),
      }
      nodes.set(id, n)
    }
    return n
  }
  const addRef = (ref: NodeRef, lineIndex: number) => {
    const n = getNode(ref.id)
    n.refs.push({ lineIndex, ref })
    if (ref.shape) {
      n.primary = { lineIndex, ref }
      n.shape = ref.shape
    }
    if (ref.label !== null) {
      n.label = ref.label
      n.labelRef = ref
      n.attrLabel = null
    }
    if (ref.attrLabel) {
      n.attrLabel = ref.attrLabel
      if (ref.attrLabel.text !== null) n.label = ref.attrLabel.text
    }
    for (const c of ref.classNames) addClass(n, c)
  }

  const addChain = (stmt: ChainStmt, line: LineInfo) => {
    const ref = stmt.groups[0][0]
    if (!stmt.edges.length && stmt.groups[0].length === 1 && ref.attrsRaw) {
      const owner = subgraphs.find(sg => sg.id === ref.id) ?? namedEdges.get(ref.id)
      if (owner) {
        const start = line.start + line.text.indexOf('@{', ref.idSpan.end - line.start) + 2
        const content = { start, end: start + ref.attrsRaw.length - 3 }
        owner.metadata.push({ lineIndex: line.index, span: ref.span, attrsRaw: ref.attrsRaw, content })
        return ref
      }
    }
    for (const group of stmt.groups) {
      for (const ref of group) addRef(ref, stmt.lineIndex)
    }
    const added = stmt.edges.reduce((sum, _, i) => sum + stmt.groups[i].length * stmt.groups[i + 1].length, 0)
    if (edges.length + added > MAX_EDGES) throw new Error(`Flowchart exceeds ${MAX_EDGES} edges`)
    stmt.edges.forEach((seg, i) => {
      for (const a of stmt.groups[i]) {
        for (const b of stmt.groups[i + 1]) {
          const key = `${a.id}->${b.id}`
          const occ = edgeOccurrence.get(key) ?? 0
          edgeOccurrence.set(key, occ + 1)
          const ownsId = a === stmt.groups[i].at(-1) && b === stmt.groups[i + 1][0]
          const id = ownsId && seg.id && !namedEdges.has(seg.id) ? seg.id : null
          const edge: FlowEdge = {
            animation: 'none',
            id,
            metadata: [],
            entityId: `edge:${key}#${occ}`,
            source: a.id,
            target: b.id,
            lineIndex: stmt.lineIndex,
            segIndex: i,
            seg,
            sourceRef: a,
            targetRef: b,
            label: seg.label,
            order: edges.length,
          }
          edges.push(edge)
          if (id) namedEdges.set(id, edge)
        }
      }
    })
  }

  const sharedParts = (line: LineInfo, skipFirst: boolean) => {
    const separator = line.text.indexOf(';')
    if (separator < 0 || !line.text.slice(separator + 1).trim()) return []
    return statementsFrom(line, line.text, skipFirst)
  }

  const addSharedChains = (parts: UnreadStatement[], line: LineInfo) => {
    for (const { statement } of parts) {
      if (statement.kind === 'chain') addChain(statement, line)
      else if (statement.kind === 'subgraphOpen') open({ openLine: line.index, endLine: -1 })
      else if (statement.kind === 'end') close(line.index)
    }
  }

  const unclosed = nothingUnclosed()
  let embedDepth = 0
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (line.index === headerIndex) {
      if (line.text.includes(';')) {
        const header = flowStatementLine(lines, line, unclosed)
        while (lines[i].end < header.end) i++
        addSharedChains(sharedParts(header, true), header)
      }
      headerEndLine = lastContentLine = i
      continue
    }
    if (embedDepth) {
      lastContentLine = line.index
      if (line.kind !== 'statement') continue
      const text = line.text.trim()
      if (text.startsWith('}')) embedDepth--
      if (text.endsWith('{')) embedDepth++
      continue
    }
    if (line.kind === 'directive' || line.kind === 'frontmatter') config.push(line)
    if (line.kind !== 'statement') continue
    const embed = /^\s*mermaid[ \t]+([^\s[{}]+)(?:\[.*\])?\s*\{\s*$/.exec(line.text)
    if (embed) {
      const host = getNode(embed[1])
      host.embedded = true
      embedDepth = 1
      lastContentLine = line.index
      continue
    }
    const statementLine = flowStatementLine(lines, line, unclosed)
    const stmt = parseFlowStatement(statementLine, header.keyword.startsWith('agentflow'))
    while (lines[i].end < statementLine.end) i++
    if (i > line.index) stmt.endLine = i
    statements.set(line.index, stmt)
    lastContentLine = i

    const parts = stmt.kind === 'chain' || stmt.kind === 'direction' ? [] : sharedParts(statementLine, stmt.kind !== 'unknown')
    if (stmt.kind === 'unknown' && parts[0]?.statement.kind !== 'chain') {
      const target = /^\s*([^\s@]+)[ \t]*@\{/.exec(line.text)
      if (target) unparsedMetadata.add(target[1])
      if (/^\s*subgraph(?:\s|$)/.test(line.text) || (header.keyword.startsWith('agentflow') && /^\s*flow(?:\s|$)/.test(line.text))) open({ openLine: line.index, endLine: -1 })
    } else if (stmt.kind === 'subgraphOpen') {
      const sg: FlowSubgraph = {
        metadata: [],
        entityId: `subgraph:${stmt.id}`,
        id: stmt.id,
        title: stmt.title === null ? null : labelDisplayText(stmt.title),
        titleSpan: stmt.titleSpan,
        openLine: stmt.lineIndex,
        endLine: -1,
        parent: innermost(),
      }
      subgraphs.push(sg)
      open(sg)
    } else if (stmt.kind === 'end') {
      close(stmt.lineIndex)
    } else if (stmt.kind === 'linkStyle') {
      const legacy = legacyAnimation(line.text)
      if (legacy && edges[legacy.order]) edges[legacy.order].animation = legacy.speed
    } else if (stmt.kind === 'chain') {
      const ref = addChain(stmt, statementLine)
      if (ref) statements.set(line.index, { kind: 'metadata', lineIndex: line.index, endLine: i, ids: [ref.id], idsSpan: ref.idSpan })
    } else if (stmt.kind === 'classAssign') {
      const cls = /\s([A-Za-z0-9_-]+)\s*(?:;\s*)?$/.exec(line.text)?.[1]
      if (cls) {
        for (const id of stmt.ids) {
          const n = nodes.get(id)
          if (n) addClass(n, cls)
        }
      }
    }
    addSharedChains(parts, statementLine)
  }

  for (const edge of namedEdges.values()) {
    if (edge.metadata.length) edge.animation = nativeAnimation(edge.metadata)
  }
  return {
    groupSpans,
    unparsedMetadata,
    curve: flowCurve(config),
    keyword: header.keyword,
    direction: header.direction,
    directionSpan: header.directionSpan,
    headerLine: headerIndex,
    headerEndLine,
    nodes: [...nodes.values()],
    edges,
    subgraphs,
    nodeById: nodes,
    statements,
    lastContentLine,
  }
}

/** All spans in the document that "belong" to an entity (for code highlighting). */
export function entitySpans(graph: FlowGraph, lines: LineInfo[], entityId: string): Span[] {
  if (entityId.startsWith('node:')) {
    const node = graph.nodeById.get(entityId.slice(5))
    if (!node) return []
    return node.refs.map((r) => r.ref.span)
  }
  if (entityId.startsWith('edge:')) {
    const edge = graph.edges.find((e) => e.entityId === entityId)
    if (!edge) return []
    return [{ start: edge.sourceRef.span.start, end: edge.targetRef.span.end }, ...edge.metadata.map((m) => m.span)]
  }
  if (entityId.startsWith('subgraph:')) {
    const sg = graph.subgraphs.find((s) => s.entityId === entityId)
    if (!sg) return []
    const line = lines[sg.openLine]
    return [{ start: line.start + line.indent.length, end: line.end }, ...sg.metadata.map((m) => m.span)]
  }
  return []
}

/** Find the entity whose span contains the given text offset (nodes win over edges). */
export function entityAtOffset(graph: FlowGraph, offset: number): string | null {
  for (const node of graph.nodes) {
    for (const r of node.refs) {
      if (offset >= r.ref.span.start && offset <= r.ref.span.end) return node.entityId
    }
  }
  for (const owner of [...graph.edges, ...graph.subgraphs]) {
    if (owner.metadata.some(({ span }) => offset >= span.start && offset <= span.end)) return owner.entityId
  }
  for (const edge of graph.edges) {
    if (offset >= edge.seg.span.start && offset <= edge.seg.span.end) return edge.entityId
    if (offset >= edge.sourceRef.span.start && offset <= edge.targetRef.span.end) return edge.entityId
  }
  return null
}
