import mermaid from 'mermaid13'
import type { ParseResult } from '../src'

const at = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined
const list = (value: unknown, key: string): unknown[] => {
  const found = at(value, key)
  return Array.isArray(found) ? found : []
}
const str = (value: unknown, key: string) => {
  const found = at(value, key)
  return typeof found === 'string' || typeof found === 'boolean' || typeof found === 'number' ? String(found) : ''
}

export const tag = (id: string) => `<${id}>`
const when = (text: string, fact: string) => (text ? [fact] : [])
const looks = (item: unknown, id: string) => [
  ...new Set(list(item, 'classes').filter((name) => name !== 'default').map((name) => `${tag(id)} is ${name}`)),
  ...list(item, 'styles').map((style) => `${tag(id)} styled ${style}`),
  ...when(str(item, 'link'), `${tag(id)} opens ${str(item, 'link')}`),
  ...when(str(item, 'haveCallback'), `${tag(id)} calls`),
]
const label = (from: string, to: string, text: string) => when(text, `${tag(from)} -> ${tag(to)} reads ${text}`)

const readers: Record<string, (model: unknown) => string[]> = {
  class: (model) => [
    ...list(model, 'classes').flatMap((item) => {
      const id = str(item, 'id')
      return [
        tag(id),
        ...when(str(item, 'type'), `${tag(id)} of ${str(item, 'type')}`),
        ...(str(item, 'label') === id ? [] : [`${tag(id)} reads ${str(item, 'label')}`]),
        ...list(item, 'annotations').map((name) => `${tag(id)} as ${name}`),
        ...[...list(item, 'attributes'), ...list(item, 'methods')].map((member) => `${tag(id)} has ${str(member, 'visibility')}${str(member, 'name')}`),
        ...looks(item, id),
      ]
    }),
    ...list(model, 'relations').flatMap((relation) => {
      const [start, end] = [at(relation, 'start'), at(relation, 'end')]
      const [from, to] = [str(start, 'id'), str(end, 'id')]
      return [
        `${tag(from)} -> ${tag(to)}`,
        `${tag(from)} ${str(start, 'type')}-${str(relation, 'line')}-${str(end, 'type')} ${tag(to)}`,
        ...when(str(start, 'multiplicity'), `${str(start, 'multiplicity')} at ${tag(from)} of ${tag(to)}`),
        ...when(str(end, 'multiplicity'), `${str(end, 'multiplicity')} at ${tag(to)} of ${tag(from)}`),
        ...label(from, to, str(relation, 'label')),
      ]
    }),
    ...list(model, 'notes').map((note) => `${tag(str(note, 'class'))} noted ${str(note, 'text')}`),
  ],
  er: (model) => [
    ...list(model, 'entities').flatMap((item) => {
      const id = str(item, 'name')
      return [
        tag(id),
        ...when(str(item, 'alias'), `${tag(id)} reads ${str(item, 'alias')}`),
        ...list(item, 'attributes').map((row) => `${tag(id)} has ${str(row, 'type')} ${str(row, 'name')} ${list(row, 'keys')}`),
        ...looks(item, id),
      ]
    }),
    ...list(model, 'relationships').flatMap((relation) => {
      const [start, end] = [at(relation, 'from'), at(relation, 'to')]
      const [from, to] = [str(start, 'name'), str(end, 'name')]
      return [
        `${tag(from)} -> ${tag(to)}`,
        `${tag(from)} ${str(start, 'cardinality')}-${str(relation, 'identifying')}-${str(end, 'cardinality')} ${tag(to)}`,
        ...label(from, to, str(relation, 'label')),
      ]
    }),
  ],
  state: (model) => {
    const ends = new Set(list(model, 'states').filter((item) => /^(?:start|end)$/.test(str(item, 'kind'))).map((item) => str(item, 'id')))
    const name = (id: string) => (ends.has(id) ? '[*]' : id)
    return [
      ...list(model, 'states').filter((item) => !ends.has(str(item, 'id'))).flatMap((item) => {
        const id = str(item, 'id')
        return [
          tag(id),
          ...(str(item, 'kind') === 'plain' ? [] : [`${tag(id)} as ${str(item, 'kind')}`]),
          ...when(str(item, 'parent'), `${tag(id)} in ${tag(str(item, 'parent'))}`),
          ...list(item, 'descriptions').map((text) => `${tag(id)} reads ${text}`),
          ...looks(item, id),
        ]
      }),
      ...list(model, 'transitions').flatMap((item) => {
        const [from, to] = [name(str(item, 'from')), name(str(item, 'to'))]
        return [`${tag(from)} -> ${tag(to)}`, ...label(from, to, str(item, 'label'))]
      }),
      ...list(model, 'notes').map((note) => `${tag(str(note, 'target'))} noted ${str(note, 'text')}`),
      ...list(model, 'links').map((link) => `${tag(str(link, 'id'))} opens ${str(link, 'url')}`),
    ]
  },
  flowchart: (model) => {
    const groups = new Set(list(model, 'subgraphs').map((group) => str(group, 'id')))
    return [
      ...list(model, 'vertices').filter((item) => !groups.has(str(item, 'id'))).flatMap((item) => {
        const id = str(item, 'id')
        return [
          tag(id),
          ...(str(item, 'text') === id ? [] : [`${tag(id)} reads ${str(item, 'text')}`]),
          ...when(str(item, 'type'), `${tag(id)} as ${str(item, 'type')}`),
          ...looks(item, id),
        ]
      }),
      ...list(model, 'edges').flatMap((edge) => {
        const [from, to] = [str(edge, 'start'), str(edge, 'end')]
        return [
          `${tag(from)} -> ${tag(to)}`,
          `${tag(from)} ${str(edge, 'type')}-${str(edge, 'stroke')} ${tag(to)}`,
          ...list(edge, 'style').map((style) => `${tag(from)} ${style} ${tag(to)}`),
          ...label(from, to, str(edge, 'text')),
        ]
      }),
      ...list(model, 'subgraphs').map((group) => `group ${tag(str(group, 'id'))} holds ${list(group, 'nodes').map((id) => tag(String(id)))}`),
    ]
  },
  sequence: (model) => {
    const statements = (parent: unknown): string[] => list(parent, 'statements').flatMap((item) => {
      if (str(item, 'kind') === 'message') {
        const [from, to] = [str(item, 'from'), str(item, 'to')]
        return [`${tag(from)} -> ${tag(to)}`, `${tag(from)} ${str(item, 'arrow')} ${str(item, 'activation')} ${tag(to)}`, ...label(from, to, str(item, 'text'))]
      }
      if (str(item, 'kind') === 'note') return [`${list(item, 'participants').map((id) => tag(String(id)))} noted ${str(item, 'text')}`]
      if (str(item, 'kind') === 'activation') return [`${tag(str(item, 'participant'))} active ${str(item, 'active')}`]
      return [str(item, 'fragment'), ...list(item, 'sections').flatMap(statements)]
    })
    return [
      ...list(model, 'participants').flatMap((item) => {
        const id = str(item, 'id')
        return [
          tag(id),
          ...(str(item, 'label') === id ? [] : [`${tag(id)} reads ${str(item, 'label')}`]),
          ...(str(item, 'kind') === 'participant' ? [] : [`${tag(id)} as ${str(item, 'kind')}`]),
          ...when(at(item, 'links') ? 'yes' : '', `${tag(id)} opens links`),
          ...when(str(item, 'destroyedBy'), `${tag(id)} ends`),
        ]
      }),
      ...statements(model),
    ]
  },
  requirement: (model) => [
    ...[...list(model, 'requirements'), ...list(model, 'elements')].flatMap((item) => [tag(str(item, 'name')), ...looks(item, str(item, 'name'))]),
    ...list(model, 'relations').map((item) => `${tag(str(item, 'src'))} -> ${tag(str(item, 'dst'))}`),
  ],
  block: (model) => {
    const blocks = (items: unknown[], parent: string): string[] => items.flatMap((item) => {
      const id = str(item, 'id')
      return [
        tag(id),
        ...when(parent, `${tag(id)} in ${tag(parent)}`),
        ...(str(item, 'label') === id ? [] : [`${tag(id)} reads ${str(item, 'label')}`]),
        ...looks(item, id),
        ...blocks(list(item, 'children'), id),
      ]
    })
    return [
      ...blocks(list(model, 'blocks'), ''),
      ...list(model, 'edges').map((edge) => `${tag(str(edge, 'start'))} -> ${tag(str(edge, 'end'))}`),
    ]
  },
  kanban: (model) => list(model, 'items').flatMap((item) => {
    const id = str(item, 'id')
    return [
      tag(id),
      ...(str(item, 'label') === id ? [] : [`${tag(id)} reads ${str(item, 'label')}`]),
      ...when(str(item, 'parentId'), `${tag(id)} in ${tag(str(item, 'parentId'))}`),
      ...when(str(item, 'priority'), `${tag(id)} ranks ${str(item, 'priority')}`),
    ]
  }),
  architecture: (model) => [
    ...[...list(model, 'groups'), ...list(model, 'services'), ...list(model, 'junctions')].flatMap((item) => {
      const id = str(item, 'id')
      return [
        tag(id),
        ...when(str(item, 'title'), `${tag(id)} reads ${str(item, 'title')}`),
        ...when(str(item, 'in'), `${tag(id)} in ${tag(str(item, 'in'))}`),
      ]
    }),
    ...list(model, 'edges').map((edge) => `${tag(str(edge, 'lhsId'))} -> ${tag(str(edge, 'rhsId'))}`),
  ],
}

export async function drawn(code: string): Promise<string[]> {
  const { diagramType, parse } = await mermaid.prepare(code)
  const kind = Object.keys(readers).find((name) => diagramType.startsWith(name))
  if (!kind) throw Error(`No reader for ${diagramType}`)
  return readers[kind](parse.model).sort()
}

export const connected = (facts: string[]) => facts.filter((fact) => /^<[^>]*>(?: -> <[^>]*>)?$/.test(fact))

export function read({ flowchart, sequence, classGraph, er, state }: ParseResult): string[] | null {
  const groups = new Set(flowchart?.subgraphs.map((group) => group.id))
  const names = flowchart?.nodes.filter((node) => !groups.has(node.id)) ?? sequence?.participants ?? classGraph?.classes ?? er?.entities ?? state?.states
  const edges = flowchart?.edges ?? classGraph?.relations ?? er?.relations ?? state?.transitions
    ?? sequence?.events.flatMap((event) => (event.kind === 'message' ? [event.stmt] : []))
  if (!names || !edges) return null
  return [...names.map((item) => tag(item.id)), ...edges.map((edge) => `${tag(edge.source)} -> ${tag(edge.target)}`)].sort()
}
