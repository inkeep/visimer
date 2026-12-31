import type { ShapeId, EdgeLine, EdgeArrow, EdgeAnimation, FlowCurve } from '@visimer/core'
import { edgeAnimationFor, flowchart as engine } from '@visimer/core/diagrams/flowchart'
import type { PopoverAction, PopoverPanelSection } from '../popover'
import { renderedMermaidMajor } from '../mermaid-version'
import { ICONS } from '../icons'
import { correlateFlowchart } from '../correlate'
import type { CanvasDiagram, DiagramActions } from '../diagram'

/** default swatches offered in the color panels (works on light and dark themes) */
const COLOR_PALETTE = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#06b6d4', '#6366f1', '#d946ef', '#64748b']

// ---------- edge popover previews + read-back helpers ----------

/** SVG preview of the arrow-head combination for the Arrow picker cells. */
function arrowHeadSvg(line: EdgeLine, start: EdgeArrow, end: EdgeArrow): string {
  const dash = line === 'dotted' ? 'stroke-dasharray="2 2"' : line === 'invisible' ? 'stroke-dasharray="1 3" opacity="0.5"' : ''
  const w = line === 'thick' ? '2.5' : '1.5'
  const x1 = start === 'open' ? 4 : 8
  const x2 = end === 'open' ? 28 : 24
  const headStart = arrowHeadMark(start, 'start')
  const headEnd = arrowHeadMark(end, 'end')
  return `<svg viewBox="0 0 32 16" xmlns="http://www.w3.org/2000/svg" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">
    <line x1="${x1}" x2="${x2}" y1="8" y2="8" ${dash} />
    ${headStart}${headEnd}
  </svg>`
}

/** Inline mark for one end of an arrow preview. `side` selects orientation. */
function arrowHeadMark(kind: EdgeArrow, side: 'start' | 'end'): string {
  if (kind === 'open') return ''
  if (kind === 'circle') {
    const cx = side === 'start' ? 4 : 28
    return `<circle cx="${cx}" cy="8" r="2" fill="currentColor" stroke="none" />`
  }
  if (kind === 'cross') {
    const cx = side === 'start' ? 4 : 28
    return `<path d="M${cx - 2},6 L${cx + 2},10 M${cx - 2},10 L${cx + 2},6" />`
  }
  // filled triangle for `arrow`
  if (side === 'start') return `<path d="M8,4 L2,8 L8,12 Z" fill="currentColor" stroke="none" />`
  return `<path d="M24,4 L30,8 L24,12 Z" fill="currentColor" stroke="none" />`
}

/** SVG preview of a stroke style — no arrow heads, wide enough to see dash. */
function strokeSvg(line: EdgeLine): string {
  const dash = line === 'dotted' ? 'stroke-dasharray="3 3"' : line === 'invisible' ? 'stroke-dasharray="1 3" opacity="0.35"' : ''
  const w = line === 'thick' ? '3' : '1.5'
  return `<svg viewBox="0 0 32 16" xmlns="http://www.w3.org/2000/svg" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round">
    <line x1="4" x2="28" y1="8" y2="8" ${dash} />
  </svg>`
}

function curveSvg(curve: FlowCurve): string {
  const path = {
    linear: 'M3,16 L29,4',
    rounded: 'M3,16 H12 Q16,16 16,12 V8 Q16,4 20,4 H29',
    step: 'M3,16 H16 V4 H29',
    natural: 'M3,16 Q16,-7 29,16',
    basis: 'M3,16 C16,16 16,4 29,4',
  }[curve]
  return `<svg viewBox="0 0 32 20" xmlns="http://www.w3.org/2000/svg" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
    <path d="${path}" />
  </svg>`
}

/** SVG preview for the animation-speed picker; `none` gets a slashed circle. */
function animSvg(v: EdgeAnimation): string {
  if (v === 'none') {
    return `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
      <circle cx="12" cy="12" r="9" /><line x1="6" x2="18" y1="18" y2="6" />
    </svg>`
  }
  // filled arc suggesting motion; `fast` fills more of the circle
  const arc = v === 'fast' ? 'M12,3 A9,9 0 0,1 12,21 A9,9 0 0,1 6,5' : 'M12,3 A9,9 0 0,1 20,17'
  return `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
    <circle cx="12" cy="12" r="9" opacity="0.35" /><path d="${arc}" />
  </svg>`
}

