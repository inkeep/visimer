import { classMemberDisplayText, parseSankeyRow, type EditorOp, type ParseResult, type SequenceGraph } from '@visimer/core'
import {
  correlateClass, correlateEr, correlateFlowchart, correlateGantt, correlateLineItems, correlatePie,
  correlateSequence, correlateState, type Correlation,
} from './correlate'
import { matching } from './matching'
import { correlatePacket } from './packet'
import { correlateTreemap, shortened } from './treemap'
import { correlateJson } from './json'
import { drawsRuns, labelText, matchesLines, svgLines, type MarkdownCheck } from './label-content'
import type { RendererAdapter } from './renderer'
import { hasInlineCaption, matchesInlineCaption } from './inline-caption'
import { renderedMermaidMajor } from './mermaid-version'

export interface LabelPreview {
  parsed: ParseResult
  op: EditorOp
  display: string
  original: string
  markdown?: MarkdownCheck
  neighbors?: readonly string[]
}

export function correlateEvents(svg: SVGSVGElement, graph: SequenceGraph, renderer: RendererAdapter) {
  return (renderer[matching]?.correlateSequence ?? correlateSequence)(svg, graph)
}

export function correlateDiagram(svg: SVGSVGElement, parsed: ParseResult, renderer: RendererAdapter): Correlation<Element> | null {
  const drawing = renderer[matching]
  const { flowchart, state, classGraph, er, pie, gantt, lineItems } = parsed
  if (parsed.json && renderer.id === 'mermaid') return correlateJson(svg, parsed)
  if (lineItems?.typeId === 'treemap' && renderer.id === 'mermaid') {
    return correlateTreemap(svg, lineItems, parsed.lines)
  }
  if (lineItems?.typeId === 'packet') return correlatePacket(svg, lineItems)
  if (lineItems?.typeId === 'sankey') {
    const result: Correlation<Element> = drawing ? drawing.correlate(svg, parsed) : correlateLineItems(svg, lineItems)
    const layer = svg.querySelector('.node-labels, .pele-labels')
    if (layer) {
      layer.parentElement?.append(layer)
      const rows = lineItems.items.flatMap(item => {
        const row = parseSankeyRow(item.text)
        return row ? [{ entityId: item.entityId, source: normalize(row.source), target: normalize(row.target) }] : []
      })
      const names = [...new Set(rows.flatMap(row => [row.source, row.target]))].sort((a, b) => b.length - a.length)
      for (const el of layer.querySelectorAll<SVGElement | HTMLElement>('text, .html-label')) {
        const text = normalize(el.textContent ?? '')
        const name = names.find(name => text === name || (text.startsWith(name + ' ') && /\d/.test(text.slice(name.length))))
        const sources = rows.filter(row => row.source === name && result.nodes.has(row.entityId))
        const owner = sources[0] ?? rows.find(row => row.target === name)
        if (name === undefined || !owner) continue
        if (!result.nodes.has(owner.entityId)) result.nodes.set(owner.entityId, el)
        el.setAttribute('data-mw-entity', owner.entityId)
        el.toggleAttribute('data-mw-value', !sources.length)
        if (sources.length) el.setAttribute('data-mw-source', name)
        el.toggleAttribute('data-mw-shared-name', rows.filter(row => row.source === name || row.target === name).length > 1)
        el.style.pointerEvents = 'auto'
      }
    }
    return result
  }
  if (drawing) return drawing.correlate(svg, parsed)
  if (flowchart) return correlateFlowchart(svg, flowchart)
  if (state) return correlateState(svg, state)
  if (classGraph) return correlateClass(svg, classGraph)
  if (er) return correlateEr(svg, er)
  if (pie) return correlatePie(svg, pie)
  if (gantt) return correlateGantt(svg, gantt)
  return lineItems ? correlateLineItems(svg, lineItems) : null
}

function normalize(value: string) {
  return value.replace(/\s+/g, ' ').trim()
}

function jsonDrawn(value: string) {
  return [...value].map(char => {
    const code = char.charCodeAt(0)
    if (code === 127) return '\\u007f'
    if (code < 32 || (char.length === 1 && code >= 0xd800 && code <= 0xdfff)) return JSON.stringify(char).slice(1, -1)
    return char
  }).join('')
}

function typeParameters(generic: string) {
  let text = generic
  for (let inner = text.replace(/~([^~]*)~/, '<$1>'); inner !== text; inner = text.replace(/~([^~]*)~/, '<$1>')) text = inner
  return text
}

export function drawnText(el: Element) {
  if (el instanceof HTMLElement) return normalize(labelText(el))
  return svgLines(el).join(' ')
}

