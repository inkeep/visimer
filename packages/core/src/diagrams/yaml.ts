import type { Diagram } from '../editor'
import { jsonKeyPath } from '../json'
import { addYamlPart, editYamlScalar, parseYamlDiagram } from '../yaml'

export const yaml: Diagram = {
  id: 'yaml',
  project(result) {
    const header = result.lines[result.headerIndex]
    result.yaml = parseYamlDiagram(result.code, header.end + 1, header.text)
    if (!result.yaml && result.typeInfo) result.typeInfo = { ...result.typeInfo, capability: 'render' }
  },
  compile({ yaml, code }, op) {
    if (op.type !== 'yaml.setScalar' && op.type !== 'yaml.addProperty' && op.type !== 'yaml.addItem') return null
    const node = yaml?.nodes.find(node => node.path === op.path)
    if (!node) return null
    const edits = op.type === 'yaml.setScalar' ? editYamlScalar(code, node, op.value)
      : addYamlPart(code, node, op.type === 'yaml.addProperty' ? op.key : null, op.value)
    const path = op.type === 'yaml.addProperty' ? jsonKeyPath(op.path, op.key)
      : op.type === 'yaml.addItem' ? `${op.path}[${node.count}]` : ''
    return edits ? { edits, ...(path ? { created: [`json:${path}`] } : {}) } : null
  },
  matchesLabel(op, result, compiled, before) {
    if (op.type !== 'yaml.setScalar' && op.type !== 'yaml.addProperty' && op.type !== 'yaml.addItem') return false
    if (!before.yaml || !result.yaml) return false
    const added = op.type === 'yaml.setScalar' ? 0 : 1
    if (result.yaml.nodes.length !== before.yaml.nodes.length + added) return false
    const after = new Map(result.yaml.nodes.map(node => [node.path, node]))
    if (before.yaml.nodes.some(old => {
      const node = after.get(old.path)
      return !node || node.kind !== old.kind || (op.type !== 'yaml.setScalar' || old.path !== op.path) && node.value !== old.value
    })) return false
    if (op.type === 'yaml.setScalar') {
      const node = after.get(op.path)
      return !!node && node.editable && (node.kind === 'boolean' ? node.value === op.value.toLowerCase() : node.value === op.value)
    }
    const path = op.type === 'yaml.addProperty' ? jsonKeyPath(op.path, op.key) : compiled.created?.[0]?.slice(5)
    const node = path && after.get(path)
    return !!node && node.kind === 'string' && node.value === op.value
  },
  spans({ yaml }, id) {
    const node = yaml?.nodes.find(node => `json:${node.path}` === id)
    return node ? [{ start: node.start, end: node.end }] : []
  },
  at({ yaml }, offset) {
    const node = yaml?.nodes.filter(node => offset >= node.start && offset < node.end).at(-1)
    return node ? `json:${node.path}` : null
  },
}
