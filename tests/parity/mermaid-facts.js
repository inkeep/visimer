import mermaid from 'mermaid'

const decoder = document.createElement('textarea')
const decode = (text) => {
  decoder.innerHTML = text.replace(/(?<!&)#(\w+);/g, (_, name) => (/^\d+$/.test(name) ? `&#${name};` : `&${name};`))
  return decoder.value
}
const norm = (text) => decode(String(text ?? '').replace(/<br\s*\/?>|\\n/gi, ' ').replace(/<\/?(?:b|i|em|strong)>/gi, '')).replace(/\s+/g, ' ').trim().replace(/^`([\s\S]*)`$/, '$1')
const pair = (a, b) => [norm(a), norm(b)].sort().join(' ~ ')
const walk = (nodes, children, visit) => {
  for (const node of nodes ?? []) {
    visit(node)
    walk(children(node), children, visit)
  }
}

const fromModel = {
  flowchart(model) {
    const subgraphs = new Set((model.subgraphs ?? []).map((s) => s.id))
    return {
      node: model.vertices.map((v) => v.id).filter((id) => !subgraphs.has(id)),
      edge: model.edges.map((e) => `${e.start}>${e.end}`),
      subgraph: [...subgraphs],
    }
  },
  sequence(model) {
    const messages = []
    walk(model.statements, (s) => [...(s.statements ?? []), ...(s.sections ?? []).flatMap((section) => section.statements ?? [])], (s) => {
      if (s.kind === 'message') messages.push(`${s.from}>${s.to}`)
    })
    return { participant: model.participants.map((p) => p.id), message: messages }
  },
  class(model) {
    const interfaces = new Map((model.interfaces ?? []).map((i) => [i.id, i.label]))
    const end = (id) => interfaces.get(id) ?? id
    return {
      class: [...new Set([...model.classes.map((c) => c.id), ...interfaces.values()])],
      member: [...model.classes.map((c) => `${c.id}#${(c.attributes?.length ?? 0) + (c.methods?.length ?? 0)}`), ...[...new Set(interfaces.values())].filter((label) => !model.classes.some((c) => c.id === label)).map((label) => `${label}#0`)],
      relation: model.relations.map((r) => pair(end(r.start.id), end(r.end.id))),
    }
  },
  er(model) {
    return {
      entity: model.entities.map((e) => e.name),
      attribute: model.entities.flatMap((e) => (e.attributes ?? []).map((a) => `${e.name}.${a.name}`)),
      relation: model.relationships.map((r) => pair(r.from.name, r.to.name)),
    }
  },
  state(model) {
    const pseudo = new Set(model.states.filter((s) => s.kind === 'start' || s.kind === 'end').map((s) => s.id))
    const id = (s) => (pseudo.has(s) ? '[*]' : s)
    const states = model.states.filter((s) => !pseudo.has(s.id) && s.kind !== 'divider')
    return {
      state: states.map((s) => s.id),
      parent: states.filter((s) => s.parent && !pseudo.has(s.parent)).map((s) => `${s.id}<${s.parent.replace(/:region\d+$/, '')}`),
      description: states.flatMap((s) => (s.descriptions ?? []).map((d) => `${s.id}: ${norm(d)}`)),
      transition: model.transitions.map((t) => `${id(t.from)}>${id(t.to)}`),
      note: (model.notes ?? []).map((n) => `note ${n.target}`),
    }
  },
  gantt(model) {
    return { task: model.tasks.map((t) => norm(t.text)), section: model.sections.map((s) => norm(s.text)) }
  },
  pie(model) {
    return { slice: model.sections.map((s) => norm(s.label)) }
  },
  mindmap: (model) => ({ label: model.nodes.map((n) => norm(n.label)) }),
  kanban: (model) => ({ label: model.items.map((i) => norm(i.label)) }),
  journey: (model) => ({ label: [...(model.title ? [norm(model.title)] : []), ...model.tasks.map((t) => norm(t.name)), ...model.sections.map((s) => norm(s.name))] }),
  timeline: (model) => ({
    label: [...(model.title ? [norm(model.title)] : []), ...(model.sections ?? []).map((s) => norm(s.text)), ...model.periods.flatMap((p) => p.events.length ? p.events.map((e) => norm(e.text)) : [norm(p.text)])],
  }),
  c4: (model) => ({
    label: [...model.elements, ...model.boundaries].map((e) => norm(e.label)),
    relation: model.relations.map((r) => `${r.from}>${r.to}`),
  }),
  architecture: (model) => ({ label: [...model.services, ...model.groups].map((s) => norm(s.title ?? s.id)) }),
  requirement: (model) => ({
    label: [...model.requirements, ...model.elements].map((r) => norm(r.name)),
    relation: model.relations.map((r) => `${r.src}>${r.dst}`),
  }),
  gitgraph: (model) => ({ branch: model.branches.filter((b) => b.name !== model.mainBranch).map((b) => norm(b.name)) }),
  sankey: (model) => ({ link: model.links.map((l) => `${norm(l.source)}>${norm(l.target)}`) }),
  quadrant: (model) => ({ label: model.points.map((p) => norm(p.label?.text ?? p.label)) }),
  packet: (model) => ({ label: model.fields.map((f) => norm(f.label)) }),
  radar: (model) => ({ label: [...model.axes, ...model.curves].map((a) => norm(a.label ?? a.name)) }),
  treemap: (model) => {
    const label = []
    walk(model.roots, (n) => n.children, (n) => label.push(norm(n.name)))
    return { label }
  },
  block: (model) => {
    const label = []
    walk(model.blocks, (b) => b.children, (b) => { if (b.type !== 'space' && b.label) label.push(norm(b.label)) })
    return { label }
  },
}

const kindOf = (type) => {
  if (/^flowchart|^graph/.test(type)) return 'flowchart'
  if (/^sequence/.test(type)) return 'sequence'
  if (/^class/.test(type)) return 'class'
  if (/^er/.test(type)) return 'er'
  if (/^state/.test(type)) return 'state'
  if (/^c4/i.test(type)) return 'c4'
  if (/^requirement/.test(type)) return 'requirement'
  if (/^git/i.test(type)) return 'gitgraph'
  if (/^quadrant/.test(type)) return 'quadrant'
  return type.replace(/-beta$/, '')
}

window.mermaidFacts = async (code) => {
  try {
    const prepared = await mermaid.prepare(code)
    const kind = kindOf(prepared.diagramType)
    const read = fromModel[kind]
    if (!read) return { kind, facts: null }
    return { kind, facts: read(prepared.parse.model) }
  } catch (error) {
    return { error: String(error?.message ?? error).split('\n')[0].slice(0, 160) }
  }
}
window.mermaidPrepares = typeof mermaid.prepare === 'function'
mermaid.initialize({ startOnLoad: false })
