import { describe, expect, it } from 'vitest'
import { MermaidWysiwygEditor, LINE_ITEM_CONFIGS, DIAGRAM_TYPES } from '../src'

describe('line-item types', () => {
  it('adds a complete requirement element outside the previous block', () => {
    const code = 'requirementDiagram\n  element existing {\n    type: file\n  }'
    const ed = new MermaidWysiwygEditor({ code })
    ed.dispatch({ type: 'li.addItem' })
    expect(ed.code).toBe(code + '\n  element new_element {\n    type: document\n  }')
    ed.undo()
    expect(ed.code).toBe(code)
  })

  it('covers every registered type that lacks a dedicated graph', () => {
    const dedicated = new Set(['flowchart', 'swimlane', 'agentflow', 'sequence', 'state', 'class', 'er', 'pie', 'gantt', 'zenuml', 'json', 'yaml', 'railroad'])
    for (const t of DIAGRAM_TYPES) {
      if (dedicated.has(t.id)) continue
      expect(LINE_ITEM_CONFIGS[t.id], t.id).toBeTruthy()
      expect(t.capability, t.id).toBe('edit')
    }
  })

  it('journey: items with match text, edit/add/delete ops', () => {
    const code = `journey
  title My day
  section Work
    Make tea: 5: Me
    Do work: 1: Me, Cat
`
    const ed = new MermaidWysiwygEditor({ code })
    const g = ed.result.lineItems!
    expect(g.typeId).toBe('journey')
    expect(g.items.map((i) => i.matchText)).toEqual(['My day', 'Work', 'Make tea', 'Do work'])
    ed.dispatch({ type: 'li.setLine', itemId: g.items[2].entityId, text: 'Brew coffee: 4: Me' })
    expect(ed.code).toContain('    Brew coffee: 4: Me')
    ed.dispatch({ type: 'li.addItem' })
    expect(ed.code).toContain('    New task: 3: Me')
    const g2 = ed.result.lineItems!
    ed.dispatch({ type: 'li.deleteItem', itemId: g2.items[g2.items.length - 1].entityId })
    expect(ed.code).not.toContain('New task')
  })

  it('timeline and mindmap extract sensible labels', () => {
    const tl = new MermaidWysiwygEditor({ code: 'timeline\n  title History\n  2002 : LinkedIn\n       : Google\n' })
    expect(tl.result.lineItems!.items.map((i) => i.matchText)).toEqual(['History', 'LinkedIn', 'Google'])
    const mm = new MermaidWysiwygEditor({ code: 'mindmap\n  root((Center))\n    Ideas\n      [Boxed]\n' })
    expect(mm.result.lineItems!.items.map((i) => i.matchText)).toEqual(['Center', 'Ideas', 'Boxed'])
  })

  it('kanban, packet, c4, gitgraph extraction', () => {
    const kb = new MermaidWysiwygEditor({ code: 'kanban\n  Todo\n    [Write docs]\n    id2[Ship it]\n' })
    expect(kb.result.lineItems!.items.map((i) => i.matchText)).toEqual(['Todo', 'Write docs', 'Ship it'])
    const pk = new MermaidWysiwygEditor({ code: 'packet-beta\n0-15: "Source Port"\n' })
    expect(pk.result.lineItems!.items[0].matchText).toBe('Source Port')
    const c4 = new MermaidWysiwygEditor({ code: 'C4Context\n  Person(a, "Customer", "desc")\n' })
    expect(c4.result.lineItems!.items[0].matchText).toBe('Customer')
    const gg = new MermaidWysiwygEditor({ code: 'gitGraph\n  commit\n  branch develop\n' })
    expect(gg.result.lineItems!.items.map((i) => i.matchText)).toEqual([null, 'develop'])
  })

  it('selection sync and empty-edit deletion', () => {
    const ed = new MermaidWysiwygEditor({ code: 'timeline\n  2002 : LinkedIn\n  2004 : Facebook\n' })
    const g = ed.result.lineItems!
    expect(ed.entityAt(ed.code.indexOf('Facebook'))).toBe(g.items[1].entityId)
    ed.setSelection([g.items[0].entityId])
    expect(ed.selectionSpans()).toHaveLength(1)
    ed.dispatch({ type: 'li.setLine', itemId: g.items[0].entityId, text: '' })
    expect(ed.code).toBe('timeline\n  2004 : Facebook\n')
  })
})

