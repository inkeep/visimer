import { keyList } from '../er/attribute'
import type { Diagram } from '../editor'
import { buildErGraph, erEntitySpans, erEntityAt } from '../er/graph'
import { compileErOp, type ErOp } from '../er/ops'

export const er: Diagram = {
  id: 'er',
  project(result) { result.er = buildErGraph(result.lines, result.headerIndex) },
  compile({ code, lines, er: graph }, op) {
    if (!graph || !op.type.startsWith('er.')) return null
    return compileErOp({ code, lines, graph }, op as ErOp)
  },
  matchesLabel(op, result, compiled) {
    const { er } = result
    const created = compiled.created?.[0]
    switch (op.type) {
      case 'er.addEntity':
        return op.name === undefined || er?.entities.find(e => e.entityId === created)?.label === op.name
      case 'er.connect':
        return op.label === undefined || er?.relations.find(r => r.entityId === created)?.label === op.label
      case 'er.renameEntity':
        return (er?.entityById.get(op.id) ?? er?.entityById.get(op.name))?.label === op.name
      case 'er.setAttributeCell':
        return er?.entityById.get(op.id)?.attributes.find(a => a.lineIndex === op.attrLine)?.cells?.[op.cell] === (op.cell === 'key' ? keyList(op.value) : op.value)
      case 'er.setRelationLabel':
        return er?.relations.find(r => r.entityId === op.relId)?.label === op.label
      default:
        return true
    }
  },
  spans({ er: graph, lines }, id) { return graph ? erEntitySpans(graph, lines, id) : [] },
  at({ er: graph, lines }, offset) { return graph ? erEntityAt(graph, lines, offset) : null },
}
