import { labelDisplayText, parse, parseSankeyRow, requirementEnds } from '@visimer/core'

const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", semi: ';', num: '#', colon: ':', nbsp: ' ', eacute: 'é', hearts: '♥' }
const decode = (text) => text.replace(/[&#](#?)(\w+);/g, (whole, hash, name) =>
  hash || /^\d+$/.test(name) ? String.fromCodePoint(Number(name)) : named[name] ?? whole)
const norm = (text) => decode(String(text ?? '').replace(/<br\s*\/?>|\\n/gi, ' ').replace(/<\/?(?:b|i|em|strong)>/gi, '')).replace(/\s+/g, ' ').trim().replace(/^`([\s\S]*)`$/, '$1')
const pair = (a, b) => [norm(a), norm(b)].sort().join(' ~ ')

const lineLabels = (graph) => graph.items.flatMap((item) => (item.label === null ? [] : [norm(item.label)]))

const fromLineItems = {
  sankey: (graph) => ({
    link: graph.items.flatMap((item) => {
      const row = parseSankeyRow(item.text)
      return row ? [`${norm(row.source)}>${norm(row.target)}`] : []
    }),
  }),
  c4: (graph) => {
    const relation = (item) => /^(?:Bi)?Rel\w*\s*\(\s*(?:\d+\s*,\s*(?=[\w.-]+\s*,))?([\w.-]+)\s*,\s*([\w.-]+)/.exec(item.text)
    return {
      label: graph.items.filter((item) => !relation(item)).flatMap((item) => (item.label === null ? [] : [norm(item.label)])),
      relation: graph.items.flatMap((item) => {
        const match = relation(item)
        return match ? [`${match[1]}>${match[2]}`] : []
      }),
    }
  },
  requirement: (graph) => ({
    label: lineLabels(graph),
    relation: graph.items.flatMap((item) => {
      const ends = requirementEnds(item.text)?.map((end) => end.label)
      return ends ? [(item.text.includes('<-') ? ends.reverse() : ends).join('>')] : []
    }),
  }),
  gitgraph: (graph) => ({
    branch: graph.items.flatMap((item) => (/^branch\s/.test(item.text) && item.label !== null ? [norm(item.label)] : [])),
  }),
}

export function coreFacts(code) {
  const result = parse(code)
  const { flowchart, sequence, classGraph, er, state, gantt, pie, lineItems } = result
  if (flowchart) {
    const subgraphs = new Set(flowchart.subgraphs.map((s) => s.id))
    return {
      node: flowchart.nodes.map((n) => n.id).filter((id) => !subgraphs.has(id)),
      edge: flowchart.edges.map((e) => `${e.source}>${e.target}`),
      subgraph: [...subgraphs],
    }
  }
  if (sequence) {
    return {
      participant: sequence.participants.map((p) => p.id),
      message: sequence.events.flatMap((e) => (e.kind === 'message' ? [`${e.stmt.source}>${e.stmt.target}`] : [])),
    }
  }
  if (classGraph) {
    return {
      class: classGraph.classes.map((c) => c.id),
      member: classGraph.classes.map((c) => `${c.id}#${c.members.length}`),
      relation: classGraph.relations.map((r) => pair(r.source, r.target)),
    }
  }
  if (er) {
    return {
      entity: er.entities.map((e) => e.id),
      attribute: er.entities.flatMap((e) => e.attributes.map((a) => `${e.id}.${a.cells?.name.replace(/^`(.*)`$/, "$1") ?? norm(a.text)}`)),
      relation: er.relations.map((r) => pair(r.source, r.target)),
    }
  }
  if (state) {
    return {
      state: state.states.map((s) => s.id),
      parent: state.states.filter((s) => s.parent).map((s) => `${s.id}<${s.parent}`),
      description: state.states.flatMap((s) => s.descriptions.map((d) => `${s.id}: ${norm(d.text)}`)),
      transition: state.transitions.map((t) => `${t.source}>${t.target}`),
      note: state.notes.map((n) => `note ${n.owner}`),
    }
  }
  if (gantt) return { task: gantt.tasks.map((t) => norm(t.name)), section: gantt.sections.map((s) => norm(s.name)) }
  if (pie) return { slice: pie.slices.map((s) => norm(labelDisplayText(s.label))) }
  if (lineItems) {
    const read = fromLineItems[lineItems.typeId]
    return read ? read(lineItems) : { label: lineLabels(lineItems) }
  }
  return null
}