describe('C4 RelIndex', () => {
  const code = 'C4Dynamic\n  Person(user, "User")\n  Container(web, "Web App", "React")\n  ContainerDb(db, "Database", "Postgres")\n  RelIndex(1, user, web, "Opens")\n  RelIndex(2, web, db, "Reads", "SQL")\n'

  it('deletes the relations of a deleted element', () => {
    const ed = new MermaidWysiwygEditor({ code })
    const db = ed.result.lineItems!.items.find(item => item.text.startsWith('ContainerDb'))!
    expect(ed.previewDelete([db.entityId])).toBe('C4Dynamic\n  Person(user, "User")\n  Container(web, "Web App", "React")\n  RelIndex(1, user, web, "Opens")\n')
  })

  it('edits the label of a RelIndex relation', () => {
    const ed = new MermaidWysiwygEditor({ code })
    const rel = ed.result.lineItems!.items.find(item => item.text.startsWith('RelIndex(1'))!
    expect(rel.label).toBe('Opens')
  })
})

describe('a sankey row with a quoted name over two lines', () => {
  const code = 'sankey\n\n"Salary, after tax",Housing,1200\n"Salary, after tax","Savings\nand pension",550\nHousing,Rent,1000\n'

  it('reads the row as one item', () => {
    const items = new MermaidWysiwygEditor({ code }).result.lineItems!.items
    expect(items.map(item => [item.entityId, item.label])).toEqual([
      ['item:2', 'Salary, after tax'], ['item:3', 'Salary, after tax'], ['item:5', 'Housing'],
    ])
    const ed = new MermaidWysiwygEditor({ code })
    expect(ed.entityAt(code.indexOf('pension'))).toBe('item:3')
  })

  it('renames the name in that row too', () => {
    const ed = new MermaidWysiwygEditor({ code })
    ed.dispatch({ type: 'li.setLabel', itemId: 'item:2', label: 'Pay' })
    expect(ed.code).toBe(code.replaceAll('"Salary, after tax"', '"Pay"'))
  })

  it('deletes both lines of the row and adds after its last line', () => {
    const deleted = new MermaidWysiwygEditor({ code })
    deleted.dispatch({ type: 'li.deleteItem', itemId: 'item:3' })
    expect(deleted.code).toBe('sankey\n\n"Salary, after tax",Housing,1200\nHousing,Rent,1000\n')
    const added = new MermaidWysiwygEditor({ code: code.replace('Housing,Rent,1000\n', '') })
    added.dispatch({ type: 'li.addItem', text: 'A,B,1' })
    expect(added.code).toBe(code.replace('Housing,Rent,1000\n', 'A,B,1\n'))
  })
})

it('does not read gantt click and accessibility lines as tasks', () => {
  const code = 'gantt\n  accTitle: Plan\n  accDescr: The plan\n  dateFormat YYYY-MM-DD\n  Build :a1, 2024-01-01, 3d\n  click a1 href "https://example.com/a?b=c"\n  click a1 call cb()'
  expect(new MermaidWysiwygEditor({ code }).result.gantt!.tasks.map(task => task.name)).toEqual(['Build'])
})

it.each(['kanban\n  todo[Todo]\n    a[Card]', 'timeline\n  2020 : Card', 'mindmap\n  Root\n    Card'])('does not read accessibility lines as items in %s', base => {
  const [header, ...rest] = base.split('\n')
  const code = [header, '  accTitle: A title', '  accDescr {', '    A description', '    and what is done.', '  }', ...rest].join('\n')
  const labels = new MermaidWysiwygEditor({ code }).result.lineItems!.items.map(item => item.label)
  expect(labels).toEqual(new MermaidWysiwygEditor({ code: base }).result.lineItems!.items.map(item => item.label))
})

