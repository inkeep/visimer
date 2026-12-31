import type { Diagram } from '../editor'
import { addJsonProperty, editJsonScalar, jsonKeyPath, parseJsonDiagram } from '../json'

export const json: Diagram = {
  id: 'json',
  project(result) {
    const header = result.lines[result.headerIndex]
    result.json = parseJsonDiagram(result.code, header.end + 1, header.text)
    if (!result.json && result.typeInfo) result.typeInfo = { ...result.typeInfo, capability: 'render' }
  },
  compile({ json, code }, op) {
    if (op.type !== 'json.setScalar' && op.type !== 'json.addProperty') return null
    const node = json?.nodes.find(node => node.path === op.path)
    if (!node) return null
    if (op.type === 'json.setScalar') {
      const edits = editJsonScalar(code, node, op.value)
      return edits && { edits }
    }
    const edits = addJsonProperty(code, node, op.key, op.value)
    return edits && { edits, created: [`json:${jsonKeyPath(op.path, op.key)}`] }
  },
  matchesLabel(op, result) {
    if (op.type === 'json.setScalar') {
      const node = result.json?.nodes.find(node => node.path === op.path)
      if (!node || typeof op.value !== 'string') return false
      const raw = result.code.slice(node.start, node.end)
      return node.kind === 'string' ? JSON.parse(raw) === op.value : raw === op.value
    }
    if (op.type === 'json.addProperty') {
      const path = jsonKeyPath(op.path, op.key)
      const node = result.json?.nodes.find(node => node.path === path)
      return !!node && node.kind === 'string' && JSON.parse(result.code.slice(node.start, node.end)) === op.value
    }
    return false
  },
  spans({ json }, id) {
    const node = json?.nodes.find(node => `json:${node.path}` === id)
    return node ? [{ start: node.start, end: node.end }] : []
  },
  at({ json }, offset) {
    const node = json?.nodes.filter(node => offset >= node.start && offset < node.end).at(-1)
    return node ? `json:${node.path}` : null
  },
}