function readFlowCurve(value: unknown, modern: boolean): FlowCurve | null {
  if (value === 'linear' || value === 'step' || value === 'rounded') return value
  if (value === 'stepBefore' || value === 'stepAfter') return 'step'
  if (modern) {
    if (typeof value !== 'string' || !/^(basis|natural|bumpX|bumpY|cardinal|catmullRom|monotoneX|monotoneY)$/.test(value)) return 'rounded'
    return 'basis'
  }
  if (value === 'natural') return 'natural'
  return value == null || value === 'basis' ? 'basis' : null
}

function colorSection(title: string, onPick: (value: string | null) => void): PopoverPanelSection {
  return {
    title,
    columns: 5,
    items: [
      ...COLOR_PALETTE.map((c) => ({ swatch: c, title: `${title}: ${c}`, onClick: () => onPick(c) })),
      { swatch: 'none', title: `${title}: default`, onClick: () => onPick(null) },
    ],
  }
}

export const actions: DiagramActions = (view, id, rename, del) => {
  const { flowchart } = view.editor.result
  if (flowchart && id.startsWith('node:')) {
    const node = flowchart.nodeById.get(id.slice(5))
    if (!node) return []
    const shapes: Array<{ s: ShapeId; g: string; t: string }> = [
      { s: 'rect', g: '▭', t: 'Rectangle' },
      { s: 'round', g: '▢', t: 'Rounded' },
      { s: 'stadium', g: '⬭', t: 'Stadium' },
      { s: 'diamond', g: '◇', t: 'Diamond' },
      { s: 'hexagon', g: '⬡', t: 'Hexagon' },
      { s: 'circle', g: '◯', t: 'Circle' },
      { s: 'cylinder', g: '⛁', t: 'Cylinder' },
      { s: 'subroutine', g: '⧉', t: 'Subroutine' },
    ]
    return [
      {
        icon: ICONS.shapes,
        title: 'Node shape',
        panel: {
          title: 'Node shape',
          items: shapes.map((sh) => ({
            glyph: sh.g,
            title: sh.t,
            selected: node.shape === sh.s,
            onClick: () => view.dispatch({ type: 'setNodeShape', id: node.id, shape: sh.s }),
          })),
        },
      },
      {
        icon: ICONS.palette,
        title: 'Colors',
        panel: {
          title: 'Colors',
          sections: (['fill', 'stroke', 'color'] as const).map((prop) =>
            colorSection(prop === 'fill' ? 'Fill' : prop === 'stroke' ? 'Border' : 'Text', (value) =>
              view.dispatch({ type: 'setNodeColor', id: node.id, prop, value }),
            ),
          ),
        },
      },
      ...view.editor.preview({ type: 'addNode', from: node.id }) ? [{
        icon: ICONS.branchPlus,
        title: 'Add connected shape',
        onClick: () => view.addAndType(from => ({ type: 'addNode', from: from.slice('node:'.length), label: 'New node', ...view.defaultEdge })),
      }] : [],
      ...view.editor.preview({ type: 'duplicateNode', id: node.id }) ? [{
        icon: ICONS.copy,
        title: 'Duplicate',
        onClick: () => view.dispatch({ type: 'duplicateNode', id: node.id }),
      }] : [],
      ...(view.canRename() ? [rename] : []),
      del,
    ]
  }

  if (flowchart && id.startsWith('subgraph:')) {
    return [{ icon: ICONS.pencil, title: 'Rename subgraph', onClick: () => view.editLabel() }]
  }

  if (flowchart && id.startsWith('edge:')) {
    const edge = flowchart.edges.find((e) => e.entityId === id)
    if (!edge) return []
    // Mermaid can't render single-headed reverse arrows — its edge parser
    // requires a `>`/`x`/`o` on the end side whenever the start carries a
    // head, so `<--` silently becomes `<-->`. Only offer combos mermaid
    // renders faithfully; `reverseEdge` is the way to flip direction.
    const arrows: Array<{ start: EdgeArrow; end: EdgeArrow; t: string }> = [
      { start: 'open', end: 'open', t: 'No arrow' },
      { start: 'open', end: 'arrow', t: 'Arrow' },
      { start: 'arrow', end: 'arrow', t: 'Double point' },
      { start: 'open', end: 'cross', t: 'Cross' },
      { start: 'cross', end: 'cross', t: 'Double cross' },
      { start: 'open', end: 'circle', t: 'Dot' },
      { start: 'circle', end: 'circle', t: 'Double dot' },
    ]
    const strokes: Array<{ line: EdgeLine; t: string }> = [
      { line: 'solid', t: 'Solid' },
      { line: 'dotted', t: 'Dotted' },
      { line: 'thick', t: 'Thick' },
      { line: 'invisible', t: 'Invisible' },
    ]
    const modern = view.svg !== null && (renderedMermaidMajor(view.svg) ?? 0) >= 13
    const pele = view.renderer.id === 'pele'
    const curves: Array<{ v: FlowCurve; label: string }> = pele
      ? [{ v: 'basis', label: 'S-curve' }, { v: 'linear', label: 'Linear' }, { v: 'step', label: 'Step' }]
      : modern
      ? [{ v: 'rounded', label: 'Rounded' }, { v: 'basis', label: 'S-curve' }, { v: 'linear', label: 'Linear' }, { v: 'step', label: 'Step' }]
      : [{ v: 'basis', label: 'Basis' }, { v: 'natural', label: 'Natural' }, { v: 'linear', label: 'Linear' }, { v: 'step', label: 'Step' }]
    const host = view.mermaidConfig.flowchart
    const hostCurve = host && typeof host === 'object' && 'curve' in host ? host.curve : undefined
    const configuredCurve = flowchart.curve?.value ?? hostCurve ?? (modern ? view.mermaidConfig.curve : undefined)
    const currentCurve = pele && configuredCurve === 'natural' ? 'basis' : readFlowCurve(configuredCurve, modern)
    const curveAction: PopoverAction = {
      icon: ICONS.spline,
      title: 'Edge curve (diagram-wide)',
      panel: {
        title: 'Edge curve',
        sections: [{
          columns: curves.length,
          items: curves.map(({ v, label }) => ({
            svg: curveSvg(v),
            title: label,
            label,
            selected: currentCurve === v,
            onClick: () => view.dispatch({ type: 'setFlowCurve', value: v }),
          })),
        }],
      },
    }
    const anims: Array<{ v: EdgeAnimation; t: string; label: string; svg: string }> = [
      { v: 'none', t: 'No animation', label: 'None', svg: animSvg('none') },
      { v: 'slow', t: 'Slow flow', label: 'Slow', svg: animSvg('slow') },
      { v: 'fast', t: 'Fast flow', label: 'Fast', svg: animSvg('fast') },
    ]
    const currentAnim = edgeAnimationFor(edge, modern ? 13 : 12)
    return [
      {
        icon: ICONS.arrowRight,
        title: 'Arrow',
        panel: {
          title: 'Arrow',
          sections: [
            {
              columns: 4,
              items: arrows.map((a) => ({
                svg: arrowHeadSvg(edge.seg.line, a.start, a.end),
                title: a.t,
                selected: edge.seg.arrowStart === a.start && edge.seg.arrowEnd === a.end,
                onClick: () =>
                  view.dispatch({
                    type: 'setEdgeStyle',
                    edgeId: id,
                    arrowStart: a.start,
                    arrowEnd: a.end,
                  }),
              })),
            },
          ],
        },
      },
      {
        icon: ICONS.equal,
        title: 'Stroke',
        panel: {
          title: 'Stroke',
          sections: [
            {
              columns: 4,
              items: strokes.map((s) => ({
                svg: strokeSvg(s.line),
                title: s.t,
                label: s.t,
                selected: edge.seg.line === s.line,
                onClick: () => view.dispatch({ type: 'setEdgeStyle', edgeId: id, line: s.line }),
              })),
            },
          ],
        },
      },
      {
        icon: ICONS.palette,
        title: 'Edge color',
        panel: {
          title: 'Edge color',
          sections: [colorSection('Stroke', (value) => view.dispatch({ type: 'setEdgeColor', edgeId: id, value }))],
        },
      },
      ...(pele ? [] : [{
        icon: ICONS.circlePlay,
        title: 'Animate edge',
        panel: {
          title: 'Animate edge',
          sections: [
            {
              columns: 3,
              items: anims.map((a) => ({
                svg: a.svg,
                title: a.t,
                label: a.label,
                selected: currentAnim === a.v,
                onClick: () => view.dispatch({ type: 'setEdgeAnimation', edgeId: id, value: a.v }),
              })),
            },
          ],
        },
      }]),
      ...(view.editor.result.typeInfo?.id !== 'swimlane' && (modern || !view.svg?.querySelector('g.edges.edgePaths')) ? [curveAction] : []),
      {
        icon: ICONS.arrowLeftRight,
        title: 'Reverse direction',
        onClick: () => view.dispatch({ type: 'reverseEdge', edgeId: id }),
      },
      rename,
      del,
    ]
  }
  return []
}

export const flowchart: CanvasDiagram = {
  engine,
  actions,
  correlate: (svg, { flowchart }) => flowchart && correlateFlowchart(svg, flowchart),
}
