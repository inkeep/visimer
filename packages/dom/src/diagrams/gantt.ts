import { ICONS } from '../icons'
import { gantt as engine } from '@visimer/core/diagrams/gantt'
import { correlateGantt } from '../correlate'
import type { CanvasDiagram, DiagramActions } from '../diagram'

const actions: DiagramActions = (view, id, rename, del) => {
  if (view.editor.result.gantt && id.startsWith('task:')) {
    const t = view.editor.result.gantt.tasks.find((tk) => tk.entityId === id)
    if (!t) return []
    return [
      { icon: ICONS.pencil, title: 'Rename task', onClick: () => view.editLabel() },
      ...view.editor.preview({ type: 'gantt.addTask', after: id })
        ? [{ icon: ICONS.listPlus, title: 'Add task below', onClick: () => view.addAndType(after => ({ type: 'gantt.addTask', after })) }] : [],
      {
        icon: ICONS.calendar,
        title: 'Edit schedule (id, start, duration)',
        onClick: () => {
          view.editValue(t.meta, (v) =>
            [{ type: 'gantt.setTaskMeta', taskId: id, meta: v }],
          )
        },
      },
      del,
    ]
  }
  return []
}

export const gantt: CanvasDiagram = {
  engine,
  actions,
  correlate: (svg, { gantt }) => gantt && correlateGantt(svg, gantt),
}
