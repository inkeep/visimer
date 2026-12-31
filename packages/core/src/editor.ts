import { changedIds, compose, extendChanges, identity, invert, matchLines, remap, remapIds, rows, sourceReplaced, type IdRemap } from './identity'
import type { Diagnostic, DiagramTypeInfo, LineInfo, Origin, Span, TextEdit } from './types'
import { applyEdits, classifyLines, composeEdits, touchesWord, diffText, moveEdits, scanLines, slideClear } from './text'
import { matchesLabel } from './label-match'
import { writesEntityInFormula } from './flowchart/label'
import { detectDiagramType } from './registry'
import { addJsonProperty, editJsonScalar, jsonKeyPath, parseJsonDiagram, type JsonDocument } from './json'
import { buildFlowGraph, entityAtOffset, entitySpans, type FlowGraph } from './flowchart/graph'
import { compileFlowchartOp, type FlowchartOp, type CompiledOp } from './flowchart/ops'
import {
  buildSequenceGraph,
  sequenceEntityAt,
  sequenceEntitySpans,
  type SequenceGraph,
} from './sequence/graph'
import { compileSequenceOp, type SequenceOp } from './sequence/ops'
import { buildStateGraph, stateEntityAt, stateEntitySpans, type StateGraph } from './state/graph'
import { compileStateOp, type StateOp } from './state/ops'
import { buildClassGraph, classEntityAt, classEntitySpans, type ClassGraph } from './class/graph'
import { compileClassOp, type ClassOp } from './class/ops'
import { buildErGraph, erEntityAt, erEntitySpans, type ErGraph } from './er/graph'
import { compileErOp, type ErOp } from './er/ops'
import { buildPieGraph, compilePieOp, pieEntityAt, pieEntitySpans, type PieGraph, type PieOp } from './pie/index'
import { buildGanttGraph, compileGanttOp, ganttEntityAt, ganttEntitySpans, type GanttGraph, type GanttOp } from './gantt/index'
import { buildLineItemsGraph, compileLineItemOp, lineItemAt, lineItemSpans, LINE_ITEM_CONFIGS, type LineItemsGraph, type LineItemOp } from './lineitems/index'

export type EditorOp = FlowchartOp | SequenceOp | StateOp | ClassOp | ErOp | PieOp | GanttOp | LineItemOp
  | { type: 'json.setScalar'; path: string; value: string }
  | { type: 'json.addProperty'; path: string; key: string; value: string }

export interface ParseResult {
  code: string
  lines: LineInfo[]
  headerIndex: number
  typeInfo: DiagramTypeInfo | null
  /** present when typeInfo.id === 'flowchart' */
  flowchart: FlowGraph | null
  /** present when typeInfo.id === 'sequence' */
  sequence: SequenceGraph | null
  /** present when typeInfo.id === 'state' */
  state: StateGraph | null
  /** present when typeInfo.id === 'class' */
  classGraph: ClassGraph | null
  /** present when typeInfo.id === 'er' */
  er: ErGraph | null
  /** present when typeInfo.id === 'pie' */
  pie: PieGraph | null
  /** present when typeInfo.id === 'gantt' */
  gantt: GanttGraph | null
  /** present for line-item chart types (journey, timeline, kanban, …) */
  lineItems: LineItemsGraph | null
  json: JsonDocument | null
}

export function parse(code: string): ParseResult {
  const lines = scanLines(code)
  const { headerIndex } = classifyLines(lines)
  const typeInfo = headerIndex >= 0 ? detectDiagramType(lines[headerIndex].text) : null
  let flowchart: FlowGraph | null = null
  let sequence: SequenceGraph | null = null
  let state: StateGraph | null = null
  let classGraph: ClassGraph | null = null
  let er: ErGraph | null = null
  let pie: PieGraph | null = null
  let gantt: GanttGraph | null = null
  let lineItems: LineItemsGraph | null = null
  let json: JsonDocument | null = null
  try {
    if (typeInfo?.id === 'json') json = parseJsonDiagram(code, lines[headerIndex].end + 1, lines[headerIndex].text)
    else if (typeInfo?.id === 'flowchart') flowchart = buildFlowGraph(lines, headerIndex)
    else if (typeInfo?.id === 'sequence') sequence = buildSequenceGraph(lines, headerIndex)
    else if (typeInfo?.id === 'state') state = buildStateGraph(lines, headerIndex)
    else if (typeInfo?.id === 'class') classGraph = buildClassGraph(lines, headerIndex)
    else if (typeInfo?.id === 'er') er = buildErGraph(lines, headerIndex)
    else if (typeInfo?.id === 'pie') pie = buildPieGraph(lines, headerIndex)
    else if (typeInfo?.id === 'gantt') gantt = buildGanttGraph(lines, headerIndex)
    else if (typeInfo && LINE_ITEM_CONFIGS[typeInfo.id]) lineItems = buildLineItemsGraph(lines, headerIndex, typeInfo.id)
  } catch {
    // a failed projection degrades that diagram to render-only
  }
  return { code, lines, headerIndex, typeInfo, flowchart, sequence, state, classGraph, er, pie, gantt, lineItems, json }
}

