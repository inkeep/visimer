import { ICONS } from '../icons'
import { classDiagram as engine } from '@visimer/core/diagrams/class'
import { correlateClass } from '../correlate'
import type { CanvasDiagram, DiagramActions } from '../diagram'

const actions: DiagramActions = (view, id, rename, del) => {
  if (view.editor.result.classGraph && id.startsWith('class:')) {
    const c = view.editor.result.classGraph.classById.get(id.slice(6))
    if (!c) return []
    const annotations = ['interface', 'abstract', 'service', 'enumeration'] as const
    return [
      {
        icon: ICONS.listPlus,
        title: 'Add member',
        onClick: () => {
          view.dispatch({ type: 'cl.addMember', id: c.id, text: '+attribute' })
        },
      },
      {
        icon: ICONS.braces,
        title: 'Annotation',
        panel: {
          title: 'Annotation',
          items: [
            ...annotations.map((a) => ({
              glyph: a,
              title: `<<${a}>>`,
              onClick: () => view.dispatch({ type: 'cl.setAnnotation', id: c.id, annotation: a }),
            })),
            {
              glyph: 'none',
              title: 'Remove annotation',
              onClick: () => view.dispatch({ type: 'cl.setAnnotation', id: c.id, annotation: null }),
            },
          ],
        },
      },
      {
        icon: ICONS.stickyNote,
        title: 'Add note',
        onClick: () => view.dispatch({ type: 'cl.addNoteFor', id: c.id }),
      },
      { icon: ICONS.pencil, title: 'Rename class', onClick: () => view.editLabel() },
      del,
    ]
  }
  if (view.editor.result.classGraph && id.startsWith('rel:')) {
    const r = view.editor.result.classGraph.relations.find((rr) => rr.entityId === id)
    if (!r) return []
    const kinds: Array<{ op: string; g: string; t: string }> = [
      { op: '<|--', g: '◁—', t: 'inheritance' },
      { op: '*--', g: '◆—', t: 'composition' },
      { op: 'o--', g: '◇—', t: 'aggregation' },
      { op: '-->', g: '—▶', t: 'association' },
      { op: '--', g: '——', t: 'link (solid)' },
      { op: '..>', g: '⋯▶', t: 'dependency' },
      { op: '..|>', g: '⋯▷', t: 'realization' },
      { op: '..', g: '⋯⋯', t: 'link (dashed)' },
    ]
    return [
      {
        icon: ICONS.arrowRight,
        title: 'Relation type',
        panel: {
          title: 'Relation type',
          items: kinds.map((k) => ({
            glyph: k.g,
            title: k.t,
            selected: r.stmt.op === k.op,
            onClick: () =>
              view.dispatch({ type: 'cl.setRelationType', relId: id, op: k.op as never }),
          })),
        },
      },
      {
        icon: ICONS.arrowLeftRight,
        title: 'Reverse direction',
        onClick: () => view.dispatch({ type: 'cl.reverseRelation', relId: id }),
      },
      {
        glyph: '1:1',
        title: 'Cardinality (e.g. 1, 0..1, 1..*, *)',
        onClick: () => {
          const current = `${r.stmt.sourceCard ?? ''}:${r.stmt.targetCard ?? ''}`
          view.editValue(current, (v) => {
            const [src = '', tgt = '', extra] = v.split(':')
            if (extra !== undefined) return null
            return [
              { type: 'cl.setCardinality', relId: id, side: 'source', value: src.trim() || null },
              { type: 'cl.setCardinality', relId: id, side: 'target', value: tgt.trim() || null },
            ]
          })
        },
      },
      rename,
      del,
    ]
  }
  return []
}

export const classDiagram: CanvasDiagram = {
  engine,
  actions,
  correlate: (svg, { classGraph }) => classGraph && correlateClass(svg, classGraph),
}
