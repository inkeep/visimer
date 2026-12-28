export type CaptionBounds = Pick<DOMRect, 'left' | 'top' | 'bottom' | 'right'>

export function captionFrame(target: CaptionBounds | string) {
  const input = document.activeElement
  const selection = getSelection()
  const held = document.querySelector('main [data-mw-held-caret]')
  const frame = held ?? input
  const card = typeof target === 'string'
    ? document.querySelector(`main [data-mw-entity="${CSS.escape(target)}"]`)?.closest('.pele-card, g.node')
    : null
  const bounds = typeof target === 'string' ? (card?.querySelector('rect') ?? card)?.getBoundingClientRect() : target
  const caret = held?.getBoundingClientRect() ??
    (selection?.rangeCount && selection.isCollapsed ? selection.getRangeAt(0).getBoundingClientRect() : null)
  const inside = (r: DOMRect) => !!bounds && r.height > 0 && r.left >= bounds.left - 1 &&
    r.right <= bounds.right + 1 && r.top >= bounds.top - 1 && r.bottom <= bounds.bottom + 1
  const editor = !!frame && frame.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && inside(frame.getBoundingClientRect())
  if (editor && caret && inside(caret)) return null
  return { editor, caret, bounds, box: frame?.getBoundingClientRect(), held: !!held, value: input?.textContent?.slice(-24) }
}

export function labelCenters() {
  const { flowchart, er, classGraph, gantt, state, pie, sequence, lineItems } = window.canvas.editor.result
  const graph = document.querySelector('main .mw-svg-host > svg')!
  const ids = new Set([...graph.querySelectorAll('[data-mw-entity]')].map(el => el.getAttribute('data-mw-entity')))
  const labels: { id: string; text: string; value: string }[] = []
  function add(id: string, text?: string | null, value = text) {
    if (text && value && text.trim() && ids.has(id)) labels.push({ id, text, value })
  }
  for (const node of flowchart?.nodes ?? []) add(node.entityId, node.label)
  for (const edge of flowchart?.edges ?? []) add(edge.entityId, edge.label)
  for (const group of flowchart?.subgraphs ?? []) add(group.entityId, group.title ?? group.id)
  for (const entity of er?.entities ?? []) {
    add(entity.entityId, entity.label)
    for (const attr of entity.attributes) for (const value of Object.values(attr.cells ?? {})) add(entity.entityId, value)
  }
  for (const rel of er?.relations ?? []) add(rel.entityId, rel.label)
  for (const cls of classGraph?.classes ?? []) {
    add(cls.entityId, cls.label)
    for (const member of cls.members) add(cls.entityId, member.displayText)
  }
  for (const rel of classGraph?.relations ?? []) add(rel.entityId, rel.label)
  for (const task of gantt?.tasks ?? []) add(task.entityId, task.name)
  for (const vertex of state?.states ?? []) add(vertex.entityId, vertex.label)
  for (const transition of state?.transitions ?? []) add(transition.entityId, transition.label)
  for (const slice of pie?.slices ?? []) add(slice.entityId, slice.label, String(slice.value))
  for (const actor of sequence?.participants ?? []) add(actor.entityId, actor.label)
  for (const event of sequence?.events ?? []) add(event.entityId, event.stmt.text)
  for (const item of lineItems?.items ?? []) {
    if (lineItems?.typeId === 'sankey' && labels.some(l => l.text === item.label)) continue
    add(item.entityId, item.label)
  }
  const elements = [...graph.querySelectorAll('text, p, div.label, .html-label, span.nodeLabel, span.edgeLabel')]
    .filter(el => !el.querySelector('p, text, .html-label') && el.getBoundingClientRect().width > 0)
  const normalize = (text: string) => text.replace(/\s+/g, '').replace(/\):/g, ')')
  const seen = new Set<Element>()
  return labels.map(label => {
    const matches = elements.filter(el => {
      const text = normalize(el.textContent ?? '')
      if (!text || seen.has(el)) return false
      const expected = normalize(label.text)
      return text === expected || ((pie || lineItems?.typeId === 'sankey') && text.startsWith(expected)) ||
        el.matches('.pele-card .pele-label, .pele-column > .pele-cluster-label') && expected.startsWith(text)
    })
    const target = matches.find(el => el.closest('[data-mw-entity]')?.getAttribute('data-mw-entity') === label.id) ?? matches[0]
    if (!target) throw Error('Missing visible label: ' + JSON.stringify(label))
    seen.add(target)
    const b = target.getBoundingClientRect()
    const x = b.left + b.width / 2
    const y = b.top + b.height / 2
    const card = target.closest('.pele-card')
    const area = (card?.querySelector('rect') ?? target).getBoundingClientRect()
    return { ...label, x, y, bounds: { left: area.left, top: area.top, bottom: area.bottom, right: area.right }, hit: document.elementFromPoint(x, y)?.outerHTML.slice(0, 75) }
  })
}