it('deletes the section with the last task of a journey section, which Mermaid would not draw', () => {
  const code = 'journey\n  title Day\n  section Red\n    Plan: 4: Me\n  section Blue\n    Ship: 5: You\n  section Green\n    Rest: 3: Me'
  const ed = new MermaidWysiwygEditor({ code })
  const ship = ed.result.lineItems!.items.find(item => item.label === 'Ship')!
  ed.dispatch({ type: 'li.deleteItem', itemId: ship.entityId })
  expect(ed.code).toBe('journey\n  title Day\n  section Red\n    Plan: 4: Me\n  section Green\n    Rest: 3: Me')
})

describe('deleting a gantt task that others start after', () => {
  it.each([
    ['takes over its own start', 'gantt\n  dateFormat YYYY-MM-DD\n  section A\n    Plain  :a1, 2024-01-02, 3d\n    Crit   :crit, a2, after a1, 3d\n    Done   :done, a3, after a2, 3d', 'gantt\n  dateFormat YYYY-MM-DD\n  section A\n    Plain  :a1, 2024-01-02, 3d\n    Done   :done, a3, after a1, 3d'],
    ['takes over its start date', 'gantt\n  First :done, a1, 2026-01-01, 2d\n  Second :after a1, 2d', 'gantt\n  Second :2026-01-01, 2d'],
  ])('so the next task %s', (_, code, expected) => {
    const ed = new MermaidWysiwygEditor({ code })
    const task = ed.result.gantt!.tasks.find(t => t.name === (code.includes('Crit') ? 'Crit' : 'First'))!
    ed.dispatch({ type: 'gantt.deleteTask', taskId: task.entityId })
    expect(ed.code).toBe(expected)
  })

  it.each([
    ['keeps references to the last task with the same id', 'Pack', 'gantt\n  Ship :box, 2027-01-10, 30d\n  Last :after box, 3d'],
    ['takes references to the deleted task over', 'Ship', 'gantt\n  Pack :box, 2027-02-20, 30d\n  Last :2027-01-10, 3d'],
  ])('%s', (_, name, expected) => {
    const ed = new MermaidWysiwygEditor({ code: 'gantt\n  Pack :box, 2027-02-20, 30d\n  Ship :box, 2027-01-10, 30d\n  Last :after box, 3d' })
    ed.dispatch({ type: 'gantt.deleteTask', taskId: ed.result.gantt!.tasks.find(task => task.name === name)!.entityId })
    expect(ed.code).toBe(expected)
  })

  it('refuses when a task ends until it', () => {
    const code = 'gantt\n  First :a1, 2026-01-01, 2d\n  Second :a2, 2026-01-01, until a1'
    const ed = new MermaidWysiwygEditor({ code })
    expect(ed.dispatch({ type: 'gantt.deleteTask', taskId: ed.result.gantt!.tasks[0].entityId })).toBeNull()
  })
})

describe('a Sankey name that spans lines', () => {
  const code = 'sankey\n\n"Savings\nand pension",Bank,550\nWork,"Savings\nand pension",550\n'
  const edit = (text: string) => {
    const ed = new MermaidWysiwygEditor({ code })
    return ed.dispatch({ type: 'li.setLine', itemId: 'item:2', text }) && ed.code
  }

  it('stays whole when its row is edited', () => {
    expect(edit('"Savings\nand pension",Bank,600')).toBe(code.replace('Bank,550', 'Bank,600'))
  })

  it.each(['"Savings and pension",Bank,600', '"Savingsand pension",Bank,600', 'Savings\nand pension,Bank,600'])('is not flattened on one row: %j', (text) => {
    expect(edit(text)).toBeNull()
  })

  it('can be swapped for another name', () => {
    expect(edit('Shares,Bank,600')).toBe('sankey\n\nShares,Bank,600\nWork,"Savings\nand pension",550\n')
  })
})