export interface OpResult extends CompiledOp {
  idRemap: IdRemap
}

function rowIds(result: ParseResult) {
  return rows(result).map(row => row.entityId)
}

function restoreRows(result: ParseResult, ids: string[]) {
  rows(result).forEach((row, i) => { row.entityId = ids[i] })
}

export interface Transaction {
  idChanges: IdRemap
  sourceReplaced: boolean
  rowsBefore: string[]
  rowsAfter: string[]
  edits: TextEdit[]
  inverse: TextEdit[]
  origin: Origin
  selectionBefore: string[]
  selectionAfter: string[]
  time: number
  moved?: boolean
}

export interface ChangeEvent {
  idRemap: IdRemap
  sourceReplaced: boolean
  code: string
  edits: TextEdit[]
  origin: Origin
  result: ParseResult
}

export interface SelectionEvent {
  entityIds: string[]
  spans: Span[]
  origin: Origin
}

type EventMap = {
  external: string
  historyChange: { canUndo: boolean; canRedo: boolean }
  change: ChangeEvent
  selectionChange: SelectionEvent
  diagnostics: Diagnostic[]
}

type Listener<T> = (payload: T) => void

declare function queueMicrotask(callback: () => void): void

export interface StagedWrite {
  current(): boolean
  cancel(reason: 'undo' | { external: string }): void
  replay(): boolean
  rebase?(before: ParseResult, change: ChangeEvent): void
  followsExternal?(): boolean
}

const NAMED = /^(node|subgraph|participant|class|state|entity):/

type DeferredRedo = Pick<StagedWrite, 'replay' | 'rebase'> & { order: number }

function deferred(order: number, write: StagedWrite): DeferredRedo {
  return { order, replay: () => write.replay(), rebase: write.rebase && ((before, change) => write.rebase!(before, change)) }
}

export interface EditSession {
  previewResult(op: EditorOp | null): ParseResult | null
  preview(op: EditorOp | null): string | null
  update(op: EditorOp | null): OpResult | null
  commit(): boolean
  abort(): boolean
}

export interface EditorOptions {
  code?: string
  /** coalesce window for merging consecutive code-typing undo entries, ms */
  coalesceMs?: number
}

/**
 * Headless bidirectional Mermaid editor.
 * Text is the single source of truth; every mutation funnels through text edits.
 */
export class MermaidWysiwygEditor {
  private editVersion = 0
  private drafting = false
  private nextRow: number
  private _code: string
  private _result: ParseResult
  private _selection: string[] = []
  private undoStack: Transaction[] = []
  private redoStack: (Transaction | DeferredRedo)[] = []
  private readonly staged = new Map<StagedWrite, number>()
  private readonly unchecked = new WeakMap<Transaction, { write: StagedWrite; order: number }>()
  private nextOrder = 0
  private replaying?: number
  private publishing?: number
  private historyScheduled = false
  private isolating = 0
  private readonly isolated: unknown[] = []
  private listeners: { [K in keyof EventMap]: Set<Listener<EventMap[K]>> } = {
    external: new Set(),
    historyChange: new Set(),
    change: new Set(),
    selectionChange: new Set(),
    diagnostics: new Set(),
  }
  private coalesceMs: number
  private _diagnostics: Diagnostic[] = []

  constructor(options: EditorOptions = {}) {
    this._code = options.code ?? 'flowchart TD\n  A[Start] --> B[End]'
    this.coalesceMs = options.coalesceMs ?? 750
    this._result = parse(this._code)
    this.nextRow = this._result.lines.length
  }

  get code(): string {
    return this._code
  }

  get result(): ParseResult {
    return this._result
  }

  get selection(): string[] {
    return this._selection
  }

  get diagnostics(): Diagnostic[] {
    return this._diagnostics
  }

