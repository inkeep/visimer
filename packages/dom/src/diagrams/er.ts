import type { PopoverAction } from '../popover'
import { ICONS } from '../icons'
import { er as engine } from '@visimer/core/diagrams/er'
import { correlateEr } from '../correlate'
import type { CanvasDiagram, DiagramActions } from '../diagram'

const actions: DiagramActions = (view, id, rename, del) => {
  if (view.editor.result.er && id.startsWith('entity:')) {
    const e = view.editor.result.er.entityById.get(id.slice(7))
    if (!e) return []
    return [
      {
        icon: ICONS.listPlus,
        title: 'Add attribute',
        onClick: () => view.dispatch({ type: 'er.addAttribute', id: e.id }),
      },
      { icon: ICONS.pencil, title: 'Rename entity', onClick: () => view.editLabel() },
      del,
    ]
  }
  if (view.editor.result.er && id.startsWith('erel:')) {
    const r = view.editor.result.er.relations.find((rr) => rr.entityId === id)
    if (!r) return []
    const cards = [
      { c: 'zero-or-one', g: '0..1' },
      { c: 'exactly-one', g: '1' },
      { c: 'zero-or-more', g: '0..*' },
      { c: 'one-or-more', g: '1..*' },
    ] as const
    const endTitle = (side: 'left' | 'right') => side === 'left' ? 'Source cardinality' : 'Target cardinality'
    const cardPanel = (side: 'left' | 'right'): PopoverAction => ({
      icon: side === 'left' ? ICONS.arrowLeftToLine : ICONS.arrowRightToLine,
      title: endTitle(side),
      panel: {
        title: r.source === r.target
          ? endTitle(side)
          : `${side === 'left' ? r.source : r.target} cardinality`,
        items: cards.map((k) => ({
          glyph: k.g,
          title: k.c,
          onClick: () => view.dispatch({ type: 'er.setCardinality', relId: id, side, card: k.c }),
        })),
      },
    })
    return [
      cardPanel('left'),
      cardPanel('right'),
      {
        icon: r.stmt.line === '--' ? ICONS.minus : ICONS.ellipsis,
        title: r.stmt.line === '--' ? 'Make non-identifying (dashed)' : 'Make identifying (solid)',
        onClick: () => view.dispatch({ type: 'er.setIdentifying', relId: id, identifying: r.stmt.line !== '--' }),
      },
      rename,
      del,
    ]
  }
  return []
}

export const er: CanvasDiagram = {
  engine,
  actions,
  correlate: (svg, { er }) => er && correlateEr(svg, er),
}
