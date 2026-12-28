const requirements = 'requirementDiagram\n  requirement spec {\n    id: 1\n    text: support export\n    risk: high\n    verifymethod: test\n  }\n  element design {\n    type: file\n  }\n  design - satisfies -> spec'
const architecture = 'architecture-beta\n  group api(cloud)[API]\n  service db(database)[Database] in api\n  service app(server)[Server] in api\n  db:R -- L:app'
const block = 'block-beta\ncolumns 1\n  db(("DB"))\n  block:ID\n    A\n    B["Middle"]\n    C\n  end\n  D\n  ID --> D\n  C --> D\n  style B fill:#969'
const c4 = 'C4Context\n  Person(a, "Alice")\n  System(b, "Bank")\n  System(c, "Catalog")\n  Rel(a, b, "Uses")\n  Rel(b, c, "Reads")'

const git = 'gitGraph\n  commit id: "Root"\n  commit id: "Base" tag: "v1"\n  branch dev\n  commit id: "Fork"\n  commit id: "Work"\n  commit\n  checkout main\n  commit id: "Patch"\n  merge dev id: "Join"\n  commit id: "Final"\n  checkout dev\n  cherry-pick id: "Patch"\n  commit id: "Last"'
export const deletions: [string, string, number, string][] = [
  ['mindmap parent',
    'mindmap\n  root((Root))\n    Earlier\n    Parsing\n      Leaf\n        Deep\n      Peer\n    Later',
    3, 'mindmap\n  root((Root))\n    Earlier\n    Leaf\n      Deep\n    Peer\n    Later'],
  ['block node', block, 2, block.replace('  db(("DB"))\n', '')],
  ['nested block node', block, 4, block.replace('    A\n', '')],
  ['styled block node', block, 5, block.replace('    B["Middle"]\n', '').replace('\n  style B fill:#969', '')],
  ['connected block node', block, 6, block.replace('    C\n', '').replace('  C --> D\n', '')],
  ['last nested block node', 'block-beta\n  block:ID\n    A\n  end\n  D\n  ID --> D', 2, 'block-beta\n  D'],
  ['similarly named node', 'block-beta\n  order\n  order_item\n  other', 1, 'block-beta\n  order_item\n  other'],
  ['labeled architecture link', 'architecture-beta\nservice db(database)[DB]\nservice web(server)[Web]\ndb:R -[Queries]-> L:web', 1, 'architecture-beta\nservice web(server)[Web]'],
  ['C4 source', c4, 1, c4.replace('  Person(a, "Alice")\n', '').replace('  Rel(a, b, "Uses")\n', '')],
  ['C4 hub', c4, 2, 'C4Context\n  Person(a, "Alice")\n  System(c, "Catalog")'],
  ['architecture group', architecture, 1, architecture.replace('  group api(cloud)[API]\n', '').replaceAll(' in api', '')],
  ['architecture service', architecture, 2, 'architecture-beta\n  group api(cloud)[API]\n  service app(server)[Server] in api'],
  ['requirement', requirements, 1, 'requirementDiagram\n  element design {\n    type: file\n  }'],
  ['element', requirements, 7, requirements.split('\n  element')[0]],
  ['only requirement element', 'requirementDiagram\n  element design {\n    type: file\n  }', 1, 'requirementDiagram'],
  ['first commit', git, 1, git.replace('  commit id: "Root"\n', '')],
  ['tagged commit a branch starts after', git, 2, git.replace('  commit id: "Base" tag: "v1"\n', '')],
  ['first commit on a branch', git, 4, git.replace('  commit id: "Fork"\n', '')],
  ['unnamed commit', git, 6, git.replace('  commit\n', '')],
  ['merge', git, 9, git.replace('  merge dev id: "Join"\n', '')],
  ['commit after a merge', git, 10, git.replace('  commit id: "Final"\n', '')],
  ['cherry-pick', git, 12, git.replace('  cherry-pick id: "Patch"\n', '')],
  ['last commit', git, 13, git.replace('\n  commit id: "Last"', '')],
  ['first commit before a branch without a start', 'gitGraph\n  branch dev\n  commit id: "One"\n  commit id: "Two"', 2, 'gitGraph\n  branch dev\n  commit id: "Two"'],
  ['empty first kanban column', 'kanban\n  todo[Todo]\n  done[Done]\n    [Plan]', 1, 'kanban\n  done[Done]\n    [Plan]'],
  ['empty kanban column between others', 'kanban\n  todo[Todo]\n    [Write]\n  review[Review]\n  done[Done]\n    [Plan]', 3, 'kanban\n  todo[Todo]\n    [Write]\n  done[Done]\n    [Plan]'],
  ['empty last kanban column', 'kanban\n  todo[Todo]\n    [Write]\n  done[Done]', 3, 'kanban\n  todo[Todo]\n    [Write]'],
  ['block above a row of several', 'block\n  columns 3\n  a["Title"]:3\n  b c["Go"] d', 2, 'block\n  columns 3\n  b c["Go"] d'],
  ['block above a composite with a row of several', 'block\n  columns 2\n  a\n  block:g["Group"]\n    d e\n  end', 2, 'block\n  columns 2\n  block:g["Group"]\n    d e\n  end'],
  ['block whose name is a word in another label', 'block\n  a["One"]\n  b["make a plan"] c', 1, 'block\n  b["make a plan"] c'],
  ['source of a labeled block edge', 'block-beta\n  a["A"]\n  b["B"]\n  a -- "goes" --> b', 1, 'block-beta\n  b["B"]'],
  ['target of a labeled block edge', 'block-beta\n  a["A"]\n  b["B"]\n  c["C"]\n  a-. "goes to b" .->b\n  a -- "not b" --> c', 2, 'block-beta\n  a["A"]\n  c["C"]\n  a -- "not b" --> c'],
]