  stageWrite(write: StagedWrite) {
    const replayed = this.replaying !== undefined
    const order = this.replaying ?? ++this.nextOrder
    this.staged.set(write, order)
    this.notifyHistory()
    const release = () => {
      if (this.staged.delete(write)) this.notifyHistory()
    }
    let published: Transaction | undefined
    let replaced: Transaction | undefined
    let redo: (Transaction | DeferredRedo)[] = []
    let redoAfter: (Transaction | DeferredRedo)[] = []
    return {
      release: () => {
        if (replayed && this.staged.has(write)) this.dropRecordedRedos()
        release()
      },
      publish: <T>(apply: () => T, options: { unchecked?: boolean } = {}): T | null => {
        if (this.staged.get(write) !== order || !write.current()) return null
        release()
        this.publishing = order
        const top = this.undoStack.at(-1)
        const depth = this.undoStack.length
        const before = this.redoStack
        try {
          return apply()
        } finally {
          this.publishing = undefined
          const next = this.undoStack.at(-1)
          if (options.unchecked && next && next !== top && this.undoStack.length >= depth) {
            published = next
            replaced = this.undoStack.length === depth ? top : undefined
            redo = before
            redoAfter = [...this.redoStack]
            this.unchecked.set(next, { write, order })
          }
        }
      },
      confirm: () => {
        if (published) this.unchecked.delete(published)
      },
      takeBack: (prepare?: () => void): boolean => {
        const txn = published
        const newest = !!txn && this.undoStack.at(-1) === txn && (txn.moved || (this.redoStack.length === redoAfter.length &&
          this.redoStack.every((entry, i) => entry === redoAfter[i])))
        if (!txn || !newest) return false
        prepare?.()
        const earlier = txn.moved ? undefined : replaced
        this.undoStack.pop()
        if (earlier) this.undoStack.push(earlier)
        this.unchecked.delete(txn)
        published = undefined
        this.redoStack = txn.moved ? [] : redo
        this.revert(txn, earlier)
        this.notifyHistory()
        return true
      },
    }
  }

  private dropRecordedRedos() {
    this.redoStack = this.redoStack.filter(entry => 'order' in entry)
  }

  private laterRedos(order: number) {
    return this.redoStack.filter((entry): entry is DeferredRedo => 'order' in entry && entry.order > order)
  }

  private branchHistory(before: ParseResult, change: ChangeEvent) {
    const later = this.publishing === undefined ? [] : this.laterRedos(this.publishing)
    this.publishing = undefined
    this.redoStack = later
    for (const entry of later) entry.rebase?.(before, change)
  }

  private moveHistory(code: string, edits: TextEdit[]) {
    this.redoStack = []
    let past: TextEdit[] | null = edits
    for (let i = this.undoStack.length - 1; i >= 0; i--) {
      const step = this.undoStack[i]
      const own = step.inverse
      if (past.length === 1) past = [slideClear(code, past[0], own)]
      const split = past.some(other => own.some(edit => touchesWord(code, edit, other)))
      const moved = split ? null : moveEdits(own, past, 'after')
      past = moveEdits(past, own, 'before')
      if (!moved || !past) {
        this.undoStack = this.undoStack.slice(i + 1)
        return
      }
      code = applyEdits(code, own).text
      step.inverse = moved
      step.moved = true
    }
  }

  private travel(step: Transaction, back: boolean) {
    for (const other of [...this.undoStack, ...this.redoStack]) if (!('order' in other)) other.moved = true
    const edits = back ? step.inverse : step.edits
    const { text } = applyEdits(this._code, edits)
    const before = this._result
    const { result, idRemap } = this.reparse(text, edits)
    this.editVersion++
    this._code = text
    this._result = result
    for (const [id, next] of step.idChanges) {
      const [from, to] = back ? [next, id] : [id, next]
      if (from && to && NAMED.test(from) && idRemap.has(from) && this.entityExists(to)) idRemap.set(from, to)
    }
    this._selection = remapIds(this._selection, idRemap)
    this.emit('change', { code: text, edits, origin: 'history', result, idRemap,
      sourceReplaced: step.sourceReplaced && sourceReplaced(before, result, edits) })
    this.emit('selectionChange', { entityIds: this._selection, spans: this.selectionSpans(), origin: 'history' })
  }

  private notifyHistory() {
    if (this.historyScheduled || !this.listeners.historyChange.size) return
    this.historyScheduled = true
    void Promise.resolve().then(() => {
      this.historyScheduled = false
      this.emit('historyChange', { canUndo: this.canUndo, canRedo: this.canRedo })
    })
  }

  private newestWrite() {
    let newest: { write: StagedWrite; order: number } | undefined
    for (const [write, order] of this.staged) if (write.current()) newest = { write, order }
    return newest
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0 || !!this.newestWrite()
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0 && !this.newestWrite()
  }

  on<K extends keyof EventMap>(event: K, fn: Listener<EventMap[K]>): () => void {
    this.listeners[event].add(fn as never)
    return () => this.listeners[event].delete(fn as never)
  }

