import type { EditorOp } from '@visimer/core'
import { SAMPLES } from '../../apps/js-playground/src/samples'

export type Edit = { label: string; entity: string; text: string; op: EditorOp }
type Coverage = {
  count: number
  gap?: string
  partial?: string[]
}

type Sample = Coverage & {
  edit?: Edit
  edge?: string
  connect?: { from: string; to: string; op: EditorOp }
}

function line(index: number, label: string, text: string): Edit {
  const entity = 'item:' + index
  return { label, entity, text, op: { type: 'li.setLabel', itemId: entity, label: text } }
}

const scenarios: Record<string, Sample> = {
  flowchart: {
    count: 12,
    edit: { label: 'Customer order', entity: 'node:A', text: 'Z', op: { type: 'renameNode', id: 'A', label: 'Z' } },
    edge: 'edge:A->B#0',
    connect: { from: 'Customer order', to: 'Backorder', op: { type: 'connect', source: 'A', target: 'D' } },
  },
  subgraphs: {
    count: 11,
    edit: { label: 'Service', entity: 'node:SVC', text: 'Z', op: { type: 'renameNode', id: 'SVC', label: 'Z' } },
  },
  sequence: {
    count: 6,
    edit: {
      label: 'Alice Smith',
      entity: 'participant:Alice',
      text: 'Alicia',
      op: { type: 'seq.renameParticipant', id: 'Alice', name: 'Alicia' },
    },
    connect: {
      from: 'Alice Smith',
      to: 'Bob',
      op: { type: 'seq.addMessage', source: 'Alice', target: 'Bob', text: 'message', afterEvent: null },
    },
  },
  class: {
    count: 5,
    edit: {
      label: 'Duck',
      entity: 'class:Duck',
      text: 'Goose',
      op: { type: 'cl.renameClass', id: 'Duck', name: 'Goose' },
    },
    edge: 'rel:Animal->Duck#0',
    connect: { from: 'Duck', to: 'Fish', op: { type: 'cl.connect', source: 'Duck', target: 'Fish' } },
  },
  state: {
    count: 9,
    edit: {
      label: 'Still',
      entity: 'state:Still',
      text: 'Z',
      op: { type: 'st.setStateLabel', id: 'Still', label: 'Z' },
    },
    edge: 'trans:[*]->Still#0',
    connect: { from: 'Still', to: 'Crash', op: { type: 'st.connect', source: 'Still', target: 'Crash' } },
  },
  er: {
    count: 7,
    edit: {
      label: 'CUSTOMER',
      entity: 'entity:CUSTOMER',
      text: 'CLIENT',
      op: { type: 'er.renameEntity', id: 'CUSTOMER', name: 'CLIENT' },
    },
    edge: 'erel:CUSTOMER->ORDER#0',
    connect: { from: 'CUSTOMER', to: 'LINE-ITEM', op: { type: 'er.connect', source: 'CUSTOMER', target: 'LINE-ITEM' } },
  },
  gantt: {
    count: 4,
    edit: {
      label: 'A task',
      entity: 'task:4',
      text: 'First task',
      op: { type: 'gantt.setTaskName', taskId: 'task:4', name: 'First task' },
    },
  },
  pie: {
    count: 4,
    edit: {
      label: 'Calcium',
      entity: 'slice:2',
      text: '40',
      op: { type: 'pie.setValue', sliceId: 'slice:2', value: 40 },
    },
  },
  journey: {
    count: 8,
    edit: {
      label: 'Make tea', entity: 'item:3', text: 'Brew tea',
      op: { type: 'li.setLabel', itemId: 'item:3', label: 'Brew tea' },
    },
  },
  quadrant: { count: 3, edit: line(8, 'Campaign A', 'Campaign Z') },
  requirement: { count: 7, edit: line(7, 'test_entity', 'Test thing') },
  gitgraph: {
    count: 7,
    partial: ['item:1', 'item:2', 'item:3', 'item:5', 'item:6', 'item:7', 'item:9'],
    edit: line(1, 'Init', 'Start here'),
    gap: 'Branch and checkout statements compete for the same branch label.',
  },
  c4: {
    count: 5,
    edit: line(2, 'Banking Customer A', 'Bank Customer'),
  },
  mindmap: { count: 10, edit: line(2, 'Parsing', 'Lexing rules') },
  timeline: { count: 6, edit: line(2, 'LinkedIn', 'Friendster news') },
  zenuml: { count: 0 },
  sankey: {
    count: 5,
    edit: line(1, "Agricultural 'waste'", 'Farm waste'),
  },
  xychart: { count: 1, edit: line(1, 'Sales Revenue', 'Total revenue') },
  block: {
    count: 5,
    partial: ['item:2', 'item:5', 'item:6', 'item:7', 'item:10'],
    edit: line(6, 'A wide one in the middle', 'A narrow one'),
    gap: 'The arrow and composite do not expose matching labels (5/7).',
  },
  packet: { count: 4, edit: line(1, 'Source Port', 'Src Port') },
  kanban: { count: 7, edit: line(2, 'Create Documentation', 'Write Docs') },
  architecture: {
    count: 5,
    edit: line(3, 'Database', 'Primary DB'),
  },
  radar: { count: 4, edit: line(4, 'Alice', 'Alicia Smith') },
  treemap: { count: 7, edit: line(3, 'Phones', 'Mobile phones') },
}

export const peleCoverage: Record<string, Coverage> = {
  gitgraph: {
    count: 3, partial: ['item:1', 'item:3', 'item:7'],
    gap: 'Pele does not expose the bare commit identities used for insertion.',
  },
  block: {
    count: 6, partial: ['item:2', 'item:3', 'item:5', 'item:6', 'item:7', 'item:10'],
    gap: 'The composite block has no editable label.',
  },
}

export const rows: Record<string, Edit> = {
  gantt: {
    label: 'another task',
    entity: 'task:8',
    text: 'Z',
    op: { type: 'gantt.setTaskName', taskId: 'task:8', name: 'Z' },
  },
  class: {
    label: '+swim()',
    entity: 'class:Duck',
    text: '+fly()',
    op: { type: 'cl.setMemberText', id: 'Duck', memberLine: 8, text: '+fly()' },
  },
  er: {
    label: 'name',
    entity: 'entity:CUSTOMER',
    text: 'fullName',
    op: { type: 'er.setAttributeCell', id: 'CUSTOMER', attrLine: 5, cell: 'name', value: 'fullName' },
  },
}

export const cases = Object.entries(scenarios).map(([name, scenario]) => {
  const typeId = name === 'subgraphs' ? 'flowchart' : name
  const sample = SAMPLES.filter((s) => s.typeId === typeId)[name === 'subgraphs' ? 1 : 0]
  let code = sample.code
  if (name === 'zenuml') code = 'zenuml\n  title Order Service\n  @Actor Client\n  @Boundary OrderController\n  Client->OrderController.post(payload) {\n    return ok\n  }\n'
  if (name === 'sequence') code = code.replace('participant Alice', 'participant Alice as Alice Smith')
  if (name === 'architecture') code = code.split('  db:L')[0]
  if (name === 'gitgraph') code = code.replace('  commit\n', '  commit id: "Init"\n')
  if (name === 'requirement') code = code.replace('  test_entity - satisfies -> test_req\n', '')
  if (name === 'er') code += '  CUSTOMER {\n    string name\n    string email PK\n  }\n'
  return { ...scenario, name, typeId, code }
})