export function matchesWrappedText(el: Element, expected: string) {
  const lines = svgLines(el)
  return lines.length > 1 && matchesLines(lines, expected)
}

export function entityFor({ op, parsed }: Pick<LabelPreview, 'op' | 'parsed'>) {
  switch (op.type) {
    case 'renameNode': return 'node:' + op.id
    case 'renameSubgraph': return 'subgraph:' + op.id
    case 'setEdgeLabel': return op.edgeId
    case 'st.setStateLabel':
    case 'st.setDescriptionText': return 'state:' + op.id
    case 'st.setTransitionLabel': return op.transId
    case 'st.setNoteText': return op.noteId
    case 'cl.renameClass': return 'class:' + (parsed.classGraph?.classById.has(op.id) ? op.id : op.name)
    case 'cl.setMemberText': return 'class:' + op.id
    case 'er.renameEntity': return 'entity:' + (parsed.er?.entityById.has(op.id) ? op.id : op.name)
    case 'er.setAttributeCell': return 'entity:' + op.id
    case 'er.setRelationLabel':
    case 'cl.setRelationLabel': return op.relId
    case 'seq.setEventText': return op.eventId
    case 'seq.renameParticipant': return 'participant:' + (parsed.sequence?.participantById.has(op.id) ? op.id : op.name)
    case 'gantt.setTaskName': return op.taskId
    case 'pie.setLabel': return op.sliceId
    case 'li.setLabel': return op.itemId
    case 'json.setScalar': return `json:${op.path}`
    default: return null
  }
}

const textSelector = 'text, p, .html-label, div.label, span.nodeLabel, span.edgeLabel'

const VALUE_TEXT = '.pele-count, .pele-value, .pele-stereotype, .pele-assigned, .pele-ticket, ' +
  '.sequenceNumber, .pele-sequence-number text'

function labelRuns(root: Element) {
  if (root.closest('[data-mw-value]')) return []
  if (root.matches(textSelector)) return [root]
  return [...root.querySelectorAll(textSelector)].filter(el =>
    !el.querySelector(textSelector) && !el.matches('switch > text, ' + VALUE_TEXT) && !el.closest('[data-mw-value]'))
}

export function wholeLabel<T extends Element | null>(el: T): T | HTMLElement {
  const parent = el?.matches('p') ? el.parentElement : null
  return parent && parent.querySelectorAll(':scope > p').length > 1 ? parent : el
}