  /**
   * Run canvas work during which a listener that throws stops neither the work
   * nor the other listeners; its error is thrown again from a microtask.
   */
  isolateListeners<T>(run: () => T): T {
    this.isolating++
    try {
      return run()
    } finally {
      if (--this.isolating === 0) {
        for (const error of this.isolated.splice(0)) queueMicrotask(() => { throw error })
      }
    }
  }

  private emit<K extends keyof EventMap>(event: K, payload: EventMap[K]) {
    if (event === 'change') this.notifyHistory()
    const errors: unknown[] = []
    for (const fn of this.listeners[event]) {
      try {
        fn(payload)
      } catch (error) {
        errors.push(error)
      }
    }
    if (!errors.length) return
    if (this.isolating) this.isolated.push(...errors)
    else throw errors[0]
  }

  setDiagnostics(diags: Diagnostic[]) {
    this._diagnostics = diags
    this.emit('diagnostics', diags)
  }

  /** Apply raw text edits (the only mutation primitive). */
  applyEdits(edits: TextEdit[], origin: Origin = 'api'): void {
    this.apply(edits, origin)
  }

  private apply(edits: TextEdit[], origin: Origin, options: {
    created?: string[]; op?: EditorOp; prepared?: { result: ParseResult; idRemap: IdRemap }
  } = {}): IdRemap | null {
    const { created, op } = options
    const { text, inverse } = applyEdits(this._code, edits)
    const before = this._result
    if (text === this._code) {
      return !op || matchesLabel(op, before, { edits, created }) ? identity(before) : null
    }
    if (op && writesEntityInFormula(this._code, text)) return null
    const nextRow = this.nextRow
    const { result, idRemap } = options.prepared ?? this.reparse(text, edits, created, op)
    if (op && !matchesLabel(op, result, { edits, created })) {
      this.nextRow = nextRow
      return null
    }
    const replaced = !op && !options.prepared && sourceReplaced(before, result, edits)
    const selectionBefore = [...this._selection]
    this.editVersion++
    this._code = text
    this._result = result
    const select = op?.type === 'addNode' ? created?.slice(0, 1) : created
    this._selection = select?.length ? select.filter(id => this.entityExists(id)) : remapIds(selectionBefore, idRemap)
    const change = { code: text, edits, origin, result, idRemap, sourceReplaced: replaced }
    const outside = origin === 'external' && !this.drafting
    if (outside) this.moveHistory(before.code, edits)
    else this.undoStack.push({
      idChanges: changedIds(idRemap),
      sourceReplaced: replaced,
      rowsBefore: rowIds(before),
      rowsAfter: rowIds(result),
      edits,
      inverse,
      origin,
      selectionBefore,
      selectionAfter: [...this._selection],
      time: Date.now(),
    })
    if (!outside) this.branchHistory(before, change)
    this.emit('change', change)
    if (created?.length || selectionBefore.some((id, i) => this._selection[i] !== id)) {
      this.emit('selectionChange', { entityIds: this._selection, spans: this.selectionSpans(), origin })
    }
    return idRemap
  }

  /** Replace the whole document; computes a minimal diff for history. */
  setCode(newCode: string, origin: Origin = 'code'): void {
    if (origin !== 'external') return this.replaceCode(newCode, origin)
    if (this.staged.size) this.notifyHistory()
    const failures: unknown[] = []
    for (const write of [...this.staged.keys()]) {
      if (write.followsExternal?.()) continue
      this.staged.delete(write)
      try {
        write.cancel({ external: newCode })
      } catch (error) {
        failures.push(error)
      }
    }
    try {
      this.emit('external', newCode)
    } catch (error) {
      failures.push(error)
    }
    this.replaceCode(newCode, origin)
    if (failures.length) throw failures[0]
  }

  private replaceCode(newCode: string, origin: Origin): void {
    const diff = diffText(this._code, newCode)
    if (!diff) return
    const text = newCode
    const now = Date.now()
    // coalesce rapid typing into one undo entry
    const last = this.undoStack[this.undoStack.length - 1]
    if (
      origin === 'code' &&
      last &&
      last.origin === 'code' &&
      now - last.time < this.coalesceMs &&
      this.redoStack.length === 0
    ) {
      // extend previous txn so one undo step reverts the whole typing burst:
      // recompute forward (beforeLast → new) and backward (new → beforeLast).
      const beforeLast = applyEdits(this._code, last.inverse).text
      const forward = diffText(beforeLast, text)
      const back = diffText(text, beforeLast)
      this.editVersion++
      last.edits = forward ? [forward] : []
      last.inverse = back ? [back] : []
      last.time = now
      const before = this._result
      this._code = text
      const { result, idRemap } = this.reparse(text, [diff])
      this._result = result
      const replaced = sourceReplaced(before, this._result, [diff])
      last.idChanges = extendChanges(last.idChanges, idRemap)
      last.sourceReplaced ||= replaced
      const previous = this._selection
      this._selection = remapIds(previous, idRemap)
      last.rowsAfter = rowIds(this._result)
      last.selectionAfter = [...this._selection]
      this.emit('change', { code: text, edits: [diff], origin, result: this._result, idRemap, sourceReplaced: replaced })
      if (previous.some((id, i) => this._selection[i] !== id)) {
        this.emit('selectionChange', { entityIds: this._selection, spans: this.selectionSpans(), origin })
      }
      return
    }
    this.apply([diff], origin)
  }

