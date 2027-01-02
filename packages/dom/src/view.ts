import { CanvasEditor, type CanvasDiagram } from './diagram'
import { DiagramOverview } from './overview'
import { certainIds, applyEdits, mapOffset, parseSankeyRow, sameContextualLabel } from '@visimer/core/base'
import type {
  MermaidWysiwygEditor,
  Diagnostic,
  EdgeArrow,
  EdgeLine,
  EditSession,
  EditorOp,
  ErAttributeCell,
  IdRemap,
  OpResult,
  ParseResult,
  SequenceGraph,
  ShapeId,
  TextEdit,
} from '@visimer/core'
import { markHatching, type Correlation, type SequenceCorrelation } from './correlate'
import {
  correlateDiagram, correlateEvents, drawnItems, drawnPieces, drawnText, limitedCaption, matchesWrappedText, pressedValue, ROW, showsLabel, wholeLabel,
} from './drawn-label'
import {
  handledClicks,
  Popover,
  POPOVER_CSS,
  type PopoverAction,
} from './popover'
import { ICONS } from './icons'
import { mermaidAdapter, validateSource, type RendererAdapter } from './renderer'
import { failure, publishDiagnostics, warnings, withWarnings } from './diagnostics'
import { renderedMermaidMajor } from './mermaid-version'
import {
  drawnForm, drawnMarkdownAgrees, drawnTags, drawsEmphasis, editShownTags, holdsWhole, isMarkdown, markdownCheck, labelText, literalLabelText, markdownSource, populateFromDrawing, populateLabel, readLabel, readsDrawnMarkdown, visibleText, withoutTags,
  type LabelMode,
} from './label-content'
import { transplantGeometry } from './live-layout'
import { dropTrailingSpace, hangTrailingSpace, HeldCaret, isCompositionKey, PendingLabel, QueuedLabel } from './pending-label'
import { LabelHistory } from './label-history'
import { boundary, caretPoint, endPoint, placeSelection, readSelection, type CaretSelection } from './caret'
import { PressHistory } from './press-history'
import { hostScale, screenMatrix } from './screen-matrix'
import { hasInlineCaption } from './inline-caption'
import { arrivals, CanvasWrites, type FlushMode, type PickedSelection, type WriteOptions } from './canvas-writes'
import { LIVE_COMMIT_MS } from './live-commit'
import { longestBlock, previewPace } from './preview-pace'
import { ownFill, WaitingLabel } from './waiting-label'
import { alreadyApplied, applyEdit, remapSelection, type CanvasEdit } from './canvas-edit'
import { certainEventFrames } from './eventmodeling-identity'
import { keepZenUmlFormatting, sameZenUmlTarget } from './zenuml-target'
import { sameContextOwner } from './classic-insertion-scope'
import { isSingleRadarRow } from './radar-delete'

interface RowTarget {
  line: number
  read(result: ParseResult, line: number): string | null
}

function injectAnimationKeyframes(svg: SVGElement): void {
  if ((renderedMermaidMajor(svg) ?? 0) >= 13 || !svg.querySelector('[style*="vsmr-flow"]')) return
  if (svg.querySelector('style[data-vsmr-flow]')) return
  const doc = svg.ownerDocument
  const style = doc.createElementNS('http://www.w3.org/2000/svg', 'style')
  style.setAttribute('data-vsmr-flow', '')
  style.textContent = '@keyframes vsmr-flow { to { stroke-dashoffset: -16; } }'
  svg.insertBefore(style, svg.firstChild)
}

export interface MermaidLike {
  initialize(config: Record<string, unknown>): void
  render(id: string, code: string, container?: Element): Promise<{ svg: string; bindFunctions?: (el: Element) => void }>
  parse(code: string, options?: Record<string, unknown>): Promise<unknown>
}

export type Tool = 'select' | 'connect'

type RenderedDiagram = Awaited<ReturnType<MermaidLike['render']>>

function insertDiagram(host: HTMLElement, diagram: RenderedDiagram, renderer: RendererAdapter) {
  const parsed = host.ownerDocument.createElement('div')
  parsed.innerHTML = diagram.svg
  const svg = parsed.querySelector('svg')
  if (!svg) return null
  host.replaceChildren(...parsed.childNodes)
  if (renderer.id === 'mermaid' && (renderedMermaidMajor(svg) ?? 0) >= 13) diagram.bindFunctions?.(host)
  return svg
}

export interface ViewHooks {
  /** return true to suppress the built-in inline label editor */
  onEntityDoubleClick?: (entityId: string) => boolean | void
  onEntityClick?: (entityId: string, event: MouseEvent) => void
}

interface ViewSettings {
  editor: MermaidWysiwygEditor
  container: HTMLElement
  debounceMs?: number
  readOnly?: boolean
  panZoom?: boolean
  /** CSS color for selection/hover/ghost-edge chrome */
  accentColor?: string
  /** kind of edge created by drag-to-connect */
  defaultEdge?: { line?: EdgeLine; arrowEnd?: EdgeArrow }
  hooks?: ViewHooks
}

export interface ViewOptions extends ViewSettings {
  mermaid: MermaidLike
  /** merged into mermaid.initialize; e.g. { theme: 'dark' } */
  mermaidConfig?: Record<string, unknown>
  renderer?: never
}

export interface RendererViewOptions extends ViewSettings {
  renderer: RendererAdapter
  mermaid?: never
  mermaidConfig?: never
}

type InPlaceOutcome = 'commit' | 'revert' | 'stop'

type LabelSubmission = {
  input: HTMLElement
  refused: boolean
  since?: number
  cancels?: number
  interrupted?: boolean
}

const RESUBMIT_LIMIT = { cancels: 2, ms: 1000 }

type AnchorPick = { entityId: string; index: number; point?: { x: number; y: number }; value?: boolean; relatedId?: string; packet?: boolean; radar?: boolean; sankeyName?: string }

interface Tap {
  target?: Element
  receiver?: QueuedLabel
  down: Pick<PointerEvent, 'timeStamp' | 'pointerType' | 'clientX' | 'clientY'>
  pick: AnchorPick
  redrawn: boolean
  drawing?: SVGSVGElement | null
}

const DOUBLE_PRESS_MS = 400
const REDRAWN_DOUBLE_PRESS_MS = 500
const REDOUBLED_CLICK_MS = 2000

function nearTap(previous: Tap | null, down: Pick<PointerEvent, 'timeStamp' | 'pointerType' | 'clientX' | 'clientY'>, limit = DOUBLE_PRESS_MS): previous is Tap {
  return !!previous && previous.down.pointerType === down.pointerType && down.timeStamp - previous.down.timeStamp < limit &&
    Math.hypot(down.clientX - previous.down.clientX, down.clientY - previous.down.clientY) <= 8
}

function followsTap(previous: Tap | null, down: PointerEvent, pick: AnchorPick, limit = DOUBLE_PRESS_MS) {
  return nearTap(previous, down, limit) && previous.pick.entityId === pick.entityId && previous.pick.index === pick.index
}

interface Adding {
  reason?: string
  follow?: (created: string | null) => void
}

interface QueuedEdit {
  input: QueuedLabel
  id: string | null
  line: boolean
  caption: string
  added?: boolean
}

interface DropSlot {
  y: number
  afterEvent: string | null
}

interface CanvasPress extends Tap {
  down: PointerEvent
  continued?: boolean
  previousTarget?: Element
  editing?: { input: QueuedLabel; hit: LabelHit | null; anchor?: number; native?: Element }
  button?: { title: string; panel: boolean; toolbar: Element }
  moved: boolean
  at?: PointerEvent
}

type ViewEventMap = {
  render: { ok: boolean; error?: string }
  toolChange: Tool
  selectionTargetChange: { entityId: string }
  connectPreview: { source: string | null }
}

const PHONE_QUERY = '(pointer: coarse) and ((max-width: 640px) or (max-height: 640px))'

const BASE_CSS = `
.mw-canvas { position: relative; overflow: auto; outline: none; }
.mw-canvas .mw-svg-host { user-select: none; -webkit-user-select: none; }
.mw-canvas .mw-svg-host [data-mw-selecting] { user-select: text; -webkit-user-select: text; }
.mw-canvas .mw-svg-host { min-height: 100%; display: flex; align-items: flex-start; justify-content: center; padding: 16px; box-sizing: border-box; }
.mw-canvas svg { max-width: 100%; height: auto; }
/* the selection glow is a drop-shadow that extends past the diagram's edges;
   svg defaults to overflow hidden and slices it flat at the viewBox bounds */
.mw-canvas .mw-svg-host svg { overflow: visible; }
.mw-canvas .mw-svg-host foreignObject p { margin: 0; padding: 0; font-size: inherit; font-family: inherit; font-weight: inherit; line-height: inherit; letter-spacing: inherit; text-align: inherit; color: inherit; }
.mw-canvas.mw-panzoom { overflow: clip; }
.mw-canvas.mw-exploring .mw-svg-host { touch-action: none; background-image: radial-gradient(color-mix(in srgb, currentColor 15%, transparent) 1px, transparent 1px); background-size: 17px 17px; }
.mw-canvas.mw-exploring { outline: 2px solid var(--mw-accent, #4671be); outline-offset: -2px; }
dialog.mw-expanded { position: fixed; margin: 0; padding: 0; border: 0; inset: 0; width: 100dvw; height: 100dvh; max-width: none; max-height: none; color: inherit; background: inherit; background-color: var(--mw-editor-bg, inherit); overscroll-behavior: contain; }
dialog.mw-expanded::backdrop { background: Canvas; }
html:has(dialog.mw-expanded[open]) { overflow: hidden; }
.mw-overview { position: absolute; z-index: 6; left: max(12px, env(safe-area-inset-left)); bottom: calc(54px + max(12px, env(safe-area-inset-bottom))); padding: 0; min-width: 44px; min-height: 44px; overflow: hidden; background: var(--mw-chrome-bg, Canvas); color: var(--mw-chrome-fg, CanvasText); border: 1px solid var(--mw-chrome-border, #8887); border-radius: 6px; cursor: crosshair; }
.mw-overview span, .mw-overview i { position: absolute; pointer-events: none; }
.mw-overview span { background: currentColor; opacity: .7; min-width: 2px; min-height: 2px; border-radius: 2px; }
.mw-overview i { border: 2px solid var(--mw-accent, #4671be); box-shadow: 0 0 0 150px #7774; }
.mw-canvas.mw-panzoom .mw-svg-host { position: absolute; inset: 0; display: block; padding: 0; min-height: 0; overflow: clip; }
.mw-canvas.mw-panzoom .mw-svg-host svg { position: absolute; left: 0; top: 0; max-width: none; height: auto; transform-origin: 0 0; }
.mw-canvas.mw-panzoom .mw-svg-host { cursor: grab; }
.mw-canvas.mw-panzoom.mw-panning .mw-svg-host { cursor: grabbing; }
.mw-canvas.mw-panzoom :is([data-mw-entity], [data-mw-line-of]) { cursor: pointer; }
.mw-zoom-controls { position: absolute; right: 10px; bottom: 10px; display: flex; gap: 4px; z-index: 6; }
.mw-zoom-btn { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; border-radius: 7px; border: 1px solid var(--mw-chrome-border, rgba(128,128,128,.35)); background: var(--mw-chrome-bg, rgba(24,24,27,.92)); color: var(--mw-chrome-fg, #e4e4e7); cursor: pointer; }
.mw-zoom-btn:hover { background: var(--mw-chrome-hover, rgba(63,63,70,.9)); }
.mw-zoom-btn svg { width: 14px; height: 14px; }
.mw-zoom-controls .mw-navigate { width: auto; padding: 0 10px; font: 500 13px system-ui; }
.mw-exploring .mw-navigate { border-color: var(--mw-accent, #4671be); }
@media ${PHONE_QUERY} {
  .mw-panzoom:not(.mw-exploring) .mw-popover, .mw-panzoom:not(.mw-exploring) .mw-lifeline-plus { display: none; }
  .mw-panzoom:not(.mw-exploring) > .mw-zoom-controls { inset: 0; align-items: end; justify-content: end; }
  .mw-panzoom:not(.mw-exploring) > .mw-zoom-controls > :not(.mw-navigate) { display: none; }
  .mw-panzoom:not(.mw-exploring) > .mw-zoom-controls .mw-navigate { margin: 10px max(10px, env(safe-area-inset-right)) max(10px, env(safe-area-inset-bottom)) 10px; touch-action: manipulation; }
  .mw-panzoom:not(.mw-exploring) > .mw-zoom-controls .mw-navigate::after { content: ''; position: absolute; inset: 0; }
}
.mw-canvas :is([data-mw-entity], [data-mw-line-of]) { cursor: pointer; touch-action: manipulation; }
.mw-canvas.mw-readonly :is([data-mw-entity], [data-mw-line-of]) { cursor: default; }
.mw-canvas.mw-tool-connect [data-mw-entity^="node:"] { cursor: crosshair; }
.mw-canvas [data-mw-entity]:not(foreignObject *, [data-mw-hatched]):hover, .mw-canvas [data-mw-hatched]:hover [data-mw-outline], .mw-canvas foreignObject:has([data-mw-entity]:hover) { filter: drop-shadow(0 0 3px var(--mw-accent, #6366f1)); }
/* The transparent hit overlay eats the hover on visible edge paths — restore
 * the drop-shadow on the sibling visible path when the overlay is hovered.
 * Overlay is placed BEFORE the visible path (insertBefore), so `+` matches. */
.mw-canvas [data-mw-hit-overlay]:hover + [data-mw-entity] { filter: drop-shadow(0 0 3px var(--mw-accent, #6366f1)); }
.mw-canvas .mw-selected:not(foreignObject *, [data-mw-hatched]), .mw-canvas [data-mw-hatched].mw-selected [data-mw-outline], .mw-canvas foreignObject:has(.mw-selected) { filter: drop-shadow(0 0 2px var(--mw-accent, #6366f1)) drop-shadow(0 0 5px var(--mw-accent, #6366f1)) !important; }
.mw-canvas .mw-ghost-edge { stroke: var(--mw-accent, #6366f1); stroke-width: 2; stroke-dasharray: 6 4; fill: none; pointer-events: none; }
.mw-canvas .mw-connect-source:not(foreignObject *, [data-mw-hatched]), .mw-canvas [data-mw-hatched].mw-connect-source [data-mw-outline], .mw-canvas foreignObject:has(.mw-connect-source) { filter: drop-shadow(0 0 5px var(--mw-accent, #6366f1)) !important; }
.mw-inplace-editor {
  position: absolute; z-index: 10; white-space: pre; outline: none;
  min-width: 1px; padding: 0; margin: 0; border-radius: 3px;
  caret-color: var(--mw-accent, #6366f1);
  box-shadow: 0 1.5px 0 0 var(--mw-accent, #6366f1);
  background: color-mix(in srgb, var(--mw-editor-bg, #fff) 35%, transparent);
}
.mw-inplace-editor.mw-full-caption {
  padding: 4px; box-sizing: border-box; width: min(320px, 100%); max-height: 100%; overflow: auto;
  white-space: pre-wrap; overflow-wrap: anywhere; font: 16px/1.4 sans-serif;
  background: var(--mw-editor-bg, Canvas); color: CanvasText;
}
.mw-canvas .mw-inplace-editor.mw-source-caption {
  width: max-content; text-align: center; white-space: break-spaces; overflow-wrap: anywhere;
}
.mw-error-badge {
  position: absolute; top: 8px; right: 8px; z-index: 5;
  font: 500 11px/1.4 ui-sans-serif, system-ui, sans-serif;
  background: #dc2626; color: #fff; border-radius: 6px; padding: 3px 8px;
  max-width: 60%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.mw-action-status:not(:empty) {
  position: absolute; bottom: 8px; left: 8px; z-index: 21; pointer-events: none;
  font: 500 13px/1.4 ui-sans-serif, system-ui, sans-serif;
  background: var(--mw-chrome-bg, #0a0a0a); color: var(--mw-chrome-fg, #fff);
  border-radius: 6px; padding: 6px 10px; max-width: 75%;
}
.mw-drop-indicator {
  position: absolute; left: 6%; right: 6%; height: 2.5px; z-index: 14;
  background: var(--mw-accent, #6366f1); border-radius: 2px; pointer-events: none;
  box-shadow: 0 0 6px var(--mw-accent, #6366f1);
}
.mw-canvas [contenteditable="true"] {
  outline: none; cursor: text; white-space: pre-wrap;
  caret-color: var(--mw-accent, #6366f1);
}
.mw-canvas [style*="--mw-trailing-space"]::after { content: ''; margin-left: var(--mw-trailing-space); }
@media (pointer: coarse) {
  .mw-zoom-controls { gap: 6px; right: max(12px, env(safe-area-inset-right)); bottom: max(12px, env(safe-area-inset-bottom)); }
  .mw-zoom-btn { width: 44px; height: 44px; border-radius: 9px; }
  .mw-zoom-btn svg { width: 17px; height: 17px; }
}
`

let styleInjected = false
const canvasEditors = new WeakMap<EventTarget, MermaidWysiwygEditor>()
const interactionTargets = new WeakMap<Element, { editor: MermaidWysiwygEditor; count: number }>()

interface OpeningLayout {
  code: string
  followFit: boolean
  scroll: { element: Element; top: number; left: number }[]
  svg: SVGSVGElement
  tx: number
  ty: number
  scale: number
}

function readLabelSnapshot(label: HTMLElement): string {
  return (label.innerHTML ?? '').replace(/<br\s*\/?>/gi, '<br/>')
}

interface LiveEdit {
  value: string
  nodes: Node[]
  selection: CaretSelection | null
}

function attributeCell(target: Element): ErAttributeCell | null {
  if (target.closest('.attribute-type, .pele-er-type')) return 'type'
  if (target.closest('.attribute-name, .pele-er-name')) return 'name'
  if (target.closest('.attribute-keys, .pele-er-keys')) return 'key'
  if (target.closest('.attribute-comment, .pele-er-comment')) return 'comment'
  return null
}

const CELL_TEXT = 'text, p, .html-label, .nodeLabel, foreignObject > div:not(:has(p, .nodeLabel))'

function liveLabelTarget(target: Element, owner?: Element, editedSibling = false) {
  if (target.isConnected) return target
  const member = target.closest('[data-mw-member-line], [data-mw-desc-line]')
  const row = member ?? target.closest('[data-mw-attr-line]')
  if (!row) return target
  if (!owner) return null
  const key = !member ? 'data-mw-attr-line' : member.matches('[data-mw-desc-line]') ? 'data-mw-desc-line' : 'data-mw-member-line'
  const rows = owner.querySelectorAll(`[${key}="${row.getAttribute(key)}"]`)
  const cell = attributeCell(target)
  for (const current of rows) {
    if (!editedSibling && current.textContent !== row.textContent) continue
    if (member) return current
    const cells = [current, ...current.querySelectorAll(CELL_TEXT)].filter(el => el.matches(CELL_TEXT))
    const same = cells.find(el => attributeCell(el) === cell &&
      (!editedSibling || el.textContent === target.closest(CELL_TEXT)?.textContent))
    if (same) return same
  }
  return null
}

const DRAWN_DIFFERENTLY = 'This label is drawn differently from its source. Edit it in the diagram source instead.'
const EDITOR_UNAVAILABLE = 'Editing is unavailable. Reload the page to try again.'

function drawnLabel(anchor: Element) {
  if (anchor instanceof HTMLElement || anchor.matches('text')) return wholeLabel(anchor)
  return wholeLabel(anchor.querySelector('foreignObject p, .html-label')) ?? anchor.querySelector('foreignObject .nodeLabel, foreignObject .edgeLabel, text')
}

function labelMode(id?: string): LabelMode {
  if (id?.startsWith('node:') || id?.startsWith('edge:')) return 'flow'
  return id?.startsWith('subgraph:') ? 'markdown' : 'plain'
}

function collapsesSpaces(label: HTMLElement) {
  const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  let text = ''
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Text) text += node.data
    else if (node instanceof Element && node.localName === 'br') text += '\n'
  }
  return /(^|[ \n]) | (\n|$)/.test(text)
}

function keepSpaces(label: HTMLElement, selection: Selection) {
  const { whiteSpace } = getComputedStyle(label)
  if (/^(pre|pre-wrap|break-spaces)$/.test(whiteSpace) || !collapsesSpaces(label)) return () => {}
  const inline = label.style.whiteSpace
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection
  label.style.whiteSpace = whiteSpace === 'nowrap' ? 'pre' : 'pre-wrap'
  if (anchorNode && focusNode) selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset)
  return () => { label.style.whiteSpace = inline }
}

function keepSpacesUntil(event: 'beforeinput' | 'input', label: HTMLElement) {
  const selection = label.ownerDocument.getSelection()
  if (!selection) return
  const restore = () => {
    label.removeEventListener(event, restore, true)
    cancelAnimationFrame(frame)
    release()
  }
  const release = keepSpaces(label, selection)
  const frame = requestAnimationFrame(restore)
  label.addEventListener(event, restore, true)
}

function normalizeSpaces(label: HTMLElement) {
  if (!/\u00a0[ \u00a0]*\S/.test(label.textContent)) return
  const selection = window.getSelection()
  const range = selection?.rangeCount && selection.getRangeAt(0)
  if (!range || !label.contains(range.commonAncestorContainer)) return
  const { startContainer, startOffset, endContainer, endOffset } = range
  const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!(node instanceof Text)) continue
    const text = node.data.replace(/[ \u00a0]+(?=\S)/g, spaces => ' '.repeat(spaces.length))
    if (text !== node.data) node.data = text
  }
  range.setStart(startContainer, startOffset)
  range.setEnd(endContainer, endOffset)
}

type Granularity = 'character' | 'word' | 'line' | 'paragraph' | 'lineboundary' | 'paragraphboundary' | 'paragraphstep' | 'label'
type Movement = [direction: 'forward' | 'backward' | 'left' | 'right', granularity: Granularity]

let movingCaret = false

function isMac() {
  return /Mac|iPhone|iPad/.test(navigator.platform)
}

function engine() {
  const agent = navigator.userAgent
  return /Firefox\//.test(agent) ? 'gecko' : /Chrom(e|ium)\//.test(agent) ? 'blink' : 'webkit'
}

function movementFor(e: KeyboardEvent): Movement | null {
  const mac = isMac()
  if (mac && e.ctrlKey && !e.metaKey && !e.altKey) {
    const key = e.key.toLowerCase()
    if (key === 'f') return ['forward', 'character']
    if (key === 'b') return ['backward', 'character']
    if (key === 'n') return ['forward', 'line']
    if (key === 'p') return ['backward', 'line']
    if (key === 'e') return ['forward', 'paragraphboundary']
    if (key === 'a') return ['backward', 'paragraphboundary']
  }
  if (!mac && e.altKey && e.key.startsWith('Arrow')) return null
  const side = e.key === 'ArrowLeft' ? 'left' : 'right'
  const way = e.key === 'ArrowUp' ? 'backward' : 'forward'
  switch (e.key) {
    case 'ArrowLeft':
    case 'ArrowRight':
      if (mac) return [side, e.metaKey ? 'lineboundary' : e.altKey ? 'word' : 'character']
      return [side, e.ctrlKey ? 'word' : 'character']
    case 'ArrowUp':
    case 'ArrowDown':
      if (mac) return [way, e.metaKey ? 'label' : e.altKey ? 'paragraphstep' : 'line']
      if (!e.ctrlKey) return [way, 'line']
      if (engine() === 'webkit') return null
      return [way, engine() === 'blink' ? 'paragraph' : 'line']
    case 'Home': return ['backward', e.ctrlKey || e.metaKey ? 'label' : 'lineboundary']
    case 'End': return ['forward', e.ctrlKey || e.metaKey ? 'label' : 'lineboundary']
    case 'PageUp': return ['backward', 'label']
    case 'PageDown': return ['forward', 'label']
    default: return null
  }
}

function caretBox(root: Node, node: Node, offset: number) {
  const range = document.createRange()
  range.setStart(node, offset)
  const box = range.getClientRects()[0]
  if (box?.height) return { left: box.left, top: box.top }
  const [text, at] = boundary(root, caretPoint(root, node, offset))
  if (!(text instanceof Text) || !text.length) return null
  const glyph = document.createRange()
  glyph.setStart(text, at < text.length ? at : at - 1)
  glyph.setEnd(text, at < text.length ? at + 1 : at)
  const rect = glyph.getClientRects()[0]
  if (!rect?.height) return null
  return { left: at < text.length ? rect.left : rect.right, top: rect.top }
}

type Jump = 'paragraphboundary' | 'paragraphstep' | 'label'

function jumpCaret(label: HTMLElement, selection: Selection, granularity: Jump, forward: boolean, extend: boolean) {
  let target = boundary(label, forward ? endPoint(label) : { line: 0, column: 0 })
  const { anchorNode, focusNode, focusOffset } = selection
  const range = extend && isMac() && engine() !== 'gecko' && !selection.isCollapsed ? selection.getRangeAt(0) : null
  const grow = range && label.contains(range.startContainer) && label.contains(range.endContainer) ? range : null
  const from: [Node, number] | null = grow ? (forward ? [grow.endContainer, grow.endOffset] : [grow.startContainer, grow.startOffset])
    : focusNode && label.contains(focusNode) ? [focusNode, focusOffset] : null
  if (granularity !== 'label' && from) {
    const at = caretPoint(label, ...from)
    const edge = (line: number) => caretPoint(label, ...boundary(label, { line, column: forward ? Infinity : 0 }))
    const here = edge(at.line)
    const last = endPoint(label).line
    const done = here.line === at.line && here.column === at.column
    const line = granularity === 'paragraphstep' && done ? Math.min(Math.max(at.line + (forward ? 1 : -1), 0), last) : at.line
    target = boundary(label, { line, column: forward ? Infinity : 0 })
  }
  if (grow) selection.setBaseAndExtent(...(forward ? [grow.startContainer, grow.startOffset] as const : [grow.endContainer, grow.endOffset] as const), ...target)
  else if (extend && anchorNode && label.contains(anchorNode)) selection.extend(...target)
  else selection.collapse(...target)
}

function onOuterLine(label: HTMLElement, selection: Selection, forward: boolean) {
  const { focusNode, focusOffset } = selection
  const box = focusNode && label.contains(focusNode) ? caretBox(label, focusNode, focusOffset) : null
  const range = document.createRange()
  range.selectNodeContents(label)
  const tops: number[] = []
  for (const rect of range.getClientRects()) {
    if (rect.height && !tops.some(top => Math.abs(top - rect.top) < 2)) tops.push(rect.top)
  }
  if (!box && focusNode && label.contains(focusNode)) {
    const { line } = caretPoint(label, focusNode, focusOffset)
    return forward ? line >= endPoint(label).line : line === 0
  }
  if (!box || tops.length < 2) return true
  tops.sort((a, b) => a - b)
  const distance = (top: number) => Math.abs(top - box.top)
  const line = tops.reduce((best, top, index) => distance(top) < distance(tops[best]) ? index : best, 0)
  return forward ? line === tops.length - 1 : line === 0
}

function moveCaret(e: KeyboardEvent, label: HTMLElement, selection: Selection, [direction, granularity]: Movement) {
  if (granularity === 'line' && engine() === 'gecko' && !onOuterLine(label, selection, direction === 'forward')) return
  e.preventDefault()
  const horizontal = direction === 'left' || direction === 'right'
  const extend = e.shiftKey
  const rtl = getComputedStyle(label).direction === 'rtl'
  const forward = horizontal ? (direction === 'right') !== rtl : direction === 'forward'
  if (granularity === 'label' || granularity === 'paragraphboundary' || granularity === 'paragraphstep') {
    return jumpCaret(label, selection, granularity, forward, extend)
  }
  const gecko = engine() === 'gecko'
  const collapses = granularity === 'character' || (gecko && granularity === 'word')
  if (horizontal && !extend && !selection.isCollapsed && (collapses || isMac())) {
    const range = selection.getRangeAt(0)
    const start = caretBox(label, range.startContainer, range.startOffset)
    const end = caretBox(label, range.endContainer, range.endOffset)
    const startIsLeft = !start || !end || start.top < end.top - 1 || (Math.abs(start.top - end.top) <= 1 && start.left <= end.left)
    const toStart = (direction === 'left') === startIsLeft
    if (toStart) selection.collapse(range.startContainer, range.startOffset)
    else selection.collapse(range.endContainer, range.endOffset)
    if (collapses) return
  }
  const { anchorNode: priorAnchor, anchorOffset: priorAnchorOffset, focusNode: fromNode, focusOffset: fromOffset } = selection
  const end = endPoint(label)
  const edgeAt = (node: Node | null, offset: number) => {
    if (!node || !label.contains(node)) return null
    const point = caretPoint(label, node, offset)
    if (point.line === 0 && point.column === 0) return 'start'
    return point.line > end.line || (point.line === end.line && point.column >= end.column) ? 'end' : null
  }
  const from = edgeAt(fromNode, fromOffset)
  const logical = horizontal && extend && !(gecko && granularity === 'word')
  if (logical && from === (forward ? 'end' : 'start')) return
  movingCaret = true
  try {
    selection.modify(extend ? 'extend' : 'move', logical ? (forward ? 'forward' : 'backward') : direction, granularity)
  } finally {
    movingCaret = false
  }
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection
  const inside = (node: Node | null): node is Node => !!node && label.contains(node)
  const wrapped = horizontal && from === (forward ? 'end' : 'start') && edgeAt(focusNode, focusOffset) === (forward ? 'start' : 'end')
  if (document.activeElement !== label) label.focus({ preventScroll: true })
  if (inside(anchorNode) && inside(focusNode) && !wrapped) return
  const target: [Node, number] = horizontal && inside(fromNode) ? [fromNode, fromOffset]
    : forward ? [label, label.childNodes.length] : [label, 0]
  const anchor: [Node, number] | null = inside(anchorNode) ? [anchorNode, anchorOffset]
    : inside(priorAnchor) ? [priorAnchor, priorAnchorOffset] : null
  if (extend && anchor) selection.setBaseAndExtent(...anchor, ...target)
  else selection.collapse(...target)
}

function stopsAtEdge(e: KeyboardEvent, label: HTMLElement, selection: Selection) {
  if ((e.key !== 'Backspace' && e.key !== 'Delete') || !selection.isCollapsed) return false
  if (!selection.focusNode || !label.contains(selection.focusNode)) return false
  const focus = caretPoint(label, selection.focusNode, selection.focusOffset)
  const end = endPoint(label)
  const atEdge = e.key === 'Backspace' ? focus.line === 0 && focus.column === 0
    : focus.line > end.line || (focus.line === end.line && focus.column >= end.column)
  if (atEdge) e.preventDefault()
  return atEdge
}

function sealLabel(label: HTMLElement) {
  const leaves = (range: StaticRange) => !label.contains(range.startContainer) || !label.contains(range.endContainer)
  const beforeInput = (event: InputEvent) => {
    if (event.inputType === 'insertFromDrop' || event.inputType === 'deleteByDrag') event.preventDefault()
    else if (event.inputType.startsWith('delete') && event.getTargetRanges().some(leaves)) event.preventDefault()
  }
  const dragStart = (event: DragEvent) => event.preventDefault()
  const cut = () => keepSpacesUntil('beforeinput', label)
  const clamp = () => {
    const selection = document.getSelection()
    const { anchorNode, focusNode } = selection ?? {}
    if (!selection || !anchorNode || !focusNode || !label.contains(anchorNode) || label.contains(focusNode)) return
    const after = focusNode.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_PRECEDING
    selection.extend(label, after ? label.childNodes.length : 0)
  }
  label.addEventListener('beforeinput', beforeInput)
  label.addEventListener('dragstart', dragStart)
  label.addEventListener('cut', cut)
  document.addEventListener('selectionchange', clamp)
  return () => {
    label.removeEventListener('beforeinput', beforeInput)
    label.removeEventListener('dragstart', dragStart)
    label.removeEventListener('cut', cut)
    document.removeEventListener('selectionchange', clamp)
  }
}

function navigateLabel(e: KeyboardEvent, label: HTMLElement) {
  const selection = label.ownerDocument.getSelection()
  if (!selection) return
  const mod = e.ctrlKey || e.metaKey
  if (mod && e.key.toLowerCase() === 'a' && !(isMac() && e.ctrlKey && !e.metaKey)) {
    e.preventDefault()
    selection.selectAllChildren(label)
    return
  }
  if (isMac() && e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'o') {
    e.preventDefault()
    return
  }
  if (stopsAtEdge(e, label, selection)) return
  const movement = movementFor(e)
  if (!movement) {
    if (e.key === 'Backspace' || e.key === 'Delete' || (mod && e.key.length === 1)) keepSpacesUntil('beforeinput', label)
    return
  }
  const jumps = movement[1] === 'label' || movement[1] === 'paragraphboundary' || movement[1] === 'paragraphstep'
  if (!jumps && typeof selection.modify !== 'function') return
  const release = keepSpaces(label, selection)
  const { lineBreak } = label.style
  if (label.matches('.mw-inplace-editor')) label.style.lineBreak = ''
  try {
    moveCaret(e, label, selection, movement)
  } finally {
    label.style.lineBreak = lineBreak
    release()
  }
}

function lineTop(line: Element) {
  if (line.localName !== 'tspan') return line.getBoundingClientRect().top
  const range = document.createRange()
  range.selectNodeContents(line)
  return range.getBoundingClientRect().top
}

function glyphSpan(text: Element) {
  const range = document.createRange()
  const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT)
  const runs: DOMRect[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    range.selectNodeContents(node)
    runs.push(...range.getClientRects())
  }
  const left = Math.min(...runs.map(run => run.left))
  return { left, width: Math.max(...runs.map(run => run.right)) - left }
}

interface LabelHit {
  offset: number
  offsetAt: (point: MouseEvent) => number
  word: () => [number, number]
}

const OPTIONAL_LABELS = new Set(['setEdgeLabel', 'st.setTransitionLabel', 'cl.setRelationLabel', 'er.setRelationLabel', 'seq.setEventText'])
const EMPTY_LABEL = "This label can't be empty. Type some text or press Escape to cancel."

const LIVE_OVERLAY_OPS = new Set(['renameNode', 'setEdgeLabel', 'st.setStateLabel', 'st.setTransitionLabel'])

const DRAWN_PARTS = 'text, foreignObject, g[role="math"], g[transform^="scale("]'

function drawnParts(root: Element) {
  if (root.matches('text, foreignObject, .html-label')) return [root]
  if (root.matches('g.cluster, g.pele-cluster')) return [...root.querySelectorAll('.cluster-label, .pele-cluster-label, :scope > text')]
  return [...root.querySelectorAll(DRAWN_PARTS)].filter(part => !part.closest(ROW))
}

function drawnLines(parts: Element[]) {
  const rects: DOMRect[] = []
  for (const part of parts) {
    if (part.matches('g[role="math"], g[transform^="scale("]')) rects.push(part.getBoundingClientRect())
    else {
      const range = document.createRange()
      range.selectNodeContents(part)
      rects.push(...range.getClientRects())
    }
  }
  const boxes = rects.filter(rect => rect.width && rect.height).sort((a, b) => a.top - b.top)
  let lines = 0
  let bottom = -Infinity
  for (const box of boxes) {
    if (box.top + box.height / 2 > bottom) lines++
    bottom = Math.max(bottom, box.bottom)
  }
  const left = Math.min(...boxes.map(box => box.left))
  const right = Math.max(...boxes.map(box => box.right))
  return { lines, width: boxes.length ? right - left : 0 }
}

