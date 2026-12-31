import { json as engine } from '@visimer/core/diagrams/json'
import type { CanvasDiagram, DiagramActions } from '../diagram'
import { ICONS } from '../icons'
import { correlateJson } from '../json'
import { requestJsonProperty } from '../json-property'

const actions: DiagramActions = (view, id, rename) => {
  const { editor } = view
  const node = editor.result.json?.nodes.find(node => `json:${node.path}` === id)
  if (!node) return []
  if (node.kind !== 'object') {
    if (node.kind === 'null' || node.kind === 'array' || (node.kind === 'string' && JSON.parse(editor.code.slice(node.start, node.end)) === '')) return []
    return [rename]
  }
  const row = [...view.svg?.querySelectorAll('g.json-row') ?? []].find(element => element.getAttribute('data-ast') === node.path)
  if (row?.querySelector('.json-collapsed')) return []
  let probe = 'newProperty'
  for (let n = 2; node.keys?.includes(probe); n++) probe = `newProperty${n}`
  const add = (key: string) => ({ type: 'json.addProperty' as const, path: node.path, key, value: 'New value' })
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
          : !view.isReadOnly() && editor.code === source && editor.preview(add(key))
            ? null : 'This property cannot be added safely. Check the name and try again.',
        key => view.addAndEdit(add(key)),
        closed,
      ))
    },
  }]
}

export const json: CanvasDiagram = {
  engine,
  actions,
  correlate: (svg, parsed, renderer) => renderer.id === 'mermaid' && parsed.json ? correlateJson(svg, parsed) : null,
}