  private reparse(text: string, edits: TextEdit[], created?: string[], op?: EditorOp) {
    const before = this._result
    const result = parse(text)
    if (result.typeInfo?.id !== before.typeInfo?.id) {
      this.nextRow = Math.max(this.nextRow, result.lines.length)
      return { result, idRemap: remap(before, result, edits, op, created) }
    }
    const retained = new Map<number, { id: string; renew: boolean }>()
    if (rows(before).length) {
      const lines = matchLines(before, result, edits, !!op)
      for (const row of rows(before)) {
        const index = lines.get(row.lineIndex)
        if (index === undefined) continue
        const line = before.lines[row.lineIndex]
        const renew = !op && index === row.lineIndex &&
          edits.some(e => e.start <= line.start && e.end >= line.end && e.text.includes('\n'))
        retained.set(index, { id: row.entityId, renew })
      }
    }
    const positional = created?.slice()
    for (const row of rows(result)) {
      const id = row.entityId
      const old = retained.get(row.lineIndex)
      const prefix = id.slice(0, id.lastIndexOf(':') + 1)
      row.entityId = old && !old.renew && old.id.startsWith(prefix) ? old.id : prefix + this.nextRow++
      const index = positional?.indexOf(id) ?? -1
      if (created && index >= 0) created[index] = row.entityId
    }
    const idRemap = remap(before, result, edits, op, created)
    for (const row of rows(result)) {
      const old = retained.get(row.lineIndex)
      if (old?.renew) idRemap.set(old.id, row.entityId)
    }
    return { result, idRemap }
  }

  undo(): boolean {
    const pending = this.newestWrite()
    if (pending) {
      const { write, order } = pending
      const later = this.laterRedos(order)
      this.staged.delete(write)
      write.cancel('undo')
      this.redoStack = [...later, deferred(order, write)]
      this.notifyHistory()
      return true
    }
    const txn = this.undoStack.pop()
    if (!txn) return false
    const unchecked = this.unchecked.get(txn)
    this.redoStack.push(unchecked ? deferred(unchecked.order, unchecked.write) : txn)
    if (txn.moved) txn.edits = applyEdits(this._code, txn.inverse).inverse
    this.revert(txn)
    unchecked?.write.cancel('undo')
    return true
  }

  private revert(txn: Transaction, then?: Transaction) {
    if (txn.moved) return this.travel(txn, true)
    this.editVersion++
    // txn.inverse maps after→before; txn.edits stays valid for redo once we're back at "before"
    const after = this._result
    const { text: opening } = applyEdits(this._code, txn.inverse)
    const text = then ? applyEdits(opening, then.edits).text : opening
    const edits = then ? composeEdits(this._code, text, [txn.inverse, then.edits]) : txn.inverse
    const openingResult = parse(opening)
    restoreRows(openingResult, txn.rowsBefore)
    const back = invert(after, compose(identity(openingResult), txn.idChanges))
    this._code = text
    this._result = then ? parse(text) : openingResult
    if (then) restoreRows(this._result, then.rowsAfter)
    const idRemap = then ? compose(back, then.idChanges) : back
    this._selection = (then ? then.selectionAfter : txn.selectionBefore).filter((id) => this.entityExists(id))
    this.emit('change', { code: text, edits, origin: 'history', result: this._result, idRemap, sourceReplaced: txn.sourceReplaced })
    this.emit('selectionChange', { entityIds: this._selection, spans: this.selectionSpans(), origin: 'history' })
  }

  redo(): boolean {
    if (this.newestWrite()) return false
    const txn = this.redoStack.pop()
    if (!txn) return false
    if ('replay' in txn) {
      this.replaying = txn.order
      try {
        const replayed = txn.replay()
        if (!replayed) this.dropRecordedRedos()
        return replayed
      } finally {
        this.replaying = undefined
        this.notifyHistory()
      }
    }
    if (txn.moved) {
      txn.inverse = applyEdits(this._code, txn.edits).inverse
      this.undoStack.push(txn)
      this.travel(txn, false)
      return true
    }
    const idRemap = compose(identity(this._result), txn.idChanges)
    this.editVersion++
    const { text } = applyEdits(this._code, txn.edits)
    this.undoStack.push(txn)
    this._code = text
    this._result = parse(text)
    restoreRows(this._result, txn.rowsAfter)
    this._selection = txn.selectionAfter.filter((id) => this.entityExists(id))
    this.emit('change', { code: text, edits: txn.edits, origin: 'history', result: this._result, idRemap, sourceReplaced: txn.sourceReplaced })
    this.emit('selectionChange', { entityIds: this._selection, spans: this.selectionSpans(), origin: 'history' })
    return true
  }

