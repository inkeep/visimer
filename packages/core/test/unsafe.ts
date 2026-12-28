import type { EditorOp } from '../src'

const activation = 'sequenceDiagram\nA->>+C: start\nC-->>-A: done'
const composite = 'stateDiagram-v2\nstate Active {\n  [*] --> Child\n}\nActive --> Done'
const git = 'gitGraph\n  commit\n  branch feature\n  commit\n  checkout main\n  merge feature'
const picked = 'gitGraph\n  commit id: "Base"\n  branch dev\n  commit id: "Work"\n  checkout main\n  commit id: "Patch"\n  merge dev id: "Join"\n  branch release\n  commit\n  cherry-pick id: "Join" parent: "Work"\n  cherry-pick id: "Base"'

export const structural: [string, string, number][] = [
  ['branch', git, 2],
  ['checkout', git, 4],
  ['root commit', git, 1],
  ['only commit of a merged branch', git, 3],
  ['cherry-picked commit', picked, 1],
  ['parent of a cherry-picked merge', picked, 3],
  ['cherry-picked merge', picked, 6],
  ['mindmap', 'mindmap\n  root((Root))\n    One\n    Two', 1],
  ['packet', 'packet-beta\n0-15: "First"\n16-31: "Second"', 1],
  ['kanban', 'kanban\n  Todo\n    [Write]\n  Done\n    [Plan]', 1],
  ['timeline', 'timeline\n  2002 : LinkedIn\n  2004 : Facebook\n       : Google', 2],
]

export const unsafe: [string, string, EditorOp][] = [
  ['reverse activation', activation, { type: 'seq.reverseMessage', eventId: 'event:1' }],
  ['reverse return', activation, { type: 'seq.reverseMessage', eventId: 'event:2' }],
  ['move return', activation, { type: 'seq.moveEvent', eventId: 'event:2', afterEvent: null }],
  ['move activation', activation, { type: 'seq.moveEvent', eventId: 'event:1', afterEvent: 'event:2' }],
  ['last slice', 'pie\n  "Only" : 10', { type: 'pie.deleteSlice', sliceId: 'slice:1' }],
]

export { composite }
