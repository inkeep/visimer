import type { Diagram } from '../editor'
import { editRailroad, parseRailroad } from '../railroad'

export const railroad: Diagram = {
  id: 'railroad',
  project(result) {
    const header = result.lines[result.headerIndex]
    result.railroad = parseRailroad(result.code, header.end, header.text)
    if (!result.railroad && result.typeInfo) result.typeInfo = { ...result.typeInfo, capability: 'render' }
  },
  compile({ railroad, code }, op) {
    if (!railroad || (op.type !== 'railroad.setTerminal' && op.type !== 'railroad.addAlternative')) return null
    const edits = editRailroad(code, railroad, op.id, op.value, op.type === 'railroad.addAlternative')
    const item = railroad.terminals.find(item => item.id === op.id)
    return edits && { edits, ...(op.type === 'railroad.addAlternative' && item ? { created: [op.id.replace(/:\d+$/, `:${item.count}`)] } : {}) }
  },
  matchesLabel(op, result) {
    if (op.type === 'railroad.setTerminal') return result.railroad?.terminals.find(item => item.id === op.id)?.value === op.value
    if (op.type === 'railroad.addAlternative') return !!result.railroad?.terminals.some(item => item.value === op.value)
    return false
  },
  spans({ railroad }, id) {
    const item = railroad?.terminals.find(item => item.id === id)
    return item ? [{ start: item.start, end: item.end }] : []
  },
  at({ railroad }, offset) {
    return railroad?.terminals.find(item => offset >= item.start && offset < item.end)?.id ?? null
  },
}