  /** Dispatch a semantic op (flowchart, sequence, or state). Returns created entity ids. */
  dispatch(op: EditorOp, origin: Origin = 'canvas'): OpResult | null {
    const { flowchart, sequence, state, classGraph, er, pie, gantt, lineItems, lines } = this._result
    let compiled: CompiledOp | null = null
    if (op.type === 'json.setScalar' || op.type === 'json.addProperty') {
      const node = this._result.json?.nodes.find(node => node.path === op.path)
      const edits = node && (op.type === 'json.setScalar' ? editJsonScalar(this._code, node, op.value) : addJsonProperty(this._code, node, op.key, op.value))
      const part = op.type === 'json.addProperty' ? jsonKeyPath(op.path, op.key) : ''
      compiled = edits ? { edits, ...(part ? { created: [`json:${part}`] } : {}) } : null
    } else if (op.type.startsWith('seq.')) {
      if (!sequence) return null
      compiled = compileSequenceOp({ code: this._code, lines, graph: sequence }, op as SequenceOp)
    } else if (op.type.startsWith('st.')) {
      if (!state) return null
      compiled = compileStateOp({ code: this._code, lines, graph: state }, op as StateOp)
    } else if (op.type.startsWith('cl.')) {
      if (!classGraph) return null
      compiled = compileClassOp({ code: this._code, lines, graph: classGraph }, op as ClassOp)
    } else if (op.type.startsWith('er.')) {
      if (!er) return null
      compiled = compileErOp({ code: this._code, lines, graph: er }, op as ErOp)
    } else if (op.type.startsWith('pie.')) {
      if (!pie) return null
      compiled = compilePieOp({ code: this._code, lines, graph: pie }, op as PieOp)
    } else if (op.type.startsWith('gantt.')) {
      if (!gantt) return null
      compiled = compileGanttOp({ code: this._code, lines, graph: gantt }, op as GanttOp)
    } else if (op.type.startsWith('li.')) {
      if (!lineItems) return null
      compiled = compileLineItemOp({ code: this._code, lines, graph: lineItems }, op as LineItemOp)
    } else {
      if (!flowchart) return null
      compiled = compileFlowchartOp({ code: this._code, lines, graph: flowchart }, op as FlowchartOp)
    }
    if (!compiled) return null
    const edits = compiled.edits.flatMap(({ start, end, text }) => {
      const change = diffText(this._code.slice(start, end), text)
      return change ? [{ start: start + change.start, end: start + change.end, text: change.text }] : []
    })
    const idRemap = this.apply(edits, origin, { created: compiled.created, op })
    return idRemap && { ...compiled, edits, idRemap }
  }

  beginEdit(origin: Origin = 'canvas'): EditSession {
    const version = ++this.editVersion
    const opening = this.draft()
    const redo = this.redoStack
    let pending: Transaction | undefined

    const update = (op: EditorOp | null): OpResult | null => {
      if (this.editVersion !== version) return null
      const preview = op ? opening.draft() : opening
      const result = op ? preview.dispatch(op, origin) : { edits: [], idRemap: identity(opening.result) }
      if (!result) return null
      if (preview.code === this.code) return { edits: [], idRemap: identity(this.result) }
      const idRemap = pending
        ? compose(invert(this.result, compose(identity(opening.result), pending.idChanges)), result.idRemap)
        : result.idRemap
      const next = preview.undoStack[0]
      const edits = composeEdits(this.code, preview.code, [pending?.inverse ?? [], next?.edits ?? []])
      const outside = origin === 'external' && !this.drafting
      if (pending && !outside) this.undoStack.pop()
      if (next && !outside) this.undoStack.push(next)
      pending = next
      const before = this.result
      this._code = preview.code
      this._result = preview.result
      this.nextRow = preview.nextRow
      const changed = this.selection.length !== preview.selection.length ||
        this.selection.some((id, i) => id !== preview.selection[i])
      this._selection = [...preview.selection]
      const change = { code: this.code, edits, origin, result: this.result, idRemap, sourceReplaced: false }
      if (outside) this.moveHistory(before.code, edits)
      else if (next) this.branchHistory(before, change)
      else this.redoStack = redo
      this.emit('change', change)
      if (changed && this.editVersion === version) {
        this.emit('selectionChange', { entityIds: this.selection, spans: this.selectionSpans(), origin })
      }
      return { ...result, edits, idRemap }
    }
    const commit = () => {
      if (this.editVersion !== version) return false
      this.editVersion++
      return true
    }
    const previewResult = (op: EditorOp | null) => {
      if (this.editVersion !== version) return null
      return op ? opening.previewResult(op) : opening.result
    }
    return {
      previewResult,
      preview: op => previewResult(op)?.code ?? null,
      update,
      commit,
      abort: () => update(null) !== null && commit(),
    }
  }

