import type { EditorOp } from '@visimer/core'
import { SAMPLES } from '../../apps/js-playground/src/samples'

export type Edit = { label: string; entity: string; text: string; op: EditorOp }
type Sample = {
  count: number
  edit?: Edit
  gap?: string
  partial?: string[]
  inert?: boolean
  edge?: string
  connect?: { from: string; to: string; op: EditorOp }
}

function line(index: number, label: string, text: string): Edit {
  const entity = 'item:' + index
  return { label, entity, text, op: { type: 'li.setLine', itemId: entity, text } }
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
      label: 'Alice',
      entity: 'participant:Alice',
      text: 'Alicia',
      op: { type: 'seq.renameParticipant', id: 'Alice', name: 'Alicia' },
    },
    connect: {
      from: 'Alice',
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
  journey: { count: 8, edit: line(3, 'Make tea', 'Brew tea: 5: Me') },
  quadrant: { count: 3, edit: line(8, 'Campaign A', 'Campaign Z: [0.3, 0.6]') },
  requirement: { count: 2, edit: line(7, 'test_entity', 'element test_thing {') },
  gitgraph: {
    count: 3,
    partial: ['item:1', 'item:3', 'item:7'],
    edit: line(1, 'Init', 'commit id: "Start"'),
    gap: 'Branch and checkout statements compete for the same branch label (3/5).',
  },
  c4: {
    count: 5,
    edit: line(2, 'Banking Customer A', 'Person(customerA, "Bank Customer", "A customer of the bank.")'),
  },
  mindmap: { count: 10, edit: line(2, 'Parsing', 'Lexing') },
  timeline: { count: 6, edit: line(2, 'LinkedIn', '2002 : Friendster') },
  zenuml: { count: 0 },
  sankey: {
    count: 2,
    partial: ['item:1', 'item:2'],
    edit: line(1, "Agricultural 'waste'", 'Farm waste,Bio-conversion,124.729'),
    inert: true,
    gap: 'Repeated sources share a label (2/5); a ribbon intercepts the first label.',
  },
  xychart: { count: 1, edit: line(1, 'Sales Revenue', 'title "Revenue"') },
  block: {
    count: 5,
    partial: ['item:2', 'item:5', 'item:6', 'item:7', 'item:10'],
    edit: line(6, 'A wide one in the middle', 'B["A narrow one"]'),
    gap: 'The arrow and composite do not expose matching labels (5/7).',
  },
  packet: { count: 4, edit: line(1, 'Source Port', '0-15: "Src Port"') },
  kanban: { count: 7, edit: line(2, 'Create Documentation', '[Write Docs]') },
  architecture: {
    count: 0,
    edit: line(3, 'Database', 'service db(database)[Primary DB] in api'),
    inert: true,
    gap: 'The parser matches icon names rather than visible captions (0/5).',
  },
  radar: { count: 4, edit: line(4, 'Alice', 'curve alice["Alicia"]{85, 90, 80, 70, 75, 90}') },
  treemap: { count: 7, edit: line(3, 'Phones', '"Mobiles": 50') },
}

export const rows: Record<string, Edit> = {
  class: {
    label: '+swim()',
    entity: 'class:Duck',
    text: '+fly()',
    op: { type: 'cl.setMemberText', id: 'Duck', memberLine: 8, text: '+fly()' },
  },
  er: {
    label: 'name',
    entity: 'entity:CUSTOMER',
    text: 'string fullName',
    op: { type: 'er.setAttributeText', id: 'CUSTOMER', attrLine: 5, text: 'string fullName' },
  },
}

export const cases = Object.entries(scenarios).map(([name, scenario]) => {
  const typeId = name === 'subgraphs' ? 'flowchart' : name
  const sample = SAMPLES.filter((s) => s.typeId === typeId)[name === 'subgraphs' ? 1 : 0]
  let code = sample.code
  if (name === 'architecture') code = code.split('  db:L')[0]
  if (name === 'gitgraph') code = code.replace('  commit\n', '  commit id: "Init"\n')
  if (name === 'requirement') code = code.replace('  test_entity - satisfies -> test_req\n', '')
  if (name === 'er') code += '  CUSTOMER {\n    string name\n    string email PK\n  }\n'
  return { ...scenario, name, typeId, code }
})
