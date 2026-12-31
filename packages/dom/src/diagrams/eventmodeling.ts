import { eventmodeling as engine } from '@visimer/core/diagrams/lineItems'
import type { CanvasDiagram } from '../diagram'
import { ICONS } from '../icons'
import { uniqueBy } from '../correlate'

export const eventmodeling: CanvasDiagram = {
  engine,
  actions(view, id, rename) {
    const item = view.editor.result.lineItems?.items.find(row => row.entityId === id)
    if (!item) return []
    const adds = ([['cmd', 'Command'], ['evt', 'Event'], ['rmo', 'View'], ['ui', 'Screen'], ['pcr', 'Processor']] as const).map(([kind, label]) => {
      const op = { type: 'eventmodeling.addFrame' as const, after: id, kind }
      return { glyph: '+', label, title: `Add independent ${label.toLowerCase()}`, onClick: () => view.addAndEdit(op) }
    })
    const canAdd = !!view.editor.preview({ type: 'eventmodeling.addFrame', after: id, kind: 'evt' })
    return [
      { ...rename, title: 'Rename identifier', disabledReason: view.canRename() ? undefined : 'This frame cannot be renamed safely. Edit the diagram source instead.' },
      { icon: ICONS.listPlus, title: 'Add independent frame', disabledReason: canAdd ? undefined : 'Select the final unique frame in a supported diagram to add a frame.', panel: { title: 'Add independent frame', belowSelection: true, items: adds } },
    ]
  },
  correlate(svg, parsed, renderer) {
    if (renderer.id !== 'mermaid' || !parsed.lineItems) return null
    const nodes = new Map<string, Element>()
    const items = parsed.lineItems.items
    const boxes = [...svg.querySelectorAll('g.em-box')]
    const failed: string[] = []
    const source = uniqueBy(items, item => item.label)
    const drawn = uniqueBy(boxes, box => box.textContent?.replace(/\s+/g, ' ').trim() ?? null)
    for (const item of items) {
      const number = /^(?:tf|timeframe|rf|resetframe)\s+(\d+)/.exec(item.text)?.[1]
      const box = item.label ? drawn.get(item.label) : null
      const ast = box?.getAttribute('data-ast')
      if (boxes.length !== items.length || !item.label || source.get(item.label) !== item || !box || (ast !== null && ast !== `frame:${number}`)) {
        failed.push(item.entityId)
        continue
      }
      const label = box.querySelector('foreignObject span')
      if (label) label.classList.add('html-label')
      box.setAttribute('data-mw-entity', item.entityId)
      nodes.set(item.entityId, box)
    }
    return { nodes, edges: new Map(), edgeLabels: new Map(), failed }
  },
}
