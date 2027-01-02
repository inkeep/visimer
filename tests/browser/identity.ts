const items = (first: number, ...ids: string[]) =>
  Object.fromEntries(ids.map((id, index) => ['item:' + (first + index), id]))

const labels: Record<string, Record<string, string>> = {
  sequence: {
    'event:3': 'm:Alice>Bob',
    'event:5': 'm:Bob>Alice',
    'event:7': 'm:Bob>Alice#2',
    'event:9': 'm:Bob>Alice#3',
  },
  gantt: { 'task:4': 'a1', 'task:5': 'task1', 'task:7': 'task2', 'task:8': 'task3' },
  pie: {
    'slice:2': 'slice:Calcium',
    'slice:3': 'slice:Potassium',
    'slice:4': 'slice:Magnesium',
    'slice:5': 'slice:Iron',
  },
  journey: items(2, 's:Go to work', 't:1', 't:2', 't:3', 's:Go home', 't:4', 't:5'),
  quadrant: items(8, 'Campaign A', 'Campaign B', 'Campaign C'),
  requirement: {
    ...items(1, 'test_req', 'test_req', 'test_req', 'test_req', 'test_req'),
    ...items(7, 'test_entity', 'test_entity'),
  },
  gitgraph: { 'item:1': 'Init', 'item:2': 'c#1', 'item:3': 'develop', 'item:5': 'c#2', 'item:6': 'c#3', 'item:7': 'main', 'item:9': 'c#4' },
  c4: items(2, 'customerA', 'SystemAA', 'SystemE', 'customerA->SystemAA', 'SystemAA->SystemE'),
  mindmap: items(
    1,
    'n:root',
    'n:Parsing',
    'n:Lossless CST',
    'n:Statement classifier',
    'n:Editing',
    'n:Semantic ops',
    'n:Minimal diffs',
    'n:Rendering',
    'n:Mermaid SVG',
    'n:Interaction overlay',
  ),
  timeline: items(2, 'ev:1.1', 'ev:2.1', 'ev:2.2', 'ev:3.1', 'ev:4.1'),
  architecture: {
    'item:1': 'group:api',
    ...items(3, 'service:db', 'service:disk1', 'service:disk2', 'service:server'),
  },
  sankey: items(
    1,
    "link:Agricultural 'waste'->Bio-conversion",
    'link:Bio-conversion->Liquid',
    'link:Bio-conversion->Losses',
    'link:Bio-conversion->Solid',
    'link:Bio-conversion->Gas',
  ),
  xychart: items(1, 'title'),
  block: { 'item:2': 'db', ...items(5, 'A', 'B', 'C'), 'item:10': 'D' },
  packet: items(1, '0-15', '16-31', '32-63', '64-95'),
  kanban: items(1, 'n:Todo', 'n:Create Documentation', 'n:docs', 'n:In progress', 'n:id6', 'n:id9', 'n:id8'),
  radar: items(2, 'axis:m', 'axis:h', 'curve:alice', 'curve:bob'),
  treemap: items(
    1,
    'node:Products',
    'node:Products/Electronics',
    'node:Products/Electronics/Phones',
    'node:Products/Electronics/Laptops',
    'node:Products/Furniture',
    'node:Products/Furniture/Chairs',
    'node:Products/Furniture/Tables',
  ),
}

export const firstOnRow: Record<string, string> = {
  'axis:s': 'axis:m', 'axis:e': 'axis:m', 'axis:g': 'axis:h', 'axis:a': 'axis:h',
}

export function expectedIdentity(type: string, entity: string) {
  const edge = /^(edge|rel|trans|erel):(.+)->(.+)#0$/.exec(entity)
  if (edge) {
    const [, , source, target] = edge
    return 'e:' + (source === '[*]' ? '[*]start' : source) + '>' + (target === '[*]' ? '[*]end' : target)
  }
  return labels[type]?.[entity] ?? entity.split(':')[1]
}

export function correlations(elements: Element[]) {
  return elements.map((el) => {
    const entity = el.getAttribute('data-mw-entity') ?? ''
    const owner =
      el.closest('[data-ast], [data-id]') ?? (el.matches('text.packetLabel') ? el.previousElementSibling : null)
    const id = owner?.getAttribute('data-id')
    const ast = owner?.getAttribute('data-ast')
    const edge =
      id && owner?.classList.contains('edgeLabel')
        ? el.closest('svg')?.querySelector(`[data-ast^="e:"][data-id="${CSS.escape(id)}"]`)
        : null
    const key = edge?.getAttribute('data-ast') ?? ast
    const identity = key?.startsWith('e:') || (owner?.classList.contains('commit-bullet') && key?.startsWith('c#')) ? key : (id ?? key)
    return { entity, identity, source: el.hasAttribute('data-mw-source'), sink: (el.closest('.node-labels') !== null || el.matches('g.node')) && el.hasAttribute('data-mw-value'), exists: window.canvas.editor.entityExists(entity) }
  })
}
