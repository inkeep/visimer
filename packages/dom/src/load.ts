import type { CanvasDiagram, LoadDiagram } from './diagram'

const loaders: ReadonlyMap<string, () => Promise<CanvasDiagram>> = new Map([
  ['flowchart', () => import('./diagrams/flowchart').then(m => m.flowchart)],
  ['swimlane', () => import('./diagrams/swimlane').then(m => m.swimlane)],
  ['sequence', () => import('./diagrams/sequence').then(m => m.sequence)],
  ['state', () => import('./diagrams/state').then(m => m.state)],
  ['class', () => import('./diagrams/class').then(m => m.classDiagram)],
  ['er', () => import('./diagrams/er').then(m => m.er)],
  ['pie', () => import('./diagrams/pie').then(m => m.pie)],
  ['gantt', () => import('./diagrams/gantt').then(m => m.gantt)],
  ['json', () => import('./diagrams/json').then(m => m.json)],
  ['yaml', () => import('./diagrams/yaml').then(m => m.yaml)],
  ['journey', () => import('./diagrams/lineItems').then(m => m.journey)],
  ['quadrant', () => import('./diagrams/lineItems').then(m => m.quadrant)],
  ['requirement', () => import('./diagrams/lineItems').then(m => m.requirement)],
  ['gitgraph', () => import('./diagrams/lineItems').then(m => m.gitgraph)],
  ['c4', () => import('./diagrams/lineItems').then(m => m.c4)],
  ['mindmap', () => import('./diagrams/lineItems').then(m => m.mindmap)],
  ['timeline', () => import('./diagrams/lineItems').then(m => m.timeline)],
  ['sankey', () => import('./diagrams/lineItems').then(m => m.sankey)],
  ['xychart', () => import('./diagrams/lineItems').then(m => m.xychart)],
  ['block', () => import('./diagrams/lineItems').then(m => m.block)],
  ['packet', () => import('./diagrams/lineItems').then(m => m.packet)],
  ['kanban', () => import('./diagrams/lineItems').then(m => m.kanban)],
  ['architecture', () => import('./diagrams/lineItems').then(m => m.architecture)],
  ['radar', () => import('./diagrams/lineItems').then(m => m.radar)],
  ['treemap', () => import('./diagrams/lineItems').then(m => m.treemap)],
  ['treeview', () => import('./diagrams/lineItems').then(m => m.treeview)],
  ['ishikawa', () => import('./diagrams/lineItems').then(m => m.ishikawa)],
  ['usecase', () => import('./diagrams/lineItems').then(m => m.usecase)],
])

export const loadDiagram: LoadDiagram = id => loaders.get(id)?.()
