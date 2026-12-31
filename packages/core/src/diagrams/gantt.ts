import type { Diagram } from '../editor'
import { buildGanttGraph, compileGanttOp, ganttEntityAt, ganttEntitySpans, type GanttOp } from '../gantt/index'

export const gantt: Diagram = {
  id: 'gantt',
  project(result) { result.gantt = buildGanttGraph(result.lines, result.headerIndex) },
  compile({ code, lines, gantt: graph }, op) {
    if (!graph || !op.type.startsWith('gantt.')) return null
    return compileGanttOp({ code, lines, graph }, op as GanttOp)
  },
  matchesLabel(op, result, compiled) {
    const { gantt } = result
    const created = compiled.created?.[0]
    switch (op.type) {
      case 'gantt.addTask':
        return op.name === undefined || gantt?.tasks.find(t => t.entityId === created)?.name === op.name
      case 'gantt.setTaskName':
        return gantt?.tasks.find(t => t.entityId === op.taskId)?.name === op.name
      case 'gantt.setSectionName':
        return gantt?.sections.find(s => s.lineIndex === op.sectionLine)?.name === op.name
      default:
        return true
    }
  },
  spans({ gantt: graph, lines }, id) { return graph ? ganttEntitySpans(graph, lines, id) : [] },
  at({ gantt: graph, lines }, offset) { return graph ? ganttEntityAt(graph, lines, offset) : null },
}
