import { flowchart } from './flowchart'
import { compileAgentflowOp } from '../flowchart/agentflow'
import type { Diagram } from '../editor'
export { hasUnreadAgentflowEdges } from '../flowchart/agentflow-safety'

export const agentflow: Diagram = {
  ...flowchart,
  id: 'agentflow',
  compile: compileAgentflowOp,
  at(result, offset) {
    const group = result.flowchart?.subgraphs.find(item => {
      const line = result.lines[item.openLine]
      return offset >= line.start + line.indent.length && offset <= line.end
    })
    return group?.entityId ?? flowchart.at(result, offset)
  },
}
