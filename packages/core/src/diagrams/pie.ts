import type { Diagram } from '../editor'
import { buildPieGraph, compilePieOp, pieEntityAt, pieEntitySpans, type PieOp } from '../pie/index'

export const pie: Diagram = {
  id: 'pie',
  project(result) { result.pie = buildPieGraph(result.lines, result.headerIndex) },
  compile({ code, lines, pie: graph }, op) {
    if (!graph || !op.type.startsWith('pie.')) return null
    return compilePieOp({ code, lines, graph }, op as PieOp)
  },
  matchesLabel(op, result, compiled) {
    const { pie } = result
    const created = compiled.created?.[0]
    switch (op.type) {
      case 'pie.addSlice':
        return op.label === undefined || pie?.slices.find(s => s.entityId === created)?.label === op.label
      case 'pie.setLabel':
        return pie?.slices.find(s => s.entityId === op.sliceId)?.label === op.label
      default:
        return true
    }
  },
  spans({ pie: graph, lines }, id) { return graph ? pieEntitySpans(graph, lines, id) : [] },
  at({ pie: graph, lines }, offset) { return graph ? pieEntityAt(graph, lines, offset) : null },
}