  private draft() {
    const ed = new MermaidWysiwygEditor({ code: this.code })
    restoreRows(ed.result, rowIds(this.result))
    ed.nextRow = this.nextRow
    ed._selection = [...this.selection]
    ed.drafting = true
    return ed
  }

  private publish(ed: MermaidWysiwygEditor, origin: Origin, created?: string[]): OpResult {
    if (this.code === ed.code) return { edits: [], idRemap: identity(this.result) }
    const edits = composeEdits(this.code, ed.code, ed.undoStack.map(txn => txn.edits))
    this.nextRow = ed.nextRow
    const idRemap = ed.undoStack.map(txn => txn.idChanges).reduce<IdRemap>(compose, identity(this.result))
    this.apply(edits, origin, { created, prepared: { result: ed.result, idRemap } })
    return { edits, created, idRemap }
  }

  preview(op: EditorOp): string | null {
    return this.previewResult(op)?.code ?? null
  }

  previewResult(op: EditorOp): ParseResult | null {
    const ed = this.draft()
    return ed.dispatch(op) ? ed.result : null
  }

  previewBatch(ops: readonly EditorOp[]): string | null {
    return this.batch(ops, 'canvas')?.ed.code ?? null
  }

  private batch(ops: readonly EditorOp[], origin: Origin) {
    const ed = this.draft()
    let created: string[] = []
    for (const op of ops) {
      const result = ed.dispatch(op, origin)
      if (!result) return null
      created = remapIds(created, result.idRemap)
      if (result.created) created.push(...op.type === 'addNode' ? result.created.slice(0, 1) : result.created)
    }
    return { ed, created: [...new Set(created)] }
  }

  dispatchBatch(ops: readonly EditorOp[], origin: Origin = 'canvas'): OpResult | null {
    const batch = this.batch(ops, origin)
    return batch && this.publish(batch.ed, origin, batch.created)
  }

  private deletion(id: string): EditorOp | null {
    if (id.startsWith('edge:')) return { type: 'deleteEdge', edgeId: id }
    if (id.startsWith('node:')) return { type: 'deleteNode', id: id.slice(5) }
    if (id.startsWith('event:')) return { type: 'seq.deleteEvent', eventId: id }
    if (id.startsWith('participant:')) {
      return { type: 'seq.deleteParticipant', id: id.slice(12) }
    }
    if (id.startsWith('trans:')) return { type: 'st.deleteTransition', transId: id }
    if (id.startsWith('note:')) return { type: 'st.deleteNote', noteId: id }
    if (id.startsWith('state:')) return { type: 'st.deleteState', id: id.slice(6) }
    if (id.startsWith('rel:')) return { type: 'cl.deleteRelation', relId: id }
    if (id.startsWith('class:')) return { type: 'cl.deleteClass', id: id.slice(6) }
    if (id.startsWith('erel:')) return { type: 'er.deleteRelation', relId: id }
    if (id.startsWith('entity:')) return { type: 'er.deleteEntity', id: id.slice(7) }
    if (id.startsWith('slice:')) return { type: 'pie.deleteSlice', sliceId: id }
    if (id.startsWith('task:')) return { type: 'gantt.deleteTask', taskId: id }
    if (id.startsWith('item:')) return { type: 'li.deleteItem', itemId: id }
    return null
  }

  private previewDeletion(entityIds: readonly string[]) {
    const ed = this.draft()
    const priority = (id: string) => /^(edge|event|trans|rel|erel):/.test(id) ? 1 : 0
    const position = (id: string) => this.entityRanges(id)[0]?.start ?? -1
    if (entityIds.some(id => !this.entityExists(id))) return null
    const ids = [...new Set(entityIds)].filter(id => this.deletion(id) !== null)
      .sort((a, b) => priority(a) - priority(b) || position(b) - position(a))
    if (!ids.length) return null
    let remaining = ids
    while (remaining.length) {
      const op = ed.deletion(remaining[0])
      const result = op && ed.dispatch(op)
      if (!result) return null
      remaining = remapIds(remaining.slice(1), result.idRemap)
    }
    return ed.code === this.code ? null : ed
  }