function diagramScale(svg: SVGSVGElement) {
  const matrix = screenMatrix(svg)
  return matrix ? Math.hypot(matrix.a, matrix.b) : 1
}

function drawnWrapWidth(parts: Element[], svg: SVGSVGElement) {
  const fit = drawnLines(parts)
  return fit.lines > 1 ? fit.width / diagramScale(svg) : null
}

function labelHitAt(target: EventTarget | null, event: MouseEvent, written = ''): LabelHit | null {
  const label = target instanceof Element && target.closest('[contenteditable="true"], text, foreignObject')
  if (!label) return null
  const { clientX: x, clientY: y } = event
  const caret = label.localName === 'text' ? null : document.caretPositionFromPoint?.(x, y)
  const range = document.createRange()
  const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT)
  const boxes: DOMRect[] = []
  let text = ''
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!(node instanceof Text)) continue
    if (text && node.parentElement?.matches('tspan[x]') && /\s/.test(written.charAt(text.length))) {
      text += ' '
      boxes.push(new DOMRect())
    }
    text += node.data
    range.selectNodeContents(node)
    const line = range.getBoundingClientRect()
    for (let i = 0; i < node.length; i++) {
      range.setStart(node, i)
      range.setEnd(node, i + 1)
      const box = range.getBoundingClientRect()
      const displaced = box.top < line.top - 1 || box.bottom > line.bottom + 1
      boxes.push(displaced ? new DOMRect(box.left, line.top, box.width, line.height) : box)
    }
  }
  const offsetAt = ({ clientX, clientY }: MouseEvent) => {
    let bottom: number | undefined
    let end = boxes.length
    for (const [index, box] of boxes.entries()) {
      if (!box.width || clientY > box.bottom) continue
      if (bottom !== undefined && (box.top + box.bottom) / 2 >= bottom) break
      if (clientX < (box.left + box.right) / 2) return index
      bottom ??= box.bottom
      end = index + 1
    }
    return end
  }
  let offset = offsetAt(event)
  if (caret && label.contains(caret.offsetNode)) {
    range.selectNodeContents(label)
    range.setEnd(caret.offsetNode, caret.offset)
    offset = range.toString().length
  }
  return {
    offset,
    offsetAt,
    word() {
      const index = boxes.findIndex(box => box.left <= x && x < box.right && box.top <= y && y <= box.bottom)
      const words = new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text)
      const word = words.containing(index < 0 ? Math.min(offset, text.length - 1) : index)
      return word ? [word.index, word.index + word.segment.length] : [offset, offset]
    },
  }
}

/**
 * Absolute caret offset within `root`, counted across all of its text nodes.
 * `Selection.anchorOffset` alone is relative to the anchor node — a label that
 * the browser split into several text nodes (or that contains `<br>`) would
 * restore the caret into the wrong word.
 */
function caretOffsetWithin(root: Element, focus = false): number {
  const sel = window.getSelection()
  if (!sel) return -1
  const node = focus ? sel.focusNode : sel.anchorNode
  if (!node || !root.contains(node)) return -1
  const range = document.createRange()
  range.selectNodeContents(root)
  range.setEnd(node, focus ? sel.focusOffset : sel.anchorOffset)
  return range.toString().length
}

/** place a collapsed caret at an absolute text offset within `root` */
function placeCaretAt(root: Element, offset: number, extend = false) {
  const sel = window.getSelection()
  if (!sel) return
  const range = document.createRange()
  let remaining = Math.max(0, offset)
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let node = walker.nextNode() as Text | null
  while (node) {
    const len = node.textContent?.length ?? 0
    if (remaining <= len) {
      if (extend) return sel.extend(node, remaining)
      range.setStart(node, remaining)
      range.collapse(true)
      sel.removeAllRanges()
      sel.addRange(range)
      return
    }
    remaining -= len
    node = walker.nextNode() as Text | null
  }
  range.selectNodeContents(root)
  range.collapse(false)
  sel.removeAllRanges()
  sel.addRange(range)
}

/**
 * Interactive canvas bound to a MermaidWysiwygEditor.
 * Renders through mermaid itself (full fidelity) and overlays interaction:
 * click-select, drag-to-connect, double-click inline label editing.
 */
export class CanvasView {
  private activeDiagram?: CanvasDiagram
  readonly editor: MermaidWysiwygEditor
  readonly container: HTMLElement
  private readonly mermaid?: MermaidLike
  private renderer: RendererAdapter
  private mermaidConfig: Record<string, unknown>
  private svgHost: HTMLElement
  private overlayHost: HTMLElement
  private errorBadge: HTMLElement
  private actionStatus = document.createElement('div')
  private deletionPreview: { result: ParseResult; id: string; allowed: boolean } | null = null
  private correlation: Correlation<Element> | null = null
  private seqCorrelation: SequenceCorrelation<SVGGeometryElement> | null = null
  private popover: Popover
  private closeJsonPrompt?: () => void
  private plusButtons: HTMLElement[] = []
  private plusMenu: HTMLElement | null = null
  private hoveredLifeline: string | null = null
  private svg: SVGSVGElement | null = null
  /** tracks external transforms on the svg (host pan/zoom toolbars) */
  private svgTransformObserver: MutationObserver | null = null
  /**
   * Re-runs sequence correlation (not `bindSvg`, which would double-register
   * every pointer/click handler) once a hidden-mount SVG becomes visible.
   * Sequence correlation matches lifelines by geometry, and
   * `getBoundingClientRect` returns all zeros for a `display:none` ancestor,
   * so the initial pass skips lifeline correlation and this observer picks
   * it up on reveal.
   */
  private visibilityRetryObserver: IntersectionObserver | null = null
  private popoverFollowRaf = 0
  /** our own pan/zoom writes must not trip the external-transform observer */
  private applyingOwnTransform = false
  /** which of an entity's twin elements the user clicked (popover anchor) */
  private popoverAnchorPick: AnchorPick | null = null
  private radarReturn?: { id: string; caption: string; row: string }
  private radarHistory = new Map<string, { id: string; caption: string; row: string }>()
  private restoreRadarReturn = false
  private tool: Tool = 'select'
  private readOnly: boolean
  private debounceMs: number
  private defaultEdge: { line?: EdgeLine; arrowEnd?: EdgeArrow }
  private hooks: ViewHooks
  private renderTimer: ReturnType<typeof setTimeout> | null = null
  private rendering: Promise<void> | null = null
  private lastRenderedCode = ''
  private drawn: { code: string; warnings: Diagnostic[] } | null = null
  private readonly published = new Set<Diagnostic>()
  private validationSeq = 0
  private disposers: Array<() => void> = []
  private interactionReleases = new Set<() => void>()
  private listeners = new Map<keyof ViewEventMap, Set<(p: never) => void>>()
  private connectSource: string | null = null
  private readonly connectChanged = new Set<string>()
  private suppressNextClick = false
  private readonly pressHistory = new PressHistory()
  private backgroundPress?: PointerEvent
  private press: CanvasPress | null = null
  private lastTap: Tap | null = null
  private earlierTap: Tap | null = null
  private handledPress = false
  private handledDouble = false
  private pressedEntity?: string
  private pressedButton = false
  private ghostPath: SVGLineElement | null = null
  private dragEvent: string | null = null
  private dragStartY = 0
  private dragging = false
  private dropIndicator: HTMLElement | null = null
  private dropSlots = new WeakMap<Element, DropSlot[]>()
  private readonly lifelines = new WeakMap<Element, SequenceCorrelation<SVGGeometryElement>['lifelines']>()
  private overlayEntity: string | null = null
  private readonly changingIds = new Set<string>()
  private resultSeen: ParseResult
  private certainIds: IdRemap = new Map()
  private guessedIds = new Set<string>()
  private drawingReplaced = false
  private removingEntities = false
  private commitOverlay: (() => void) | null = null
  private overlayDraft: {
    original: string
    row: boolean
    follow: RowTarget | null
    edit: () => CanvasEdit | null
    cancel: (escape: boolean) => void
    line: boolean
    known: ((text: string) => boolean) | null
    written: () => boolean
    rebase: () => void
  } | null = null
  private overlayHeld = false
  private noticeTimer: ReturnType<typeof setTimeout> | null = null
  private submission: LabelSubmission | null = null
  private overdue = false
  private tabbedIn = false
  private pendingPick: AnchorPick | null = null
  private readonly queuedEdits = new Set<QueuedEdit>()
  private pendingInput: QueuedLabel | null = null
  private readonly heldCaret: HeldCaret
  private inlineInput: HTMLElement | null = null
  private positionOverlay: (() => void) | null = null
  private revealOverlay: (() => void) | null = null
  private overlayPreview = false
  private chartPreviewCode: string | null = null
  private chartWarnings: Diagnostic[] = []
  private inlineHidden: { el: HTMLElement | SVGElement; prevVisibility: string }[] = []
  private pendingEditEntity: string | null = null
  private pendingEditLine = false
  private readonly writes: CanvasWrites
  private pendingReveal: { id: string; code: string; camera: number; created?: boolean } | null = null
  private inPlaceSession: {
    entityId: string
    labelSelector: string
    mode: LabelMode
    original: string
    originalText: string
    originalNodes: Node[]
    openedOn: HTMLElement
    lastCommitted: string
    opened: string
    written: Set<string>
    caret: CaretSelection | null
    operation: (text: string) => EditorOp
    history: EditSession | null
    ownedCode: string
    liveTimer: ReturnType<typeof setTimeout> | null
    /** the label element the session is currently attached to */
    label: HTMLElement | null
    /** finish the session from outside the attach closure (commit or revert) */
    finish: ((outcome: InPlaceOutcome) => void) | null
    write: (() => void) | null
    rebase: (() => void) | null
    layout: OpeningLayout | null
    layoutTouched: boolean
    pending: PendingLabel | null
    undo: LabelHistory | null
    row: RowTarget | null
  } | null = null
  private liveLayoutSeq = 0
  private pendingPreview: (() => Promise<void>) | null = null
  private previewRunning = false
  private previewCost = 0
  private tearingDown = false
  private composing = false
  private previewPause: ReturnType<typeof setTimeout> | null = null
  private waiting: WaitingLabel | null = null
  private codeSeen = ''
  private lastError: { code: string; diagnostics: Diagnostic[] } | null = null
  private editingUnavailable = false
  /** a render was requested while an in-place edit was typing; applied on finish */
  private renderHeldByEdit = false
  private overlayLive: { history: EditSession | null; stop: () => void; write: () => void } | null = null
  private disposeOverlaySeal: (() => void) | null = null
  // pan/zoom state (only used when options.panZoom is set)
  private panZoomEnabled: boolean
  private zoomScale = 1
  private zoomTx = 0
  private zoomTy = 0
  private needsFit = true
  private checkVisibilityAfterChange = false
  private followFit = true
  private refitAfterEdit = false
  private cameraRevision = 0
  private waitingPan = { x: 0, y: 0, camera: 0 }
  private preserveFitAt: number | null = null
  private svgSize: { width: number; height: number } | null = null
  private panSession: { pointerId: number; x: number; y: number; tx: number; ty: number; moved: boolean } | null = null
  private zoomControls: HTMLElement | null = null
  private overview?: DiagramOverview
  private expanded?: HTMLDialogElement
  private navigating = false
  private get viewport() {
    return this.expanded ?? this.container
  }
  /** per-instance staleness counter; a shared one would drop renders across instances */
  private renderSeq = 0
  /** a font-settled re-measure is already armed; don't stack a second one */
  private awaitingFonts = false
  private destroyed = false

  constructor(options: ViewOptions | RendererViewOptions,
    private readonly lookup?: (id: string) => CanvasDiagram | Promise<CanvasDiagram> | undefined,
  ) {
    if (Boolean(options.mermaid) === Boolean(options.renderer)) {
      throw new Error('MermaidCanvasView: pass exactly one of `mermaid` or `renderer`')
    }
    if (options.renderer && options.mermaidConfig) {
      throw new Error('MermaidCanvasView: pass `mermaidConfig` to the renderer when you create it')
    }
    this.editor = options.editor
    this.container = options.container
    this.mermaid = options.mermaid
    this.readOnly = options.readOnly ?? false
    this.panZoomEnabled = options.panZoom ?? false
    this.debounceMs = options.debounceMs ?? 200
    this.defaultEdge = options.defaultEdge ?? {}
    this.hooks = options.hooks ?? {}

    if (!styleInjected) {
      const style = document.createElement('style')
      style.setAttribute('data-mw', '')
      style.textContent = BASE_CSS + POPOVER_CSS
      document.head.appendChild(style)
      styleInjected = true
    }

    this.container.classList.add('mw-canvas')
    this.container.tabIndex = 0
    if (options.accentColor) this.container.style.setProperty('--mw-accent', options.accentColor)
    if (this.readOnly) this.container.classList.add('mw-readonly')

    this.svgHost = document.createElement('div')
    this.svgHost.className = 'mw-svg-host'
    this.overlayHost = document.createElement('div')
    this.overlayHost.addEventListener('click', event => {
      if (handledClicks.has(event)) return
      if (event.target instanceof Element && event.target.closest('.mw-popover')) this.clearLifelineUi()
      if (event.target instanceof Element && event.target.closest('button:enabled:not(.has-panel)')) this.focusCanvas()
    }, true)
    this.actionStatus.className = 'mw-action-status'
    this.actionStatus.setAttribute('role', 'status')
    this.overlayHost.append(this.actionStatus)
    this.errorBadge = document.createElement('div')
    this.errorBadge.className = 'mw-error-badge'
    this.errorBadge.style.display = 'none'
    this.container.append(this.svgHost, this.overlayHost, this.errorBadge)
    this.popover = new Popover(this.overlayHost, (id, title, panel, targetId, guard, insertion) => this.chooseAction(id, title, panel, targetId, guard, insertion))
    this.heldCaret = new HeldCaret(() => this.viewport)

    this.renderer = options.renderer ?? mermaidAdapter(options.mermaid, options.mermaidConfig)
    this.writes = CanvasWrites.for(this.editor)
    this.mountWrites()
    this.disposers.push(() => this.writes.unmount(this))
    this.mermaidConfig = this.renderer.mermaidConfig ?? {}

    let ownedFocus = false
    let tabbing = false
    const trackTab = (event: Event) => { tabbing = event instanceof KeyboardEvent && event.key === 'Tab' }
    for (const type of ['keydown', 'pointerdown']) {
      document.addEventListener(type, trackTab, true)
      this.disposers.push(() => document.removeEventListener(type, trackTab, true))
    }
    const trackFocus = (event: FocusEvent) => {
      ownedFocus = event.composedPath().includes(this.container)
      this.tabbedIn = tabbing && event.target === this.viewport
      if (ownedFocus) this.clearOutsideSelection()
    }
    document.addEventListener('focusin', trackFocus, true)
    this.codeSeen = this.editor.code
    this.resultSeen = this.editor.result
    this.disposers.push(
      () => document.removeEventListener('focusin', trackFocus, true),
      this.editor.on('prepared', () => {
        if (this.editingUnavailable && !this.rendering) void this.render()
      }),
      this.editor.on('external', code => {
        if (this.press?.editing) this.cancelPress()
        if (code === this.editor.code) {
          if (this.keepsLabel(new Map())) return this.rebaseLabel()
          if (this.submission?.interrupted) this.writes.refused()
          const lost = this.externalLoss()
          const focused = this.container.contains(document.activeElement)
          this.inPlaceSession?.finish?.('stop')
          this.closeInlineEditor(focused)
          if (focused) this.focusCanvas()
          if (lost) this.announceDiscard(lost)
        }
      }),
      this.editor.on('change', ({ origin, code, edits, idRemap, sourceReplaced, result }) => {
        if (this.editor.result !== result) return
        if ((['agentflow', 'eventmodeling'].includes(result.typeInfo?.id ?? '') || (result.typeInfo?.id === 'wardley' && !result.lineItems?.connectable)) && this.tool === 'connect') {
          if (this.connectSource) this.announceInterruption()
          this.setTool('select')
        }
        const before = this.codeSeen
        this.codeSeen = code
        const previousItems = this.resultSeen.lineItems
        const scopeOwner = this.popover.activeOwner
        const scoped = ['architecture', 'block', 'c4', 'requirement'].includes(previousItems?.typeId ?? '')
        const insertionVisible = this.popover.hasScopeSensitiveInsertion
        const changedOwner = scoped && scopeOwner && insertionVisible && !this.writes.causedBy(this) &&
          !sameContextOwner(this.resultSeen, result, scopeOwner, idRemap.get(scopeOwner) ?? '')
        const preciseItems = previousItems && ['c4beta', 'zenuml', 'wardley', 'journey', 'treemap'].includes(previousItems.typeId)
        const nextItems = new Map(preciseItems ? result.lineItems?.items.map(item => [item.entityId, item.text]) ?? [] : [])
        const changedPreciseItems = preciseItems && (origin !== 'canvas' || (['wardley', 'journey', 'treemap'].includes(previousItems.typeId) && !this.writes.causedBy(this)))
          ? previousItems.items.filter(item => {
              const next = nextItems.get(idRemap.get(item.entityId) ?? '')
              return previousItems.typeId === 'zenuml' ? !sameZenUmlTarget(item.text, next)
                : previousItems.typeId === 'wardley' ? item.text.split('%%', 1)[0].trimEnd() !== next?.split('%%', 1)[0].trimEnd() : item.text !== next
            })
          : []
        if (changedOwner) {
          const item = previousItems?.items.find(row => row.entityId === scopeOwner)
          if (item && !changedPreciseItems.includes(item)) changedPreciseItems.push(item)
          const focused = this.overlayHost.querySelector('.mw-popover:focus-within')
          this.popover.hide()
          if (focused) { this.deselect(); this.focusCanvas(); this.announceInterruption() }
        }
        if (this.connectSource) {
          for (const id of [...this.connectChanged]) {
            const next = idRemap.get(id)
            if (next) this.connectChanged.add(next)
          }
          for (const item of changedPreciseItems) {
            this.connectChanged.add(item.entityId)
            const next = idRemap.get(item.entityId)
            if (next) this.connectChanged.add(next)
          }
        }
        for (const item of changedPreciseItems) {
          this.changingIds.add(item.entityId)
          const next = idRemap.get(item.entityId)
          if (next) this.changingIds.add(next)
        }
        const previousConnect = previousItems?.items.find(item => item.entityId === this.connectSource)?.text
        const nextConnect = result.lineItems?.items.find(next => next.entityId === idRemap.get(this.connectSource ?? ''))?.text
        if (this.connectSource && (origin !== 'canvas' || (previousItems?.typeId === 'wardley' && !this.writes.causedBy(this))) && previousItems && ['usecase', 'c4beta', 'wardley'].includes(previousItems.typeId) &&
          (previousItems.typeId === 'wardley' ? previousConnect?.split('%%', 1)[0].trimEnd() !== nextConnect?.split('%%', 1)[0].trimEnd() : previousConnect !== nextConnect)) {
          this.cancelPress()
          this.announceInterruption()
        }
        const outside = !this.writes.causedBy(this)
        if (outside && previousItems?.typeId === 'sankey' && this.popoverAnchorPick) {
          const pick = this.popoverAnchorPick
          const name = pick.entityId.startsWith('sankey-node:') ? pick.entityId.slice('sankey-node:'.length) : null
          const next = idRemap.get(pick.entityId)
          const row = next && result.lineItems?.items.find(item => item.entityId === next)
          const retained = !sourceReplaced && !!name && !!next && (next === pick.entityId || (!!row && parseSankeyRow(row.text)?.target === name))
          if (!retained) {
            this.popoverAnchorPick = null
            this.editor.isolateListeners(() => this.editor.clearSelection('canvas'))
          }
        }
        if (outside && previousItems?.typeId === 'wardley' && changedPreciseItems.length) this.popover.hide()
        const outsidePrecise = (this.resultSeen.typeInfo?.id === 'cynefin' && (origin === 'code' || origin === 'api' || origin === 'external')) || (['wardley', 'journey', 'treemap'].includes(this.resultSeen.typeInfo?.id ?? '') && outside)
        this.certainIds = origin === 'external' || outsidePrecise ? certainIds(this.resultSeen, result, idRemap, edits) : idRemap
        if (!sourceReplaced) this.certainIds = keepZenUmlFormatting(this.resultSeen, result, idRemap, this.certainIds)
        if (origin === 'external' && this.resultSeen.typeInfo?.id === 'agentflow') {
          const certain = new Map(this.certainIds)
          for (const group of this.resultSeen.flowchart?.subgraphs ?? []) certain.set(group.entityId, null)
          this.certainIds = certain
        }
        if (outside && this.resultSeen.typeInfo?.id === 'eventmodeling') {
          this.certainIds = certainEventFrames(this.resultSeen, result, this.certainIds)
        }
        const contextInsertion = ['quadrant', 'sankey', 'gitgraph'].includes(this.resultSeen.typeInfo?.id ?? '')
        if (outside && contextInsertion) {
          const certain = new Map(this.certainIds)
          for (const item of this.resultSeen.lineItems?.items ?? []) certain.set(item.entityId, null)
          this.certainIds = certain
        }
        if (changedPreciseItems.length) {
          const certain = new Map(this.certainIds)
          for (const item of changedPreciseItems) certain.set(item.entityId, null)
          this.certainIds = certain
        }
        const eventModeling = this.resultSeen.typeInfo?.id === 'eventmodeling'
        const activeId = this.inPlaceSession?.entityId ?? this.overlayEntity
        const activeNext = activeId && idRemap.get(activeId)
        const sameDraft = !!activeId && !!activeNext && sameContextualLabel(this.resultSeen, result, activeId, activeNext)
        const labelIds = new Map(this.certainIds)
        for (const edit of this.queuedEdits) {
          const id = edit.id, next = id && idRemap.get(id)
          if (id && next && sameContextualLabel(this.resultSeen, result, id, next)) labelIds.set(id, next)
        }
        this.resultSeen = result
        this.guessedIds = new Set([...this.guessedIds].flatMap(id => idRemap.get(id) ?? []))
        for (const [id, next] of idRemap) if (next && !this.certainIds.get(id)) this.guessedIds.add(next)
        const kept = outside && !sourceReplaced && (sameDraft || (!(outsidePrecise && activeId && !this.certainIds.get(activeId)) && !changedPreciseItems.some(item => item.entityId === this.overlayEntity || item.entityId === this.inPlaceSession?.entityId))) && this.keepsLabel(eventModeling ? this.certainIds : idRemap, edits, before)
        const discarded = kept ? null : outside ? this.externalLoss(idRemap, edits, before) : this.refusedCaption()
        if (!kept && this.submission?.interrupted) this.writes.refused()
        const focus = document.activeElement
        const returnFocus = discarded && (focus === document.body || this.container.contains(focus) ||
          (origin === 'history' && focus instanceof HTMLButtonElement))
        const size = this.svgSize
        this.preserveFitAt = origin === 'canvas' && size && this.lastRenderedCode && !this.inlineInput && !this.inPlaceSession &&
          this.zoomTx >= 0 && this.zoomTy >= 0 &&
          this.zoomTx + size.width * this.zoomScale <= this.viewport.clientWidth &&
          this.zoomTy + size.height * this.zoomScale <= this.viewport.clientHeight ? this.cameraRevision : null
        if (sourceReplaced) { this.drawingReplaced = true; this.radarHistory.clear() }
        this.pressHistory.change(idRemap, this.certainIds, this.drawingReplaced)
        this.followQueuedEdits(eventModeling || outsidePrecise || contextInsertion ? labelIds : idRemap, sourceReplaced, origin === 'external' || outsidePrecise || ((eventModeling || contextInsertion) && outside), outside && (origin !== 'history' || previousItems?.typeId === 'wardley'), previousItems?.typeId, labelIds)
        this.removingEntities = this.remapTargets(eventModeling || contextInsertion ? this.certainIds : idRemap, sourceReplaced, kept) && origin === 'canvas'
        if (kept) this.rebaseLabel()
        this.checkVisibilityAfterChange = origin === 'code' || origin === 'api' || origin === 'external'
        const [id] = this.editor.selection
        if (this.panZoomEnabled && origin === 'canvas' && this.editor.selection.length === 1 &&
          id.startsWith('node:') && this.correlation && !this.correlation.nodes.has(id)) {
          this.pendingReveal = { id, code, camera: this.cameraRevision, created: true }
        }
        if (this.editor.result === result) this.invalidateDiagnostics()
        if (this.editor.result !== result) return
        this.scheduleRender(origin === 'canvas' || origin === 'history', origin === 'external')
        if (origin === 'history') {
          this.radarReturn = this.radarHistory.get(result.code)
          this.restoreRadarReturn = !!this.radarReturn
        }
        if (origin === 'history' && ownedFocus && id && document.activeElement === document.body) this.focusCanvas()
        if (discarded) {
          if (returnFocus) this.focusCanvas()
          if (origin === 'external' || (outsidePrecise && ['journey', 'treemap'].includes(previousItems?.typeId ?? ''))) this.deselect()
          this.announceDiscard(discarded)
        }
      }),
      this.editor.on('selectionChange', ({ entityIds, origin }) => {
        if (origin !== 'canvas' && this.popoverAnchorPick && (entityIds.length !== 1 || entityIds[0] !== this.popoverAnchorPick.entityId)) this.popoverAnchorPick = null
        if (entityIds.length && this.submission?.refused && !entityIds.includes(this.draftOwner())) this.discardDraft()
        this.applySelectionStyles()
      }),
    )

    const keydown = (e: KeyboardEvent) => this.onKeyDown(e)
    this.container.addEventListener('keydown', keydown)
    this.container.addEventListener('keydown', this.growFromLabel, true)
    this.disposers.push(() => {
      this.container.removeEventListener('keydown', keydown)
      this.container.removeEventListener('keydown', this.growFromLabel, true)
    })

    canvasEditors.set(this.container, this.editor)
    this.disposers.push(() => canvasEditors.delete(this.container))
    const docPointerDown = (e: PointerEvent) => {
      if (!this.submission?.refused) this.setActionStatus('')
      const path = e.composedPath()
      const own = path.includes(this.container)
      const shared = path.some(el => canvasEditors.get(el) === this.editor)
      if (this.submission?.refused && !path.includes(this.submission.input)) {
        const entity = this.entityHitFromEvent(e)
        const action = path.some(el => el instanceof Element && el.matches('.mw-popover, .mw-plus-menu, .mw-lifeline-plus'))
        if (shared && !entity && !action) {
          e.preventDefault()
          this.submission.input.focus({ preventScroll: true })
          return
        }
        if (shared && (!own || action)) this.discardDraft()
      }
      if (own) {
        this.clearOutsideSelection()
        if (!path.some(el => el instanceof Element && el.matches('.mw-plus-menu, .mw-lifeline-plus'))) this.clearLifelineUi()
        if (!this.panZoomEnabled && (e.target === this.svgHost || e.target === this.container)) {
          this.editor.isolateListeners(() => this.editor.clearSelection('canvas'))
        }
        return
      }
      const opening = this.editor.code
      if (shared) {
        if (!this.submission?.refused) this.inPlaceSession?.finish?.('commit')
      } else this.flushEdits('leave')
      this.clearLifelineUi()
      this.popover.hide()
      if (!this.editor.selection.length || shared) return
      if (this.editor.code === opening) this.clearSelection()
      else this.editor.isolateListeners(() => this.editor.clearSelection('canvas'))
    }
    // capture phase: other widgets on the page (e.g. CodeMirror) stop the
    // bubbling pointerdown before it would reach the document
    document.addEventListener('pointerdown', docPointerDown, true)
    this.disposers.push(() => document.removeEventListener('pointerdown', docPointerDown, true))
    const windowBlur = (event: FocusEvent) => {
      if (event.target === window) this.flushEdits('leave', false)
    }
    const pageHide = () => this.flushEdits('leave', false)
    window.addEventListener('blur', windowBlur)
    window.addEventListener('pagehide', pageHide)
    this.disposers.push(() => {
      window.removeEventListener('blur', windowBlur)
      window.removeEventListener('pagehide', pageHide)
    })

    const claimClick = (event: MouseEvent) => {
      if (!event.detail || !this.handledPress) return
      handledClicks.add(event)
      const entityId = this.pressedEntity
      this.pressedEntity = undefined
      if (this.pressedButton) event.stopPropagation()
      else if (entityId) this.hooks.onEntityClick?.(entityId, event)
    }
    let selecting: HTMLElement | null = null
    let pressedOutside = false
    const holdSelection = (event: Event) => {
      if (pressedOutside) event.preventDefault()
    }
    const startTextSelection = (event: MouseEvent) => {
      selecting = null
      pressedOutside = false
      if (event.button !== 0 || !(event.target instanceof Node)) return
      if (event.detail >= 2 && this.press?.button && this.continueToolbarTap(this.press.down, true)) {
        event.preventDefault()
        return
      }
      const label = this.inlineInput ?? this.inPlaceSession?.label
      if (!label || label !== document.activeElement) return
      if (!label.contains(event.target)) {
        if (this.handledDouble) event.preventDefault()
        else {
          pressedOutside = true
          const selection = document.getSelection()
          if (selection && (label.contains(selection.anchorNode) || label.contains(selection.focusNode))) selection.removeAllRanges()
        }
        return
      }
      if (event.detail >= 3) {
        event.preventDefault()
        label.ownerDocument.getSelection()?.selectAllChildren(label)
        return
      }
      if (event.detail !== 1 || event.shiftKey) return
      selecting = label
      const selection = document.getSelection()
      if (selection && !selection.isCollapsed && label.contains(selection.anchorNode) && label.contains(selection.focusNode)) {
        selection.removeAllRanges()
      }
    }
    const finishTextSelection = (event: MouseEvent) => {
      pressedOutside = false
      const label = selecting
      selecting = null
      if (!label || document.activeElement !== label || !label.isConnected) return
      const box = label.getBoundingClientRect()
      if (event.clientX >= box.left && event.clientX <= box.right &&
        event.clientY >= box.top && event.clientY <= box.bottom) return
      const hit = labelHitAt(label, event)
      if (hit && caretOffsetWithin(label) >= 0) placeCaretAt(label, hit.offsetAt(event), true)
    }
    document.addEventListener('mouseup', finishTextSelection, true)
    document.addEventListener('selectstart', holdSelection, true)
    this.container.addEventListener('mousedown', startTextSelection, true)
    const backgroundDouble = (e: MouseEvent) => {
      const svg = this.svg
      const target = e.target instanceof Element ? e.target : null
      if (!svg || !target || svg.contains(target) || this.readOnly) return
      if (this.overlayHost.contains(target) && (!target.closest('.mw-popover') || target.closest('button, input, textarea, [contenteditable=true]'))) return
      this.redirectDouble(e, svg, null)
    }
    this.container.addEventListener('dblclick', backgroundDouble)
    this.disposers.push(() => this.container.removeEventListener('dblclick', backgroundDouble))
    this.container.addEventListener('pointerdown', this.startPress, true)
    this.container.addEventListener('click', claimClick, true)
    const holdLinks = (event: MouseEvent) => {
      const svg = this.svg
      const target = event.target instanceof Element ? event.target : null
      if (this.readOnly || !svg || !target || !svg.contains(target)) return
      const link = target.closest('a')
      const bound = !link && target.closest('.clickable')
      if (!link && !bound) return
      event.preventDefault()
      if (!bound) return
      event.stopPropagation()
      if (!handledClicks.has(event)) this.onSvgClick(event)
    }
    this.svgHost.addEventListener('click', holdLinks, true)
    this.disposers.push(() => this.svgHost.removeEventListener('click', holdLinks, true))
    document.addEventListener('pointermove', this.movePress, true)
    document.addEventListener('pointerup', this.finishPress, true)
    document.addEventListener('pointercancel', this.finishPress, true)
    this.disposers.push(() => {
      document.removeEventListener('mouseup', finishTextSelection, true)
      document.removeEventListener('selectstart', holdSelection, true)
      this.container.removeEventListener('mousedown', startTextSelection, true)
      this.container.removeEventListener('pointerdown', this.startPress, true)
      this.container.removeEventListener('click', claimClick, true)
      document.removeEventListener('pointermove', this.movePress, true)
      document.removeEventListener('pointerup', this.finishPress, true)
      document.removeEventListener('pointercancel', this.finishPress, true)
    })

    if (this.panZoomEnabled) this.setupPanZoom()

    void this.render()
  }

