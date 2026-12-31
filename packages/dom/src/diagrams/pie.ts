import type { EditorOp } from '@visimer/core'
import { ICONS } from '../icons'
import { pie as engine } from '@visimer/core/diagrams/pie'
import { correlatePie } from '../correlate'
import type { CanvasDiagram, DiagramActions } from '../diagram'

const actions: DiagramActions = (view, id, rename, del) => {
  if (view.editor.result.pie && id.startsWith('slice:')) {
    const s = view.editor.result.pie.slices.find((sl) => sl.entityId === id)
    if (!s) return []
    return [
      { icon: ICONS.hash, title: 'Edit value', onClick: () => view.editLabel() },
      {
        icon: ICONS.pencil,
        title: 'Edit label',
        onClick: () => {
          const operation = (label: string): EditorOp => ({ type: 'pie.setLabel', sliceId: id, label })
          view.editValue(s.label, { entityId: id, operation })
        },
      },
      del,
    ]
  }
  return []
}

export const pie: CanvasDiagram = {
  engine,
  actions,
  correlate: (svg, { pie }) => pie && correlatePie(svg, pie),
}
