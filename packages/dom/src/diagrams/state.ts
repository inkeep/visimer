import { ICONS } from '../icons'
import { state as engine } from '@visimer/core/diagrams/state'
import { correlateState } from '../correlate'
import type { CanvasDiagram, DiagramActions } from '../diagram'

const actions: DiagramActions = (view, id, rename, del) => {
  if (view.editor.result.state && id.startsWith('note:')) return [rename, del]
  if (view.editor.result.state && id.startsWith('state:')) {
    const s = view.editor.result.state.stateById.get(id.slice(6))
    if (!s) return []
    if (s.isComposite) return [rename]
    const types = [
      { t: 'state', g: '▢' },
      { t: 'choice', g: '◇' },
      { t: 'fork', g: '⑃' },
      { t: 'join', g: '⑂' },
    ] as const
    return [
      {
        icon: ICONS.square,
        title: 'State type',
        panel: {
          title: 'State type',
          items: types.map((k) => ({
            glyph: k.g,
            title: k.t,
            selected: (s.stereotype ?? 'state') === k.t,
            onClick: () => view.dispatch({ type: 'st.setStateType', id: s.id, stype: k.t }),
          })),
        },
      },
      {
        icon: ICONS.stickyNote,
        title: 'Add note',
        panel: {
          title: 'Note',
          items: (['left', 'right'] as const).map((side) => ({
            glyph: side === 'left' ? '◧' : '◨',
            title: `Note ${side}`,
            onClick: () => view.dispatch({ type: 'st.addStateNote', id: s.id, side }),
          })),
        },
      },
      {
        icon: ICONS.frame,
        title: 'Move to composite',
        onClick: () => view.dispatch({ type: 'st.moveToComposite', id: s.id }),
      },
      rename,
      del,
    ]
  }
  if (view.editor.result.state && id.startsWith('trans:')) {
    return [
      {
        icon: ICONS.arrowLeftRight,
        title: 'Reverse direction',
        onClick: () => view.dispatch({ type: 'st.reverseTransition', transId: id }),
      },
      rename,
      del,
    ]
  }
  return []
}

export const state: CanvasDiagram = {
  engine,
  actions,
  correlate: (svg, { state }) => state && correlateState(svg, state),
}