  on<K extends keyof ViewEventMap>(event: K, fn: (payload: ViewEventMap[K]) => void): () => void {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set())
    this.listeners.get(event)!.add(fn as never)
    return () => this.listeners.get(event)!.delete(fn as never)
  }

  private emit<K extends keyof ViewEventMap>(event: K, payload: ViewEventMap[K]) {
    this.listeners.get(event)?.forEach((fn) => (fn as (p: ViewEventMap[K]) => void)(payload))
  }

  get currentTool(): Tool {
    return this.tool
  }

  get renderError(): string | null {
    return this.lastError?.diagnostics[0]?.message ?? null
  }

  setTool(tool: Tool) {
    if (tool === 'connect' && (['agentflow', 'eventmodeling'].includes(this.editor.result.typeInfo?.id ?? '') || (this.editor.result.typeInfo?.id === 'wardley' && !this.editor.result.lineItems?.connectable))) tool = 'select'
    this.tool = tool
    this.container.classList.toggle('mw-tool-connect', tool === 'connect')
    this.cancelConnect()
    this.emit('toolChange', tool)
  }

  private mountWrites() {
    this.writes.mount(this, {
      renderer: this.renderer,
      drawing: this.settledDrawing,
      shown: () => this.svg && this.lastRenderedCode && !this.chartPreviewCode && !this.overlayPreview && !this.drawingReplaced
        ? { code: this.lastRenderedCode, svg: this.svg } : null,
      writable: () => !this.destroyed && !this.readOnly && !this.editingUnavailable,
      discardDraft: () => this.discardDraft(),
      lost: name => this.announceDiscard(name),
      undrawable: name => this.announce('Kept the edit to ' + name + ', but it cannot be applied safely. Fix it in the diagram source.'),
      warn: () => this.setActionStatus('Saved. The renderer hides part of this label. Edit again to see the full text.'),
    })
  }

  private readonly settledDrawing = (source: string) =>
    !this.inlineInput && !this.inPlaceSession && source === this.lastRenderedCode ? this.svg : null

  commitEdit(): Promise<boolean> {
    const mark = this.writes.refusalMark
    this.inPlaceSession?.finish?.('commit')
    this.commitOverlay?.()
    return this.writes.settled(mark)
  }

  private flushEdits(mode: FlushMode, close = true) {
    if (this.submission?.refused) {
      if (mode === 'destroy' && close) this.discardDraft()
      return
    }
    try {
      if (close) {
        this.inPlaceSession?.finish?.('commit')
        this.commitOverlay?.()
      } else {
        this.inPlaceSession?.write?.()
        if (this.overlayLive) this.overlayLive.write()
        else this.commitOverlay?.()
      }
      this.writes.flush(this, mode)
    } catch (error) {
      if (close) {
        this.inPlaceSession?.finish?.('stop')
        this.closeInlineEditor(false)
      }
      throw error
    }
  }

  private sharesEditor(node: Node | null) {
    for (let el = node; el; el = el.parentNode) if (canvasEditors.get(el) === this.editor) return true
    return false
  }

  private openInput() {
    return this.inPlaceSession?.label ?? this.inlineInput
  }

  private leavesCanvas(event: FocusEvent) {
    const next = event.relatedTarget
    return next instanceof Node ? !this.sharesEditor(next) : !document.hasFocus()
  }

  private reopenDraft(entityId: string, draft: Node[]) {
    void this.render().then(() => {
      if (this.destroyed || this.inlineInput || this.inPlaceSession || !this.editor.entityExists(entityId)) return
      const elsewhere = document.activeElement
      this.editEntityLabel(entityId)
      const input = this.openInput()
      if (!input) return
      input.replaceChildren(...draft)
      this.keepDraft(input)
      if (elsewhere instanceof HTMLElement && elsewhere !== document.body && !this.container.contains(elsewhere)) {
        elsewhere.focus({ preventScroll: true })
      }
    })
  }

  whenWritesSettle(): Promise<boolean> {
    return this.writes.settled()
  }

  canDeleteSelection(): boolean {
    const ids = this.writes.selected
    return !this.readOnly && !this.drawingReplaced && !!ids?.length && this.canDelete(ids) && this.radarDeleteMatchesDrawing(ids)
  }

  deleteSelection(): void {
    if (this.readOnly || this.drawingReplaced) return
    const ids = this.writes.selected
    if (!ids || ids.length) this.gesture(selection => this.deleteEntities(selection), undefined, 'delete', { ids: ids && [...ids] })
  }

  registerInteractionTarget(target: Element): () => void {
    let entry = interactionTargets.get(target)
    if (!entry || entry.editor !== this.editor) {
      entry = { editor: this.editor, count: 0 }
      interactionTargets.set(target, entry)
    }
    entry.count++
    const registration = entry
    canvasEditors.set(target, this.editor)
    let active = true
    const release = () => {
      if (!active) return
      active = false
      this.interactionReleases.delete(release)
      if (interactionTargets.get(target) !== registration) return
      if (--registration.count === 0) {
        interactionTargets.delete(target)
        if (canvasEditors.get(target) === this.editor) canvasEditors.delete(target)
      }
    }
    this.interactionReleases.add(release)
    return release
  }

  setReadOnly(readOnly: boolean) {
    this.closeJsonPrompt?.()
    const lost = readOnly ? this.externalLoss() : null
    this.readOnly = readOnly
    if (this.editingUnavailable) this.setActionStatus('')
    this.container.classList.toggle('mw-readonly', readOnly)
    this.syncWardleyKeyboard()
    if (readOnly && document.activeElement instanceof Element && document.activeElement.matches('g.wardley-node[data-mw-entity]') && this.svg?.contains(document.activeElement)) this.focusCanvas()
    if (readOnly) {
      this.cancelPress()
      this.plusDragCleanup?.()
      this.inPlaceSession?.finish?.('stop')
    }
    this.closeInlineEditor(false)
    this.cancelConnect()
    this.clearLifelineUi()
    this.updatePopover()
    if (this.editor.selection[0]) this.emit('selectionTargetChange', { entityId: this.editor.selection[0] })
    if (lost) this.announceDiscard(lost)
    if (!readOnly && this.editingUnavailable) void this.render()
  }

  private syncWardleyKeyboard() {
    for (const node of this.svg?.querySelectorAll('g.wardley-node[data-mw-entity]') ?? []) {
      node.setAttribute('tabindex', this.readOnly ? '-1' : '0')
      if (this.readOnly) node.setAttribute('aria-disabled', 'true')
      else node.removeAttribute('aria-disabled')
    }
  }

  /** Replace the interaction hooks (bindings re-apply this when props change). */
  setHooks(hooks: ViewHooks) {
    this.hooks = hooks
  }

  setAccentColor(color: string) {
    this.container.style.setProperty('--mw-accent', color)
  }

  /** Re-initialize mermaid with new config (e.g. theme) and re-render. */
  setMermaidConfig(config: Record<string, unknown>) {
    if (!this.mermaid) return
    this.closeJsonPrompt?.()
    this.mermaidConfig = { ...this.mermaidConfig, ...config }
    this.renderer = mermaidAdapter(this.mermaid, this.mermaidConfig)
    this.lastError = null
    this.errorBadge.style.display = 'none'
    this.chartPreviewCode = null
    this.drawn = null
    this.mountWrites()
    this.lastRenderedCode = ''
    this.invalidateDiagnostics()
    void this.render()
  }

  /** Add a node and immediately open its inline label editor. */
  addNode(shape: ShapeId = 'rect', label = 'New node') {
    if (this.readOnly) return
    this.addAndEdit({ type: 'addNode', shape, label })
  }

  addPacketField(itemId: string, width: number) {
    if (this.readOnly || this.editor.selection.length !== 1 || this.editor.selection[0] !== itemId) return
    this.addAndType(id => ({ type: 'li.addPacketField', itemId: id, width }), 'packet')
  }

  addRadarSeries(itemId: string) {
    if (this.readOnly || this.editor.selection.length !== 1 || this.editor.selection[0] !== itemId) return
    const picked = this.pickedElement(itemId)
    const row = this.editor.result.lineItems?.items.find(item => item.entityId === itemId)
    this.radarReturn = picked?.closest('[data-mw-value]') && row
      ? { id: itemId, caption: (picked.textContent ?? '').replace(/\s+/g, ' ').trim(), row: row.text } : undefined
    if (this.radarReturn) {
      this.radarHistory.set(this.editor.code, this.radarReturn)
      if (this.radarHistory.size > 16) this.radarHistory.delete(this.radarHistory.keys().next().value!)
    }
    this.addAndType(id => ({ type: 'li.addRadarSeries', itemId: id }), 'radar')
  }

  private addAndEdit(op: EditorOp) {
    this.discardDraft()
    this.dispatch(op, 'add this item', result => {
      this.pendingEditEntity = result.created?.[0] ?? null
      this.pendingEditLine = false
    })
  }

  private addAndType(make: (id: string, adding: Adding) => EditorOp | null, context?: 'packet' | 'radar') {
    const adding: Adding = {}
    let declined = false
    if (!context) this.discardDraft()
    this.gesture(([id]) => {
      if (this.readOnly) { this.writes.refused(); return }
      const op = id ? make(id, adding) : null
      if (!id) this.announceInterruption()
      if (op) this.dispatch(op, 'add this item', result => adding.follow?.(result.created?.[0] ?? null), () => { adding.reason = 'this item cannot be added safely. Edit the diagram source instead.' })
      else {
        declined = true
        this.writes.refused()
      }
    }, context && this.editor.selection[0] ? { entityId: this.editor.selection[0], index: 0, packet: context === 'packet', radar: context === 'radar' } : undefined,
    !context && ['architecture', 'block', 'c4', 'requirement'].includes(this.editor.result.typeInfo?.id ?? '') ? 'insertion' : 'toolbar')
    if (!declined) this.startEdit(id => context === 'packet' ? this.editEntity(id, null, false, true) : this.editEntityLabel(id), undefined, false, adding)
  }

  private addItem(place: 'childOf' | 'after') {
    this.addAndType((id, adding) => {
      if (place === 'childOf') return { type: 'li.addItem', childOf: id }
      const { lineItems } = this.editor.result
      if (lineItems?.typeId !== 'mindmap' || id !== lineItems.items[0]?.entityId) return { type: 'li.addItem', after: id }
      adding.reason = 'a mindmap has one root. Add a child instead.'
      this.announce('A mindmap has one root. Add a child instead.')
      return null
    })
  }

  private readonly growFromLabel = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || isCompositionKey(e) ||
      !['mindmap', 'treeview', 'ishikawa'].includes(this.editor.result.typeInfo?.id ?? '')) return
    if (['treeview', 'ishikawa'].includes(this.editor.result.typeInfo?.id ?? '')) {
      const id = this.editor.selection[0]
      if (!id || !this.editor.preview({ type: 'li.addItem', childOf: id })) return
    }
    const label = this.openInput()
    if (!this.pendingInput && (this.overlayDraft?.line || !(label && e.target instanceof Node && label.contains(e.target)))) return
    e.preventDefault()
    e.stopPropagation()
    if (e.repeat) return
    if (this.pendingInput) this.pendingInput.submit()
    else void this.commitEdit()
    if (this.submission?.refused) return
    this.focusCanvas()
    this.addItem('childOf')
  }

  private keepsLabel(ids: IdRemap, edits: TextEdit[] = [], before = this.editor.code) {
    const session = this.inPlaceSession
    const entityId = session ? session.entityId : this.overlayEntity
    const typing = !!session?.label && session.label.contains(document.activeElement)
    const known = session ? (text: string) => typing ? session.written.has(text) : text === session.lastCommitted : this.overlayDraft?.known
    const row = session ? session.row : this.overlayDraft?.follow
    if (row) {
      const line = this.followLine(row.line, edits, before)
      const text = line === null ? null : row.read(this.editor.result, line)
      if (line === null || text === null || !known?.(text)) return false
      row.line = line
      return true
    }
    if (!entityId || !known || (ids.has(entityId) && ids.get(entityId) !== entityId)) return false
    const label = this.labelTarget(entityId, null, !session && !!this.overlayDraft?.line)?.current
    return this.editor.entityExists(entityId) && label !== undefined && known(label)
  }

  private resubmit(input: HTMLElement, submit: () => void) {
    const prior = this.submission
    if (prior?.input !== input || prior.refused) return false
    const cancels = (prior.cancels ?? 0) + 1
    const since = prior.since ?? performance.now()
    const overdue = cancels >= RESUBMIT_LIMIT.cancels || performance.now() - since > RESUBMIT_LIMIT.ms
    const arrived = overdue ? arrivals() : null
    this.resetSubmission(input)
    this.overdue = overdue
    try {
      submit()
    } finally {
      this.overdue = false
    }
    const { submission } = this
    if (submission?.input === input) Object.assign(submission, { since, cancels })
    void arrived?.then(() => {
      if (!this.destroyed && this.submission?.since === since) this.writes.flush(this, 'leave')
    })
    return true
  }

  private rebaseLabel() {
    if (this.inPlaceSession) this.inPlaceSession.rebase?.()
    else this.overlayDraft?.rebase()
  }

  private remapTargets(ids: IdRemap, replaced: boolean, kept = false) {
    if (replaced || (this.pendingPick && ids.get(this.pendingPick.entityId) === null)) this.pendingInput?.release()
    let removed = false
    for (const [id, next] of ids) {
      if (next === null) removed = true
      if (id === next && !replaced) continue
      this.changingIds.add(id)
      if (next) this.changingIds.add(next)
    }
    for (const press of [this.lastTap, this.press]) {
      if (!press) continue
      const acts = press === this.press && (this.press?.button || this.dragEvent)
      const followed = acts ? this.certainIds : ids
      const next = remapSelection([press.pick.entityId], followed)?.[0]
      if (!next || replaced) {
        if (press === this.press) {
          if (this.press?.button || this.dragging || (this.connectSource && this.press?.moved)) this.announceInterruption()
          this.cancelPress()
        } else this.lastTap = null
      } else {
        press.pick.entityId = next
        if (press === this.press) {
          if (this.connectSource) this.connectSource = next
          if (this.dragEvent) this.dragEvent = next
        }
      }
    }
    const pick = this.popoverAnchorPick
    if (pick) {
      const next = ids.get(pick.entityId)
      this.popoverAnchorPick = next && !replaced ? { ...pick, entityId: next } : null
    }
    if (this.pendingEditEntity) this.pendingEditEntity = replaced ? null : ids.get(this.pendingEditEntity) ?? null
    const session = this.inPlaceSession
    if (session && !kept && (replaced || !session.history?.previewResult(null) ||
      (ids.has(session.entityId) && ids.get(session.entityId) !== session.entityId))) session.finish?.('stop')
    const entity = this.overlayEntity
    const typing = !replaced && !!this.overlayLive?.history?.previewResult(null) &&
      !(entity && ids.has(entity) && ids.get(entity) !== entity)
    if (this.inlineInput && !typing && !kept) this.closeInlineEditor(false)
    return removed
  }

  private get stalePeleDiagram() {
    return this.renderer.id === 'pele' && this.editor.code !== this.lastRenderedCode
  }

  private scheduleRender(immediate = false, outside = false) {
    if (!outside && !this.submission?.refused) this.setActionStatus('')
    if (this.stalePeleDiagram) {
      this.clearLifelineUi()
      if (!this.press && (this.connectSource || this.dragEvent)) this.cancelPress()
    }
    const drawsNow = immediate && !this.inPlaceSession
    if (drawsNow || this.stalePeleDiagram) queueMicrotask(() => {
      if (!this.destroyed) this.updatePopover()
    })
    if (drawsNow) {
      void this.render()
      return
    }
    if (this.renderTimer) clearTimeout(this.renderTimer)
    this.renderTimer = setTimeout(() => void this.render(), this.debounceMs)
  }

  // ----- pan / zoom -----

  private setupPanZoom() {
    this.container.classList.add('mw-panzoom')

    const onWheel = (e: WheelEvent) => {
      if (!this.navigating && !this.inPlaceSession && !this.inlineInput) return
      if (!e.ctrlKey && !e.metaKey) {
        if (!this.navigating) return
        if (e.target instanceof Node && (this.overlayHost.contains(e.target) || this.openInput()?.contains(e.target))) return
        e.preventDefault()
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.viewport.clientHeight : 1
        this.shiftCamera(-e.deltaX * unit, -e.deltaY * unit)
        return
      }
      e.preventDefault()
      // pinches stream small deltas; discrete wheel ticks send ±100+ — clamp
      // so one tick can't triple the scale
      const delta = Math.max(-40, Math.min(40, e.deltaY))
      this.zoomAt(e.clientX, e.clientY, Math.exp(-delta * 0.01))
    }
    this.container.addEventListener('wheel', onWheel, { passive: false })
    this.disposers.push(() => this.container.removeEventListener('wheel', onWheel))

    const touchPts = new Map<number, { x: number; y: number }>()
    let pinchDist = 0
    let centerX = 0
    let centerY = 0
    let gestureScale = 1
    const startGesture = (e: Event) => {
      if (!this.navigating || touchPts.size) return
      e.preventDefault()
      gestureScale = 1
    }
    const changeGesture = (e: Event) => {
      if (!this.navigating || touchPts.size || !('scale' in e) || typeof e.scale !== 'number' ||
        !('clientX' in e) || typeof e.clientX !== 'number' || !('clientY' in e) || typeof e.clientY !== 'number') return
      e.preventDefault()
      this.zoomAt(e.clientX, e.clientY, e.scale / gestureScale)
      gestureScale = e.scale
    }
    this.container.addEventListener('gesturestart', startGesture)
    this.container.addEventListener('gesturechange', changeGesture)
    this.disposers.push(() => {
      this.container.removeEventListener('gesturestart', startGesture)
      this.container.removeEventListener('gesturechange', changeGesture)
    })

    const onDown = (e: PointerEvent) => {
      if (e.pointerType === 'touch') {
        if (!this.navigating || touchPts.size >= 2 || !(e.target instanceof Node) || !this.svgHost.contains(e.target)) return
        if (this.openInput()?.contains(e.target)) return
        touchPts.set(e.pointerId, { x: e.clientX, y: e.clientY })
        if (touchPts.size === 2) {
          const [a, b] = [...touchPts.values()]
          pinchDist = Math.hypot(a.x - b.x, a.y - b.y)
          centerX = (a.x + b.x) / 2
          centerY = (a.y + b.y) / 2
          this.cancelPress()
          // the first finger may have opened a pan session — the gesture is
          // a pinch now, so drop it and make sure its release selects nothing
          this.panSession = null
          this.container.classList.remove('mw-panning')
          this.suppressNextClick = true
          this.popover.hide()
          return
        }
      }
      if (e.button !== 0) return
      if (this.tool === 'connect' || e.altKey) return
      const target = e.target as Element | null
      if (!target || (this.press && e.pointerType !== 'touch')) return
      if (e.pointerType !== 'touch' && this.backgroundPress !== e && (!this.svgHost.contains(target) || this.entityHitFromEvent(e))) return
      if (this.inlineInput || this.inPlaceSession) e.preventDefault()
      this.panSession = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, tx: this.zoomTx, ty: this.zoomTy, moved: false }
    }
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch' && touchPts.has(e.pointerId)) {
        touchPts.set(e.pointerId, { x: e.clientX, y: e.clientY })
        if (touchPts.size >= 2 && pinchDist > 0) {
          const [a, b] = [...touchPts.values()]
          const d = Math.hypot(a.x - b.x, a.y - b.y)
          if (d > 0) {
            const x = (a.x + b.x) / 2
            const y = (a.y + b.y) / 2
            this.zoomAt(centerX, centerY, d / pinchDist)
            this.shiftCamera(x - centerX, y - centerY)
            centerX = x
            centerY = y
            pinchDist = d
            this.suppressNextClick = true
          }
          return
        }
      }
      const pan = this.panSession
      if (!pan || e.pointerId !== pan.pointerId) return
      const dx = e.clientX - pan.x
      const dy = e.clientY - pan.y
      if (!pan.moved && Math.hypot(dx, dy) > 4) {
        pan.moved = true
        if (this.press) this.cancelPress()
        setNavigation(true)
        this.container.classList.add('mw-panning')
        try {
          this.viewport.setPointerCapture(e.pointerId)
        } catch {
          // synthetic pointers (tests, automation) have no capturable id
        }
        this.popover.hide()
      }
      if (pan.moved) {
        this.pressHistory.moved()
        this.followFit = false
        const scale = hostScale(this.viewport)
        this.zoomTx = pan.tx + dx / scale
        this.zoomTy = pan.ty + dy / scale
        this.cameraRevision++
        this.applyViewTransform()
      }
    }
    const onUp = (e: PointerEvent) => {
      if (e.pointerType === 'touch') {
        touchPts.delete(e.pointerId)
        if (touchPts.size < 2) pinchDist = 0
      }
      const pan = this.panSession
      if (!pan || e.pointerId !== pan.pointerId) return
      this.panSession = null
      this.container.classList.remove('mw-panning')
      if (pan.moved) {
        this.suppressNextClick = true
        this.updatePopover()
      } else if (e.type === 'pointerup') {
        if (this.submission?.refused || this.handledPress) return
        this.commitEdit()
        // Background tap that never became a pan — treat as "tap outside" and
        // dismiss the current selection + popover. The SVG's own click handler
        // does this too, but only when the tap lands ON the SVG. In panzoom
        // mode the SVG is often smaller than its host div (centered with
        // padding), so taps on the empty margin only reach the host — the
        // click never bubbles to the SVG and the popover would otherwise
        // stay pinned to the selected node.
        this.clearSelection()
      }
    }
    this.container.addEventListener('pointerdown', onDown)
    this.container.addEventListener('pointermove', onMove)
    this.container.addEventListener('pointerup', onUp)
    this.container.addEventListener('pointercancel', onUp)
    this.disposers.push(() => {
      this.container.removeEventListener('pointerdown', onDown)
      this.container.removeEventListener('pointermove', onMove)
      this.container.removeEventListener('pointerup', onUp)
      this.container.removeEventListener('pointercancel', onUp)
    })

    const controls = document.createElement('div')
    controls.className = 'mw-zoom-controls'
    const keepEditing = (e: PointerEvent) => {
      e.stopPropagation()
      if (this.openInput() || this.pendingInput) e.preventDefault()
    }
    const btn = (title: string, iconMarkup: string, fn: () => void) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'mw-zoom-btn'
      b.title = title
      b.innerHTML = iconMarkup
      b.addEventListener('pointerdown', keepEditing)
      b.addEventListener('click', (e) => {
        e.stopPropagation()
        fn()
      })
      b.setAttribute('aria-label', title)
      controls.appendChild(b)
      return b
    }
    const camera = (action: () => void, fit = false) => {
      if ((!fit && !this.writes.pending) || (this.openInput() && !this.submission)) action()
      else this.gesture(action, undefined, 'camera')
    }
    const fit = () => camera(() => this.fitView(), true)
    btn('Zoom out', ICONS.minus, () => camera(() => this.zoomBy(1 / 1.25)))
    btn('Zoom in', ICONS.plus, () => camera(() => this.zoomBy(1.25)))
    btn('Fit diagram', ICONS.maximize, fit)
    const overview = new DiagramOverview((x, y) => {
      if (!this.svgSize) return
      const scale = hostScale(this.viewport)
      this.shiftCamera(
        scale * (this.viewport.clientWidth / 2 - this.zoomTx - x * this.svgSize.width * this.zoomScale),
        scale * (this.viewport.clientHeight / 2 - this.zoomTy - y * this.svgSize.height * this.zoomScale),
      )
    })
    overview.button.addEventListener('pointerdown', keepEditing)
    this.overview = overview
    const phone = window.matchMedia?.(PHONE_QUERY)
    let exitRequest = 0
    const leave = () => {
      if (!this.navigating) return
      setNavigation(false)
      toggle.focus({ preventScroll: true })
    }
    const enter = () => {
      if (this.navigating) return
      if (phone?.matches) {
        const dialog = document.createElement('dialog')
        dialog.className = 'mw-canvas mw-panzoom mw-exploring mw-expanded'
        dialog.setAttribute('aria-label', 'Diagram')
        dialog.addEventListener('keydown', e => {
          if (e.key === 'Escape' && !isCompositionKey(e)) exitRequest++
        }, true)
        dialog.oncancel = e => {
          if (this.openInput() || this.pendingInput) {
            exitRequest++
            e.preventDefault()
          }
        }
        dialog.onclose = () => {
          if (this.expanded === dialog) leave()
        }
        this.container.append(dialog)
        dialog.append(this.svgHost, this.overlayHost, this.errorBadge, controls, overview.button)
        this.expanded = dialog
        dialog.showModal()
        this.fitView()
        if (this.zoomScale < 1) this.zoomBy(Math.min(3, 1 / this.zoomScale))
      }
      setNavigation(true)
      this.focusCanvas()
    }
    const toggle = btn('Pan & zoom', '', () => {
      const dialog = this.expanded
      if (!dialog) return camera(this.navigating ? leave : enter)
      const request = ++exitRequest
      if (this.pendingInput) this.pendingInput.submit()
      else if (this.openInput()) void this.commitEdit()
      this.gesture(() => {
        if (this.expanded === dialog && request === exitRequest && !this.pendingInput) leave()
      })
    })
    toggle.classList.add('mw-navigate')
    this.container.append(controls, overview.button)
    this.zoomControls = controls
    const setNavigation = (active: boolean) => {
      this.navigating = active
      this.container.classList.toggle('mw-exploring', active)
      const title = active ? 'Done' : 'Pan & zoom'
      toggle.textContent = toggle.title = title
      toggle.setAttribute('aria-label', title)
      if (!active) {
        this.panSession = null
        touchPts.clear()
        this.container.classList.remove('mw-panning')
        if (this.expanded) {
          this.expanded.onclose = null
          this.expanded.close()
          this.container.append(this.svgHost, this.overlayHost, this.errorBadge, controls, overview.button)
          this.expanded.remove()
          this.expanded = undefined
          if (!this.destroyed) {
            this.clearSelection()
            this.fitView()
          }
        }
      }
      this.updateOverview()
    }
    setNavigation(false)
    const outside = (event: Event) => {
      if (this.navigating && !this.expanded && !event.composedPath().includes(this.container)) setNavigation(false)
    }
    const keys = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return
      if (e.target instanceof Element && e.target.closest('input, textarea, .mw-popover')) return
      if (!this.navigating || e.metaKey || e.ctrlKey || e.altKey || this.inPlaceSession || this.inlineInput) return
      const actions: Record<string, () => void> = {
        ArrowLeft: () => camera(() => this.shiftCamera(48, 0)), ArrowRight: () => camera(() => this.shiftCamera(-48, 0)),
        ArrowUp: () => camera(() => this.shiftCamera(0, 48)), ArrowDown: () => camera(() => this.shiftCamera(0, -48)),
        '+': () => camera(() => this.zoomBy(1.25)), '=': () => camera(() => this.zoomBy(1.25)), '-': () => camera(() => this.zoomBy(.8)),
        '0': fit, Escape: () => toggle.click(),
      }
      if (!Object.hasOwn(actions, e.key)) return
      e.preventDefault()
      e.stopPropagation()
      actions[e.key]()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
    document.addEventListener('scroll', outside, true)
    this.container.addEventListener('keydown', keys)
    this.disposers.push(() => {
      setNavigation(false)
      overview.button.remove()
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
      document.removeEventListener('scroll', outside, true)
      this.container.removeEventListener('keydown', keys)
    })

    if (typeof ResizeObserver !== 'undefined') {
      let { clientWidth: width, clientHeight: height } = this.viewport
      const ro = new ResizeObserver(() => {
        const { clientWidth, clientHeight } = this.viewport
        const resized = clientWidth !== width || clientHeight !== height
        width = clientWidth
        height = clientHeight
        if (resized) this.updateOverview()
        if (!resized && !this.needsFit) return
        const label = this.inPlaceSession?.label
        if (!this.inPlaceSession && !this.inlineInput) {
          if (this.needsFit || this.followFit) this.fitView()
          else if (resized && this.popover.isOpen) this.updatePopover()
          return
        }
        this.refitAfterEdit ||= this.followFit
        this.positionOverlay?.()
        this.revealOverlay?.()
        if (label) this.revealEdit(label, label)
      })
      ro.observe(this.svgHost)
      this.disposers.push(() => ro.disconnect())
    }
  }

  /** zoom about the canvas center (used by the corner controls) */
  zoomBy(factor: number) {
    const rect = this.viewport.getBoundingClientRect()
    this.zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, factor)
  }

  private zoomAt(clientX: number, clientY: number, factor: number) {
    if (!this.panZoomEnabled) return
    const rect = this.viewport.getBoundingClientRect()
    const scale = hostScale(this.viewport)
    const px = (clientX - rect.left) / scale
    const py = (clientY - rect.top) / scale
    const minimum = this.svgSize ? Math.min(0.1, this.fitScale(this.svgSize)) : 0.1
    const next = Math.min(Math.max(this.zoomScale * factor, minimum), 4)
    const k = next / this.zoomScale
    if (k === 1) return
    this.pressHistory.moved()
    this.followFit = false
    this.zoomTx = px - (px - this.zoomTx) * k
    this.zoomTy = py - (py - this.zoomTy) * k
    this.zoomScale = next
    this.cameraRevision++
    this.applyViewTransform()
    this.updatePopover()
  }

  private fitScale({ width, height }: { width: number; height: number }) {
    const cw = this.viewport.clientWidth
    const ch = this.viewport.clientHeight
    const pad = Math.min(28, cw / 4, ch / 4)
    return Math.min((cw - pad * 2) / width, (ch - pad * 2) / height, 2)
  }

  /** scale + center the diagram to the canvas (the default view) */
  fitView() {
    if (this.fitCamera()) this.updatePopover()
  }

  private fitCamera() {
    if (!this.panZoomEnabled || !this.svg || !this.svgSize) return false
    const cw = this.viewport.clientWidth
    const ch = this.viewport.clientHeight
    if (!cw || !ch) return false
    const { width, height } = this.svgSize
    this.zoomScale = this.fitScale(this.svgSize)
    this.zoomTx = (cw - width * this.zoomScale) / 2
    this.zoomTy = (ch - height * this.zoomScale) / 2
    this.needsFit = false
    this.refitAfterEdit = false
    this.followFit = true
    this.cameraRevision++
    this.applyViewTransform()
    return true
  }

  private refitClosedEdit() {
    if (!this.refitAfterEdit) return
    queueMicrotask(() => {
      if (!this.refitAfterEdit || this.destroyed || this.inPlaceSession || this.inlineInput) return
      if (!this.followFit) this.refitAfterEdit = false
      else if (!this.renderTimer && !this.rendering) this.fitView()
    })
  }

  private shiftCamera(dx: number, dy: number) {
    this.pressHistory.moved()
    const scale = hostScale(this.viewport)
    this.zoomTx += dx / scale
    this.zoomTy += dy / scale
    this.cameraRevision++
    this.followFit = false
    this.applyViewTransform()
    this.updatePopover()
  }

  private updateOverview() {
    if (!this.overview) return
    if (!this.navigating || !this.svg || !this.svgSize || this.zoomScale <= this.fitScale(this.svgSize)) {
      if (!this.destroyed && document.activeElement === this.overview.button) this.focusCanvas()
      this.overview.button.hidden = true
      return
    }
    this.overview.update(this.svg, this.zoomTx, this.zoomTy, this.svgSize.width * this.zoomScale,
      this.svgSize.height * this.zoomScale, this.viewport)
  }

  private applyViewTransform() {
    if (!this.svg) return
    this.clearLifelineUi()
    this.applyingOwnTransform = true
    this.svg.style.transform = `translate(${this.zoomTx}px, ${this.zoomTy}px) scale(${this.zoomScale})`
    this.updateOverview()
    this.positionOverlay?.()
    // mutation records for this write are delivered in a microtask queued at
    // mutation time — before this one — so the observer still sees the flag
    queueMicrotask(() => {
      this.applyingOwnTransform = false
    })
  }

  /** pixel-size the fresh svg from its viewBox so the transform is the only scaling */
  private prepareSvgForPanZoom() {
    const svg = this.svg
    if (!svg) return
    let width = 0
    let height = 0
    const vb = svg.viewBox?.baseVal
    if (vb && vb.width && vb.height) {
      width = vb.width
      height = vb.height
    } else {
      const bb = (svg as SVGGraphicsElement).getBBox?.()
      width = bb?.width || 800
      height = bb?.height || 600
    }
    this.svgSize = { width, height }
    svg.removeAttribute('width')
    svg.removeAttribute('height')
    svg.style.width = `${width}px`
    svg.style.height = `${height}px`
    svg.style.maxWidth = 'none'
    svg.style.maxHeight = 'none'
    const outside = (offset: number, size: number, viewport: number) =>
      offset >= viewport || offset + size * this.zoomScale <= 0
    const refit = this.checkVisibilityAfterChange && !this.inPlaceSession && !this.inlineInput &&
      (this.followFit || outside(this.zoomTx, width, this.viewport.clientWidth) || outside(this.zoomTy, height, this.viewport.clientHeight))
    this.checkVisibilityAfterChange = false
    if (this.needsFit || refit) this.fitCamera()
    else {
      if (this.preserveFitAt === this.cameraRevision && !this.inlineInput && !this.pendingReveal) {
        const right = this.viewport.clientWidth - width * this.zoomScale
        const bottom = this.viewport.clientHeight - height * this.zoomScale
        if (right >= 0 && bottom >= 0) {
          this.zoomTx = Math.min(this.zoomTx, right)
          this.zoomTy = Math.min(this.zoomTy, bottom)
        }
      }
      this.applyViewTransform()
    }
    this.preserveFitAt = null
  }

  render(): Promise<void> {
    const work = this.draw()
    this.rendering = work
    const clear = () => {
      if (this.rendering !== work) return
      this.rendering = null
      this.refitClosedEdit()
    }
    void work.then(clear, clear)
    return work
  }

  private invalidateDiagnostics() {
    this.renderSeq++
    this.validationSeq++
    if (this.published.size) publishDiagnostics(this.editor, this.published, [])
  }

  private drawnSuccessfully(code: string, warnings: Diagnostic[]) {
    this.validationSeq++
    this.drawn = { code, warnings }
    publishDiagnostics(this.editor, this.published, warnings)
    this.emit('render', { ok: true })
  }

  private editingSupport() {
    const editor = this.editor
    if (editor instanceof CanvasEditor) return editor.drawing ?? editor.prepare().then(() => editor.drawing)
    const type = editor.result.typeInfo
    if (!type) return
    if (this.activeDiagram?.engine.id === type.id) return this.activeDiagram
    const support = this.lookup?.(type.id)
    if (!support || editor.diagram) return support
    return Promise.all([editor.prepare(), support]).then(([prepared, diagram]) => prepared ? diagram : undefined)
  }

  private async draw(): Promise<void> {
    if (this.destroyed || this.tearingDown) return
    if (this.renderTimer) {
      clearTimeout(this.renderTimer)
      this.renderTimer = null
    }
    // typing in place must feel like a plain textbox: never swap the SVG out
    // from under an active session. Live commits keep the code surfaces in
    // sync; the canvas catches up the moment the session ends.
    if (this.inPlaceSession || this.overlayLive?.history || this.overlayHeld) {
      this.renderHeldByEdit = true
      return
    }
    const code = this.editor.code
    const seq = ++this.renderSeq
    if (!this.inlineInput && this.chartPreviewCode === code && this.svg) {
      this.chartPreviewCode = null
      this.removingEntities = false
      this.pressHistory.unchanged()
      this.lastRenderedCode = code
      this.drawingReplaced = false
      this.changingIds.clear()
      this.guessedIds.clear()
      this.applySelectionStyles()
      this.lastError = null
      this.errorBadge.style.display = 'none'
      this.drawnSuccessfully(code, this.chartWarnings)
      return
    }
    if (code === this.lastRenderedCode && !this.guessedIds.size && !this.editingUnavailable) {
      this.removingEntities = false
      this.pressHistory.unchanged()
      if (this.drawingReplaced || this.changingIds.size) {
        this.drawingReplaced = false
        this.changingIds.clear()
        this.applySelectionStyles()
      }
      // an intervening failed parse can leave a stale error badge even though
      // the document is back to the last successfully rendered text (e.g. undo
      // right after a broken keystroke)
      if (this.lastError || (!this.published.size && this.drawn?.warnings.length)) {
        this.lastError = null
        this.errorBadge.style.display = 'none'
        if (!this.published.size) publishDiagnostics(this.editor, this.published, this.drawn?.warnings ?? [])
        this.emit('render', { ok: true })
      }
      return
    }
    this.validationSeq++
    try {
      const support = this.editingSupport()
      const loading = support instanceof Promise ? support.catch((error: unknown) => {
        const reason = error instanceof Error ? error.message : String(error)
        return { message: 'Editing support could not be loaded: ' + reason }
      }) : support
      const [diagram, block] = await longestBlock(() => this.renderer.render(code))
      if (seq !== this.renderSeq || this.destroyed || code !== this.editor.code) return
      this.previewCost = block
      // an in-place edit may have kept typing since the live commit this render
      // came from — snapshot the label's real text and caret before the swap
      // destroys them, then reinject below so no keystroke is lost
      // a session may have OPENED while the render was in flight — re-read it
      // through the accessor so the early-return narrowing above doesn't apply
      let liveEdit: LiveEdit | null = null
      const midFlightSession = this.activeInPlaceSession()
      const editingLabel = midFlightSession?.label
      if (midFlightSession && editingLabel?.isConnected) {
        liveEdit = {
          value: readLabelSnapshot(editingLabel),
          nodes: [...editingLabel.childNodes],
          selection: readSelection(editingLabel),
        }
        // a pending live-commit timer closes over the label we are about to
        // detach; the reinjection below reschedules it against the new one
        if (midFlightSession.liveTimer) {
          clearTimeout(midFlightSession.liveTimer)
          midFlightSession.liveTimer = null
        }
      }
      this.chartPreviewCode = null
      this.removingEntities = false
      this.releaseWaiting()
      const interactive = this.activeDiagram ? this.svg : null
      const focusedWardley = document.activeElement instanceof Element && this.svg?.contains(document.activeElement)
        ? document.activeElement.closest('g.wardley-node[data-mw-entity]')?.getAttribute('data-mw-entity') : null
      const restoreWardley = focusedWardley && !this.drawingReplaced && !this.changingIds.has(focusedWardley)
      if (!this.drawingReplaced) this.pressHistory.capture(interactive, code, this.overlayHost, this.popover.activeOwner)
      const inserted = insertDiagram(this.svgHost, diagram, this.renderer)
      if (!inserted) throw new Error('The renderer returned no SVG')
      this.svg = inserted
      this.activeDiagram = undefined
      this.lastError = null
      this.errorBadge.style.display = 'none'
      if (!midFlightSession && !this.inlineInput) this.takeBackPan()
      if (this.panZoomEnabled) this.prepareSvgForPanZoom()
      else inserted.style.maxWidth = '100%'
      if (this.renderer.id === 'mermaid') injectAnimationKeyframes(inserted)
      this.remeasureWhenFontsSettle()
      const renderedWarnings = this.renderer.id === 'mermaid' ? warnings(code, diagram) : []
      const reported = this.readOnly && loading instanceof Promise
      if (loading instanceof Promise) this.lastRenderedCode = ''
      if (reported) this.drawnSuccessfully(code, renderedWarnings)
      const loaded = loading instanceof Promise ? await loading : loading
      if (seq !== this.renderSeq || this.destroyed || code !== this.editor.code) return
      this.activeDiagram = this.editor instanceof CanvasEditor ? this.editor.drawing : loaded && 'engine' in loaded ? loaded : undefined
      const warning = !this.activeDiagram && loaded && 'message' in loaded ? loaded.message : undefined
      this.editingUnavailable = !!warning
      this.lastRenderedCode = code
      this.drawingReplaced = false
      this.changingIds.clear()
      this.guessedIds.clear()
      if (this.svg) {
        this.bindSvg()
        if (focusedWardley && document.activeElement === document.body) {
          const target = restoreWardley && !this.readOnly ? this.entityElement(focusedWardley) : null
          if (target instanceof SVGElement) target.focus({ preventScroll: true })
          else this.focusCanvas()
        }
        this.writes.drew(this, code, this.svg, this.activeDiagram)
        const reveal = this.pendingReveal
        this.pendingReveal = null
        if (reveal && reveal.code === code && reveal.camera === this.cameraRevision && !midFlightSession) {
          const anchor = this.selectionAnchor(reveal.id) ?? this.entityElement(reveal.id)
          if (anchor && (!reveal.created || this.editor.selection.includes(reveal.id))) {
            this.revealEdit(null, anchor, reveal.created)
          }
        } else if (this.panZoomEnabled && this.editor.selection.length === 1) {
          const id = this.editor.selection[0]
          const selected = this.selectionAnchor(id) ?? this.entityElement(id)
          if (selected) {
            const box = selected.getBoundingClientRect()
            const viewport = this.viewport.getBoundingClientRect()
            const x = box.left + box.width / 2
            const y = box.top + box.height / 2
            if (x < viewport.left || x > viewport.right || y < viewport.top || y > viewport.bottom) {
              this.revealEdit(null, selected)
            }
          }
        }
      }
      if (warning) {
        const diagnostic: Diagnostic = { message: warning, span: null, severity: 'warning', source: 'core' }
        renderedWarnings.push(diagnostic)
        if (reported) publishDiagnostics(this.editor, this.published, [...this.published, diagnostic])
      }
      if (warning || this.actionStatus.textContent === EDITOR_UNAVAILABLE) this.setActionStatus('')
      if (!reported) this.drawnSuccessfully(code, renderedWarnings)
      if (this.activeInPlaceSession()) {
        this.resumeInPlaceSession(liveEdit)
      } else if (this.pendingEditEntity) {
        const entity = this.pendingEditEntity
        this.pendingEditEntity = null
        if (this.editor.entityExists(entity)) this.editEntity(entity, null, this.pendingEditLine)
      }
    } catch (err) {
      if (seq !== this.renderSeq || this.destroyed || code !== this.editor.code) return
      this.releaseWaiting()
      const diagnostics = failure(code, this.renderer.id, err)
      const message = diagnostics[0].message
      this.lastError = { code, diagnostics }
      this.validationSeq++
      this.errorBadge.textContent = `render error: ${message}`
      this.errorBadge.style.display = 'block'
      publishDiagnostics(this.editor, this.published, diagnostics)
      this.emit('render', { ok: false, error: message })
    }
  }

  /**
   * Mermaid measures label text against the fonts the document can use at the
   * moment it renders, then bakes those measurements into fixed-width
   * `foreignObject` boxes. A webfont that lands afterwards — the normal case
   * on a first visit, where `font-display: swap` deliberately paints fallback
   * text first — is wider than the box measured for the fallback, so every
   * label ends up clipped a few pixels short for the rest of the session.
   * Nothing in mermaid or in the browser re-measures on its own.
   *
   * So once the document's fonts have settled, render again. Asking *after*
   * the render matters: mermaid's own measuring pass is usually what first
   * requests the webfont, so the pending load is only visible by then.
   *
   * This cannot loop. It arms only while fonts are still loading, and by the
   * time `ready` resolves the status is `loaded`, so the corrective render
   * arms nothing. A font that starts loading later (a host swapping theme
   * fonts at runtime) flips the status back and correctly arms a fresh wait.
   */
  private remeasureWhenFontsSettle() {
    // no FontFaceSet in older browsers and in jsdom; nothing to wait on
    const fonts: FontFaceSet | undefined = typeof document === 'undefined' ? undefined : document.fonts
    if (!fonts || this.awaitingFonts || fonts.status === 'loaded') return
    this.awaitingFonts = true
    const remeasure = () => {
      this.awaitingFonts = false
      if (this.destroyed) return
      // the code has not changed, so render() would short-circuit on
      // lastRenderedCode — clear it to force the re-measure through
      this.lastRenderedCode = ''
      void this.render()
    }
    // `ready` is spec'd never to reject, but a partial polyfill could. Either
    // way the measurements are as final as they are going to get, so both
    // settlements take the same path.
    void Promise.resolve(fonts.ready).then(remeasure, remeasure)
  }

  private bindSvg(parsed = this.editor.result) {
    const svg = this.svg
    if (!svg) return
    const { sequence } = parsed
    this.correlation = correlateDiagram(svg, parsed, this.renderer, this.activeDiagram)
    this.syncWardleyKeyboard()
    markHatching(svg)
    this.seqCorrelation = sequence ? this.correlateSequence(svg, sequence) : null
    this.overview?.invalidate()
    this.updateOverview()
    this.clearLifelineUi()
    this.armVisibilityRetry(svg, sequence)

    svg.addEventListener('click', (e) => {
      if (!handledClicks.has(e)) this.onSvgClick(e)
    })
    svg.addEventListener('dblclick', (e) => {
      const hit = this.entityHitFromEvent(e)
      if (!this.redirectDouble(e, svg, hit)) this.onSvgDblClick(e, hit)
    })
    if (parsed.lineItems?.typeId === 'wardley') svg.addEventListener('focusin', event => {
      const node = event.target instanceof Element ? event.target.closest('g.wardley-node[data-mw-entity]') : null
      const id = node?.getAttribute('data-mw-entity')
      if (!id || this.guessedIds.has(id) || !this.drawsSource()) return
      this.editor.isolateListeners(() => this.editor.setSelection([id], 'canvas'))
    })
    if (this.lastTap) this.lastTap.redrawn = true
    if (this.press) this.press.redrawn = true
    if (this.dragging) this.computeDropSlots()
    if (this.ghostPath) svg.append(this.ghostPath)
    if (this.connectSource) this.entityElement(this.connectSource)?.classList.add('mw-connect-source')
    if (this.press?.at && !this.press.button) this.onSvgPointerMove(this.press.at)
    this.followPlusDrag?.()
    if (this.seqCorrelation) {
      svg.addEventListener('pointermove', (e) => this.onLifelineHover(e))
      svg.addEventListener('pointerleave', () => this.scheduleLifelineClear())
    }

    this.observeTransform(svg)
    this.applySelectionStyles()
  }

  private observeTransform(svg: SVGSVGElement) {
    // host apps may pan/zoom the svg from their own toolbars (transform on
    // the svg or an inner group) — the popover must follow its entity instead
    // of floating where the diagram used to be
    this.svgTransformObserver?.disconnect()
    if (typeof MutationObserver !== 'undefined') {
      this.svgTransformObserver = new MutationObserver(() => {
        // internal pan/zoom paths already reposition the popover themselves
        if (this.applyingOwnTransform || this.popoverFollowRaf || !this.popover.isOpen) return
        const schedule =
          typeof requestAnimationFrame === 'function'
            ? requestAnimationFrame
            : (fn: FrameRequestCallback) => setTimeout(fn, 16) as unknown as number
        this.popoverFollowRaf = schedule(() => {
          this.popoverFollowRaf = 0
          this.updatePopover()
        })
      })
      this.svgTransformObserver.observe(svg, {
        attributes: true,
        attributeFilter: ['style', 'transform'],
        subtree: true,
      })
    }
  }

  private correlateSequence(svg: SVGSVGElement, sequence: SequenceGraph) {
    const correlation = correlateEvents(svg, sequence, this.renderer, this.activeDiagram)
    if (correlation) this.lifelines.set(svg, correlation.lifelines)
    return correlation
  }

  private armVisibilityRetry(
    svg: SVGSVGElement,
    sequence: SequenceGraph | null,
  ): void {
    this.visibilityRetryObserver?.disconnect()
    this.visibilityRetryObserver = null
    if (!sequence) return
    const measured = svg.getBoundingClientRect().width !== 0
    if (measured && this.seqCorrelation && this.seqCorrelation.lifelines.size > 0) return
    if (typeof IntersectionObserver === 'undefined') return
    this.visibilityRetryObserver = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.intersectionRatio > 0)) return
      // The intersection notification can fire while the SVG is still in a
      // zero-width flex parent mid-transition; re-check before burning the
      // one-shot so a permanently degraded state can't lock in.
      if (svg.getBoundingClientRect().width === 0) return
      this.visibilityRetryObserver?.disconnect()
      this.visibilityRetryObserver = null
      // Re-run correlation only; bindSvg's addEventListener block would
      // double-register every pointer/click handler.
      if (this.svg === svg) this.seqCorrelation = this.correlateSequence(svg, sequence)
    })
    this.visibilityRetryObserver.observe(svg)
  }

  /** entity id plus the concrete element that was hit (a participant has several) */
  private entityHitFromEvent(e: Event): { id: string; el: Element } | null {
    const target = e.target instanceof Element ? e.target : null
    const hit = this.entityHit(target)
    if (!hit || !target?.matches('path, line, polyline') || !(e instanceof MouseEvent) || !e.isTrusted) return hit
    return this.labelBeneath(e, hit.id) ?? hit
  }

  private labelBeneath(e: MouseEvent, stroke: string) {
    for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
      if (!this.svg?.contains(el) || !el.matches('text, tspan, foreignObject *')) continue
      const label = this.entityHit(el)
      if (label && label.id !== stroke) return label
    }
    return null
  }

  private entityHit(el: Element | null) {
    if (el?.localName === 'foreignObject' && el.childElementCount === 1 &&
      el.firstElementChild?.hasAttribute('data-mw-entity')) el = el.firstElementChild
    while (el && el !== this.svg) {
      const entity = el.getAttribute('data-mw-entity') ?? el.getAttribute('data-mw-line-of')
      if (entity) return { id: entity, el }
      if (el.matches('.pele-card')) return null
      el = el.parentElement as Element | null
    }
    return null
  }

  /** topmost of the elements belonging to an entity (e.g. a participant's top box) */
  private topmostEntityElement(entityId: string): Element | null {
    let best: Element | null = null
    let bestTop = Infinity
    this.svg?.querySelectorAll(`[data-mw-entity="${CSS.escape(entityId)}"]`).forEach((el) => {
      if (el.matches('g.edgeLabel') && !el.textContent?.trim()) return
      const top = el.getBoundingClientRect().top
      if (top < bestTop) {
        bestTop = top
        best = el
      }
    })
    return best
  }

  private redirectDouble(e: MouseEvent, svg: SVGSVGElement, hit: { id: string } | null) {
    const at = { pointerType: 'mouse', timeStamp: e.timeStamp, clientX: e.clientX, clientY: e.clientY }
    const first = this.earlierTap?.drawing && this.earlierTap.drawing !== svg && nearTap(this.earlierTap, at, REDOUBLED_CLICK_MS)
      ? this.earlierTap : null
    const tap = first ?? (this.lastTap && nearTap(this.lastTap, at, REDOUBLED_CLICK_MS) ? this.lastTap : null)
    if (!tap || tap.receiver || tap.pick.entityId === hit?.id) return false
    const el = svg.querySelectorAll(`[data-mw-entity="${CSS.escape(tap.pick.entityId)}"]`)[tap.pick.index]
    if (el) this.onSvgDblClick(e, { id: tap.pick.entityId, el }, tap.target, { ...tap.pick })
    return true
  }

  private pickAnchor(hit: { id: string; el: Element }, e: MouseEvent, svg = this.svg, target: EventTarget | null = e.target): AnchorPick {
    const pick: AnchorPick = { entityId: hit.id, index: this.lowerWaiting(() => this.entityElementIndex(hit.id, hit.el, svg)) }
    pick.sankeyName = hit.el.getAttribute('data-mw-sankey-name') ?? undefined
    if (hit.id.startsWith('item:') && target instanceof Element && pressedValue(target, e.clientY)) pick.value = true
    if (hit.el.matches('path, line') && !hit.id.startsWith('slice:') && (e.detail || e.type === 'pointerdown')) {
      const box = hit.el.getBoundingClientRect()
      const x = box.width ? (e.clientX - box.left) / box.width : 0
      const y = box.height ? (e.clientY - box.top) / box.height : 0
      pick.point = { x, y }
    }
    return pick
  }

  private continueToolbarTap(down: PointerEvent, nativeDouble = false) {
    const previous = this.lastTap
    if (!previous || previous.receiver || previous.pick.entityId !== this.popover.activeOwner) return false
    const limit = previous.drawing && previous.drawing !== this.svg ? REDRAWN_DOUBLE_PRESS_MS : DOUBLE_PRESS_MS
    if (!nativeDouble && down.detail < 2 && !followsTap(previous, down, previous.pick, limit)) return false
    down.preventDefault()
    this.press = {
      down, pick: { ...previous.pick }, redrawn: previous.redrawn, moved: false,
      previousTarget: previous.target, continued: true,
    }
    return true
  }

  private startPress = (down: PointerEvent) => {
    this.earlierTap = this.lastTap
    this.handledPress = false
    this.handledDouble = false
    this.pressedEntity = undefined
    this.pressedButton = false
    this.backgroundPress = undefined
    const svg = this.svg
    const target = down.target
    if (target instanceof Element && target.closest('.mw-zoom-controls, .mw-overview')) return
    if (this.press || !down.isPrimary || down.button !== 0 || !svg || !(target instanceof Element)) {
      this.cancelPress()
      return
    }
    const inEditor = this.inPlaceSession?.label?.contains(target) || this.inlineInput?.contains(target)
    const submitted = this.submission && !this.submission.refused
    const owner = submitted && inEditor ? this.draftOwner() : null
    const editorPick = owner && (this.popoverAnchorPick?.entityId === owner
      ? { ...this.popoverAnchorPick } : { entityId: owner, index: 0 })
    if (editorPick && this.pendingInput && owner === this.writes.selected?.[0]) {
      return this.beginEntityPress(down, editorPick, undefined, labelHitAt(target, down, this.pendingInput.original))
    }
    const popover = target.closest('.mw-popover')
    if (popover && this.continueToolbarTap(down)) return
    const tap = this.lastTap
    if (!inEditor && !popover && (this.svgHost.contains(target) || target === this.container) && !tap?.receiver && tap?.drawing && tap.drawing !== svg && nearTap(tap, down, REDRAWN_DOUBLE_PRESS_MS)) {
      const { entityId, index } = tap.pick
      if (this.changingIds.has(entityId) || !svg.querySelectorAll(`[data-mw-entity="${CSS.escape(entityId)}"]`)[index]) {
        down.preventDefault()
        this.lastTap = null
        this.handledPress = true
        this.handledDouble = true
        return
      }
      return this.beginEntityPress(down, { ...tap.pick }, tap.target)
    }
    const button = target.closest<HTMLButtonElement>('.mw-popover button:enabled')
    if ((submitted || (!this.inlineInput && !this.inPlaceSession)) && (inEditor || popover || this.svgHost.contains(target))) {
      let textHit: LabelHit | null = null
      const prior = this.pressHistory.resolve(down, this.svgHost, (el, old) => {
        if (this.pendingInput) textHit = labelHitAt(el, down, this.pendingInput.original)
        const hit = this.entityHit(el)
        return hit && this.pickAnchor(hit, down, old, el)
      })
      if (prior?.button) {
        const { owner, title, panel } = prior.button
        const id = prior.map(owner)
        const toolbar = this.overlayHost.querySelector('.mw-popover')
        const sameButton = button?.title === title && !!button.closest('.mw-popover-panel') === panel
        if (!id || !toolbar || id !== this.popover.activeOwner || (toolbar !== prior.toolbar && !sameButton)) {
          return this.cancelPress()
        }
        this.press = { down, redrawn: true, moved: false, pick: { entityId: id, index: 0 }, button: { title, panel, toolbar } }
        return
      }
      if (prior) {
        if (inEditor) down.preventDefault()
        this.popover.closePanel()
        const { target: previousTarget, pick } = prior
        if (!pick) {
          const live = this.pendingInput && this.entityHitFromEvent(down)
          if (live && live.id === this.writes.selected?.[0] && labelHitAt(target, down)) {
            return this.beginEntityPress(down, this.pickAnchor(live, down))
          }
          this.backgroundPress = down
          this.handledDouble = true
          this.handledPress = true
          if (!this.panZoomEnabled) this.clearSelection()
          return
        }
        const entityId = prior.map(pick.entityId)
        if (!entityId || this.changingIds.has(entityId)) {
          this.cancelPress()
          this.handledDouble = true
          this.clearSelection()
          return
        }
        return this.beginEntityPress(down, { ...pick, entityId }, previousTarget, textHit)
      }
    }
    if (editorPick) {
      down.preventDefault()
      return this.beginEntityPress(down, editorPick)
    }
    if (inEditor) return
    if (!popover) this.popover.closePanel()
    const entityId = this.popover.activeOwner
    const toolbar = popover
    if (button && toolbar && entityId && !this.changingIds.has(entityId)) {
      const behind = this.obstructedHit(down)
      if (behind) this.press = { down, redrawn: false, pick: this.pickAnchor(behind, down), moved: false }
      else this.press = {
        down, redrawn: false, pick: { entityId, index: 0 }, moved: false,
        button: { title: button.title, panel: !!button.closest('.mw-popover-panel'), toolbar },
      }
      return
    }
    const hit = svg.contains(target) && this.entityHitFromEvent(down)
    if (!hit || this.changingIds.has(hit.id)) {
      if (hit) {
        this.handledPress = true
        this.clearSelection()
      }
      this.lastTap = null
      return
    }
    this.beginEntityPress(down, this.pickAnchor(hit, down))
  }

  private beginEntityPress(down: PointerEvent, pick: AnchorPick, previousTarget?: Element, textHit?: LabelHit | null) {
    this.press = { down, redrawn: !!previousTarget, pick, previousTarget, moved: false, drawing: this.svg }
    if (this.pendingInput && pick.entityId === this.writes.selected?.[0]) {
      const current = this.entityHitFromEvent(down)
      const liveHit = current?.id === pick.entityId && (!textHit || previousTarget)
        ? labelHitAt(down.target, down, this.pendingInput.original) : null
      const input = this.pendingInput
      const hit = liveHit ?? textHit ?? null
      this.press.editing = { input, hit, anchor: down.shiftKey ? input.anchor : undefined }
      const repeat = this.lastTap?.receiver === input && followsTap(this.lastTap, down, pick)
      const extendWord = down.shiftKey && repeat
      const label = this.submission?.input ?? (extendWord && current?.id === pick.entityId &&
        down.target instanceof Element && down.target.closest('text, foreignObject'))
      if (label && hit && down.target instanceof Element && label.contains(down.target) && (down.metaKey || extendWord)) {
        this.press.editing.native = label
        if (label !== this.submission?.input) {
          const line = down.target.closest('tspan') ?? label
          line.setAttribute('data-mw-selecting', '')
        }
        input.focusLabel(this.submission?.input ?? this.viewport)
        placeCaretAt(label, input.anchor)
        if (input.anchor !== input.focusOffset) placeCaretAt(label, input.focusOffset, true)
      } else down.preventDefault()
      return
    }
    this.onSvgPointerDown(down, pick.entityId)
  }

  private movePress = (e: PointerEvent) => {
    const press = this.press
    if (!press || press.down.pointerId !== e.pointerId) return
    if (Math.hypot(e.clientX - press.down.clientX, e.clientY - press.down.clientY) > 8) press.moved = true
    press.at = e
    if (!press.button) this.onSvgPointerMove(e)
  }

  private cancelPress() {
    const editing = this.press?.editing
    if (editing?.native) this.resumeSelection(editing.input, editing.native)
    this.press = null
    this.lastTap = null
    this.earlierTap = null
    this.handledPress = true
    if (this.connectSource) this.cancelConnect()
    this.dragEvent = null
    this.dragging = false
    this.dropIndicator?.remove()
    this.dropIndicator = null
  }

  private resumeSelection(input: QueuedLabel, label: Element) {
    const line = label.querySelector('[data-mw-selecting]') ?? label
    line.removeAttribute('data-mw-selecting')
    input.resume(label instanceof HTMLElement ? label : this.viewport)
  }

  private finishPress = (e: PointerEvent) => {
    const press = this.press
    if (!press || press.down.pointerId !== e.pointerId) return
    if (e.type === 'pointercancel') return this.cancelPress()
    this.press = null
    this.handledPress = true
    const { down, pick, button } = press
    this.pressedButton = !!button
    const previous = this.lastTap
    this.earlierTap = previous
    this.lastTap = null
    const drag = this.dragging || this.connectSource
    if (!button) this.onSvgPointerUp(e, press.drawing)
    const moved = press.moved || Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > 8
    if (drag || (!press.editing && (moved || e.timeStamp - down.timeStamp > 750))) return
    const { timeStamp, pointerType, clientX, clientY } = down
    const repeated = previous && followsTap(previous, down, pick, press.redrawn ? REDRAWN_DOUBLE_PRESS_MS : DOUBLE_PRESS_MS)
    if (press.editing) {
      const { input, hit, anchor, native } = press.editing
      this.handledDouble = !!hit
      if (native) {
        const start = caretOffsetWithin(native)
        const end = caretOffsetWithin(native, true)
        this.resumeSelection(input, native)
        if (input === this.pendingInput && start >= 0 && end >= 0 && (start !== end || !down.shiftKey)) {
          return input.press([start, end])
        }
        if (input === this.pendingInput && !down.shiftKey) {
          input.press(null)
          this.focusCanvas()
          this.clearSelection()
          return this.announce('Cannot select outside the label. Select the text again.')
        }
      }
      const dragText = moved || clientX !== e.clientX || clientY !== e.clientY
      const word = hit && !down.shiftKey && !dragText && repeated && previous.receiver === input
      const selection = word ? hit.word() : hit && [anchor ?? hit.offset, dragText ? hit.offsetAt(e) : hit.offset] as const
      if (input === this.pendingInput) input.press(selection)
      else {
        const label = this.inlineInput ?? this.inPlaceSession?.label
        if (!label || this.draftOwner() !== pick.entityId) return
        if (!selection) this.commitEdit()
        else {
          const [start, end] = selection
          placeCaretAt(label, start)
          if (start !== end) placeCaretAt(label, end, true)
        }
      }
      if (!hit && moved) {
        this.focusCanvas()
        this.clearSelection()
        return this.announce('Could not select the label. Drag again and start on the text.')
      }
      if (hit) {
        if (!word && !dragText) this.lastTap = {
          pick, redrawn: press.redrawn, down: { timeStamp, pointerType, clientX, clientY }, receiver: input,
        }
        return
      }
    }
    if (button) {
      if (!button.toolbar.isConnected || this.popover.activeOwner !== pick.entityId ||
        this.editor.selection.length !== 1 || this.editor.selection[0] !== pick.entityId ||
        this.changingIds.has(pick.entityId)) return
      const selector = button.panel ? '.mw-popover-panel button' : '.mw-popover > button'
      const action = [...this.overlayHost.querySelectorAll<HTMLButtonElement>(selector)]
        .find(el => el.title === button.title && !el.disabled && !el.closest('[inert]'))
      action?.click()
      return
    }
    const el = this.svg?.querySelectorAll(`[data-mw-entity="${CSS.escape(pick.entityId)}"]`)[pick.index]
    if (!el) return this.clearSelection()
    const hit = { id: pick.entityId, el }
    this.onSvgClick(down, hit, pick)
    if (press.continued || (repeated && !previous.receiver && (pointerType === 'touch' || previous.redrawn || press.redrawn))) {
      if (pointerType === 'touch' && !this.readOnly) this.pressedEntity = undefined
      this.onSvgDblClick(down, hit, press.previousTarget, pick)
      this.handledDouble = true
    } else {
      const target = press.previousTarget ?? (down.target instanceof Element ? down.target : el)
      this.lastTap = { pick, target, redrawn: press.redrawn, down: { timeStamp, pointerType, clientX, clientY }, drawing: press.drawing }
    }
  }

  private obstructedHit(event: MouseEvent) {
    const target = event.target
    if (!(target instanceof Element) || !target.closest('[data-mw-obstructed]') || target.closest('.mw-popover-panel')) return null
    for (const candidate of document.elementsFromPoint(event.clientX, event.clientY)) {
      const el = candidate.closest('[data-mw-entity]')
      const id = el?.getAttribute('data-mw-entity')
      if (el && id && this.svg?.contains(el) && !this.editor.selection.includes(id)) return { id, el }
    }
    return null
  }

  private onSvgClick(e: MouseEvent, hit = this.entityHitFromEvent(e), pressed?: AnchorPick) {
    // pointer capture during a connect gesture retargets the click to the svg
    // root; the pointerup handler has already decided what the gesture meant
    if (this.suppressNextClick) {
      this.suppressNextClick = false
      return
    }
    if (this.submission?.refused && hit && e.target instanceof Element && !this.submission.input.contains(e.target)) {
      const row = this.overlayDraft?.row || this.inPlaceSession?.entityId.startsWith('member:')
      if (!row && hit.id === this.draftOwner() && !e.target.closest(ROW)) {
        this.submission.input.focus({ preventScroll: true })
        return
      }
      this.discardDraft()
    }
    const pending = this.submission
    if ((this.inlineInput || this.inPlaceSession) && (!pending || pending.refused || !hit ||
      (!pressed && e.target instanceof Node && pending.input.contains(e.target)))) return
    if (hit && this.changingIds.has(hit.id)) return this.clearSelection()
    if (hit) {
      const pick = pressed ? { ...pressed } : this.pickAnchor(hit, e)
      const id = pick.entityId
      const prior = this.writes.selected
      const next = e.shiftKey || e.metaKey || e.ctrlKey
        ? prior && (prior.includes(id) ? prior.filter(item => item !== id) : [...prior, id])
        : [id]
      if (pressed) this.pressedEntity = id
      else this.hooks.onEntityClick?.(id, e)
      const select = (ids: readonly string[]) => {
        const previous = this.popoverAnchorPick
        if (this.editor.result.lineItems?.typeId === 'radar' && this.radarReturn &&
          (id !== this.radarReturn.id || (hit.el.textContent ?? '').replace(/\s+/g, ' ').trim() !== this.radarReturn.caption)) {
          this.radarReturn = undefined
          this.restoreRadarReturn = false
        }
        this.popoverAnchorPick = pick
        this.editor.isolateListeners(() => this.editor.setSelection([...ids], 'canvas'))
        this.emit('selectionTargetChange', { entityId: id })
        if (this.editor.result.lineItems?.typeId === 'sankey' || this.editor.result.lineItems?.typeId === 'radar' && previous?.entityId === id && previous.index !== pick.index) this.applySelectionStyles()
        else this.updatePopover()
      }
      if (this.writes.pending || this.removingEntities) {
        this.pendingPick = pick
        this.popover.hide()
        this.gesture(select, pick, 'pick', { ids: next })
      } else if (next) select(next)
      this.focusCanvas()
    } else {
      this.clearSelection()
    }
  }

  /** position of `el` among all elements carrying this entity id (DOM order) */
  private entityElementIndex(entityId: string, el: Element, svg = this.svg): number {
    if (!svg) return 0
    const els = [...svg.querySelectorAll(`[data-mw-entity="${CSS.escape(entityId)}"]`)]
    const index = els.indexOf(el)
    return index >= 0 ? index : 0
  }

  private siblingCommit(target?: Element) {
    if (!target || !this.submission) return null
    const row = target.closest('[data-mw-attr-line]')
    const cell = attributeCell(target)
    if (!row || !cell) return null
    const draft = this.overlayDraft?.edit()
    if (!draft || !('op' in draft) || draft.op.type !== 'er.setAttributeCell') return null
    const { op } = draft
    if (op.cell === cell || op.id !== row.getAttribute('data-mw-attr-entity') ||
      op.attrLine !== Number(row.getAttribute('data-mw-attr-line'))) return null
    return this.editor.preview(op)
  }

  private onSvgDblClick(e: MouseEvent, hit = this.entityHitFromEvent(e), previousTarget?: Element, pressed = hit && this.pickAnchor(hit, e)) {
    if (this.readOnly || this.handledDouble) return
    this.lastTap = null
    if (this.submission?.refused) {
      const { input } = this.submission
      if (hit?.id === (this.inPlaceSession?.entityId ?? this.overlayEntity) && e.target instanceof Node && !input.contains(e.target)) {
        input.focus({ preventScroll: true })
        window.getSelection()?.selectAllChildren(input)
      }
      return
    }
    if (!previousTarget && e.target instanceof Node &&
      (this.inPlaceSession?.label?.contains(e.target) || this.inlineInput?.contains(e.target))) return
    if (!this.submission && (this.inlineInput || this.inPlaceSession)) void this.commitEdit()
    if (this.writes.pending || this.editor.code !== this.lastRenderedCode) {
      if (!pressed || !hit || this.changingIds.has(hit.id) || this.lastError) return this.explainRefusal('edit a replaced item')
      const pick = { ...pressed }
      const sibling = this.siblingCommit(previousTarget)
      this.startEdit(() => {
        const id = pick.entityId
        const el = this.svg?.querySelectorAll(`[data-mw-entity="${CSS.escape(id)}"]`)[pick.index]
        if (!el || this.editor.code !== this.lastRenderedCode) return this.explainRefusal('edit a replaced item')
        this.editDoubleClick(e, { id, el }, pick.value, previousTarget, sibling === this.editor.code)
      }, pick, pick.value)
      return
    }
    this.editDoubleClick(e, hit, pressed?.value, previousTarget)
  }

  private editDoubleClick(
    e: MouseEvent, hit: { id: string; el: Element } | null, value = false, previousTarget?: Element, editedSibling = false,
  ) {
    if (this.readOnly || !(e.target instanceof Element)) return
    const target = liveLabelTarget(previousTarget ?? e.target, hit?.el, editedSibling)
    if (!target) return this.explainRefusal('edit a changed row')
    const memberEl = target.closest('[data-mw-member-line]')
    if (memberEl && this.editor.result.classGraph) {
      const clsId = memberEl.getAttribute('data-mw-member-class')!
      const lineIndex = Number(memberEl.getAttribute('data-mw-member-line'))
      const cls = this.editor.result.classGraph.classById.get(clsId)
      const member = cls?.members.find((m) => m.lineIndex === lineIndex)
      if (member) {
        e.preventDefault()
        this.popover.hide()
        this.selectEdited(`class:${clsId}`)
        const id = `member:${clsId}:${lineIndex}`
        const row: RowTarget = {
          line: lineIndex,
          read: (result, line) => result.classGraph?.classById.get(clsId)?.members.find(m => m.lineIndex === line)?.displayText ?? null,
        }
        const emphasis = drawsEmphasis(member.displayText, memberEl)
        const current = emphasis ? '`' + member.displayText + '`' : member.displayText
        const mode = emphasis ? 'markdown' : undefined
        const operation = (text: string): EditorOp =>
          ({ type: 'cl.setMemberText', id: clsId, memberLine: row.line, text: emphasis ? text.slice(1, -1) : text })
        if (hasInlineCaption(current) || !this.editInPlace(id, memberEl, '.nodeLabel', current, operation, { live: false, row, mode })) {
          this.openOverlayEditor(memberEl, current, { entityId: id, operation, row, mode })
        }
        return
      }
    }
    const descEl = target.closest('[data-mw-desc-line]')
    if (descEl && hit && this.editor.result.state) {
      const id = hit.id.slice(6)
      const descLine = Number(descEl.getAttribute('data-mw-desc-line'))
      const description = this.editor.result.state.stateById.get(id)?.descriptions.slice(1).find(d => d.lineIndex === descLine)
      if (!description) return
      e.preventDefault()
      this.popover.hide()
      this.selectEdited(hit.id)
      const row: RowTarget = {
        line: descLine,
        read: (result, line) => result.state?.stateById.get(id)?.descriptions.slice(1).find(d => d.lineIndex === line)?.text ?? null,
      }
      const emphasis = drawsEmphasis(description.text, descEl)
      this.openOverlayEditor(descEl, emphasis ? '`' + description.text + '`' : description.text, {
        operation: text => ({ type: 'st.setDescriptionText', id, descLine: row.line, text: emphasis ? text.slice(1, -1) : text }),
        row,
        mode: emphasis ? 'markdown' : undefined,
      })
      return
    }
    const attrEl = target.closest('[data-mw-attr-line]')
    if (attrEl && this.editor.result.er) {
      const entityId = attrEl.getAttribute('data-mw-attr-entity')!
      const attrLine = Number(attrEl.getAttribute('data-mw-attr-line'))
      const entity = this.editor.result.er.entityById.get(entityId)
      const attr = entity?.attributes.find((a) => a.lineIndex === attrLine)
      if (!attr?.cells) return
      const cell = attributeCell(target)
      const anchor = target.closest(CELL_TEXT)
      if (!cell || !anchor) return
      e.preventDefault()
      this.popover.hide()
      this.selectEdited(`entity:${entityId}`)
      const quoted = cell === 'name' && /^`.*`$/.test(attr.cells.name)
      const unquoted = (value?: string) => quoted ? value?.replace(/^`(.*)`$/, '$1') : value
      const row: RowTarget = {
        line: attrLine,
        read: (result, line) => unquoted(result.er?.entityById.get(entityId)?.attributes.find(a => a.lineIndex === line)?.cells?.[cell]) ?? null,
      }
      const source = unquoted(attr.cells[cell]) ?? ''
      const emphasis = drawsEmphasis(source, anchor)
      const operation = (text: string): EditorOp => {
        const value = emphasis ? text.slice(1, -1) : text
        return { type: 'er.setAttributeCell', id: entityId, attrLine: row.line, cell, value: quoted ? '`' + value + '`' : value }
      }
      this.openOverlayEditor(anchor, emphasis ? '`' + source + '`' : source, { operation, row, mode: emphasis ? 'markdown' : undefined })
      return
    }
    if (!hit) return
    const peleTitle = this.renderer.id === 'pele' && target.closest('text.pele-label')
    if (hit.id.startsWith('class:') && target.closest('text, foreignObject, .member, .members-group, .methods-group')
      && !peleTitle && !target.closest('.title, .label-group')) return
    if (hit.id.startsWith('entity:') && !peleTitle && !target.closest('.name')) {
      if (target.closest('.row-rect-even, .row-rect-odd')) return
      const entity = this.editor.result.er?.entityById.get(hit.id.slice(7))
      if (target.closest('text, foreignObject') && (entity?.attributes.length !== 0 || !target.closest('g.label'))) return
    }
    e.preventDefault()
    if (this.hooks.onEntityDoubleClick?.(hit.id)) return
    // edit at the element the user actually double-clicked (a participant is
    // rendered twice — top and bottom box — and either should be editable)
    const radarAxisRow = this.editor.result.lineItems?.typeId === 'radar' && !!hit.el.closest('[data-mw-value]') &&
      /^axis\s/.test(this.editor.result.lineItems.items.find(item => item.entityId === hit.id)?.text ?? '')
    this.editEntity(hit.id, hit.el, value || radarAxisRow)
  }

  // ----- drag to connect -----

  private onSvgPointerDown(e: PointerEvent, entity: string) {
    this.suppressNextClick = false
    if (this.readOnly) return
    // participants are NOT alt-drag connectable: a sequence message is an
    // ordered insertion, so connects go through the lifeline plus buttons,
    // which carry the insertion position (see showLifelinePlus)
    const connectable = this.editor.result.typeInfo?.id !== 'agentflow' && (
      entity.startsWith('node:') ||
      entity.startsWith('state:') ||
      entity.startsWith('class:') ||
      entity.startsWith('entity:') ||
      (entity.startsWith('item:') && ['usecase', 'c4beta', 'wardley'].includes(this.editor.result.lineItems?.typeId ?? '')))
    const wantConnect = this.tool === 'connect' || e.altKey
    if (connectable && wantConnect) {
      e.preventDefault()
      this.connectSource = entity
      if (e.isTrusted) this.svgHost.setPointerCapture?.(e.pointerId)
      this.entityElement(entity)?.classList.add('mw-connect-source')
      this.emit('connectPreview', { source: entity })
      return
    }
    // sequence events can be dragged vertically to reorder statements
    // (skip on a double-click's second press — that gesture is text editing).
    // Pointer capture waits until the drag threshold: capturing on press
    // retargets the click to the svg and breaks double-click detection.
    if (entity.startsWith('event:') && this.editor.result.sequence && e.detail <= 1) {
      this.dragEvent = entity
      this.dragStartY = e.clientY
      this.dragging = false
    }
  }

  private entityElement(entityId: string): Element | null {
    return this.svg?.querySelector(`[data-mw-entity="${CSS.escape(entityId)}"]`) ?? null
  }

  private selectionAnchor(id: string) {
    return this.seqCorrelation?.eventTexts.get(id) ?? this.pickedElement(id)
  }

  private pickedElement(entityId: string): Element | null {
    const pick = this.popoverAnchorPick
    if (pick?.entityId !== entityId) return null
    const matches = this.svg?.querySelectorAll(`[data-mw-entity="${CSS.escape(entityId)}"]`)
    if (pick.sankeyName) return [...matches ?? []].find(el => el.getAttribute('data-mw-sankey-name') === pick.sankeyName) ?? null
    return matches?.[pick.index] ?? null
  }

  private sourceCaption(text: string) {
    return this.editor.result.lineItems?.typeId === 'sankey'
      ? this.svg?.querySelector(`:is(.node-labels, .pele-labels) [data-mw-source="${CSS.escape(text)}"]`) : null
  }

  private pieLabel(entityId: string): Element | null {
    return this.svg?.querySelector(`:is(.legend, .pele-legend-item)[data-mw-entity="${CSS.escape(entityId)}"]`) ?? null
  }

  private onSvgPointerMove(e: PointerEvent) {
    if (this.dragEvent && this.svg) {
      if (!this.dragging && Math.abs(e.clientY - this.dragStartY) > 8) {
        this.dragging = true
        if (e.isTrusted) this.svgHost.setPointerCapture?.(e.pointerId)
        this.dropSlots = new WeakMap()
        this.computeDropSlots()
        this.popover.hide()
      }
      if (this.dragging) {
        const host = this.viewport.getBoundingClientRect()
        const y = (e.clientY - host.top) / hostScale(this.viewport) + this.viewport.scrollTop
        const slot = this.nearestSlot(y)
        if (slot) this.showDropIndicator(slot.y)
      }
      return
    }
    if (!this.connectSource || !this.svg) return
    const from = this.entityCenter(this.connectSource)
    const to = this.clientToSvg(e.clientX, e.clientY)
    if (!from || !to) return
    if (!this.ghostPath) {
      this.ghostPath = document.createElementNS('http://www.w3.org/2000/svg', 'line')
      this.ghostPath.classList.add('mw-ghost-edge')
      this.svg.appendChild(this.ghostPath)
    }
    this.ghostPath.setAttribute('x1', String(from.x))
    this.ghostPath.setAttribute('y1', String(from.y))
    this.ghostPath.setAttribute('x2', String(to.x))
    this.ghostPath.setAttribute('y2', String(to.y))
  }

  private onSvgPointerUp(e: PointerEvent, drawing: CanvasPress['drawing']) {
    if (this.dragEvent) {
      const dragged = this.dragEvent
      const wasDragging = this.dragging
      this.dragEvent = null
      this.dragging = false
      this.dropIndicator?.remove()
      this.dropIndicator = null
      if (wasDragging) {
        this.focusCanvas()
        this.suppressNextClick = true
        if (this.stalePeleDiagram || this.changingIds.size) return this.explainRefusal('move while the diagram updates')
        const host = this.viewport.getBoundingClientRect()
        const prior = this.pressHistory.recent(e)
        const aimed = prior && this.dropSlots.get(prior.svg)
        const slot = this.nearestSlot((e.clientY - host.top) / hostScale(this.viewport) + this.viewport.scrollTop, aimed)
        if (!slot) return
        const afterEvent = slot.afterEvent && aimed ? prior.map(slot.afterEvent) : slot.afterEvent
        if (slot.afterEvent && !afterEvent) return this.explainRefusal('move this event')
        this.dispatch({ type: 'seq.moveEvent', eventId: dragged, afterEvent }, 'move this event')
      }
      return
    }
    if (!this.connectSource) return
    const source = this.connectSource
    // hit test at pointer location (ghost line has pointer-events: none)
    const kind = source.startsWith('node:')
      ? 'node:'
      : source.startsWith('state:')
        ? 'state:'
        : source.startsWith('class:')
          ? 'class:'
          : source.startsWith('item:') ? 'item:' : 'entity:'
    const target = this.releasedOver(e, drawing, el => this.entityOver(el, kind))
    const changedTarget = !!target && this.connectChanged.has(target)
    this.cancelConnect()
    this.suppressNextClick = true
    this.focusCanvas()
    if (this.stalePeleDiagram || changedTarget || (target && this.changingIds.has(target))) return this.explainRefusal('connect while the diagram updates')
    if (target && target !== source && kind === 'node:') {
      this.dispatch({
        type: 'connect',
        source: source.slice(5),
        target: target.slice(5),
        line: this.defaultEdge.line,
        arrowEnd: this.defaultEdge.arrowEnd,
      }, 'connect these')
    } else if (target && target !== source && kind === 'state:') {
      this.dispatch({ type: 'st.connect', source: source.slice(6), target: target.slice(6) }, 'connect these')
    } else if (target && target !== source && kind === 'class:') {
      this.dispatch({ type: 'cl.connect', source: source.slice(6), target: target.slice(6) }, 'connect these')
    } else if (target && target !== source && kind === 'entity:') {
      this.dispatch({ type: 'er.connect', source: source.slice(7), target: target.slice(7) }, 'connect these')
    } else if (target && target !== source && kind === 'item:') {
      this.dispatch({ type: 'li.connect', source, target }, 'connect these')
    } else {
      // no drag happened — treat as a plain click-select on the source node
      this.editor.isolateListeners(() => this.editor.setSelection([source], 'canvas'))
    }
  }

  private entityOver(el: Element | null, kind: string) {
    while (el && el !== this.container) {
      const entity = el.getAttribute('data-mw-entity')
      if (entity?.startsWith(kind)) return entity
      el = el.parentElement
    }
    return null
  }

  private releasedOver(e: PointerEvent, drawing: CanvasPress['drawing'], find: (el: Element, svg: SVGSVGElement) => string | null) {
    const prior = drawing !== this.svg && this.pressHistory.resolve(e, this.svgHost, find)
    if (prior) return prior.pick ? prior.map(prior.pick) : null
    const el = document.elementFromPoint(e.clientX, e.clientY)
    return el && this.svg && this.container.contains(el) ? find(el, this.svg) : null
  }

  private cancelConnect() {
    this.connectChanged.clear()
    if (this.connectSource) {
      this.entityElement(this.connectSource)?.classList.remove('mw-connect-source')
    }
    this.connectSource = null
    this.ghostPath?.remove()
    this.ghostPath = null
    this.emit('connectPreview', { source: null })
  }

  // ----- inline label editing -----

  editEntityLabel(entityId: string, anchorHint?: Element | null) {
    this.editEntity(entityId, anchorHint, false)
  }

  private editEntity(entityId: string, anchorHint: Element | null | undefined, line: boolean, packetLive = false) {
    if (this.readOnly || this.stalePeleDiagram) return
    if (this.editor.result.lineItems?.typeId === 'radar' && (anchorHint ?? this.pickedElement(entityId))?.closest('[data-mw-value]') &&
      (!line || !/^axis\s/.test(this.editor.result.lineItems.items.find(item => item.entityId === entityId)?.text ?? ''))) return
    if (this.submission?.refused && entityId !== this.draftOwner()) this.discardDraft()
    if (this.inlineInput || (this.inPlaceSession && this.inPlaceSession.entityId !== entityId)) {
      const settled = this.commitEdit()
      if (this.inlineInput || this.inPlaceSession) {
        void settled.then(() => {
          if (this.destroyed || this.inlineInput || this.inPlaceSession || !this.editor.entityExists(entityId)) return
          if (this.stalePeleDiagram) {
            this.pendingEditEntity = entityId
            this.pendingEditLine = line
          } else this.editEntity(entityId, anchorHint?.isConnected ? anchorHint : null, line, packetLive)
        })
        return
      }
    }
    this.releaseWaiting()
    const target = this.labelTarget(entityId, anchorHint, line)
    if (!target) return
    const showsSource = this.drawsSource()
    const owners = target.anchor && this.svg ? [...this.svg.querySelectorAll(`[data-mw-entity="${CSS.escape(entityId)}"]`)] : []
    if (!entityId.startsWith('json:') && !target.line && target.anchor && showsSource && !showsLabel(owners.length ? owners : [target.anchor], target.anchor, target.current)) {
      this.announce(DRAWN_DIFFERENTLY)
      return
    }
    this.popover.hide()
    this.selectEdited(entityId)
    const { anchor, current, operation, selector } = target
    if (selector && !hasInlineCaption(current) && this.editInPlace(entityId, anchor, selector, current, operation, { mode: target.mode })) return
    this.openOverlayEditor(anchor, current, { entityId, operation, line: target.line, mode: target.mode, packetLive })
  }

  private drawsSource() {
    return this.lastRenderedCode === this.editor.code && !this.chartPreviewCode && !this.overlayPreview && !this.drawingReplaced
  }

  private selectEdited(entityId: string) {
    if (!this.editor.entityExists(entityId)) return
    if (this.popoverAnchorPick?.entityId !== entityId) this.popoverAnchorPick = { entityId, index: 0 }
    if (this.editor.selection.length !== 1 || this.editor.selection[0] !== entityId) this.editor.isolateListeners(() => this.editor.setSelection([entityId], 'canvas'))
  }

  private labelTarget(entityId: string, anchorHint?: Element | null, line = false) {
    const { flowchart, sequence } = this.editor.result
    let selector: string | undefined
    let mode: LabelMode | undefined
    // only honor a hint that actually belongs to this entity
    const hint =
      anchorHint && (anchorHint.getAttribute('data-mw-entity') ?? anchorHint.getAttribute('data-mw-line-of')) === entityId ? anchorHint : this.pickedElement(entityId)
    let anchor: Element | null = null
    let current = ''
    let operation: ((text: string) => EditorOp) | undefined
    let written: string | null = null

    if (flowchart && entityId.startsWith('node:')) {
      const node = flowchart.nodeById.get(entityId.slice(5))
      if (!node || node.embedded || node.attrLabel?.text === null || flowchart.unparsedMetadata.has(node.id)) return
      if (['swimlane', 'agentflow'].includes(this.editor.result.typeInfo?.id ?? '') && this.editor.preview({ type: 'renameNode', id: node.id, label: node.label }) === null) return
      current = node.label
      written = current
      anchor = this.correlation?.nodes.get(entityId) ?? null
      if (node.attrLabel && isMarkdown(current) && anchor?.textContent?.includes('`')) return
      operation = v => ({ type: 'renameNode', id: node.id, label: v })
      selector = '.nodeLabel'
    } else if (flowchart && entityId.startsWith('edge:')) {
      const edge = flowchart.edges.find((ed) => ed.entityId === entityId)
      if (!edge) return
      if (this.editor.result.typeInfo?.id === 'agentflow' && this.editor.preview({ type: 'setEdgeLabel', edgeId: entityId, label: edge.label ?? '' }) === null) return
      current = edge.label ?? ''
      written = current
      operation = v => ({ type: 'setEdgeLabel', edgeId: entityId, label: v })
      anchor = this.edgeAnchor(entityId, Boolean(edge.label))
      if (edge.label) selector = '.edgeLabel'
    } else if (flowchart && entityId.startsWith('subgraph:')) {
      const sg = flowchart.subgraphs.find((s) => s.entityId === entityId)
      if (!sg) return
      if (['swimlane', 'agentflow'].includes(this.editor.result.typeInfo?.id ?? '') && this.editor.preview({ type: 'renameSubgraph', id: sg.id, title: sg.title ?? sg.id }) === null) return
      const written = sg.titleSpan ? this.editor.code.slice(sg.titleSpan.start, sg.titleSpan.end) : ''
      current = isMarkdown(written) ? written : sg.title ?? sg.id
      anchor =
        this.correlation?.nodes.get(entityId)?.querySelector('.cluster-label') ??
        hint ??
        this.correlation?.nodes.get(entityId) ??
        this.svg?.querySelector(`#${CSS.escape(sg.id)}`) ??
        null
      operation = v => ({ type: 'renameSubgraph', id: sg.id, title: v })
    } else if (this.editor.result.state && entityId.startsWith('note:')) {
      const note = this.editor.result.state.notes.find(n => n.entityId === entityId)
      if (!note) return
      current = note.text
      anchor = this.correlation?.nodes.get(entityId) ?? null
      operation = text => ({ type: 'st.setNoteText', noteId: entityId, text })
      const markdown = /^"(`[\s\S]*`)"$/.exec(current)?.[1]
      if (markdown && !anchor?.textContent?.includes('`')) {
        current = markdown
        mode = 'markdown'
        operation = text => ({ type: 'st.setNoteText', noteId: entityId, text: '"' + text + '"' })
      }
    } else if (this.editor.result.state && entityId.startsWith('state:')) {
      const s = this.editor.result.state.stateById.get(entityId.slice(6))
      if (!s || s.embedded) return
      current = s.label
      anchor = this.correlation?.nodes.get(entityId) ?? null
      operation = v => ({ type: 'st.setStateLabel', id: s.id, label: v })
      selector = '.nodeLabel'
    } else if (this.editor.result.state && entityId.startsWith('trans:')) {
      const t = this.editor.result.state.transitions.find((tr) => tr.entityId === entityId)
      if (!t) return
      current = t.label ?? ''
      anchor = this.edgeAnchor(entityId, Boolean(t.label))
      operation = v => ({ type: 'st.setTransitionLabel', transId: entityId, label: v })
      if (t.label) selector = '.edgeLabel'
    } else if (this.editor.result.classGraph && entityId.startsWith('class:')) {
      const c = this.editor.result.classGraph.classById.get(entityId.slice(6))
      if (!c) return
      current = c.label
      anchor = hint ?? this.correlation?.nodes.get(entityId) ?? null
      operation = v => ({ type: 'cl.renameClass', id: c.id, name: v })
    } else if (this.editor.result.classGraph && entityId.startsWith('rel:')) {
      const r = this.editor.result.classGraph.relations.find((rr) => rr.entityId === entityId)
      if (!r) return
      current = r.label ?? ''
      anchor = this.edgeAnchor(entityId, Boolean(r.label))
      operation = v => ({ type: 'cl.setRelationLabel', relId: entityId, label: v })
    } else if (this.editor.result.er && entityId.startsWith('entity:')) {
      const e = this.editor.result.er.entityById.get(entityId.slice(7))
      if (!e) return
      current = e.label
      anchor = hint ?? this.correlation?.nodes.get(entityId) ?? null
      operation = v => ({ type: 'er.renameEntity', id: e.id, name: v })
    } else if (this.editor.result.er && entityId.startsWith('erel:')) {
      const r = this.editor.result.er.relations.find((rr) => rr.entityId === entityId)
      if (!r) return
      current = r.label
      anchor = this.edgeAnchor(entityId, Boolean(r.label))
      operation = label => ({ type: 'er.setRelationLabel', relId: entityId, label })
    } else if (this.editor.result.pie && entityId.startsWith('slice:')) {
      const s = this.editor.result.pie.slices.find((sl) => sl.entityId === entityId)
      if (!s) return
      current = String(s.value)
      anchor = this.pieLabel(entityId) ?? hint ?? this.entityElement(entityId)
      operation = v => ({ type: 'pie.setValue', sliceId: entityId, value: Number(v) })
    } else if (this.editor.result.gantt && entityId.startsWith('task:')) {
      const t = this.editor.result.gantt.tasks.find((tk) => tk.entityId === entityId)
      if (!t) return
      anchor = hint ?? this.entityElement(entityId)
      current = t.name
      operation = v => ({ type: 'gantt.setTaskName', taskId: entityId, name: v })
    } else if (this.editor.result.railroad && entityId.startsWith('railroad:')) {
      const item = this.editor.result.railroad.terminals.find(item => item.id === entityId)
      if (!item) return
      anchor = this.correlation?.nodes.get(entityId) ?? this.entityElement(entityId)
      current = item.value
      operation = value => ({ type: 'railroad.setTerminal', id: entityId, value })
    } else if ((this.editor.result.json || this.editor.result.yaml) && entityId.startsWith('json:')) {
      const yaml = this.editor.result.yaml
      const yamlNode = yaml?.nodes.find(node => `json:${node.path}` === entityId)
      const node = this.editor.result.json?.nodes.find(node => `json:${node.path}` === entityId) ?? yamlNode
      if (!node || node.kind === 'object' || node.kind === 'array' || node.kind === 'null') return
      if ('editable' in node && !node.editable) return
      anchor = this.correlation?.nodes.get(entityId) ?? this.entityElement(entityId)
      const raw = this.editor.code.slice(node.start, node.end)
      current = yamlNode ? yamlNode.value ?? '' : node.kind === 'number' ? raw : String(JSON.parse(raw))
      if (node.kind === 'string' && !current) return
      if (node.kind === 'string' && /[\x00-\x1f\x7f]/.test(current)) current = JSON.stringify(current).slice(1, -1)
      operation = value => yaml ? { type: 'yaml.setScalar', path: node.path, value } : { type: 'json.setScalar', path: node.path, value }
    } else if (this.editor.result.lineItems && entityId.startsWith('item:')) {
      const item = this.editor.result.lineItems.items.find((i) => i.entityId === entityId)
      if (!item) return
      if (['ishikawa', 'venn', 'cynefin', 'eventmodeling', 'wardley'].includes(this.editor.result.lineItems.typeId)) {
        const labels = new Set(this.editor.result.lineItems.items.map(row => row.label?.replace(/\s+/g, ' ').trim()))
        const type = this.editor.result.lineItems.typeId
        const base = type === 'eventmodeling' ? 'NewFrame' : type === 'wardley' ? 'NewComponent' : 'New cause'
        let probe = base
        for (let n = 2; labels.has(probe); n++) probe = `${base}${type === 'eventmodeling' || type === 'wardley' ? '' : ' '}${n}`
        if (!this.editor.preview({ type: 'li.setLabel', itemId: entityId, label: probe })) return
      }
      anchor = this.editor.result.lineItems.typeId === 'c4beta'
        ? (hint ?? this.entityElement(entityId))?.closest('g.c4-shape, g.c4-boundary')?.querySelector('.c4-name, .c4-boundary-label') ?? hint ?? this.entityElement(entityId)
        : (item.label && this.sourceCaption(item.label)) || (hint ?? this.entityElement(entityId))
      const tag = /<\/?[a-z][^>]*>/i.exec(anchor?.textContent ?? '')?.[0]
      const form = item.label === null || !anchor || (tag && item.text.includes(tag)) ? 'other' : drawnForm(item.label, anchor)
      if (['usecase', 'c4beta', 'zenuml'].includes(this.editor.result.lineItems.typeId) && (line || form === 'other')) return
      if (this.editor.result.lineItems.typeId === 'eventmodeling') mode = 'plain'
      else {
        line ||= form === 'other'
        if (form === 'markdown') mode = 'markdown'
      }
      current = line || item.label === null ? item.text : item.label
      operation = line ? text => ({ type: 'li.setLine', itemId: entityId, text })
        : label => ({ type: 'li.setLabel', itemId: entityId, label })
    } else if (sequence && entityId.startsWith('participant:')) {
      const p = sequence.participantById.get(entityId.slice(12))
      if (!p) return
      current = p.label
      written = p.decl?.alias ?? null
      // edit in whichever box was double-clicked; default to the top one
      anchor = hint ?? this.topmostEntityElement(entityId)
      operation = v => ({ type: 'seq.renameParticipant', id: p.id, name: v })
    } else if (sequence && entityId.startsWith('event:')) {
      const ev = sequence.events.find((e) => e.entityId === entityId)
      if (!ev) return
      current = ev.stmt.text
      written = this.editor.code.slice(ev.stmt.textSpan.start, ev.stmt.textSpan.end).trim()
      anchor = this.seqCorrelation?.eventTexts.get(entityId) ?? hint ?? this.entityElement(entityId)
      operation = v => ({ type: 'seq.setEventText', eventId: entityId, text: v })
    }
    if (!anchor || !operation) return
    const pieces = [anchor, ...this.svg?.querySelectorAll(`[data-mw-entity="${CSS.escape(entityId)}"]`) ?? []]
    const drawn = pieces.map(el => el.textContent ?? '').join('')
    const source = line ? null : written
    const tagged = source === null ? null : drawnTags(source, drawn)
    if (source !== null && tagged !== null) {
      const write = operation
      operation = labelMode(entityId) === 'flow'
        ? text => write(editShownTags(source, text))
        : text => write(withoutTags(text))
      current = tagged
      mode = 'plain'
    }
    if (!line && current.includes('\\n') && drawn && !drawn.includes('\\n')) {
      const write = operation
      current = current.replaceAll('\\n', '\n')
      operation = text => write(text.replaceAll('\n', '\\n'))
    }
    const named = anchor.querySelector('.name') ?? anchor
    if (/^(?:state|note|trans|class|rel|entity|erel):/.test(entityId) && drawsEmphasis(current, drawnLabel(named))) {
      const write = operation
      return { anchor: named, current: '`' + current + '`', operation: (text: string) => write(text.slice(1, -1)), selector, line, mode: 'markdown' as const }
    }
    return { anchor, current, operation, selector, line, mode }
  }

  /**
   * Edit the label directly inside the node: mermaid's HTML labels
   * (foreignObject spans) become contenteditable, so text is edited in place.
   * While typing, changes are live-committed (debounced) so the node grows to
   * fit — the session survives the re-render and re-attaches with the caret
   * restored.
   */
  private editInPlace(
    entityId: string,
    anchor: Element,
    labelSelector: string,
    current: string,
    operation: (value: string) => EditorOp,
    opts: { live?: boolean; row?: RowTarget; mode?: LabelMode } = {},
  ): boolean {
    const mode = opts.mode ?? labelMode(entityId)
    const carrier = anchor instanceof HTMLElement && anchor.matches(labelSelector)
      ? anchor : anchor.querySelector(`foreignObject ${labelSelector}`)
    const label = carrier?.querySelector('p') ?? carrier
    if (!label || !(label instanceof HTMLElement)) return false
    if (carrier instanceof HTMLElement && carrier !== label && labelText(carrier).replace(/\s+/g, '') !== labelText(label).replace(/\s+/g, '')) return false
    if (markdownSource(mode, current) && !drawnMarkdownAgrees(current, label)) readsDrawnMarkdown(label)
    if (this.inPlaceSession?.entityId !== entityId && this.drawsSource() && !holdsWhole(label, current, mode)) return false

    const resuming = this.inPlaceSession?.entityId === entityId
    if (resuming && this.inPlaceSession!.label === label && label.isConnected) {
      // the session is already attached to this exact element (e.g. a second
      // double-click mid-session) — re-adding listeners would duplicate every
      // commit and let stale closures race the live ones
      label.focus({ preventScroll: true })
      return true
    }
    if (!resuming) {
      this.inPlaceSession = {
        entityId,
        labelSelector,
        mode,
        original: current,
        originalText: labelText(label),
        originalNodes: [...label.childNodes].map((node) => node.cloneNode(true)),
        openedOn: label,
        lastCommitted: current,
        opened: current,
        written: new Set([current]),
        caret: null,
        operation,
        history: this.writes.pending ? null : this.editor.beginEdit('canvas'),
        ownedCode: this.editor.code,
        liveTimer: null,
        label: null,
        finish: null,
        write: null,
        rebase: null,
        layout: this.captureLayout(),
        layoutTouched: false,
        pending: null,
        undo: null,
        row: opts.row ?? null,
      }
    }
    const session = this.inPlaceSession!
    session.pending?.release()
    session.pending = null
    session.label = label

    const clipHost = label.closest<SVGForeignObjectElement>('foreignObject')
    const prevWhiteSpace = label.style.whiteSpace
    const prevOverflowWrap = label.style.overflowWrap
    const prevLineBreak = label.style.lineBreak
    const prevMinWidth = label.style.minWidth
    const prevWidth = label.style.width
    const prevHeight = label.style.height
    const prevLeft = label.style.marginLeft
    const prevRight = label.style.marginRight
    const prevClipOverflow = clipHost?.style.overflow ?? ''
    // WARN: read white-space before contenteditable is set; `.mw-canvas [contenteditable="true"]` and host editor stylesheets (ProseMirror) restyle editable text to pre-wrap
    const drawnWhiteSpace = getComputedStyle(label).whiteSpace
    label.style.whiteSpace = drawnWhiteSpace
    label.style.overflowWrap = getComputedStyle(label).overflowWrap
    label.style.lineBreak = getComputedStyle(label).lineBreak
    label.setAttribute('contenteditable', 'true')
    session.undo ??= new LabelHistory(() => session.label)
    const detachUndo = session.undo.attach(label)
    const unseal = sealLabel(label)
    if (clipHost) clipHost.style.overflow = 'visible'
    label.focus({ preventScroll: true })
    if (resuming && session.caret) {
      placeSelection(label, session.caret)
    } else {
      const selection = window.getSelection()
      const range = document.createRange()
      range.selectNodeContents(label)
      selection?.removeAllRanges()
      selection?.addRange(range)
    }

    if (!resuming) this.revealEdit(label, label)

    const rememberCaret = () => {
      session.caret = readSelection(label) ?? session.caret
    }

    const readValue = () => readLabel(label, session.original, session.originalText, mode)
    const update = (value: string, final = false) => {
      const op = value === session.opened ? null : session.operation(value)
      const reveal = final && value !== session.original && (this.previewRunning || !session.layoutTouched)
      const camera = this.cameraRevision
      const display = labelText(label)
      const submission = final ? this.submission : null
      const markdown = markdownCheck(label, mode, session.original)
      let draft = [...label.childNodes].map(node => node.cloneNode(true))
      this.write({ op: op ?? session.operation(value), label: { display, original: session.originalText, markdown } },
        session.originalText || entityId, {
          preview: () => {
            session.history ??= this.editor.beginEdit('canvas')
            const parsed = session.history.previewResult(op)
            if (parsed?.code === this.editor.code) return null
            if (!parsed || !op) return parsed?.code ?? null
            return { parsed, op, display, original: session.originalText, markdown }
          },
          apply: () => {
            const selection = this.editor.selection
            const result = session.history?.update(op) ?? null
            if (result) {
              if (!selection.includes(entityId)) this.editor.setSelection(selection, 'canvas')
              session.ownedCode = this.editor.code
              session.lastCommitted = value
              session.written.add(value)
              if (reveal) this.pendingReveal = { id: entityId, code: this.editor.code, camera }
              if (final) {
                if (document.activeElement === label) this.focusCanvas()
                finish('commit')
              }
            }
            return result
          },
          current: () => this.inPlaceSession === session && this.submission === submission && readValue() === value,
          cancel: () => {
            finish('revert')
            this.focusCanvas()
          },
          interrupted: submission ? () => { submission.interrupted = true } : undefined,
          overdue: this.overdue,
          refused: () => {
            if (!final) return
            session.pending?.release()
            this.heldCaret.hide()
            this.keepDraft(label)
          },
          takingBack: () => {
            if (this.inPlaceSession === session && label.isConnected) draft = [...label.childNodes].map(node => node.cloneNode(true))
          },
          reverted: () => this.reopenDraft(entityId, draft),
          typed: true,
        })
    }
    const liveCommit = () => {
      if (this.inPlaceSession !== session) return
      const value = readValue()
      if (!value || value === session.lastCommitted) return
      rememberCaret()
      update(value)
    }

    const finish = (outcome: InPlaceOutcome) => {
      if (this.inPlaceSession !== session) return
      const value = readValue()
      if (outcome === 'commit' && value !== session.lastCommitted) {
        if (this.submission?.input === label && !this.submission.refused) return
        if (session.liveTimer) clearTimeout(session.liveTimer)
        if (value === null) return this.keepDraft(label)
        if (!value && !this.canClear(session.operation(''))) return this.keepDraft(label, EMPTY_LABEL)
        this.submission = { input: label, refused: false, since: performance.now() }
        this.cancelPreviews()
        update(value, true)
        return
      }
      this.resetSubmission(label)
      this.inPlaceSession = null
      this.liveLayoutSeq++
      this.cancelPreviews()
      const waiting = outcome === 'commit' && value !== session.original && this.waiting?.label === label && this.waiting.shown
        ? this.waiting : null
      if (!waiting) this.releaseWaiting()
      if (session.liveTimer) clearTimeout(session.liveTimer)
      this.heldCaret.hide()
      session.pending?.release(outcome === 'commit' && value !== session.original)
      if (outcome === 'revert' && session.layout) {
        if (session.layoutTouched) this.restoreLayout(session.layout, label)
        else this.restoreCamera(session.layout)
      }
      label.removeAttribute('contenteditable')
      if (outcome !== 'commit' || value === session.original) dropTrailingSpace(label)
      label.style.whiteSpace = prevWhiteSpace
      label.style.overflowWrap = prevOverflowWrap
      label.style.lineBreak = prevLineBreak
      label.style.minWidth = prevMinWidth
      label.style.width = prevWidth
      label.style.height = prevHeight
      label.style.marginLeft = prevLeft
      label.style.marginRight = prevRight
      if (clipHost) clipHost.style.overflow = waiting ? 'visible' : prevClipOverflow
      waiting?.show()
      label.removeEventListener('keydown', onKey)
      label.removeEventListener('blur', onBlur)
      label.removeEventListener('beforeinput', holdBounds)
      label.removeEventListener('input', onInput)
      detachUndo()
      unseal()
      label.removeEventListener('compositionstart', onComposition)
      label.removeEventListener('compositionend', onComposition)
      if (outcome === 'commit') {
        if (value === session.original) label.replaceChildren(...session.originalNodes)
        session.history?.commit()
        if (value !== session.original) {
          this.lastRenderedCode = ''
          this.renderHeldByEdit = true
        }
      } else if (outcome === 'stop') {
        this.lastRenderedCode = ''
        this.renderHeldByEdit = true
      } else {
        // Escape: revert everything, including live-committed intermediate
        // states. Restore the label DOM directly too — when the reverted code
        // equals the last rendered code, render() short-circuits and would
        // leave the typed text on screen.
        // STOP: never parse session.original as HTML; it is unsanitized diagram source.
        label.replaceChildren(...session.originalNodes)
        this.editor.isolateListeners(() => session.history?.abort())
        if (label !== session.openedOn) {
          this.lastRenderedCode = ''
          this.scheduleRender()
        }
      }
      if (outcome === 'stop') session.history?.commit()
      if (session.layoutTouched) {
        this.lastRenderedCode = ''
        this.renderHeldByEdit = true
      }
      // apply any canvas render held back while the session was typing
      if (this.renderHeldByEdit) {
        this.renderHeldByEdit = false
        if (outcome === 'stop') this.scheduleRender()
        else void this.render()
      }
      this.refitClosedEdit()
      this.updatePopover()
    }

    let requested = session.lastCommitted
    const holdBounds = (event: InputEvent) => {
      if (!clipHost || !session.layout) return
      const node = entityId.startsWith('node:')
      if (!this.previewsPaced && (node || label.matches('p'))) {
        session.pending ??= new PendingLabel(label, clipHost, node)
        session.pending.capture()
        this.heldCaret.capture(label)
      }
      this.boundInput(label, event)
    }
    const onInput = (event: Event) => {
      this.resetSubmission(label)
      if (!(event instanceof InputEvent && event.isComposing)) normalizeSpaces(label)
      session.pending?.paint()
      if (session.pending?.held) this.heldCaret.show()
      else this.heldCaret.hide()
      if (label.classList.contains('html-label')) label.style.whiteSpace = drawnWhiteSpace
      if (label.classList.contains('html-label') && prevMinWidth) {
        label.style.width = prevMinWidth
        label.style.minWidth = 'min-content'
      }
      if (session.layout && this.editor.code === session.ownedCode) {
        const value = readValue()
        if (value !== null && value !== requested) {
          requested = value
          this.previewLabel(session.operation, value, code => this.relayoutBehindSession(code))
        }
      }
      if (this.previewsPaced && clipHost) {
        if (this.waiting?.label !== label) {
          this.releaseWaiting()
          this.waiting = new WaitingLabel(label, clipHost)
        }
        this.followWaiting(label, label, this.waiting.show())
      }
      scheduleLive()
    }
    let composing = false
    const scheduleLive = () => {
      if (opts.live === false) return
      if (session.liveTimer) clearTimeout(session.liveTimer)
      session.liveTimer = composing ? null : setTimeout(liveCommit, LIVE_COMMIT_MS)
    }
    const onComposition = (event: CompositionEvent) => {
      composing = event.type === 'compositionstart'
      this.composing = composing
      scheduleLive()
    }
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation()
      if (isCompositionKey(e) || session.undo?.key(e)) return
      navigateLabel(e, label)
      if (e.key === 'Enter') {
        e.preventDefault()
        if (!this.submission?.refused) this.focusCanvas()
        finish('commit')
      } else if (e.key === 'Escape') {
        e.preventDefault()
        const written = session.opened !== session.original
        finish('revert')
        if (written) this.writes.causing(this, () => this.editor.isolateListeners(() => this.editor.dispatch(session.operation(session.original))))
        this.focusCanvas()
        this.restoreScroll(session.layout?.scroll)
      }
    }
    const onBlur = (event: FocusEvent) => {
      if (label.isConnected && this.leavesCanvas(event)) this.flushEdits('leave', false)
      if (this.submission?.input === label) return
      // a re-render removes the label mid-session — that is not a real blur
      setTimeout(() => {
        if (this.inPlaceSession === session && !this.submission && label.isConnected && document.activeElement !== label) {
          finish('commit')
        }
      }, 60)
    }
    session.finish = finish
    session.write = () => {
      if (this.submission?.input === label) return
      if (session.liveTimer) clearTimeout(session.liveTimer)
      session.liveTimer = null
      liveCommit()
    }
    session.rebase = () => {
      const source = (session.row ? session.row.read(this.editor.result, session.row.line) : this.labelTarget(entityId)?.current) ?? session.lastCommitted
      const stale = source !== session.lastCommitted
      session.history = this.editor.beginEdit('canvas')
      session.ownedCode = this.editor.code
      session.lastCommitted = source
      session.opened = source
      requested = source
      if (this.resubmit(label, () => finish('commit'))) return
      if (!stale && readValue() !== source) scheduleLive()
    }
    label.addEventListener('keydown', onKey)
    label.addEventListener('blur', onBlur)
    label.addEventListener('beforeinput', holdBounds)
    label.addEventListener('input', onInput)
    label.addEventListener('compositionstart', onComposition)
    label.addEventListener('compositionend', onComposition)
    return true
  }

  /** non-narrowing accessor: render() re-reads the session after awaits */
  private activeInPlaceSession() {
    return this.inPlaceSession
  }

  private boundInput(input: HTMLElement, event: InputEvent) {
    if (event.inputType.startsWith('deleteSoftLine')) return keepSpacesUntil('input', input)
    const caret = document.getSelection()
    const range = caret?.rangeCount ? caret.getRangeAt(0) : null
    const tail = range?.startContainer
    const offset = range?.startOffset ?? 0
    const afterSpace = tail instanceof Text && input.contains(tail) && caret?.isCollapsed && tail.data[offset - 1] === ' '
    const passInserted = (change: Event) => {
      if (!(change instanceof InputEvent) || !change.data || change.target !== input) return
      if (!(tail instanceof Text) || !input.contains(tail) || !tail.data.startsWith(change.data, offset)) return
      const end = offset + change.data.length
      if (caret?.rangeCount && caret.isCollapsed && caret.getRangeAt(0).comparePoint(tail, end) > 0) caret.collapse(tail, end)
    }
    const style = input.style.cssText
    const { width, height } = getComputedStyle(input)
    const scroll = this.captureScroll()
    Object.assign(input.style, { width, height, display: 'block', overflow: 'hidden', whiteSpace: 'pre', contain: 'size' })
    if (afterSpace) caret.collapse(tail, offset)
    const restore = () => {
      this.container.removeEventListener('input', passInserted, true)
      input.removeEventListener('input', restore, true)
      cancelAnimationFrame(frame)
      input.style.cssText = style
      this.restoreScroll(scroll)
    }
    const frame = requestAnimationFrame(restore)
    if (event.inputType === 'insertText' && !event.isComposing && collapsesSpaces(input)) {
      this.container.addEventListener('input', passInserted, true)
    }
    input.addEventListener('input', restore, true)
  }

  private captureLayout(): OpeningLayout | null {
    const svg = this.svg?.getScreenCTM && this.svg.cloneNode(true)
    if (!(svg instanceof SVGSVGElement)) return null
    return { svg, code: this.editor.code, scroll: this.captureScroll(), followFit: this.followFit, tx: this.zoomTx, ty: this.zoomTy, scale: this.zoomScale }
  }

  private captureScroll() {
    const scroll: OpeningLayout['scroll'] = []
    for (let el: Element | null = this.container; el; el = el.parentElement) {
      if (el === document.scrollingElement || el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth) {
        scroll.push({ element: el, top: el.scrollTop, left: el.scrollLeft })
      }
    }
    return scroll
  }

  private applyPreview(svg: SVGSVGElement, fresh: SVGSVGElement, target: Element, code: string) {
    this.releaseWaiting()
    const previous = svg.cloneNode(true)
    if (!transplantGeometry(svg, fresh, target)) return false
    if (previous instanceof SVGSVGElement) this.pressHistory.preview(previous, code)
    return true
  }

  private restoreLayout(layout: OpeningLayout, target: Element) {
    if (this.svg && this.applyPreview(this.svg, layout.svg, target, layout.code)) this.followLiveViewBox()
    this.restoreCamera(layout)
  }

  private restoreCamera(layout: OpeningLayout) {
    if (this.panZoomEnabled) {
      this.followFit = layout.followFit
      this.zoomScale = layout.scale
      this.cameraRevision++
      this.zoomTx = layout.tx
      this.zoomTy = layout.ty
      this.applyViewTransform()
    }
  }

  private restoreScroll(scroll?: OpeningLayout['scroll']) {
    if (!scroll) return
    for (const { element, top, left } of scroll) {
      if (element.scrollTop !== top || element.scrollLeft !== left) element.scrollTo({ top, left, behavior: 'instant' })
    }
  }

  private previewLabel(
    operation: (value: string) => EditorOp,
    value: string,
    draw: (code: string, parsed: ParseResult | null) => Promise<void>,
    refused?: () => void,
  ) {
    const seq = ++this.liveLayoutSeq
    this.pendingPreview = null
    if (!value) return refused?.()
    this.pendingPreview = async () => {
      if (seq !== this.liveLayoutSeq || this.destroyed) return
      const op = operation(value)
      const history = this.inPlaceSession?.history
      const parsed = history ? null : this.editor.previewResult(op)
      const code = history ? history.preview(op) : parsed?.code
      if (code != null) await draw(code, parsed)
      else refused?.()
    }
    if (!this.previewRunning) this.schedulePreviews()
  }

  private get previewsPaced() {
    return this.previewCost > previewPace.slowMs
  }

  private releaseWaiting() {
    this.waiting?.clear()
    this.waiting = null
  }

  private lowerWaiting<T>(read: () => T): T {
    const look = this.waiting
    if (!look?.shown) return read()
    look.clear()
    try {
      return read()
    } finally {
      if (this.waiting === look) look.raise()
    }
  }

  private cancelPreviews() {
    if (this.previewPause) clearTimeout(this.previewPause)
    this.previewPause = null
    this.pendingPreview = null
    this.composing = false
  }

  private schedulePreviews() {
    if (this.previewPause) clearTimeout(this.previewPause)
    this.previewPause = null
    if (!this.previewsPaced) return void this.drawPreviews()
    this.previewPause = setTimeout(() => {
      this.previewPause = null
      if (this.composing) return this.schedulePreviews()
      if (!this.previewRunning && !this.destroyed) void this.drawPreviews()
    }, previewPace.pauseMs)
  }

  private async drawPreviews() {
    this.previewRunning = true
    try {
      while (this.pendingPreview) {
        const draw = this.pendingPreview
        this.pendingPreview = null
        await draw()
        if (this.previewsPaced) break
      }
    } finally {
      this.previewRunning = false
    }
    if (this.pendingPreview && !this.destroyed) this.schedulePreviews()
  }

  private measureDrawnWrap(
    fresh: SVGSVGElement,
    parsed: ParseResult,
    entityId: string,
    drawn: Element[],
  ) {
    const scratch = document.createElement('div')
    scratch.className = 'mw-canvas'
    scratch.style.cssText = 'position:fixed;left:-99999px;top:0;visibility:hidden;pointer-events:none'
    const host = document.createElement('div')
    host.className = 'mw-svg-host'
    scratch.append(host)
    host.append(fresh)
    document.body.append(scratch)
    try {
      const identity = drawn[0]?.closest('[data-ast]')?.getAttribute('data-ast')
      let owner = identity
        ? [...fresh.querySelectorAll(`[data-ast="${CSS.escape(identity)}"]`)].find(el => drawnParts(el).length) ?? null
        : null
      if (!owner) {
        const correlation = correlateDiagram(fresh, parsed, this.renderer, this.activeDiagram)
        if (parsed.sequence) correlateEvents(fresh, parsed.sequence, this.renderer, this.activeDiagram)
        owner = correlation?.edgeLabels.get(entityId) ?? correlation?.nodes.get(entityId) ??
          fresh.querySelector(`[data-mw-entity="${CSS.escape(entityId)}"]`)
      }
      const root = owner && (entityId.startsWith('event:') ? owner.closest('g.message') ?? owner
        : entityId.startsWith('subgraph:') ? owner.closest('g.cluster, g.pele-cluster') ?? owner : owner)
      const parts = root ? drawnParts(root) : []
      return parts.length ? drawnWrapWidth(parts, fresh) : undefined
    } finally {
      scratch.remove()
    }
  }

  private async previewDiagram(code: string, canAdvance?: () => boolean) {
    const seq = this.liveLayoutSeq
    const renderer = this.renderer
    try {
      const [diagram, block] = await longestBlock(() => renderer.render(code))
      this.previewCost = block
      if (this.destroyed || renderer !== this.renderer || (seq !== this.liveLayoutSeq && !canAdvance?.())) return null
      const svg = insertDiagram(document.createElement('div'), diagram, renderer)
      return svg && { svg, diagram }
    } catch {
      return null
    }
  }

  private async relayoutBehindSession(code: string) {
    const session = this.inPlaceSession
    if (!session?.layout || !this.svg) return
    const label = session.label
    if (!label) return
    const draft = labelText(label)
    const revision = this.liveLayoutSeq
    const fresh = (await this.previewDiagram(code, () => {
      const held = session.pending?.held
      return !!held && this.inPlaceSession === session && labelText(label).startsWith(draft) &&
        draft.startsWith(labelText(held))
    }))?.svg
    const svg = this.svg
    if (this.inPlaceSession !== session || this.destroyed) return
    if (!svg || !label?.isConnected || !svg.contains(label)) return
    if (!fresh || this.editor.code !== session.ownedCode) return
    if (revision !== this.liveLayoutSeq) {
      const held = session.pending?.held
      if (held && this.applyPreview(svg, fresh, held, code)) {
        session.layoutTouched = true
        this.followLiveViewBox()
        session.pending?.advance()
        this.revealEdit(label, label)
        if (session.pending?.held) this.heldCaret.advance(session.pending.held)
        else this.heldCaret.hide()
      }
      return
    }
    session.pending?.release()
    this.heldCaret.hide()
    session.pending = null
    if (!this.applyPreview(svg, fresh, label, code)) return
    session.layoutTouched = true
    this.takeBackPan()
    if (label.matches('p') && label.parentElement) {
      label.style.whiteSpace = getComputedStyle(label.parentElement).whiteSpace
      label.style.width = ''
      label.style.height = ''
    } else if (label.classList.contains('html-label') && label.style.minWidth) {
      label.style.width = label.style.minWidth
      label.style.minWidth = 'min-content'
    }
    hangTrailingSpace(label)
    this.followLiveViewBox()
    const box = label.closest('foreignObject')
    if (box) {
      label.style.marginLeft = ''
      label.style.marginRight = ''
      const scale = screenMatrix(box)?.a
      const rect = box.getBoundingClientRect()
      const run = document.createRange()
      run.selectNodeContents(label)
      const last = label.lastChild
      if (last instanceof Text) run.setEnd(last, last.data.trimEnd().length)
      const [first, ...rest] = run.getClientRects()
      if (scale && first?.width && rest.every(part => Math.abs(part.top - first.top) < 1)) {
        const line = run.getBoundingClientRect()
        const delta = rect.left + rect.width / 2 - line.left - line.width / 2
        label.style.marginLeft = `${delta / scale}px`
        label.style.marginRight = `${-delta / scale}px`
      }
    }
    this.revealEdit(label, label)
  }

  private visibleCanvas() {
    const host = this.svgHost.getBoundingClientRect()
    let left = Math.max(0, host.left)
    let top = Math.max(0, host.top)
    let right = Math.min(window.innerWidth, host.right)
    let bottom = Math.min(window.innerHeight, host.bottom)
    for (let parent = this.expanded ? null : this.container.parentElement; parent && parent !== document.scrollingElement; parent = parent.parentElement) {
      const style = getComputedStyle(parent)
      if (style.overflowX === 'visible' && style.overflowY === 'visible') continue
      const box = parent.getBoundingClientRect()
      if (style.overflowX !== 'visible') {
        left = Math.max(left, box.left + parent.clientLeft)
        right = Math.min(right, box.left + parent.clientLeft + parent.clientWidth)
      }
      if (style.overflowY !== 'visible') {
        top = Math.max(top, box.top + parent.clientTop)
        bottom = Math.min(bottom, box.top + parent.clientTop + parent.clientHeight)
      }
    }
    return new DOMRect(left, top, Math.max(0, right - left), Math.max(0, bottom - top))
  }

  private revealEdit(input: HTMLElement | null, anchor: Element, includeToolbar = false, overflow: DOMRect | null = null) {
    if (!this.panZoomEnabled || !anchor.isConnected || !this.svg?.contains(anchor)) return false
    const selection = window.getSelection()
    const caret = input && selection?.rangeCount && selection.isCollapsed && input.contains(selection.anchorNode)
      ? selection.getRangeAt(0).getBoundingClientRect() : null
    const viewport = input ? this.visibleCanvas() : this.svgHost.getBoundingClientRect()
    const node = anchor.closest('[data-mw-entity^="node:"], [data-mw-entity^="class:"], [data-mw-entity^="entity:"]')
    const drawn = (node ?? anchor).getBoundingClientRect()
    const left = Math.min(drawn.left, overflow?.left ?? drawn.left)
    const top = Math.min(drawn.top, overflow?.top ?? drawn.top)
    const bounds = new DOMRect(left, top, Math.max(drawn.right, overflow?.right ?? drawn.right) - left,
      Math.max(drawn.bottom, overflow?.bottom ?? drawn.bottom) - top)
    if ((!bounds.width && !bounds.height) || !viewport.width || !viewport.height) return false
    const fallback = caret?.height ? caret : new DOMRect(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2, 0, 0)
    const inset = node || bounds.width > viewport.width || bounds.height > viewport.height ? 4 : 0
    const horizontal = bounds.width <= viewport.width - 2 * inset ? bounds : fallback
    const vertical = bounds.height <= viewport.height - 2 * inset ? bounds : fallback
    const dx = Math.max(0, viewport.left + inset - horizontal.left) - Math.max(0, horizontal.right + inset - viewport.right)
    let dy = Math.max(0, viewport.top + inset - vertical.top) - Math.max(0, vertical.bottom + inset - viewport.bottom)
    const toolbar = includeToolbar && this.overlayHost.querySelector<HTMLElement>('.mw-popover')
    if (toolbar) {
      const room = toolbar.offsetHeight + 12
      const above = viewport.top + room - vertical.top
      const below = viewport.bottom - room - vertical.bottom
      if (dy < above && dy > below) dy = Math.abs(above) <= Math.abs(below) ? above : below
    }
    if (!dx && !dy) return false
    const scale = hostScale(this.viewport)
    this.zoomTx += dx / scale
    this.zoomTy += dy / scale
    this.applyViewTransform()
    if (!input) this.updatePopover()
    return true
  }

  private followWaiting(input: HTMLElement, anchor: Element, overflow: DOMRect | null) {
    const { zoomTx, zoomTy, cameraRevision: camera } = this
    if (!this.revealEdit(input, anchor, false, overflow)) return
    const { x, y } = this.waitingPan.camera === camera ? this.waitingPan : { x: 0, y: 0 }
    this.waitingPan = { x: x + this.zoomTx - zoomTx, y: y + this.zoomTy - zoomTy, camera }
  }

  private takeBackPan() {
    const { x, y, camera } = this.waitingPan
    this.waitingPan = { x: 0, y: 0, camera }
    if ((!x && !y) || camera !== this.cameraRevision) return
    this.zoomTx -= x
    this.zoomTy -= y
    this.applyViewTransform()
  }

  private followLiveViewBox() {
    if (!this.svg || !this.panZoomEnabled) return
    const { width, height } = this.svg.viewBox.baseVal
    this.svgSize = { width, height }
    this.svg.style.width = `${width}px`
    this.svg.style.height = `${height}px`
    this.overview?.invalidate()
    this.updateOverview()
  }

  /** re-attach a live in-place editing session after a render replaced the DOM */
  private resumeInPlaceSession(liveEdit?: LiveEdit | null) {
    const session = this.inPlaceSession
    if (!session) return
    if (!this.editor.entityExists(session.entityId)) {
      this.inPlaceSession = null
      return
    }
    const anchor =
      this.correlation?.edgeLabels.get(session.entityId) ??
      this.entityElement(session.entityId)
    if (!anchor) {
      this.inPlaceSession = null
      return
    }
    this.editInPlace(session.entityId, anchor, session.labelSelector, session.lastCommitted, session.operation, { mode: session.mode })
    // reinject what the user typed between the live commit and the swap — the
    // freshly rendered label only carries the committed text
    const label = this.inPlaceSession === session ? session.label : null
    if (!label || !liveEdit) return
    if (
      liveEdit.value &&
      liveEdit.value !== session.lastCommitted &&
      liveEdit.value !== readLabelSnapshot(label)
    ) {
      label.replaceChildren(...liveEdit.nodes)
      // run the carried-over delta through the normal live-commit debounce
      label.dispatchEvent(new Event('input'))
    }
    if (liveEdit.selection) placeSelection(label, liveEdit.selection)
  }

  /**
   * Seamless in-place editing for targets that can't be contenteditable
   * themselves (SVG text, slices, bars): a chrome-less editable div is placed
   * exactly over the element with its typography copied, and the original is
   * hidden for the duration — it reads as editing the diagram text directly.
   */
  /** the visual text node inside a target — editing must sit on the glyphs */
  private findTextTarget(anchor: Element, current: string): Element {
    if (anchor.matches('[data-mw-desc-line]')) return anchor
    const carrier = anchor.closest('text, .html-label')
    if (carrier) return carrier
    const isLeafText = (el: Element) =>
      el.matches('text, span, p, div') &&
      (el.children.length === 0 || el.matches('text, .html-label, p')) &&
      (el.textContent?.trim().length ?? 0) > 0
    if (isLeafText(anchor)) return anchor
    let leaves = [...anchor.querySelectorAll('text, span, p, div')].filter(isLeafText)
    if (!leaves.length && anchor.parentElement) {
      // a hit on a bare shape (e.g. a participant box <rect>) has no text
      // descendants — the glyphs are a SIBLING inside the same group. Without
      // this widening the shape itself gets hidden and the editor floats over
      // the still-visible label, double-rendering it.
      leaves = [...anchor.parentElement.querySelectorAll('text, span, p, div')].filter(isLeafText)
    }
    return (
      leaves.find((el) => drawnText(el) === current.trim() || matchesWrappedText(el, current.trim())) ??
      leaves.find((el) => current.trim().startsWith(el.textContent?.trim() ?? '\u0000')) ??
      leaves[0] ??
      anchor
    )
  }

  private openOverlayEditor(
    anchor: Element,
    current: string,
    edit: { entityId?: string; operation: (value: string) => EditorOp; line?: boolean; mode?: LabelMode; row?: RowTarget; structural?: boolean; packetLive?: boolean } | ((value: string) => EditorOp[] | null),
    accessibleName = 'Edit label',
  ) {
    const { entityId, operation, line, row: follow = null } = typeof edit === 'function' ? { entityId: undefined, operation: undefined } : edit
    const structural = typeof edit !== 'function' && !!edit.structural
    const mode = (typeof edit === 'function' ? undefined : edit.mode) ?? labelMode(entityId)
    const source = this.editor.code
    // A fresh edge whose label has never rendered comes in as its `<path>` —
    // no text descendants, no sibling label yet. Falling through to
    // `findTextTarget` would widen to the parent edges group and return the
    // FIRST text leaf in that container (some OTHER edge's label), and the
    // overlay would park over that unrelated label. Detect the empty-path
    // case and anchor at the arrow's midpoint instead; there's no existing
    // label to hide.
    const sourceEditor = line || hasInlineCaption(current)
    let limited = !line && entityId?.startsWith('item:') ? limitedCaption(anchor, current) : null
    let hideTarget: Element | null
    // `correlation.edges` only ever holds bare `<path>` elements (see
    // `correlate.ts` — it querySelects `.edgePaths > path` and siblings),
    // and Mermaid `<path>` never carries element children. The
    // `instanceof SVGPathElement` guard alone identifies the fresh-edge
    // case cleanly.
    let path = typeof SVGPathElement !== 'undefined' && anchor instanceof SVGPathElement ? anchor : null
    if (line) {
      hideTarget = null
    } else if (sourceEditor) {
      if (entityId?.startsWith('event:')) anchor = anchor.closest('g.message') ?? anchor
      if (entityId?.startsWith('subgraph:')) anchor = anchor.closest('g.cluster, g.pele-cluster') ?? anchor
      hideTarget = anchor
    } else if (limited) {
      hideTarget = limited.text
      anchor = limited.box
    } else if (path) {
      hideTarget = null
    } else {
      anchor = wholeLabel(this.findTextTarget(anchor, current))
      hideTarget = anchor
    }
    const field = operation?.(current)
    const yamlNode = field?.type === 'yaml.setScalar' ? this.editor.result.yaml?.nodes.find(node => node.path === field.path) : undefined
    const jsonNode = field?.type === 'json.setScalar' ? this.editor.result.json?.nodes.find(node => node.path === field.path) : yamlNode
    const literalString = jsonNode?.kind === 'string' || field?.type === 'railroad.setTerminal'
    const literalOriginal = field?.type === 'railroad.setTerminal' ? current : jsonNode?.kind === 'string' ? yamlNode ? yamlNode.value ?? '' : JSON.parse(this.editor.code.slice(jsonNode.start, jsonNode.end)) as string : null
    const literalEscaped = literalOriginal !== null && /[\x00-\x1f\x7f]/.test(literalOriginal)
    const cell = field?.type === 'er.setAttributeCell' ? field.cell : null
    const allowEmpty = line || cell === 'key' || cell === 'comment'
    const clearable = !!field && this.canClear(field)
    const live = !!operation && !sourceEditor && this.renderer.id === 'mermaid' && (LIVE_OVERLAY_OPS.has(field?.type ?? '') || (typeof edit !== 'function' && edit.packetLive && field?.type === 'li.setLabel'))
    let owned = source
    let liveTimer: ReturnType<typeof setTimeout> | null = null
    const initialValue = literalOriginal ?? current
    let lastCommitted = initialValue
    let base = initialValue
    const written = new Set([current])
    const messageId = hideTarget?.matches('text.messageText') && hideTarget.getAttribute('data-mw-entity')
    const textTargets = (el: Element | null) => {
      if (sourceEditor && el) {
        const pieces = drawnPieces(el)
        return pieces.length > 1 ? pieces : drawnParts(el)
      }
      const card = el?.closest('.pele-card')
      if (card) return [...card.querySelectorAll(':scope > text.pele-label')]
      if (el?.matches('.pele-column > .pele-cluster-label') && el.parentElement) {
        return [...el.parentElement.querySelectorAll(':scope > text.pele-cluster-label')]
      }
      if (messageId && this.svg) return [...this.svg.querySelectorAll(`text.messageText[data-mw-entity="${CSS.escape(messageId)}"]`)]
      return el ? [el] : []
    }
    let targets = textTargets(hideTarget)
    const fitSource = !line && sourceEditor && this.renderer.id === 'mermaid' && !!this.svg && (renderedMermaidMajor(this.svg) ?? 0) >= 13
    let sourceWrap = fitSource && this.svg ? drawnWrapWidth(targets, this.svg) : null
    const originalSvg = this.svg
    const neighbors = line && this.svg ? drawnItems(this.svg).filter(id => id !== entityId) : undefined
    const originalCorrelation = this.correlation
    const chart = field?.type === 'li.setLabel' || (path !== null &&
      (field?.type === 'st.setTransitionLabel' || field?.type === 'cl.setRelationLabel' ||
        field?.type === 'er.setRelationLabel' || field?.type === 'setEdgeLabel'))
    let paintedByChart = false
    let waitingFill: string | null = null
    const div = document.createElement('div')
    div.className = 'mw-inplace-editor'
    div.classList.toggle('mw-source-caption', sourceEditor)
    div.contentEditable = 'true'
    div.setAttribute('role', 'textbox')
    div.setAttribute('aria-label', accessibleName)
    div.addEventListener('input', () => this.resetSubmission(div))
    div.spellcheck = false
    const drawn = drawnLabel(anchor)
    const paragraphs = drawn?.querySelectorAll(':scope > p').length ?? 0
    const disagrees = paragraphs < 2 && markdownSource(mode, current) && !drawnMarkdownAgrees(current, drawn)
    if (disagrees) readsDrawnMarkdown(div)
    const flat = drawn instanceof HTMLElement && !drawn.querySelector('ul, ol, li, h1, h2, h3, h4, h5, h6, blockquote, pre')
    if (literalString) {
      for (const [index, part] of current.split('\n').entries()) {
        if (index) div.append(document.createElement('br'))
        div.append(part)
      }
      div.style.whiteSpace = 'pre-wrap'
    } else if (disagrees && flat) populateFromDrawing(div, drawn)
    else populateLabel(div, current, mode, anchor)
    const originalText = literalString ? literalLabelText(div) : labelText(div)
    const readValue = () => {
      if (!literalString) return readLabel(div, current, originalText, mode)
      const text = literalLabelText(div)
      if (!literalEscaped) return text
      try { return JSON.parse('"' + text + '"') as string } catch { return null }
    }
    this.overlayHost.appendChild(div)
    if (literalString ? readValue() !== literalOriginal : !holdsWhole(div, current, mode)) {
      div.remove()
      this.announce(DRAWN_DIFFERENTLY)
      return
    }
    const squeeze = (text: string) => text.replace(/\s+/g, '')
    const drawnShown = squeeze((drawn ?? anchor).textContent ?? '')
    const visible = [true, false].map(hidden => (text: string) => visibleText(text, hidden)).find(form =>
      squeeze(form(originalText)) !== squeeze(originalText) && squeeze(form(originalText)) === drawnShown)
    const shown = () => visible ? visible(labelText(div)) : labelText(div)
    const originalShown = visible ? visible(originalText) : originalText
    this.inlineInput = div
    const stopLive = () => {
      if (liveTimer) clearTimeout(liveTimer)
      liveTimer = null
    }
    const liveState = live ? { history: null as EditSession | null, stop: stopLive, write: () => {} } : null
    this.overlayLive = liveState
    this.overlayEntity = entityId ?? this.editor.selection[0] ?? null
    const position = () => {
      if (!anchor.isConnected) return
      const box = path ? this.pathMidpointRect(path) : this.hostRect(anchor)
      if (sourceEditor && !entityId?.startsWith('node:')) {
        const rects = targets.map(el => this.hostRect(el)).filter(rect => rect.width && rect.height)
        if (rects.length) {
          box.left = Math.min(...rects.map(rect => rect.left))
          box.top = Math.min(...rects.map(rect => rect.top))
          box.width = Math.max(...rects.map(rect => rect.left + rect.width)) - box.left
          box.height = Math.max(...rects.map(rect => rect.top + rect.height)) - box.top
        }
      }
      const full = sourceEditor || !!limited
      if (div.classList.contains('mw-full-caption') !== full) {
        div.classList.toggle('mw-full-caption', full)
        const opacity = div.style.opacity
        div.removeAttribute('style')
        div.style.opacity = opacity
      }
      if (full) {
        const width = this.viewport.clientWidth
        const height = this.viewport.clientHeight
        if (sourceEditor) {
          const zoom = this.panZoomEnabled ? this.zoomScale : 1
          div.style.fontSize = 14 * zoom + 'px'
          if (fitSource) {
            const padding = parseFloat(getComputedStyle(div).paddingLeft) + parseFloat(getComputedStyle(div).paddingRight)
            const scale = this.svg ? diagramScale(this.svg) / hostScale(this.viewport) : 1
            div.style.maxWidth = (sourceWrap === null ? width : Math.min(width, sourceWrap * scale + padding)) + 'px'
          } else div.style.maxWidth = (line ? width : Math.min(width, Math.max(120 * zoom, box.width))) + 'px'
        }
        const center = box.left + box.width / 2
        div.style.left = Math.max(0, Math.min(center - div.offsetWidth / 2, width - div.offsetWidth)) + 'px'
        const top = !sourceEditor ? box.top
          : fitSource && entityId?.startsWith('event:') ? box.top + box.height - div.offsetHeight
            : box.top + (box.height - div.offsetHeight) / 2
        div.style.top = Math.max(0, Math.min(top, height - div.offsetHeight)) + 'px'
        return
      }
      const paintSource = anchor.querySelector('tspan') ?? anchor
      const cs = window.getComputedStyle(paintSource)
      const graphic = anchor.closest<SVGGraphicsElement>('text, foreignObject, svg')
      const hostZoom = hostScale(this.viewport)
      const screen = graphic && screenMatrix(graphic)
      const matrix = screen && hostZoom !== 1 ? screen.scale(1 / hostZoom) : screen
      const scale = matrix ? Math.hypot(matrix.a, matrix.b) : 1
      const lines = targets.length > 1 ? targets : [...anchor.querySelectorAll('tspan[x]')]
      const advance = lines.length > 1
        ? (lineTop(lines[1]) - lineTop(lines[0])) / hostZoom : 0
      const hasBreak = labelText(div).includes('\n')
      const wrapped = advance > 0 && anchor.localName === 'text' && targets.length === 1 && !hasBreak
      const baseStyle = isMarkdown(current) || div.querySelector('strong, em') ? getComputedStyle(anchor) : cs
      div.style.fontStyle = baseStyle.fontStyle
      div.style.fontWeight = baseStyle.fontWeight
      div.style.fontSize = cs.fontSize
      div.style.fontFamily = cs.fontFamily
      div.style.letterSpacing = cs.letterSpacing
      div.style.left = `${box.left + box.width / 2}px`
      div.style.top = `${box.top}px`
      div.style.transformOrigin = 'center top'
      div.style.transform = `translateX(-50%) scale(${scale})`
      div.style.textAlign = 'center'
      div.style.width = 'max-content'
      div.style.lineHeight = advance > 0 ? `${advance / scale}px` : cs.lineHeight
      div.style.textBox = wrapped ? 'trim-start text' : ''
      div.style.maxWidth = ''
      div.style.height = ''
      div.style.lineBreak = 'auto'
      div.style.whiteSpace = ''
      if (!advance && anchor.localName === 'text' && / {2,}\S/.test(div.textContent)) div.style.whiteSpace = 'nowrap'
      if (hasBreak && collapsesSpaces(div)) div.style.whiteSpace = 'nowrap'
      if (anchor instanceof HTMLElement || (advance > 0 && !hasBreak)) {
        const width = Math.ceil(box.width / scale + 0.1)
        div.style.maxWidth = !chart && /[ \u00a0]$/.test(div.textContent) ? `calc(${width}px + 1ch)` : `${width}px`
        div.style.whiteSpace = anchor instanceof HTMLElement ? cs.whiteSpace : 'normal'
      }
      if (!advance && /\s$/.test(div.textContent) && !hasBreak) {
        div.style.whiteSpace = chart ? 'pre-wrap' : 'nowrap'
      }
      if (literalString) div.style.whiteSpace = 'pre-wrap'
      if (anchor.localName === 'text' && box.height && !advance) div.style.lineHeight = `${box.height / scale}px`
      const card = anchor.closest('.pele-card')
      if (card) {
        const shape = card.querySelector('rect')?.getBoundingClientRect()
        if (shape) {
          const line = document.createRange()
          line.selectNodeContents(anchor)
          const left = line.getBoundingClientRect().left
          const inset = left - shape.left
          div.style.maxWidth = `${(shape.width - 2 * inset) / hostZoom / scale}px`
          div.style.left = `${box.left + (left - anchor.getBoundingClientRect().left) / hostZoom}px`
          div.style.transformOrigin = 'left top'
          div.style.transform = `scale(${scale})`
          div.style.textAlign = 'left'
          div.style.whiteSpace = 'normal'
          div.style.overflowWrap = 'anywhere'
        }
      }
      if (cell) {
        div.style.maxWidth = `${Math.ceil(box.width / scale)}px`
        div.style.overflowX = 'auto'
        div.style.whiteSpace = 'pre'
        div.style.scrollbarWidth = 'none'
      }
      const fill = cs.fill && cs.fill !== 'none' && paintSource instanceof SVGElement ? cs.fill : cs.color
      div.style.caretColor = fill || 'auto'
      div.style.color = paintedByChart ? 'transparent' : fill || 'inherit'
      div.style.background = paintedByChart ? 'transparent' : waitingFill ?? ''
      const range = document.createRange()
      range.selectNodeContents(div)
      if (hideTarget && range.getClientRects) {
        let runs = range.getClientRects()
        if (wrapped) {
          const width = div.getBoundingClientRect().width
          if ([...runs].some(run => run.width > width)) {
            div.style.whiteSpace = 'pre-wrap'
            runs = range.getClientRects()
          }
        }
        const first = runs[0]
        const expected = document.createRange()
        expected.selectNodeContents(anchor)
        const top = anchor instanceof HTMLElement
          ? expected.getClientRects()[0]?.top : lineTop(wrapped ? lines[0] : anchor)
        if (first && top !== undefined) {
          const single = anchor.localName === 'text' && !advance && !hasBreak
          if (single && matrix && (matrix.b || matrix.c)) {
            div.style.lineHeight = 'normal'
            div.style.top = `${box.top + box.height / 2}px`
            div.style.transformOrigin = 'center'
            div.style.transform = `translate(-50%, -50%) matrix(${matrix.a},${matrix.b},${matrix.c},${matrix.d},0,0)`
          } else if (anchor.localName === 'text' && targets.length === 1 && !hasBreak) {
            const offset = (top - first.top) / hostZoom
            const delta = single ? Math.max(0, offset + (box.height - first.height / hostZoom) / 2) : offset
            div.style.top = `${box.top + delta}px`
            div.style.height = `${(box.height - delta) / scale}px`
          } else div.style.top = `${box.top + (top - first.top) / hostZoom}px`
        }
        if (paintedByChart && anchor instanceof HTMLElement) {
          const selection = document.getSelection()
          if (selection?.isCollapsed && div.contains(selection.anchorNode)) {
            const caret = selection.getRangeAt(0).getBoundingClientRect()
            const excess = caret.right - div.getBoundingClientRect().right
            if (excess > 0) div.style.left = `${box.left + box.width / 2 - excess / hostZoom}px`
          }
        }
        if (first && !advance && anchor.localName === 'text' && div.style.textAlign === 'center' && !matrix?.b && !matrix?.c) {
          const sameLine = !hasBreak && targets.length === 1 && anchor.textContent === div.textContent
          if (sameLine || isMarkdown(current) || /\s$/.test(div.textContent)) {
            const drawn = sameLine ? glyphSpan(anchor) : anchor.getBoundingClientRect()
            const tail = div.lastChild
            let shift = drawn.left - first.left
            if (!sameLine && !isMarkdown(current) && tail instanceof Text) {
              const visible = document.createRange()
              visible.selectNodeContents(div)
              visible.setEnd(tail, tail.data.trimEnd().length)
              const run = visible.getBoundingClientRect()
              shift = drawn.left + drawn.width / 2 - run.left - run.width / 2
            }
            div.style.left = `${box.left + box.width / 2 + shift / hostZoom}px`
          }
        }
      }
    }
    this.positionOverlay = position
    this.revealOverlay = () => this.revealEdit(div, anchor)
    position()
    const opening = operation ? this.captureLayout() : null
    if (opening) this.revealEdit(div, anchor)
    const restore = () => {
      if (!opening) return
      if (!this.overlayPreview) return this.restoreCamera(opening)
      if (chart && originalSvg && this.svg && originalSvg !== this.svg) {
        this.pressHistory.preview(this.svg, source)
        this.svg.replaceWith(originalSvg)
        this.svg = originalSvg
        this.overlayPreview = false
        this.correlation = originalCorrelation
        this.observeTransform(originalSvg)
        this.chartPreviewCode = null
        this.followLiveViewBox()
        this.restoreCamera(opening)
      } else this.restoreLayout(opening, anchor)
    }
    const hold = (enabled: boolean) => {
      div.style.opacity = enabled ? '0' : ''
      if (enabled) this.heldCaret.show()
      else this.heldCaret.hide()
      for (const { el, prevVisibility } of this.inlineHidden) {
        el.style.visibility = enabled || paintedByChart ? prevVisibility : 'hidden'
      }
    }
    const showDraft = () => {
      paintedByChart = false
      hold(false)
      position()
    }
    if (sourceEditor) {
      div.addEventListener('input', () => {
        position()
        const value = readValue()
        if (!operation || !fitSource || value === null) return
        this.previewLabel(operation, value, async (code, parsed) => {
          const fresh = (await this.previewDiagram(code))?.svg
          if (!fresh || !parsed || !entityId || this.inlineInput !== div) return
          const wrap = this.measureDrawnWrap(fresh, parsed, entityId, targets)
          if (wrap === undefined) return
          sourceWrap = wrap
          position()
        })
      })
    } else if (operation && opening) {
      let requested = current
      let composing = false
      const scheduleLive = () => {
        if (!liveState) return
        liveState.stop()
        if (!composing) liveTimer = setTimeout(liveCommit, LIVE_COMMIT_MS)
      }
      const onComposition = (event: CompositionEvent) => {
        composing = event.type === 'compositionstart'
        this.composing = composing
        scheduleLive()
      }
      div.addEventListener('compositionstart', onComposition)
      div.addEventListener('compositionend', onComposition)
      div.addEventListener('beforeinput', event => {
        this.heldCaret.capture(div)
        this.boundInput(div, event)
      })
      div.addEventListener('input', event => {
        if (!literalString && !(event instanceof InputEvent && event.isComposing)) normalizeSpaces(div)
        const value = readValue()
        if (value === null) return
        if (value && value === requested && field?.type === 'renameNode') {
          if (!div.style.opacity) position()
          return
        }
        requested = value
        scheduleLive()
        if (chart || field?.type === 'renameNode' || field?.type === 'cl.setRelationLabel' || field?.type === 'st.setTransitionLabel') hold(!!value && !this.previewsPaced)
        if (this.previewsPaced) {
          waitingFill ??= ownFill(anchor.closest('[data-mw-entity]'), hideTarget)
          if (!paintedByChart) div.style.background = waitingFill
        }
        if (!div.style.opacity) this.followWaiting(div, anchor, div.getBoundingClientRect())
        this.previewLabel(operation, value, async (code, parsed) => {
          const preview = await this.previewDiagram(code)
          const fresh = preview?.svg
          const svg = this.svg
          if (!svg || this.inlineInput !== div || this.editor.code !== owned) return
          if (!fresh) {
            if (value === readValue()) showDraft()
            return
          }
          this.takeBackPan()
          if (chart && entityId && parsed) {
            hold(true)
            this.inlineHidden = []
            paintedByChart = true
            this.pressHistory.preview(svg, code)
            svg.replaceWith(fresh)
            this.svg = fresh
            this.chartPreviewCode = code
            this.chartWarnings = this.renderer.id === 'mermaid' ? warnings(code, preview.diagram) : []
            this.overlayPreview = true
            if (this.panZoomEnabled) this.prepareSvgForPanZoom()
            else fresh.style.maxWidth = '100%'
            this.bindSvg(parsed)
            const owner = this.sourceCaption(value) ?? this.correlation?.edgeLabels.get(entityId) ??
              this.pickedElement(entityId) ?? this.entityElement(entityId)
            if (!owner) return
            limited = limitedCaption(owner, value)
            paintedByChart = !limited
            anchor = limited?.box ?? this.findTextTarget(owner, value)
            hideTarget = limited ? limited.text : anchor
            path = anchor instanceof SVGPathElement ? anchor : null
            targets = textTargets(hideTarget)
            for (const el of targets) {
              if (!path && (el instanceof HTMLElement || el instanceof SVGElement)) {
                this.inlineHidden.push({ el, prevVisibility: el.style.visibility })
              }
            }
          } else {
            if (!this.applyPreview(svg, fresh, anchor, code)) return showDraft()
            this.overlayPreview = true
            this.followLiveViewBox()
          }
          hold(false)
          position()
          this.revealEdit(div, anchor)
        }, showDraft)
      })
    }
    for (const el of targets) {
      if (!(el instanceof SVGElement || el instanceof HTMLElement)) continue
      this.inlineHidden.push({ el, prevVisibility: el.style.visibility })
      el.style.visibility = 'hidden'
    }

    div.focus({ preventScroll: true })
    const range = document.createRange()
    range.selectNodeContents(div)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)

    const intent = (value: string | null): CanvasEdit | null => {
      if (value === null || (!value && !allowEmpty && !clearable)) return null
      if (line && entityId && !value && this.editor.result.lineItems?.typeId === 'radar' && !this.canDelete([entityId])) return null
      if (line && entityId && !value) return { ids: [entityId] }
      if (operation) return structural ? { op: operation(value) } : { op: operation(value), label: { display: shown(), original: originalShown, markdown: markdownCheck(div, mode, current), neighbors } }
      const batch = typeof edit === 'function' ? edit(value) : null
      return batch && { batch }
    }
    let liveDraft: Node[] | null = null
    const liveCommit = () => {
      liveTimer = null
      if (!liveState || !operation || this.inlineInput !== div || this.submission) return
      const value = readValue()
      if (!value || value === lastCommitted || this.editor.code !== owned) return
      const op = operation(value)
      const display = shown()
      this.write({ op, label: { display, original: originalShown } }, originalText || entityId || 'the label', {
        preview: () => {
          liveState.history ??= this.editor.beginEdit('canvas')
          const parsed = liveState.history.previewResult(op)
          if (!parsed || parsed.code === this.editor.code) return null
          return { parsed, op, display, original: originalShown, markdown: markdownCheck(div, mode, current) }
        },
        apply: () => {
          const result = liveState.history?.update(op) ?? null
          if (result) {
            lastCommitted = value
            written.add(value)
            owned = this.editor.code
          }
          return result
        },
        current: () => this.inlineInput === div && !this.submission &&
          readValue() === value,
        refused: () => {},
        takingBack: () => {
          if (this.inlineInput !== div) return
          liveDraft = [...div.childNodes].map(node => node.cloneNode(true))
          this.closeInlineEditor(false)
        },
        reverted: () => {
          if (entityId && liveDraft) this.reopenDraft(entityId, liveDraft)
          else if (liveDraft) this.announce(`Took back "${display}": it cannot be applied safely.`)
        },
        typed: true,
      })
    }
    if (liveState) {
      liveState.write = () => {
        liveState.stop()
        liveCommit()
      }
    }
    const commit = (refocus = false) => {
      if (this.inlineInput !== div || (this.submission?.input === div && !this.submission.refused)) return
      liveState?.stop()
      const value = readValue()
      const needsReveal = this.previewRunning || !this.overlayPreview
      if (value === initialValue && this.overlayPreview) restore()
      if (value === base && liveState?.history) {
        this.editor.isolateListeners(() => liveState.history?.abort())
        liveState.history = null
      }
      if (value === base || this.editor.code !== owned || (liveState?.history && value === lastCommitted)) {
        if (liveState?.history && needsReveal && entityId) this.pendingReveal = { id: entityId, code: this.editor.code, camera: this.cameraRevision }
        return this.closeInlineEditor(refocus)
      }
      const retry = this.submission?.refused
      const submission: LabelSubmission = { input: div, refused: false, since: performance.now() }
      this.submission = submission
      this.cancelPreviews()
      if (refocus && !retry) this.focusCanvas()
      const command = intent(value)
      const camera = this.cameraRevision
      const refused = () => {
        this.liveLayoutSeq++
        showDraft()
        this.keepDraft(div, value === '' && !command ? EMPTY_LABEL : undefined)
      }
      if (!command) return refused()
      let draft = [...div.childNodes].map(node => node.cloneNode(true))
      let typed = labelText(div)
      const live = liveState?.history
      this.write(command, originalText || entityId || 'the label', {
        preview: live && 'op' in command && command.label ? () => {
          const parsed = live.previewResult(command.op)
          return parsed && parsed.code !== this.editor.code ? { op: command.op, parsed, ...command.label! } : null
        } : undefined,
        apply: () => {
          const history = liveState?.history
          if (history && 'op' in command) {
            const result = history.update(command.op)
            if (result) this.closeInlineEditor(document.activeElement === div)
            return result
          }
          this.closeInlineEditor(document.activeElement === div)
          return applyEdit(this.editor, command)
        },
        applied: () => {
          if (needsReveal && entityId) this.pendingReveal = { id: entityId, code: this.editor.code, camera }
        },
        current: () => this.inlineInput === div && this.submission === submission,
        cancel: () => this.overlayDraft?.cancel(true),
        interrupted: () => { submission.interrupted = true },
        overdue: this.overdue,
        refused,
        takingBack: () => {
          if (this.inlineInput !== div) return
          draft = [...div.childNodes].map(node => node.cloneNode(true))
          typed = labelText(div)
          this.closeInlineEditor(false)
        },
        reverted: () => {
          if (entityId) this.reopenDraft(entityId, draft)
          else this.announce(`Took back "${typed}": it cannot be applied safely.`)
        },
        typed: true,
      })
    }
    this.commitOverlay = commit
    this.overlayDraft = {
      original: originalText,
      edit: () => intent(readValue()),
      row: !!cell || field?.type === 'cl.setMemberText' || field?.type === 'st.setDescriptionText',
      cancel: escape => {
        liveState?.stop()
        this.editor.isolateListeners(() => liveState?.history?.abort())
        if (liveState) liveState.history = null
        restore()
        const redraw = this.overlayPreview
        this.closeInlineEditor(escape || this.shouldFocusAfterDiscard())
        if (escape) this.restoreScroll(opening?.scroll)
        if (redraw) void this.render()
        else if (escape) this.updatePopover()
      },
      line: !!line,
      follow,
      known: entityId || follow ? text => div.contains(document.activeElement) ? written.has(text) : text === lastCommitted : null,
      written: () => !div.contains(document.activeElement) && readValue() === lastCommitted,
      rebase: () => {
        const source = follow ? follow.read(this.editor.result, follow.line) ?? lastCommitted
          : entityId ? this.labelTarget(entityId, null, !!line)?.current ?? lastCommitted : lastCommitted
        const stale = source !== lastCommitted
        owned = this.editor.code
        lastCommitted = source
        base = source
        this.overlayHeld = true
        if (liveState) {
          liveState.history = null
          if (!stale && !liveTimer && !this.composing) liveState.write()
        }
        this.resubmit(div, () => commit())
      },
    }
    div.addEventListener('input', () => this.resetSubmission(div))
    const undo = new LabelHistory(() => div)
    undo.attach(div)
    this.disposeOverlaySeal = sealLabel(div)
    div.addEventListener('keydown', (e) => {
      e.stopPropagation()
      if (isCompositionKey(e) || undo.key(e)) return
      navigateLabel(e, div)
      if (e.key === 'Enter') {
        e.preventDefault()
        commit(true)
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        const restore = base !== initialValue && intent(initialValue)
        this.overlayDraft?.cancel(true)
        if (restore) this.writes.causing(this, () => applyEdit(this.editor, restore))
      }
    })
    div.addEventListener('blur', event => {
      if (movingCaret) return
      if (this.leavesCanvas(event)) this.flushEdits('leave', !liveState)
      else if (this.submission?.input !== div) commit()
    })
  }

  private closeInlineEditor(refocus: boolean) {
    for (const { el, prevVisibility } of this.inlineHidden) el.style.visibility = prevVisibility
    this.inlineHidden = []
    if (this.inlineInput) {
      const input = this.inlineInput
      this.overlayHeld = false
      this.resetSubmission(input)
      this.heldCaret.hide()
      this.inlineInput = null
      this.overlayEntity = null
      this.positionOverlay = null
      this.revealOverlay = null
      this.commitOverlay = null
      this.overlayDraft = null
      this.liveLayoutSeq++
      this.cancelPreviews()
      input.remove()
      const live = this.overlayLive
      this.overlayLive = null
      this.disposeOverlaySeal?.()
      this.disposeOverlaySeal = null
      live?.stop()
      live?.history?.commit()
      if (this.overlayPreview || this.renderHeldByEdit) {
        this.overlayPreview = false
        this.renderHeldByEdit = false
        this.lastRenderedCode = ''
        if (!this.destroyed) this.scheduleRender()
      }
      this.refitClosedEdit()
      if (refocus) this.focusCanvas()
    }
  }

  // ----- keyboard -----

  private clearOutsideSelection() {
    const doc = this.container.ownerDocument
    if (doc.activeElement !== doc.body && !this.container.contains(doc.activeElement)) return
    const selection = doc.getSelection()
    if (!selection) return
    for (let i = selection.rangeCount - 1; i >= 0; i--) {
      const range = selection.getRangeAt(i)
      if (!this.container.contains(range.commonAncestorContainer)) selection.removeRange(range)
    }
  }

  private focusCanvas() {
    this.viewport.focus({ preventScroll: true })
    this.tabbedIn = false
    this.clearOutsideSelection()
  }

  private draftOwner() {
    return this.submission?.input.closest('[data-mw-entity]')?.getAttribute('data-mw-entity') ??
      this.overlayEntity ?? this.inPlaceSession?.entityId ?? ''
  }

  private externalLoss(ids: IdRemap = new Map(), edits: TextEdit[] = [], before = this.editor.code) {
    const session = this.inPlaceSession
    const input = session?.label ?? this.inlineInput
    const original = session?.originalText ?? this.overlayDraft?.original
    const visible = input && (this.overlayEntity?.startsWith('json:') || this.overlayEntity?.startsWith('railroad:')) ? literalLabelText(input) : input && labelText(input)
    if (!input || original === undefined || visible === original) return null
    const value = session ? readLabel(input, session.original, original, session.mode) : null
    if (session ? !input.contains(document.activeElement) && value === session.lastCommitted : this.overlayDraft?.written()) return null
    const entityId = session?.entityId ?? this.overlayEntity
    const next = entityId ? ids.get(entityId) : undefined
    if (next !== undefined && next !== entityId) {
      const current = next && this.labelTarget(next, null, false)?.current
      return value !== null && current === value ? null : original || 'the label'
    }
    const command = session
      ? value === null ? null : { op: session.operation(value) }
      : this.overlayDraft?.edit()
    const row = session ? session.row : this.overlayDraft?.follow
    if (row) {
      const line = this.followLine(row.line, edits, before)
      const typed = value ?? labelText(input)
      return line !== null && row.read(this.editor.result, line) === typed ? null : original || 'the label'
    }
    if (command && alreadyApplied(this.editor, command)) return null
    return original || 'the label'
  }

  private followLine(line: number, edits: TextEdit[], before: string) {
    if (!edits.length) return line
    if (applyEdits(before, edits).text !== this.editor.code) return null
    let start = 0
    for (let i = 0; i < line; i++) {
      start = before.indexOf('\n', start) + 1
      if (!start) return null
    }
    const newline = before.indexOf('\n', start)
    const end = newline < 0 ? before.length : newline
    if (edits.some(edit => edit.start < end && edit.end > end)) return null
    const after = edits.filter(edit => edit.start !== end || edit.end !== end)
    return this.editor.code.slice(0, mapOffset(end, after)).split('\n').length - 1
  }

  private refusedCaption() {
    if (!this.submission?.refused) return null
    return this.inPlaceSession?.originalText || this.overlayDraft?.original || 'the label'
  }

  private setActionStatus(message: string) {
    if (this.noticeTimer) {
      if (!message) return
      clearTimeout(this.noticeTimer)
      this.noticeTimer = null
    }
    this.actionStatus.textContent = message || (this.editingUnavailable && !this.readOnly ? EDITOR_UNAVAILABLE : '')
  }

  private announceQueuedDiscard(typed: string, reason = 'the diagram changed while it was waiting.') {
    this.writes.refused()
    this.announce(`Discarded "${typed}": ${reason}`)
  }

  private announceInterruption() {
    this.announce('The diagram changed. Try again.')
  }

  private announceDiscard(caption: string) {
    this.announce('Discarded the edit to ' + caption)
  }

  private announce(message: string) {
    this.setActionStatus(message)
    this.noticeTimer = setTimeout(() => {
      this.noticeTimer = null
      this.setActionStatus('')
    }, 4000)
  }

  private shouldFocusAfterDiscard() {
    return !this.pendingInput && this.container.contains(document.activeElement)
  }

  private discardDraft() {
    const caption = this.refusedCaption()
    if (!caption) return
    const session = this.inPlaceSession
    if (session) {
      const refocus = this.shouldFocusAfterDiscard()
      session.finish?.('revert')
      if (refocus) this.focusCanvas()
    } else this.overlayDraft?.cancel(false)
    this.announceDiscard(caption)
  }

  private resetSubmission(input: HTMLElement) {
    if (this.submission?.input !== input) return
    this.submission = null
    this.setActionStatus('')
  }

  private canClear(op: EditorOp) {
    if (op.type !== 'seq.setEventText') return OPTIONAL_LABELS.has(op.type)
    return this.editor.result.sequence?.events.find(event => event.entityId === op.eventId)?.kind === 'message'
  }

  private keepDraft(input: HTMLElement, reason = 'Cannot apply this edit safely. Correct the text or press Escape to cancel.') {
    this.writes.refused()
    this.submission = { input, refused: true }
    this.setActionStatus(reason)
    const focus = () => {
      input.focus({ preventScroll: true })
      const end = endPoint(input)
      placeSelection(input, { anchor: end, focus: end })
    }
    if (document.activeElement === this.viewport) focus()
    else if (document.activeElement === document.body || document.activeElement === input) {
      setTimeout(() => {
        if (!this.destroyed && this.submission?.input === input && this.submission.refused &&
          document.activeElement === document.body) focus()
      }, 0)
    }
  }

  private write(edit: CanvasEdit, name: string, options: WriteOptions = {}) {
    return this.writes.write(this, edit, name, options)
  }

  private dispatch(op: EditorOp, reason = 'apply this edit', applied?: (result: OpResult) => void, refused?: () => void) {
    const name = op.type === 'quadrant.addPoint' ? 'new point' : op.type === 'sankey.addFlow' ? 'new flow' : op.type === 'gitgraph.addCommit' ? 'new commit' : this.editor.selection.join(', ') || op.type
    return this.write({ op }, name, {
      applied,
      refused: () => {
        refused?.()
        this.explainRefusal(reason)
      },
    })
  }

  private explainRefusal(action: string) {
    this.writes.refused()
    this.setActionStatus(`Cannot ${action} safely. Edit the diagram source instead.`)
    this.updatePopover()
  }

  private canDelete(ids: readonly string[]) {
    if (this.editor.result.lineItems?.typeId === 'radar' && ids.some(id => {
      const item = this.editor.result.lineItems?.items.find(row => row.entityId === id)
      return !item || !isSingleRadarRow(item.text)
    })) return false
    if (ids.some(id => this.pickedElement(id)?.hasAttribute('data-mw-shared-name'))) return false
    if (ids.length !== 1) return this.editor.canDeleteEntities(ids)
    const { result } = this.editor
    const id = ids[0]
    if (this.deletionPreview?.result !== result || this.deletionPreview.id !== id) {
      this.deletionPreview = { result, id, allowed: this.editor.canDeleteEntities(ids) }
    }
    return this.deletionPreview.allowed
  }

  private radarDeleteMatchesDrawing(ids: readonly string[]) {
    const graph = this.editor.result.lineItems
    if (graph?.typeId !== 'radar') return true
    return ids.every(id => {
      const row = graph.items.find(item => item.entityId === id)
      const el = this.svg?.querySelector(`[data-mw-entity="${CSS.escape(id)}"][data-mw-radar-row]`)
      return !!row && el?.getAttribute('data-mw-radar-row') === row.text
    })
  }

  private readonly pendingDrawing = () => {
    if (this.destroyed || this.inlineInput || this.inPlaceSession || this.editor.code === this.lastRenderedCode) return null
    return this.renderTimer ? this.render() : this.rendering
  }

  private deselect() {
    this.editor.isolateListeners(() => this.editor.clearSelection('canvas'))
  }

  private clearSelection() {
    this.gesture(() => this.editor.isolateListeners(() => this.editor.clearSelection('canvas')), undefined, 'pick', { ids: [] })
  }

  private gesture(action: (selection: readonly string[]) => void, target?: AnchorPick,
    ...request: [kind?: 'action' | 'toolbar' | 'insertion' | 'camera' | 'history' | 'reopen'] | [kind: 'pick' | 'delete', fixed: PickedSelection]) {
    const [kind, fixed] = request
    const acts = kind === 'delete' || kind === 'toolbar' || kind === 'insertion' || (kind === 'action' && this.editor.result.typeInfo?.id === 'wardley')
    const contextual = target?.packet ? 'packet' : target?.radar ? 'radar' : undefined
    let contextItems = contextual && this.editor.result.lineItems?.typeId === contextual ? this.editor.result.lineItems.items.map(item => item.text) : undefined
    const contextIndex = contextItems ? this.editor.result.lineItems!.items.findIndex(item => item.entityId === target?.entityId) : -1
    let selection = this.editor.selection.filter(id => !acts || !this.guessedIds.has(id))
    let valid = !acts || ![...fixed?.ids ?? [], ...target ? [target.entityId, ...target.relatedId ? [target.relatedId] : []] : []].some(id => this.guessedIds.has(id))
    const radarDelete = kind === 'delete' && this.editor.result.lineItems?.typeId === 'radar' && fixed?.ids
      ? fixed.ids.map(id => this.editor.result.lineItems?.items.find(item => item.entityId === id)?.text) : undefined
    if (radarDelete && !this.radarDeleteMatchesDrawing(fixed!.ids!)) valid = false
    if (kind === 'pick' && fixed) this.writes.planPick(fixed)
    const offSelection = !fixed && this.editor.on('selectionChange', ({ entityIds, origin }) => {
      if (origin === 'canvas' || origin === 'history') selection = entityIds
    })
    const offChange = this.editor.on('change', ({ idRemap, sourceReplaced, origin, result }) => {
      if (sourceReplaced) valid = false
      if (radarDelete && fixed?.ids && fixed.ids.some((id, index) => {
        const next = idRemap.get(id)
        return !next || result.lineItems?.typeId !== 'radar' || result.lineItems.items.find(item => item.entityId === next)?.text !== radarDelete[index]
      })) valid = false
      if (!this.writes.causedBy(this) && kind === 'insertion' && ['architecture', 'block', 'c4', 'requirement'].includes(this.editor.result.typeInfo?.id ?? '')) valid = false
      if (contextItems !== undefined) {
        const next = contextual && result.lineItems?.typeId === contextual ? result.lineItems.items.map(item => item.text) : []
        if (JSON.stringify(next) !== JSON.stringify(contextItems)) {
          const prefix = (text: string) => (contextual === 'packet' ? /^([^:]+:\s*)"[^"\\]*"(\s*(?:%%.*)?)$/ : /^((?:axis|curve)\s+[\w-]+\s*\[)"[^"\\]*"(\][\s\S]*)$/).exec(text)?.slice(1).join('\0')
          const ownRename = this.writes.causedBy(this) && contextIndex >= 0 && next.length === contextItems.length &&
            contextItems.every((text, index) => index === contextIndex ? !!prefix(text) && prefix(text) === prefix(next[index]) : text === next[index])
          if (ownRename) contextItems = next
          else valid = false
        }
      }
      if (origin === 'external' && kind === 'toolbar' && target?.entityId.startsWith('subgraph:') && ['swimlane', 'agentflow'].includes(this.editor.result.typeInfo?.id ?? '')) valid = false
      const ids = acts ? this.certainIds : idRemap
      if (fixed?.ids) fixed.ids = remapSelection(fixed.ids, ids)
      else if (!fixed) selection = selection.flatMap(id => ids.get(id) ?? [])
      if (target) {
        const id = remapSelection([target.entityId], ids)?.[0]
        if (id) target.entityId = id
        else valid = false
        if (target.relatedId) {
          const related = remapSelection([target.relatedId], ids)?.[0]
          if (related) target.relatedId = related
          else valid = false
        }
      }
    })
    return this.writes.gesture(this.pendingDrawing, current => {
      offChange()
      if (offSelection) offSelection()
      if (kind === 'pick' && fixed) {
        this.writes.finishPick(fixed)
        if (this.pendingPick === target) this.pendingPick = null
      }
      if (!current || this.destroyed) { if (contextual) this.writes.refused(); return }
      if (kind === 'pick' && target?.sankeyName) {
        const picked = this.svg?.querySelectorAll(`[data-mw-entity="${CSS.escape(target.entityId)}"]`)[target.index]
        if (picked?.getAttribute('data-mw-sankey-name') !== target.sankeyName) valid = false
      }
      if (kind === 'camera') return action(selection)
      if ((this.inlineInput || this.inPlaceSession) && kind !== 'reopen') { if (contextual) this.writes.refused(); return }
      if (!valid || fixed?.ids === null) {
        if (kind === 'history') return
        if (kind === 'pick') {
          if (this.resultSeen.typeInfo?.id === 'sankey') this.announceInterruption()
          return this.editor.isolateListeners(() => this.editor.clearSelection('canvas'))
        }
        if (kind === 'delete') return this.explainRefusal('delete this selection')
        if (target && (!contextual || this.editor.selection.includes(target.entityId))) this.editor.isolateListeners(() => this.editor.clearSelection('canvas'))
        return this.explainRefusal('use a replaced selection')
      }
      action(fixed ? fixed.ids : selection)
    }, (!!target && !contextual) || kind === 'history')
  }

  private chooseAction(entityId: string, title: string, panel: string | null, targetId?: string, guard?: string, insertion?: boolean) {
    if (guard !== undefined) {
      const actions = this.actionsFor(entityId)
      const group = panel ? actions.find(action => action.title === panel)?.panel : null
      const items = panel ? group?.sections?.flatMap(section => section.items) ?? group?.items : actions
      if (items?.find(action => action.title === title)?.guard !== guard) return this.explainRefusal('use a replaced selection')
    }
    const pick: AnchorPick = { entityId, index: 0, relatedId: targetId, packet: guard !== undefined && this.editor.result.lineItems?.typeId === 'packet', radar: guard !== undefined && this.editor.result.lineItems?.typeId === 'radar' }
    this.gesture(() => {
      if (this.readOnly || this.editor.selection.length !== 1 || this.editor.selection[0] !== pick.entityId) { if (pick.packet || pick.radar) this.writes.refused(); return }
      const actions = this.actionsFor(pick.entityId)
      const group = panel ? actions.find(action => action.title === panel)?.panel : null
      const items = panel ? group?.sections?.flatMap(section => section.items) ?? group?.items : actions
      const item = items?.find(action => action.title === title)
      if (guard !== undefined && !pick.packet && !pick.radar && item?.guard !== guard) return this.explainRefusal('use a replaced selection')
      if (targetId && item?.targetId !== pick.relatedId) return this.explainRefusal('connect to a replaced item')
      if (item && 'disabledReason' in item && item.disabledReason) return this.announce(item.disabledReason)
      if (!item?.onClick) return this.explainRefusal('apply this action')
      item.onClick()
      this.updatePopover()
    }, pick, insertion ? 'insertion' : 'toolbar')
  }

  private deleteEntities(ids: readonly string[]) {
    if (!ids.length || !this.canDelete(ids)) return this.explainRefusal('delete this selection')
    this.write({ ids }, ids.join(', '), {
      current: () => !this.inlineInput && !this.inPlaceSession,
      refused: () => this.explainRefusal('delete this selection'),
    })
  }

  private sourceLabel(id: string | null) {
    const { flowchart, gantt, lineItems } = this.editor.result
    return flowchart?.nodes.find(node => node.entityId === id)?.label ?? gantt?.tasks.find(task => task.entityId === id)?.name ??
      lineItems?.items.find(item => item.entityId === id)?.label ?? ''
  }

  private followQueuedEdits(ids: IdRemap, replaced: boolean, external: boolean, foreign: boolean, previousType?: string, labelIds: IdRemap = this.certainIds) {
    for (const edit of this.queuedEdits) {
      const precise = ['zenuml', 'eventmodeling', 'quadrant', 'sankey', 'gitgraph'].includes(previousType ?? '') || ['zenuml', 'eventmodeling', 'quadrant', 'sankey', 'gitgraph'].includes(this.resultSeen.lineItems?.typeId ?? '')
      const outside = edit.added || precise ? foreign : external
      const mapping = edit.added || (outside && precise) ? labelIds : ids
      edit.id = replaced || !edit.id ? null : mapping.get(edit.id) ?? null
      const caption = edit.added || precise ? this.sourceLabel(edit.id) : this.queuedCaption(edit.id, edit.line)
      const { typed } = edit.input
      if (outside && (typed || precise) && (!edit.id || caption !== edit.caption)) {
        edit.input.discard()
        this.queuedEdits.delete(edit)
        this.deselect()
        if (typed) this.announceQueuedDiscard(typed)
      }
      edit.caption = caption
    }
  }

  private queuedCaption(id: string | null, line: boolean) {
    if (!id) return ''
    if (this.submission && id === (this.inPlaceSession?.entityId ?? this.overlayEntity)) return id.startsWith('json:') || id.startsWith('railroad:') ? literalLabelText(this.submission.input) : labelText(this.submission.input)
    const target = this.labelTarget(id, null, line)
    if (!target) return ''
    if (id.startsWith('json:') || id.startsWith('railroad:')) return target.current
    const label = document.createElement('div')
    populateLabel(label, target.current, target.mode ?? labelMode(id))
    return labelText(label)
  }

  private startEdit(open: (id: string) => void, target?: AnchorPick, line = false, adding?: Adding) {
    const submitted = !target && !adding && !this.pendingPick ? this.submission?.input : null
    let queued: QueuedLabel | undefined
    let queuedEdit: QueuedEdit | undefined
    let ran = false
    const run = (selection: readonly string[]) => {
      ran = true
      const retained = submitted && this.submission?.input === submitted && this.submission.refused
      if (retained && queued?.cancelled) {
        this.inPlaceSession?.finish?.('revert')
        this.overlayDraft?.cancel(true)
        return
      }
      if (!retained && (this.inlineInput || this.inPlaceSession)) {
        const typed = adding && queued?.typed
        queued?.release()
        if (this.submission?.refused && document.activeElement === this.viewport) this.submission.input.focus({ preventScroll: true })
        this.updatePopover()
        if (typed) this.announceQueuedDiscard(typed, 'another label is still open.')
        return
      }
      const preciseQueued = queuedEdit && ['cynefin', 'wardley'].includes(this.editor.result.typeInfo?.id ?? '')
      const id = adding || preciseQueued ? queuedEdit?.id : target?.entityId ?? selection[0]
      if (adding && !id) {
        const typed = queued?.typed
        queued?.release()
        this.updatePopover()
        if (typed) this.announceQueuedDiscard(typed, adding.reason)
        return
      }
      if (this.readOnly || !id || (!target && !adding && selection.length !== 1)) {
        const typed = queued?.typed
        if (typed) this.announceQueuedDiscard(typed)
        return
      }
      const focused = document.activeElement
      queued?.release()
      if (retained && document.activeElement === this.viewport) submitted.focus({ preventScroll: true })
      if (queued?.dismissed) return
      if (!retained) open(id)
      if (!queued || !queuedEdit) return
      this.queuedEdits.delete(queuedEdit)
      const label = this.inlineInput ?? this.inPlaceSession?.label
      if (!label) return adding && queued.typed ? this.announceQueuedDiscard(queued.typed, 'this item cannot be drawn. Edit the diagram source instead.') : this.explainRefusal('edit this selection')
      const edit = queued.resolve(id.startsWith('json:') || id.startsWith('railroad:') ? literalLabelText(label) : labelText(label))
      if (!edit) return
      if (edit.changed) {
        label.dispatchEvent(new InputEvent('beforeinput'))
        label.textContent = edit.value
      }
      placeCaretAt(label, edit.start)
      if (edit.start !== edit.end) placeCaretAt(label, edit.end, true)
      if (edit.conflict) return this.keepDraft(label)
      if (edit.changed) {
        label.dispatchEvent(new InputEvent('input'))
        if (adding && this.editor.result.typeInfo?.id === 'packet') this.overlayLive?.write()
      }
      if (edit.submitted) {
        if (focused instanceof HTMLElement && focused.isConnected) focused.focus({ preventScroll: true })
        this.commitEdit()
      }
    }
    const pending = this.gesture(selection => {
      const next = this.pendingInput
      if (next && next !== queued) next.keepWhile(() => run(selection))
      else run(selection)
    }, target, submitted || adding ? 'reopen' : 'action')
    if (!pending) return
    const id = this.pendingPick?.entityId ?? this.editor.selection[0] ?? null
    const caption = this.queuedCaption(id, line)
    queued = new QueuedLabel(this.overlayHost, caption, focused => {
      if (this.pendingInput === queued) this.pendingInput = null
      if (focused && !this.destroyed) this.focusCanvas()
    })
    this.pendingInput = queued
    const edit: QueuedEdit = queuedEdit = { input: queued, id: adding ? null : id, line, caption }
    if (adding) adding.follow = created => {
      Object.assign(edit, { id: created, added: true, caption: this.sourceLabel(created) })
      this.queuedEdits.add(edit)
    }
    else this.queuedEdits.add(edit)
    this.popover.hide()
    const release = () => {
      this.queuedEdits.delete(edit)
      if (adding && !ran && !this.destroyed && edit.input.typed) this.announceQueuedDiscard(edit.input.typed)
      queued?.release()
    }
    void pending.then(release, release)
  }

  private onKeyDown(e: KeyboardEvent) {
    if (isCompositionKey(e)) return
    this.setActionStatus('')
    if (this.inlineInput && !this.submission) return
    if (e.key === 'Enter' && e.target instanceof HTMLButtonElement) return
    const mod = e.metaKey || e.ctrlKey
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      this.gesture(() => {
        this.writes.causing(this, () => this.editor.isolateListeners(() => e.shiftKey ? this.editor.redo() : this.editor.undo()))
      }, undefined, 'history')
      return
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (this.resultSeen.typeInfo?.id === 'sankey' && this.pendingPick) {
        e.preventDefault()
        return this.explainRefusal('delete a pending selection')
      }
      if (this.readOnly || (!this.editor.selection.length && !this.writes.pending)) {
        if (e.target === this.viewport) e.preventDefault()
        return
      }
      e.preventDefault()
      if (this.drawingReplaced) return this.explainRefusal('delete a replaced selection')
      const ids = this.writes.selected
      if (!ids || ids.length) {
        this.gesture(selection => this.deleteEntities(selection), undefined, 'delete', { ids: ids && [...ids] })
      }
      return
    }
    if (this.readOnly) return
    if ((e.key === ' ' || e.key === 'Enter') && e.target instanceof Element && e.target.matches('g.wardley-node[data-mw-entity]')) {
      const id = e.target.getAttribute('data-mw-entity')
      if (!id || this.guessedIds.has(id) || !this.drawsSource()) {
        e.preventDefault()
        return this.explainRefusal('edit a replaced selection')
      }
      e.preventDefault()
      this.editor.isolateListeners(() => this.editor.setSelection([id], 'canvas'))
      return this.startEdit(target => this.editEntityLabel(target), { entityId: id, index: 0 })
    }
    if (e.key === 'Escape') {
      if (this.press) this.cancelPress()
      this.plusDragCleanup?.()
      if (this.plusMenu || this.popover.closePanel()) {
        e.preventDefault()
        e.stopPropagation()
        this.clearLifelineUi()
        this.focusCanvas()
        this.updatePopover()
        return
      }
      this.cancelConnect()
      if (e.target instanceof Element && e.target.closest('.mw-popover')) {
        e.preventDefault()
        e.stopPropagation()
        return this.focusCanvas()
      }
      this.popover.hide()
      this.clearSelection()
      return
    }
    const grows = e.key === 'Tab' && !e.shiftKey ? 'childOf' : e.key === 'Enter' && e.shiftKey ? 'after' : null
    if (grows && !mod && !e.altKey && e.target === this.viewport && ['mindmap', 'treeview', 'ishikawa'].includes(this.editor.result.typeInfo?.id ?? '') &&
      this.writes.selected?.length === 1 && !(e.key === 'Tab' && this.tabbedIn)) {
      if (['treeview', 'ishikawa'].includes(this.editor.result.typeInfo?.id ?? '')) {
        const id = this.writes.selected[0]
        if (!this.editor.preview(grows === 'childOf' ? { type: 'li.addItem', childOf: id } : { type: 'li.addItem', after: id })) return
      }
      e.preventDefault()
      return e.repeat ? undefined : this.addItem(grows)
    }
    if (e.key === 'F10' && e.altKey) {
      const button = this.overlayHost.querySelector<HTMLElement>('.mw-popover button')
      if (!button) return
      e.preventDefault()
      return button.focus({ preventScroll: true })
    }
    if (e.key === 'Enter' && (this.editor.selection.length === 1 || this.writes.pending)) {
      e.preventDefault()
      if (this.drawingReplaced) return this.explainRefusal('edit a replaced selection')
      this.startEdit(id => this.editEntityLabel(id))
    }
  }

  // ----- selection visuals -----

  private applySelectionStyles() {
    if (!this.svg) return
    this.svg.querySelectorAll('.mw-selected').forEach((el) => el.classList.remove('mw-selected'))
    for (const id of this.editor.selection) {
      if (this.changingIds.has(id)) continue
      const restoredRows = this.restoreRadarReturn && this.radarReturn && this.editor.result.lineItems?.typeId === 'radar'
        ? this.editor.result.lineItems.items.filter(item => item.text === this.radarReturn?.row) : []
      if (this.radarReturn && restoredRows.length === 1 && restoredRows[0].entityId === id) {
        const candidates = [...this.svg.querySelectorAll(`[data-mw-entity="${CSS.escape(id)}"]`)]
        const index = candidates.findIndex(el => el.hasAttribute('data-mw-value') && (el.textContent ?? '').replace(/\s+/g, ' ').trim() === this.radarReturn?.caption)
        if (index >= 0) { this.popoverAnchorPick = { entityId: id, index }; this.radarReturn.id = id; this.restoreRadarReturn = false }
      }
      const radarPick = this.editor.result.lineItems?.typeId === 'radar' ? this.pickedElement(id) : null
      const sankeyName = this.editor.result.lineItems?.typeId === 'sankey' ? this.pickedElement(id)?.getAttribute('data-mw-sankey-name') : null
      this.svg.querySelectorAll(`[data-mw-entity="${CSS.escape(id)}"]`).forEach((el) => {
        if (radarPick && el !== radarPick && !el.contains(radarPick) && !radarPick.contains(el)) return
        if (sankeyName && el.getAttribute('data-mw-sankey-name') !== sankeyName) return
        el.classList.add('mw-selected')
      })
    }
    this.updatePopover()
  }

  // ----- entity popover -----

  /**
   * Overlay anchor for an edge-shaped entity (flowchart edge, state
   * transition, class/ER relation). A labeled edge prefers its rendered
   * `.edgeLabel` group so the overlay lands on the actual glyphs; an
   * unlabeled edge has an EMPTY `<g class="edgeLabel">` and its parent
   * (`.edgeLabels`) holds the neighboring edges' labels — `findTextTarget`
   * would widen to those siblings and park the overlay over an unrelated
   * label. Preferring the edge path here lets `openOverlayEditor`'s
   * empty-path branch anchor at the arrow's midpoint instead.
   */
  private edgeAnchor(entityId: string, hasLabel: boolean): Element | null {
    const labels = this.correlation?.edgeLabels
    const paths = this.correlation?.edges
    return hasLabel
      ? labels?.get(entityId) ?? paths?.get(entityId) ?? null
      : paths?.get(entityId) ?? labels?.get(entityId) ?? null
  }

  private geometryRect(el: SVGGraphicsElement) {
    const screen = screenMatrix(el)
    if (!screen) return this.hostRect(el)
    const hostZoom = hostScale(this.viewport)
    const matrix = hostZoom === 1 ? screen : new DOMMatrix().scale(1 / hostZoom).multiply(screen)
    const host = this.viewport.getBoundingClientRect()
    const x = host.left / hostZoom + this.viewport.clientLeft - this.viewport.scrollLeft
    const y = host.top / hostZoom + this.viewport.clientTop - this.viewport.scrollTop
    const { x: left, y: top, width, height } = el.getBBox()
    const corners = [[left, top], [left + width, top], [left, top + height], [left + width, top + height]]
      .map(([cx, cy]) => new DOMPoint(cx, cy).matrixTransform(matrix))
    const xs = corners.map(corner => corner.x)
    const ys = corners.map(corner => corner.y)
    return { left: Math.min(...xs) - x, top: Math.min(...ys) - y, width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }
  }

  private hostRect(el: Element): { left: number; top: number; width: number; height: number } {
    const rect = el.getBoundingClientRect()
    const host = this.viewport.getBoundingClientRect()
    const scale = hostScale(this.viewport)
    return {
      left: (rect.left - host.left) / scale - this.viewport.clientLeft + this.viewport.scrollLeft,
      top: (rect.top - host.top) / scale - this.viewport.clientTop + this.viewport.scrollTop,
      width: rect.width / scale,
      height: rect.height / scale,
    }
  }

  /**
   * Container-local rect anchored at the midpoint of an SVG path — the
   * geometric center of an edge. Used for the fresh-edge-label overlay case
   * where the edge has no rendered label element yet, so there's no
   * `.edgeLabel` bbox to reuse and `getBoundingClientRect()` on the path
   * itself returns the entire bounding box of the arrow (typically several
   * hundred pixels wide), which would park the overlay somewhere unrelated
   * to where Mermaid will place the committed label. `getPointAtLength`
   * gives an on-path coordinate.
   *
   * `left` returned here IS the midpoint x (consumed as
   * `left + width / 2 === left` with `translateX(-50%)` in the caller);
   * `top` is shifted UP by half the returned height so the overlay's
   * TOP edge is above the arrow and the caret sits ON it — consumer applies
   * `top` directly without a vertical transform. Height scales with the
   * live zoom so the box's `lineHeight` and its `fontSize` (also
   * zoom-scaled by the consumer) stay in the same units.
   */
  private pathMidpointRect(path: SVGPathElement): {
    left: number
    top: number
    width: number
    height: number
  } {
    const host = this.viewport.getBoundingClientRect()
    // Probe both DOM methods before calling either — jsdom sets neither on
    // `SVGPathElement.prototype`, and calling an undefined method throws a
    // TypeError that the null-check below would never see.
    const hasGeometry =
      typeof path.getScreenCTM === 'function' && typeof path.getTotalLength === 'function'
    const ctm = hasGeometry ? screenMatrix(path) : null
    if (!ctm) {
      // jsdom / non-conforming SVG shim — fall back to the path's own rect
      // (still better than widening to the parent group's leaves).
      return this.hostRect(path)
    }
    const len = path.getTotalLength()
    const local = path.getPointAtLength(len / 2)
    const screen = new DOMPoint(local.x, local.y).matrixTransform(ctm)
    const scale = hostScale(this.viewport)
    const zoom = this.panZoomEnabled ? this.zoomScale : 1
    const height = 20 * zoom
    return {
      left: (screen.x - host.left) / scale - this.viewport.clientLeft + this.viewport.scrollLeft,
      top: (screen.y - host.top) / scale - this.viewport.clientTop + this.viewport.scrollTop - height / 2,
      width: 0,
      height,
    }
  }

  private containerObstacles(group: Element) {
    const shapes = [...group.querySelectorAll(':scope > rect, :scope > path')]
    const interiors = (shapes.length ? shapes : [group]).map(el => ({ ...this.hostRect(el), interior: true }))
    const labels = [...group.querySelectorAll('text, foreignObject')]
      .filter(el => el.closest('[data-mw-entity]') === group)
      .map(el => this.hostRect(el))
      .filter(rect => rect.width && rect.height)
      .map(rect => ({ left: rect.left - 12, top: rect.top - 12, width: rect.width + 24, height: rect.height + 24 }))
    return [...interiors, ...labels]
  }

  private strokeOverhang(el: Element) {
    const shape = el.matches('rect, polygon, circle, ellipse, path') ? el : el.querySelector('rect, polygon, circle, ellipse, path')
    if (!(shape instanceof SVGGraphicsElement)) return 0
    const style = getComputedStyle(shape)
    const width = style.stroke === 'none' ? 0 : parseFloat(style.strokeWidth)
    const matrix = width ? screenMatrix(shape) : null
    return matrix ? width * Math.hypot(matrix.a, matrix.b) / hostScale(this.viewport) / 2 : 0
  }

  private strokeObstacles(path: SVGGeometryElement, strokeWidth: number) {
    const screen = screenMatrix(path)
    if (!screen) return []
    const hostZoom = hostScale(this.viewport)
    const matrix = hostZoom === 1 ? screen : new DOMMatrix().scale(1 / hostZoom).multiply(screen)
    const scale = Math.hypot(matrix.a, matrix.b)
    const pad = Math.max(1, strokeWidth * scale / 2) + 1
    const box = this.hostRect(path)
    if (box.width < 8 || box.height < 8) {
      return [{ left: box.left - pad, top: box.top - pad, width: box.width + pad * 2, height: box.height + pad * 2 }]
    }
    const length = path.getTotalLength()
    const count = Math.min(256, Math.ceil(length * scale / 12))
    const host = this.viewport.getBoundingClientRect()
    const x = host.left / hostZoom + this.viewport.clientLeft - this.viewport.scrollLeft
    const y = host.top / hostZoom + this.viewport.clientTop - this.viewport.scrollTop
    const segments = []
    const pointAt = (distance: number) => {
      const point = path.getPointAtLength(distance)
      return new DOMPoint(point.x, point.y).matrixTransform(matrix)
    }
    let prev = pointAt(0)
    for (let i = 1; i <= count; i++) {
      const next = pointAt(length * i / count)
      segments.push({
        left: Math.min(prev.x, next.x) - pad - x, top: Math.min(prev.y, next.y) - pad - y,
        width: Math.abs(next.x - prev.x) + pad * 2, height: Math.abs(next.y - prev.y) + pad * 2,
      })
      prev = next
    }
    return segments
  }

  private toolbarFocus: string | null = null

  private updatePopover() {
    const focused = this.overlayHost.querySelector('.mw-popover:focus-within') ? document.activeElement : null
    if (focused instanceof HTMLElement) this.toolbarFocus = focused.title
    else if (document.activeElement !== this.viewport) this.toolbarFocus = null
    this.refreshPopover()
    const kept = this.popover.isOpen && this.toolbarFocus !== null
      ? [...this.overlayHost.querySelectorAll<HTMLElement>('.mw-popover button')].find(el => el.title === this.toolbarFocus && !el.closest('[inert]'))
      : null
    if (kept) {
      if (document.activeElement !== kept) kept.focus({ preventScroll: true })
      this.toolbarFocus = null
    } else if (focused) this.focusCanvas()
  }

  private refreshPopover() {
    const sel = this.editor.selection
    if (this.readOnly || this.pendingPick || this.pendingInput || this.inlineInput || this.inPlaceSession || sel.length !== 1 || !this.svg) return this.popover.hide()
    if (this.drawingReplaced || this.changingIds.has(sel[0])) return this.popover.hide(true)
    try {
      this.positionPopover(sel[0], this.svg)
    } catch (error) {
      this.popover.hide()
      this.announce('Cannot position the selection toolbar: ' + (error instanceof Error ? error.message : String(error)))
    }
  }

  private positionPopover(id: string, svg: SVGSVGElement) {
    // several elements can belong to one entity (e.g. participant top+bottom
    // boxes) — anchor at the element the user actually clicked when we know
    // it, falling back to the topmost twin (code-pane selection sync, resumes
    // after re-renders that changed the element count); swimlanes prefer their heading.
    const label = this.correlation?.edgeLabels.get(id)
    const band = svg.querySelector<SVGPathElement>(`path[data-mw-hit-overlay="${CSS.escape(id)}"]`)
    const selected = this.selectionAnchor(id) ?? (label?.textContent?.trim() ? label : band ?? this.topmostEntityElement(id))
    const heading = this.editor.result.typeInfo?.id === 'swimlane' && id.startsWith('subgraph:')
      ? selected?.querySelector(':scope > .cluster-label') : null
    const headingBox = heading?.getBoundingClientRect()
    const anchor = headingBox?.width && headingBox.height ? heading : selected
    if (!anchor) return this.popover.hide()
    const actions = this.actionsFor(id)
    if (!actions.length) return this.popover.hide()
    const pick = this.popoverAnchorPick
    const point = pick?.entityId === id && anchor.matches('path, line') ? pick.point : null
    const line = anchor.matches('path, line') ? anchor : anchor.matches('g.link') ? anchor.querySelector(':scope > path:not([data-mw-hit-overlay])') : null
    const box = !point && line instanceof SVGGraphicsElement && getComputedStyle(line).fill === 'none'
      ? this.geometryRect(line) : this.hostRect(anchor)
    const target = point ? { left: box.left + point.x * box.width, top: box.top + point.y * box.height, width: 0, height: 0 } : box
    if (!point && anchor === band) {
      const matrix = screenMatrix(band)
      if (matrix) {
        const radius = parseFloat(getComputedStyle(band).strokeWidth) * Math.hypot(matrix.a, matrix.b) / 2 / hostScale(this.viewport)
        target.left -= radius
        target.top -= radius
        target.width += radius * 2
        target.height += radius * 2
      }
    }
    const overlays = new Set([...svg.querySelectorAll('[data-mw-hit-overlay]')].map(el => el.getAttribute('data-mw-entity')))
    const areas = (el: Element) => {
      const other = el.getAttribute('data-mw-entity')
      if (el.matches('g.cluster, g.pele-cluster, g.statediagram-cluster, g.pele-state-composite, g.treemapSection, g.pele-section')) {
        return this.containerObstacles(el)
      }
      const path = el.matches('g.link') ? el.querySelector(':scope > path:not([data-mw-hit-overlay])') : el
      if (typeof SVGGeometryElement !== 'undefined' && path instanceof SVGGeometryElement && path.matches('path, line')) {
        const style = getComputedStyle(path)
        if (path.matches('line') || style.fill === 'none') {
          const strokeWidth = parseFloat(style.strokeWidth)
          if (overlays.has(other) && !path.hasAttribute('data-mw-hit-overlay') && strokeWidth <= 14) return []
          return this.strokeObstacles(path, strokeWidth)
        }
      }
      const rect = this.hostRect(el)
      if (!rect.width || !rect.height) return []
      const pad = this.strokeOverhang(el)
      return [{ left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }]
    }
    const obstacles = [...svg.querySelectorAll('[data-mw-entity]')].flatMap(el =>
      areas(el).map(area => ({ ...area, selected: el.getAttribute('data-mw-entity') === id })))
    if (this.editor.result.typeInfo?.id === 'eventmodeling') {
      for (const edge of svg.querySelectorAll('path.em-relation')) obstacles.push(...areas(edge).map(area => ({ ...area, selected: false })))
    }
    if (this.editor.result.lineItems?.typeId === 'zenuml') {
      const selected = anchor.closest('g.zenuml-message, g.message')
      for (const part of svg.querySelectorAll('.zenuml-seq-num, .seq-number, .zenuml-message-line, .message-line, .zenuml-arrowhead, .arrow-head')) {
        obstacles.push(...areas(part).map(area => ({ ...area, selected: !!selected?.contains(part) })))
      }
    }
    if (this.editor.result.lineItems?.typeId === 'venn') {
      for (const title of svg.querySelectorAll('.venn-title')) {
        obstacles.push(...areas(title).map(area => ({ ...area, selected: false })))
      }
    }
    if (this.plusMenu) this.clearLifelineUi()
    this.popover.show(target, actions, id, obstacles)
  }

  private actionsFor(id: string): PopoverAction[] {
    const del: PopoverAction = {
      icon: ICONS.trash,
      title: 'Delete',
      danger: true,
      disabledReason: this.canDelete([id]) ? undefined : 'Cannot delete this selection safely. Edit the diagram source instead.',
      onClick: () => this.deleteEntities([id]),
    }
    const rename: PopoverAction = { icon: ICONS.pencil, title: 'Edit text', onClick: () => this.editEntityLabel(id) }

    return this.activeDiagram?.actions({
      editor: this.editor,
      defaultEdge: this.defaultEdge,
      svg: this.svg,
      renderer: this.renderer,
      mermaidConfig: this.mermaidConfig,
      selectedElement: id => this.pickedElement(id),
      dispatch: (op, reason, applied) => this.dispatch(op, reason, applied),
      addAndEdit: op => this.addAndEdit(op),
      isReadOnly: () => this.readOnly,
      isChanging: entityId => this.changingIds.has(entityId) || this.guessedIds.has(entityId),
      isSecondary: entityId => !!this.pickedElement(entityId)?.closest('[data-mw-value]'),
      openPrompt: open => {
        this.closeJsonPrompt?.()
        this.popover.hide()
        this.closeJsonPrompt = open(this.container, () => { this.closeJsonPrompt = undefined })
      },
      discardPrompt: name => this.announce(`Discarded ${name}: the diagram changed.`),
      addAndType: make => this.addAndType(make),
      addPacketField: (id, width) => this.addPacketField(id, width),
      addRadarSeries: id => this.addRadarSeries(id),
      addItem: place => this.addItem(place),
      canRename: () => !!this.labelTarget(id),
      editLabel: () => this.editEntityLabel(id),
      editLine: () => this.editEntity(id, null, true),
      editValue: (current, edit, accessibleName) => {
        const anchor = (id.startsWith('slice:') ? this.pieLabel(id) : null) ?? this.entityElement(id)
        if (!anchor) return
        this.popover.hide()
        this.openOverlayEditor(anchor, current, edit, accessibleName)
      },
    }, id, rename, del) ?? []
  }

  // ----- sequence message drag-reorder -----

  private computeDropSlots() {
    const graph = this.editor.result.sequence
    if (!this.svg) return
    const slots: DropSlot[] = []
    this.dropSlots.set(this.svg, slots)
    if (!graph || !this.seqCorrelation) return
    if (this.renderer.id === 'pele' && this.seqCorrelation.events.size !== graph.events.length) return
    const boxes = graph.events
      .map((ev) => {
        const el = this.seqCorrelation!.events.get(ev.entityId)
        if (!el) return null
        const b = this.hostRect(el)
        return { ev, y: b.top + b.height / 2 }
      })
      .filter((v): v is { ev: (typeof graph.events)[number]; y: number } => v !== null)
    if (!boxes.length) return
    slots.push({ y: boxes[0].y - 24, afterEvent: null })
    for (let i = 1; i < boxes.length; i++) {
      slots.push({ y: (boxes[i - 1].y + boxes[i].y) / 2, afterEvent: boxes[i - 1].ev.entityId })
    }
    slots.push({ y: boxes[boxes.length - 1].y + 24, afterEvent: boxes[boxes.length - 1].ev.entityId })
  }

  private nearestSlot(y: number, slots = this.svg && this.dropSlots.get(this.svg)): DropSlot | null {
    let best: DropSlot | null = null
    let bestDist = Infinity
    for (const slot of slots ?? []) {
      const d = Math.abs(slot.y - y)
      if (d < bestDist) {
        bestDist = d
        best = slot
      }
    }
    return best
  }

  private showDropIndicator(y: number) {
    if (!this.dropIndicator) {
      this.dropIndicator = document.createElement('div')
      this.dropIndicator.className = 'mw-drop-indicator'
      this.overlayHost.appendChild(this.dropIndicator)
    }
    this.dropIndicator.style.top = `${y}px`
  }

  // ----- sequence lifeline insertion (+ buttons) -----

  private plusHovered = false
  private lifelineClearTimer: ReturnType<typeof setTimeout> | null = null

  private onLifelineHover(e: PointerEvent) {
    if (this.readOnly || !this.seqCorrelation || this.connectSource || this.stalePeleDiagram) return
    const graph = this.editor.result.sequence
    if (!graph) return
    let found: string | null = null
    for (const [entityId, line] of this.seqCorrelation.lifelines) {
      const r = line.getBoundingClientRect()
      const cx = r.left + r.width / 2
      if (Math.abs(e.clientX - cx) <= 16 && e.clientY >= r.top - 8 && e.clientY <= r.bottom + 8) {
        found = entityId
        break
      }
    }
    if (found === this.hoveredLifeline) return
    if (found) this.showLifelinePlus(found)
    else this.scheduleLifelineClear()
  }

  private showLifelinePlus(participantEntity: string) {
    this.clearLifelineUi()
    const graph = this.editor.result.sequence
    const line = this.seqCorrelation?.lifelines.get(participantEntity)
    if (!graph || !line) return
    if (this.renderer.id === 'pele' && this.seqCorrelation?.events.size !== graph.events.length) return
    this.hoveredLifeline = participantEntity
    const participantId = participantEntity.slice(12)
    const lineBox = this.hostRect(line)
    const x = lineBox.left + lineBox.width / 2
    const boxes = (this.seqCorrelation?.participants.get(participantEntity) ?? []).map(el => [el, this.hostRect(el)] as const)
    const start = Math.max(lineBox.top, ...boxes.filter(([el]) => el.matches('.actor-top')).map(([, box]) => box.top + box.height))
    const end = Math.min(lineBox.top + lineBox.height, ...boxes.filter(([el]) => el.matches('.actor-bottom')).map(([, box]) => box.top))

    const eventBoxes = graph.events
      .map((ev) => {
        const el = this.seqCorrelation?.events.get(ev.entityId)
        if (!el) return null
        const b = this.hostRect(el)
        const text = this.seqCorrelation?.eventTexts.get(ev.entityId)
        const label = text ? this.hostRect(text) : b
        return { ev, top: Math.min(b.top, label.top), bottom: Math.max(b.top + b.height, label.top + label.height) }
      })
      .filter(v => v !== null)

    for (let i = 0; i <= eventBoxes.length; i++) {
      const previous = eventBoxes[i - 1]
      const top = previous?.bottom ?? start
      const bottom = eventBoxes[i]?.top ?? end
      const afterEvent = previous?.ev.entityId ?? null
      if (bottom <= top) continue
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'mw-lifeline-plus'
      btn.textContent = '+'
      btn.title = 'Click to insert here · drag to another participant to connect'
      btn.style.left = `${x}px`
      btn.style.top = `${(top + bottom) / 2}px`
      btn.style.setProperty('--mw-gap', `${(bottom - top) / 1.15}px`)
      btn.addEventListener('pointerenter', () => {
        this.plusHovered = true
      })
      btn.addEventListener('pointerleave', () => {
        this.plusHovered = false
        this.scheduleLifelineClear()
      })
      btn.addEventListener('pointerdown', (e) => {
        // the drag starts here, not on the participant box: the plus carries
        // the insertion position, so the new message lands exactly in this gap
        e.stopPropagation()
        this.beginPlusDrag(e, participantId, afterEvent)
      })
      btn.addEventListener('click', (e) => {
        if (handledClicks.has(e)) return
        e.stopPropagation()
        // a drag that connected (or aborted) must not also pop the menu
        if (this.plusDragConsumedClick) {
          this.plusDragConsumedClick = false
          return
        }
        this.openPlusMenu(btn, participantId, afterEvent)
      })
      this.overlayHost.appendChild(btn)
      this.plusButtons.push(btn)
    }
  }

  private plusDragConsumedClick = false
  /** tears down an in-progress plus drag's document listeners (see destroy) */
  private plusDragCleanup: (() => void) | null = null
  private followPlusDrag: (() => void) | null = null

  /**
   * Drag from a lifeline plus button to another participant to insert a
   * message AT that gap (the plus's `afterEvent` anchor). Replaces the old
   * participant alt-drag, which could only append at the end of the diagram.
   * Below the movement threshold the gesture stays a click (menu opens).
   */
  private beginPlusDrag(down: PointerEvent, sourceParticipant: string, afterEvent: string | null) {
    if (this.readOnly || !down.isPrimary || down.button !== 0) return
    this.plusDragCleanup?.()
    const startX = down.clientX
    const startY = down.clientY
    const drawing = this.svg
    let moved = false
    let last = down

    const participantAt = (e: PointerEvent) => this.releasedOver(e, drawing, (el, svg) => {
      // participant boxes carry the entity attribute...
      const box = this.entityOver(el, 'participant:')
      if (box) return box
      // ...but most of a participant's column is its lifeline: proximity-match
      for (const [entityId, line] of this.lifelines.get(svg) ?? []) {
        const r = line.getBoundingClientRect()
        const cx = r.left + r.width / 2
        if (Math.abs(e.clientX - cx) <= 24 && e.clientY >= r.top - 8 && e.clientY <= r.bottom + 8) return entityId
      }
      return null
    })

    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== down.pointerId) return
      last = e
      if (!moved && Math.hypot(e.clientX - startX, e.clientY - startY) <= 4) return
      if (!moved) {
        moved = true
        this.plusMenu?.remove()
        this.plusMenu = null
      }
      if (!this.svg) return
      const column = this.seqCorrelation?.lifelines.get('participant:' + sourceParticipant)?.getBoundingClientRect()
      const from = this.clientToSvg(column ? column.left + column.width / 2 : startX, startY)
      const to = this.clientToSvg(e.clientX, e.clientY)
      if (!from || !to) return
      if (!this.ghostPath) {
        this.ghostPath = document.createElementNS('http://www.w3.org/2000/svg', 'line')
        this.ghostPath.classList.add('mw-ghost-edge')
        this.svg.appendChild(this.ghostPath)
      }
      this.ghostPath.setAttribute('x1', String(from.x))
      this.ghostPath.setAttribute('y1', String(from.y))
      this.ghostPath.setAttribute('x2', String(to.x))
      this.ghostPath.setAttribute('y2', String(to.y))
    }

    const cleanup = () => {
      stop()
      this.plusDragCleanup = null
      this.followPlusDrag = null
      document.removeEventListener('pointermove', onMove, true)
      document.removeEventListener('pointerup', onUp, true)
      document.removeEventListener('pointercancel', onUp, true)
      this.ghostPath?.remove()
      this.ghostPath = null
    }

    const stop = this.editor.on('change', ({ idRemap, sourceReplaced }) => {
      const participant = idRemap.get('participant:' + sourceParticipant)
      const gap = afterEvent && idRemap.get(afterEvent)
      if (sourceReplaced || !participant?.startsWith('participant:') || (afterEvent && !gap)) {
        if (moved) this.announceInterruption()
        return cleanup()
      }
      sourceParticipant = participant.slice(12)
      afterEvent = gap ?? null
    })
    const onUp = (e: PointerEvent) => {
      if (e.pointerId !== down.pointerId) return
      cleanup()
      if (e.type === 'pointercancel' || !moved) return // plain click — the button's click handler opens the menu
      // a click only follows when the pointer released over the button; when
      // it doesn't, the flag must not linger and eat the NEXT real click
      this.plusDragConsumedClick = true
      setTimeout(() => {
        this.plusDragConsumedClick = false
      }, 0)
      this.clearLifelineUi()
      if (this.stalePeleDiagram || this.changingIds.size) return this.explainRefusal('connect while the diagram updates')
      const target = participantAt(e)?.slice(12)
      // self-messages stay a deliberate menu action: the drag starts on the
      // source's own lifeline, so a sloppy few-pixel drag would otherwise
      // match the source's proximity zone and insert one by accident
      if (!target || target === sourceParticipant) return
      this.addAndEdit({ type: 'seq.addMessage', source: sourceParticipant, target, text: 'message', afterEvent })
    }

    this.plusDragCleanup = cleanup
    this.followPlusDrag = () => onMove(last)
    document.addEventListener('pointermove', onMove, true)
    document.addEventListener('pointerup', onUp, true)
    document.addEventListener('pointercancel', onUp, true)
  }

  private openPlusMenu(button: HTMLElement, participantId: string, afterEvent: string | null) {
    this.popover.closePanel()
    this.plusMenu?.remove()
    const menu = document.createElement('div')
    menu.className = 'mw-plus-menu'
    menu.addEventListener('pointerdown', (e) => e.stopPropagation())

    const item = (label: string, fn: () => void) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.textContent = label
      b.addEventListener('click', (e) => {
        if (handledClicks.has(e)) return
        e.stopPropagation()
        this.clearLifelineUi()
        fn()
      })
      menu.appendChild(b)
    }
    item('↩ Self message', () => {
      this.addAndEdit({ type: 'seq.addMessage', source: participantId, target: participantId, text: 'message', afterEvent })
    })
    const note = (label: string, placement: 'over' | 'left of' | 'right of') =>
      item(label, () => {
        this.addAndEdit({ type: 'seq.addNote', participant: participantId, placement, text: 'note', afterEvent })
      })
    note('▭ Note over', 'over')
    note('▭ Note left', 'left of')
    note('▭ Note right', 'right of')

    this.overlayHost.appendChild(menu)
    this.popover.placeMenu(menu, this.hostRect(button))
    this.plusMenu = menu
    this.focusCanvas()
  }

  private scheduleLifelineClear() {
    if (this.lifelineClearTimer) clearTimeout(this.lifelineClearTimer)
    this.lifelineClearTimer = setTimeout(() => {
      if (!this.plusHovered && !this.plusMenu) this.clearLifelineUi()
    }, 400)
  }

  private clearLifelineUi() {
    this.plusButtons.forEach((b) => b.remove())
    this.plusButtons = []
    this.plusMenu?.remove()
    this.plusMenu = null
    this.hoveredLifeline = null
    this.plusHovered = false
  }

  // ----- geometry helpers -----

  private clientToSvg(x: number, y: number): { x: number; y: number } | null {
    if (!this.svg) return null
    const ctm = screenMatrix(this.svg)
    if (!ctm) return null
    const pt = new DOMPoint(x, y).matrixTransform(ctm.inverse())
    return { x: pt.x, y: pt.y }
  }

  private entityCenter(entityId: string): { x: number; y: number } | null {
    const el = this.entityElement(entityId)
    if (!el) return null
    const rect = el.getBoundingClientRect()
    return this.clientToSvg(rect.left + rect.width / 2, rect.top + rect.height / 2)
  }

  async validate(): Promise<boolean> {
    const renderer = this.renderer
    if (!renderer.validate) return true
    const seq = ++this.validationSeq
    const code = this.editor.code
    const diagnostics = await validateSource(renderer, code)
    const valid = !diagnostics.some(d => d.severity === 'error')
    if (!this.destroyed && seq === this.validationSeq) {
      const rendered = this.lastError?.code === code ? this.lastError.diagnostics
        : this.drawn?.code === code ? this.drawn.warnings : []
      publishDiagnostics(this.editor, this.published, valid ? withWarnings(rendered, diagnostics) : diagnostics)
    }
    return valid
  }

  destroy() {
    if (this.destroyed || this.tearingDown) return
    this.closeJsonPrompt?.()
    this.tearingDown = true
    try {
      this.flushEdits('destroy')
    } finally {
      this.inPlaceSession?.finish?.('stop')
      this.destroyed = true
      this.invalidateDiagnostics()
      this.pressHistory.reset()
      if (this.noticeTimer) clearTimeout(this.noticeTimer)
      this.cancelPress()
      if (this.renderTimer) clearTimeout(this.renderTimer)
      this.cancelPreviews()
      if (this.lifelineClearTimer) clearTimeout(this.lifelineClearTimer)
      if (this.inPlaceSession?.liveTimer) clearTimeout(this.inPlaceSession.liveTimer)
      this.inPlaceSession = null
      this.svgTransformObserver?.disconnect()
      this.svgTransformObserver = null
      this.visibilityRetryObserver?.disconnect()
      this.visibilityRetryObserver = null
      for (const release of this.interactionReleases) release()
      this.disposers.forEach((d) => d())
      this.plusDragCleanup?.()
      this.closeInlineEditor(false)
      try {
        this.cancelConnect()
      } catch (error) {
        queueMicrotask(() => { throw error })
      }
      this.clearLifelineUi()
      this.popover.hide()
      this.container.classList.remove('mw-canvas', 'mw-tool-connect', 'mw-readonly', 'mw-panzoom', 'mw-panning')
      this.svgHost.remove()
      this.overlayHost.remove()
      this.errorBadge.remove()
      this.zoomControls?.remove()
    }
  }
}
