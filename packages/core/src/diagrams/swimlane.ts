import { flowchart } from './flowchart'
import { compileSwimlaneOp, type SwimlaneOp } from '../flowchart/swimlane'

export { hasAmbiguousSwimlaneGroups } from '../flowchart/swimlane'

export const swimlane = {
  ...flowchart,
  id: 'swimlane',
  compile(result: Parameters<typeof flowchart.compile>[0], op: Parameters<typeof flowchart.compile>[1]) {
    if (op.type.startsWith('swimlane.')) {
      const { code, lines, flowchart: graph } = result
      return graph ? compileSwimlaneOp({ code, lines, graph }, op as SwimlaneOp) : null
    }
    return flowchart.compile(result, op)
  },
}