const FORMATTED = /[`*_$<>&#\\{}[\]|~^\n]|\b[a-z][\w-]*:[a-z]/
const LETTER = /[\p{L}_]/u

function holds(text: string, plain: string) {
  for (let at = text.indexOf(plain); at >= 0; at = text.indexOf(plain, at + 1)) {
    if (!LETTER.test(text[at - 1] ?? '') && !LETTER.test(text[at + plain.length] ?? '')) return true
  }
  return text.endsWith('\u2026') && plain.startsWith(text.slice(0, -1).trimEnd())
}

export function showsLabel(owners: Element[], anchor: Element, current: string) {
  const plain = normalize(current)
  if (!plain || FORMATTED.test(current) || !/\p{L}/u.test(plain)) return true
  const runs = [...new Set(owners.flatMap(labelRuns))]
  const drawn = runs.map(drawnText).filter(Boolean)
  if (!drawn.length || runs.some(el => matchesWrappedText(el, plain)) || limitedCaption(anchor, plain)) return true
  const squeeze = (text: string) => text.replace(/\s+/g, '')
  const whole = squeeze(plain)
  const split = drawn.some((_, start) => {
    let joined = ''
    for (const text of drawn.slice(start)) {
      joined += squeeze(text)
      if (joined === whole) return true
      if (!whole.startsWith(joined)) return false
    }
    return false
  })
  return split || [normalize(drawn.join(' ')), ...drawn].some(text =>
    holds(text, plain) || holds(squeeze(text), whole) || shortened(text, plain))
}

function treemapText(tile: Element) {
  return tile.querySelector('.treemapLabel, .treemapSectionLabel, text:not(.treemapValue, .treemapSectionValue, .pele-value)')
}

export function limitedCaption(anchor: Element, expected: string) {
  const task = anchor.matches('.task > div.label') ? anchor : anchor.querySelector('.task > div.label')
  const box = task?.closest('foreignObject')
  if (task && box) {
    const inside = task.getBoundingClientRect()
    const bounds = box.getBoundingClientRect()
    if (inside.width > bounds.width + 1 || inside.height > bounds.height + 1) return { box, text: task }
  }
  const card = anchor.closest('.items > g.node')
  if (card) {
    const rect = card.querySelector('rect.label-container')
    const label = card.querySelector('foreignObject p')
    if (rect && label && label.getBoundingClientRect().width > rect.getBoundingClientRect().width + 1) {
      return { box: rect, text: label }
    }
  }
  const tile = anchor.closest('.treemapLeafGroup, g.treemapSection, .pele-leaf, .pele-sections > .pele-section')
  if (!tile) return null
  const text = treemapText(tile)
  const html = text?.querySelector('.mermaid-html-label-clip .html-label')
  const overflow = html && (html.scrollWidth > html.clientWidth || html.scrollHeight > html.clientHeight)
  if (text && !overflow && getComputedStyle(text).display !== 'none') {
    const value = drawnText(text)
    if (value === expected || !shortened(value, expected)) return null
  }
  const rect = tile.querySelector('.treemapSectionHeader, .treemapLeaf, .pele-node > rect')
  return rect ? { box: rect, text } : null
}

function attributeCell(owners: Element[], op: Extract<EditorOp, { type: 'er.setAttributeCell' }>) {
  const row = owners.flatMap(owner => [...owner.querySelectorAll(`[data-mw-attr-line="${op.attrLine}"]`)])
  const column = op.cell === 'key' ? 'keys' : op.cell
  const selector = `.attribute-${column}, .pele-er-${column}`
  const cell = row.find(el => el.closest(selector)) ?? row[0]?.querySelector(selector)
  return { row, cell }
}

export function drawnItems(svg: SVGSVGElement) {
  const ids = [...svg.querySelectorAll('[data-mw-entity^="item:"]')].map(el => el.getAttribute('data-mw-entity') ?? '')
  return [...new Set(ids)]
}

const PRESSED_VALUE = VALUE_TEXT + ', .treemapValue, .treemapSectionValue, .packetByte, .pele-field, ' +
  '.pele-tag text, .pele-c4-type, .pele-c4-descr, .pele-c4-techn'

let ruler: CanvasRenderingContext2D | null | undefined

function crossesGlyphs(el: Element, y: number) {
  ruler ??= document.createElement('canvas').getContext('2d')
  if (!ruler) return true
  const { fontStyle, fontWeight, fontSize, fontFamily } = getComputedStyle(el)
  ruler.font = `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`
  const { fontBoundingBoxAscent, fontBoundingBoxDescent, actualBoundingBoxAscent, actualBoundingBoxDescent } =
    ruler.measureText(el.textContent ?? '')
  const { top, height } = el.getBoundingClientRect()
  const scale = height / (fontBoundingBoxAscent + fontBoundingBoxDescent)
  const baseline = top + fontBoundingBoxAscent * scale
  return y >= baseline - actualBoundingBoxAscent * scale && y <= baseline + actualBoundingBoxDescent * scale
}

export function pressedValue(target: Element, y: number) {
  const card = target.closest('.items > g.node')
  const part = target.closest('g.label')
  if (card && part) return part !== card.querySelector('g.label')
  const nearest = target.closest('[data-mw-entity], [data-mw-line-of]')
  if (nearest?.hasAttribute('data-mw-line-of')) return true
  const text = target.closest('text')
  const marked = target.closest('[data-mw-value]')
  if (marked) return !text || crossesGlyphs(target.closest('tspan') ?? text, y)
  return !!text?.matches(PRESSED_VALUE) && crossesGlyphs(target.closest('tspan') ?? text, y)
}

export const ROW = '[data-mw-member-line], [data-mw-attr-line], [data-mw-desc-line]'

function textRow(owner: Element, op: Extract<EditorOp, { type: 'cl.setMemberText' | 'st.setDescriptionText' }>) {
  return owner.querySelector(op.type === 'cl.setMemberText'
    ? `[data-mw-member-line="${op.memberLine}"]` : `[data-mw-desc-line="${op.descLine}"]`)
}

export function drawnPieces(el: Element) {
  const line = el.getAttribute('data-mw-member-line')
  const cell = /attribute-(?:type|name|keys|comment)/.exec(el.getAttribute('class') ?? '')?.[0]
  const selector = line !== null ? `[data-mw-member-line="${line}"]` : cell && `.${cell}`
  if (!selector || !el.parentElement || el.closest('foreignObject') || el.querySelector('foreignObject')) return [el]
  return [...el.parentElement.querySelectorAll(`:scope > ${selector}`)]
}

function drawsInlineCaption(pieces: Element[], expected: string) {
  return hasInlineCaption(expected) && [expected, '\\' + expected].some(text => matchesInlineCaption(pieces.length > 1 ? pieces : pieces[0].closest('foreignObject') ?? pieces, text))
}

export function drewLabel(svg: SVGSVGElement, parsed: ParseResult, { op, original, neighbors }: LabelPreview) {
  if (op.type === 'li.setLine') {
    const drawn = drawnItems(svg)
    return drawn.includes(op.itemId) && !!neighbors?.every(id => drawn.includes(id))
  }
  const id = entityFor({ op, parsed })
  if (!id) return true
  const owners = [...svg.querySelectorAll(`[data-mw-entity="${CSS.escape(id)}"]`)]
  if (op.type === 'er.setAttributeCell') return !!attributeCell(owners, op).cell?.textContent?.trim()
  if (op.type === 'cl.setMemberText' || op.type === 'st.setDescriptionText') {
    return owners.some(owner => textRow(owner, op)?.textContent?.trim())
  }
  if (owners.some(owner => labelRuns(owner).some(el =>
    el.closest('[data-mw-entity]') === owner && !el.closest(ROW) && drawnText(el)))) {
    return true
  }
  const prior = normalize(original)
  return !!prior && labelRuns(svg).some(el => !el.closest('[data-mw-entity]') &&
    (drawnText(el) === prior || matchesWrappedText(el, prior)))
}

const TAG = /<\/?(?:b|strong|i|em)>/i
const untagged = (text: string) => text.replace(/\s*(<\/?(?:b|strong|i|em)>)\s*/gi, '$1')

const SIGN = /[<>&]/
const withoutSigns = (text: string) => normalize(text.replace(/&(?:lt|gt|amp|#\d+);|[<>&]/g, ' '))

const ENTITY_PLACEHOLDER = /\uFB02\u00B0|\u00B6\u00DF/

export function matchesDrawing(svg: SVGSVGElement, preview: LabelPreview, renderer: RendererAdapter) {
  const { parsed, op, display } = preview
  if (op.type === 'li.setLine') {
    correlateDiagram(svg, parsed, renderer)
    const drawn = drawnItems(svg)
    const item = parsed.lineItems?.items.find(item => item.entityId === op.itemId)
    return item?.text === display.replaceAll('\n', ' ') && (item.label === null || drawn.includes(op.itemId)) &&
      !!preview.neighbors?.every(id => drawn.includes(id))
  }
  const id = entityFor(preview)
  if (!id) return false
  const graph = correlateDiagram(svg, parsed, renderer)
  if (parsed.sequence) {
    correlateEvents(svg, parsed.sequence, renderer)
  }
  const owners = [...svg.querySelectorAll(`[data-mw-entity="${CSS.escape(id)}"]`)]
  if (op.type === 'json.setScalar') {
    const node = parsed.json?.nodes.find(node => node.path === op.path)
    const target = graph?.nodes.get(id)
    if (!node || !target) return false
    const expected = node.kind === 'string' ? jsonDrawn(op.value) : op.value
    const lines = svgLines(target)
    return target.textContent === expected || (lines.length > 1 && matchesLines(lines, normalize(expected)))
  }
  if (!display && op.type !== 'er.setAttributeCell') {
    const drawn = [graph?.edgeLabels.get(id), ...owners.flatMap(labelRuns)]
    return owners.length > 0 && drawn.every(el => !el || !drawnText(el).replaceAll('\u200b', ''))
  }
  const expected = normalize(op.type === 'cl.setMemberText' ? classMemberDisplayText(display) : display)
  const type = parsed.lineItems?.typeId
  const matches = (text: string) => text === expected
  if (type === 'treemap' && op.type === 'li.setLabel') {
    const tile = graph?.nodes.get(id)
    if (!tile || parsed.lineItems?.items.find(item => item.entityId === id)?.label !== display) return false
    const text = treemapText(tile)
    const clipped = limitedCaption(tile, expected)
    if (!text) {
      const id = tile.getAttribute('data-ast')
      return id && clipped?.box.getAttribute('data-id') === id ? 'limited' : false
    }
    const value = drawnText(text)
    const title = tile.querySelector('title')
    if (title && normalize(title.textContent ?? '') !== expected) return false
    if (!matches(value) && !matchesWrappedText(text, expected) && !shortened(value, expected)) return false
    return clipped ? 'limited' : true
  }
  if (op.type === 'er.setAttributeCell') {
    const { row, cell } = attributeCell(owners, op)
    if (!cell) return !expected && row.length > 0
    if (op.cell === 'key') return drawnText(cell).replace(/\s*,\s*/g, ',') === expected.replace(/\s*,\s*/g, ',')
    return matches(drawnText(cell)) || matchesWrappedText(cell, expected) || drawsInlineCaption(drawnPieces(cell), expected)
  }
  if (op.type === 'cl.setMemberText' || op.type === 'st.setDescriptionText') {
    return owners.some(owner => {
      const row = textRow(owner, op)
      return row && (matches(drawnText(row)) || matchesWrappedText(row, expected) ||
        drawsInlineCaption(drawnPieces(row), expected))
    })
  }
  if (type === 'sankey') {
    const item = parsed.lineItems?.items.find(item => item.entityId === id)
    return owners.length > 0 && item?.label === display && [...svg.querySelectorAll('[data-mw-source]')].some(el =>
      el.getAttribute('data-mw-source') === expected)
  }
  const edge = graph?.edgeLabels.get(id)
  const targets = edge ? [edge] : owners
  if (preview.markdown) {
    const drawn = targets.map(el => el.querySelector('.name') ?? el).map(el => el.matches('text, .html-label') ? el
      : wholeLabel(el.querySelector('foreignObject p, .html-label')) ?? el.querySelector('foreignObject .nodeLabel, foreignObject .edgeLabel, text')).find(Boolean)
    if (drawn ? !drawsRuns(drawn, preview.markdown) : preview.markdown.exact) return false
  }
  if (targets.some(el => ENTITY_PLACEHOLDER.test(el.textContent ?? ''))) return false
  if (hasInlineCaption(expected) && targets.some(el => {
    const name = [...el.querySelectorAll(':scope > .name, :scope > .title')]
    return matchesInlineCaption(name.length > 1 ? name : el, expected)
  })) return true
  const runs = new Set<Element>()
  for (const owner of targets) {
    for (const el of labelRuns(owner)) {
      if (el.closest('[data-mw-entity]')?.getAttribute('data-mw-entity') !== id) continue
      if (getComputedStyle(el).display === 'none') continue
      if (el.closest(ROW)) continue
      runs.add(el)
    }
  }
  if (type === 'c4' && renderer.id === 'pele') {
    const name = [...runs].find(el => el.matches('.pele-label'))
    if (name) return matches(drawnText(name)) || matchesWrappedText(name, expected)
  }
  if ((type === 'journey' || type === 'kanban') &&
    [...runs].some(el => matches(drawnText(el)) && limitedCaption(el, expected))) return 'limited'
  if (runs.size === 1 && [...runs].some(el => matchesWrappedText(el, expected))) return true
  if (TAG.test(expected) && [...runs].some(el => matchesLines(svgLines(el).map(untagged), untagged(expected)))) return true
  if (renderer.id === 'mermaid' && (renderedMermaidMajor(svg) ?? 0) < 13 && SIGN.test(preview.original) && SIGN.test(expected) &&
    [...runs].some(el => el.matches('text') && matchesLines(svgLines(el).map(withoutSigns), withoutSigns(expected)))) return true
  const values = [...runs].map(drawnText).filter(Boolean)
  const paragraphs = [...runs]
  if (paragraphs.length > 1 && paragraphs.every(el => el.matches('p') && el.parentElement === paragraphs[0].parentElement) &&
    matchesLines(values, expected)) return true
  const generic = op.type === 'cl.renameClass' ? parsed.classGraph?.classById.get(id.slice('class:'.length))?.generic : null
  if (generic && values.includes(normalize(display + typeParameters(generic)))) return true
  const caption = renderer[matching]?.caption(expected) ?? expected
  if (caption !== expected && values.includes(caption)) return true
  if (op.type === 'pie.setLabel') {
    const value = parsed.pie?.slices.find(slice => slice.entityId === id)?.value
    return values.some(text => matches(text) || text === expected + ' [' + value + ']')
  }
  if (type === 'packet' && !values.some(matches) && values.some(text => shortened(text, expected))) return 'limited'
  if (type === 'kanban' && matchesLines(values, expected)) return true
  if (type === 'c4' && values.some(text => /^\d+: /.test(text) && matches(text.replace(/^\d+: /, '')))) return true
  if (parsed.sequence) {
    const visible = (text: string) => text.replaceAll('\u200b', '')
    const drawsAll = (lines: string[]) => matchesLines(lines.map(visible), visible(expected))
    if (op.type === 'seq.setEventText') return drawsAll(values)
    if (owners.some(owner => drawsAll(labelRuns(owner).map(drawnText)))) return true
  }
  return values.some(matches)
}