  previewDelete(entityIds: readonly string[]): string | null {
    return this.previewDeletion(entityIds)?.code ?? null
  }

  canDeleteEntities(entityIds: readonly string[]): boolean {
    return this.previewDeletion(entityIds) !== null
  }

  deleteEntities(entityIds: readonly string[], origin: Origin = 'canvas'): OpResult | null {
    const ed = this.previewDeletion(entityIds)
    return ed && this.publish(ed, origin)
  }

  entityExists(id: string): boolean {
    const fg = this._result.flowchart
    if (fg) {
      if (id.startsWith('node:')) return fg.nodeById.has(id.slice(5))
      if (id.startsWith('edge:')) return fg.edges.some((e) => e.entityId === id)
      if (id.startsWith('subgraph:')) return fg.subgraphs.some((s) => s.entityId === id)
    }
    const sg = this._result.sequence
    if (sg) {
      if (id.startsWith('participant:')) return sg.participantById.has(id.slice(12))
      if (id.startsWith('event:')) return sg.events.some((e) => e.entityId === id)
    }
    const st = this._result.state
    if (st) {
      if (id.startsWith('note:')) return st.notes.some(n => n.entityId === id)
      if (id.startsWith('state:')) return st.stateById.has(id.slice(6))
      if (id.startsWith('trans:')) return st.transitions.some((t) => t.entityId === id)
    }
    const cg = this._result.classGraph
    if (cg) {
      if (id.startsWith('class:')) return cg.classById.has(id.slice(6))
      if (id.startsWith('rel:')) return cg.relations.some((r) => r.entityId === id)
    }
    const er = this._result.er
    if (er) {
      if (id.startsWith('entity:')) return er.entityById.has(id.slice(7))
      if (id.startsWith('erel:')) return er.relations.some((r) => r.entityId === id)
    }
    const pie = this._result.pie
    if (pie && id.startsWith('slice:')) return pie.slices.some((s) => s.entityId === id)
    const gantt = this._result.gantt
    if (gantt && id.startsWith('task:')) return gantt.tasks.some((t) => t.entityId === id)
    const li = this._result.lineItems
    if (li && id.startsWith('item:')) return li.items.some((i) => i.entityId === id)
    if (id.startsWith('json:')) return !!this._result.json?.nodes.some(node => node.path === id.slice(5))
    return false
  }

  setSelection(entityIds: string[], origin: Origin = 'api'): void {
    const filtered = entityIds.filter((id) => this.entityExists(id))
    const same = filtered.length === this._selection.length && filtered.every((id, i) => id === this._selection[i])
    if (same) return
    this._selection = filtered
    this.emit('selectionChange', { entityIds: filtered, spans: this.selectionSpans(), origin })
  }

  clearSelection(origin: Origin = 'api'): void {
    this.setSelection([], origin)
  }

  selectionSpans(): Span[] {
    return this._selection.flatMap((id) => this.entityRanges(id))
  }

  entityRanges(id: string): Span[] {
    if (id.startsWith('json:')) {
      const node = this._result.json?.nodes.find(node => node.path === id.slice(5))
      return node ? [{ start: node.start, end: node.end }] : []
    }
    const { flowchart, sequence, state, classGraph, er, pie, gantt, lineItems, lines } = this._result
    if (flowchart) return entitySpans(flowchart, lines, id)
    if (sequence) return sequenceEntitySpans(sequence, lines, id)
    if (state) return stateEntitySpans(state, lines, id)
    if (classGraph) return classEntitySpans(classGraph, lines, id)
    if (er) return erEntitySpans(er, lines, id)
    if (pie) return pieEntitySpans(pie, lines, id)
    if (gantt) return ganttEntitySpans(gantt, lines, id)
    if (lineItems) return lineItemSpans(lineItems, lines, id)
    return []
  }

  /** Entity at a text offset (for code-cursor → canvas selection sync). */
  entityAt(offset: number): string | null {
    const node = this._result.json?.nodes.filter(node => offset >= node.start && offset < node.end).at(-1)
    if (node) return `json:${node.path}`
    const { flowchart, sequence, state, classGraph, er, pie, gantt, lineItems, lines } = this._result
    if (flowchart) return entityAtOffset(flowchart, offset)
    if (sequence) return sequenceEntityAt(sequence, lines, offset)
    if (state) return stateEntityAt(state, lines, offset)
    if (classGraph) return classEntityAt(classGraph, lines, offset)
    if (er) return erEntityAt(er, lines, offset)
    if (pie) return pieEntityAt(pie, lines, offset)
    if (gantt) return ganttEntityAt(gantt, lines, offset)
    if (lineItems) return lineItemAt(lineItems, lines, offset)
    return null
  }
}
