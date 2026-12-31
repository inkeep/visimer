import { yaml as engine } from '@visimer/core/diagrams/yaml'
import type { CanvasDiagram, DiagramActions } from '../diagram'
import { ICONS } from '../icons'
import { correlateJson } from '../json'
import { requestJsonProperty } from '../json-property'

const actions: DiagramActions = (view, id, rename) => {
  const { editor } = view
  const node = editor.result.yaml?.nodes.find(node => `json:${node.path}` === id)
  if (!node) return []
  const available = () => {
    if (!view.svg?.isConnected) return false
    const owners = [...view.svg.querySelectorAll('g.json-row, g.json-box')].filter(element => element.getAttribute('data-ast') === node.path)
    return owners.length > 0 && !owners.some(element => element.querySelector('.json-collapsed'))
  }
  if (!available()) return []
  if (node.kind === 'array') {
    const op = { type: 'yaml.addItem' as const, path: node.path, value: 'New item' }
    return editor.preview(op) ? [{ icon: ICONS.listPlus, title: 'Add item', onClick: () => { if (available()) view.addAndEdit(op) } }] : []
  }
  if (node.kind !== 'object') return node.editable && (node.kind !== 'string' || !!node.value) ? [rename] : []
  let probe = 'newProperty'
  for (let n = 2; node.keys?.includes(probe); n++) probe = `newProperty${n}`
  const add = (key: string) => ({ type: 'yaml.addProperty' as const, path: node.path, key, value: 'New value' })
  if (!editor.preview(add(probe))) return []
  return [{
    icon: ICONS.branchPlus,
    title: 'Add property',
    onClick: () => {
      const source = editor.code
      view.openPrompt((host, closed) => requestJsonProperty(
        host,
        cancel => {
          const offChange = editor.on('change', cancel)
          const offSelection = editor.on('selectionChange', event => {
            if (event.entityIds.length !== 1 || event.entityIds[0] !== id) cancel()
          })
          return () => { offChange(); offSelection() }
        },
        key => node.keys?.includes(key) ? 'A property with this name already exists.'
          : available() && !view.isReadOnly() && editor.code === source && editor.preview(add(key))
            ? null : 'This property cannot be added safely. Check the name and try again.',
        key => view.addAndEdit(add(key)),
        closed,
        'Add YAML property',
      ))
    },
  }]
}

export const yaml: CanvasDiagram = {
  engine,
  actions,
  correlate: (svg, parsed, renderer) => renderer.id === 'mermaid' && parsed.yaml ? correlateJson(svg, parsed) : null,
}
