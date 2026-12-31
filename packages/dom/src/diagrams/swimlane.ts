import { swimlane as engine } from '@visimer/core/diagrams/swimlane'
import { actions as flowchartActions } from './flowchart'
import { correlateSwimlane } from '../swimlane'
import { ICONS } from '../icons'
import type { CanvasDiagram, DiagramActions } from '../diagram'

const actions: DiagramActions = (view, id, rename, del) => {
  const group = view.editor.result.flowchart?.subgraphs.find(group => group.entityId === id)
  if (group?.parent === null) {
    const reason = 'Cannot edit this lane safely. Edit the diagram source instead.'
    return [
      { icon: ICONS.pencil, title: 'Rename lane', disabledReason: view.canRename() && view.editor.preview({ type: 'renameSubgraph', id: group.id, title: group.title ?? group.id }) ? undefined : reason, onClick: () => view.editLabel() },
      { icon: ICONS.branchPlus, title: 'Add step in lane', disabledReason: view.editor.preview({ type: 'swimlane.addStep', lane: group.id }) ? undefined : reason, onClick: () => view.addAndEdit({ type: 'swimlane.addStep', lane: group.id }) },
      { icon: ICONS.listPlus, title: 'Add lane with step', disabledReason: view.editor.preview({ type: 'swimlane.addLane', after: group.id }) ? undefined : reason, onClick: () => view.addAndEdit({ type: 'swimlane.addLane', after: group.id }) },
    ]
  }
  return flowchartActions(view, id, rename, del)
}

export const swimlane: CanvasDiagram = {
  engine,
  actions,
  correlate: (svg, { flowchart, lines }) => flowchart && correlateSwimlane(svg, flowchart, lines),
}
