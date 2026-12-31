import { agentflow as engine } from '@visimer/core/diagrams/agentflow'
import { correlateAgentflow } from '../agentflow'
import { ICONS } from '../icons'
import type { CanvasDiagram, DiagramActions } from '../diagram'

const actions: DiagramActions = (view, id, rename) => {
  const group = view.editor.result.flowchart?.subgraphs.find(item => item.entityId === id)
  if (group) {
    const reason = 'Cannot edit this flow safely. Edit the diagram source instead.'
    return [
      { icon: ICONS.pencil, title: 'Rename flow', disabledReason: view.canRename() ? undefined : reason, onClick: () => view.editLabel() },
      { icon: ICONS.branchPlus, title: 'Add task in flow', disabledReason: view.editor.preview({ type: 'agentflow.addTask', flow: group.id }) ? undefined : reason, onClick: () => view.addAndEdit({ type: 'agentflow.addTask', flow: group.id }) },
    ]
  }
  return view.canRename() ? [rename] : []
}

export const agentflow: CanvasDiagram = {
  engine,
  actions,
  correlate: (svg, { flowchart, lines }) => flowchart && correlateAgentflow(svg, flowchart, lines),
}
