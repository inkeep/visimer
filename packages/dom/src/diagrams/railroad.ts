import { railroad as engine } from '@visimer/core/diagrams/railroad'
import type { CanvasDiagram } from '../diagram'
import { ICONS } from '../icons'
import { uniqueBy } from '../correlate'

export const railroad: CanvasDiagram = {
  engine,
  actions(view, id, rename) {
    const values = new Set(view.editor.result.railroad?.terminals.map(item => item.value))
    let value = 'New terminal'
    for (let n = 2; values.has(value); n++) value = `New terminal ${n}`
    const add = { type: 'railroad.addAlternative' as const, id, value }
    return view.editor.preview(add) ? [rename, { icon: ICONS.branchPlus, title: 'Add alternative', onClick: () => view.addAndEdit(add) }] : [rename]
  },
  correlate(svg, parsed, renderer) {
    if (renderer.id !== 'mermaid' || !parsed.railroad) return null
    const nodes = new Map<string, Element>()
    const boxes = uniqueBy(svg.querySelectorAll('g.railroad-terminal'), element => element.querySelector('text')?.textContent ?? null)
    const source = uniqueBy(parsed.railroad.terminals, item => item.value)
    const failed: string[] = []
    for (const item of parsed.railroad.terminals) {
      const box = boxes.get(item.value)
      if (!box || source.get(item.value) !== item) { failed.push(item.id); continue }
      box.setAttribute('data-mw-entity', item.id)
      nodes.set(item.id, box)
    }
    return { nodes, failed, edges: new Map(), edgeLabels: new Map() }
  },
}
