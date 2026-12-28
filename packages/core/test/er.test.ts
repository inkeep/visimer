import { describe, expect, it } from 'vitest'
import { MermaidWysiwygEditor, parse } from '../src'

const ER = `erDiagram
  CUSTOMER ||--o{ ORDER : places
  ORDER ||--|{ LINE-ITEM : contains
  CUSTOMER {
    string name
    string custNumber PK
  }
`

describe('er parsing', () => {
  it('parses relations with cardinalities and attribute blocks', () => {
    const r = parse(ER)
    expect(r.typeInfo?.id).toBe('er')
    const g = r.er!
    expect(g.entities.map((e) => e.id).sort()).toEqual(['CUSTOMER', 'LINE-ITEM', 'ORDER'])
    expect(g.relations).toHaveLength(2)
    expect(g.relations[0].stmt.leftCard).toBe('||')
    expect(g.relations[0].stmt.rightCard).toBe('o{')
    expect(g.relations[0].label).toBe('places')
    expect(g.entityById.get('CUSTOMER')!.attributes.map((a) => a.text)).toEqual(['string name', 'string custNumber PK'])
  })
})

it('previews and deletes an ER alias adjacent to its only relationship at EOF', () => {
  const code = 'erDiagram\n CUSTOMER ||--o{ ORDER : places'
  const ed = new MermaidWysiwygEditor({ code })
  ed.dispatch({ type: 'er.renameEntity', id: 'CUSTOMER', name: 'CUSTOMER plus several more words' })
  const renamed = code + '\n CUSTOMER["CUSTOMER plus several more words"]'
  expect(ed.code).toBe(renamed)
  const selection = ['entity:CUSTOMER']
  ed.setSelection(selection)
  expect(ed.canDeleteEntities(selection)).toBe(true)
  expect(ed.code).toBe(renamed)
  expect(ed.selection).toEqual(selection)
  ed.deleteEntities(selection)
  expect(ed.code).toBe('erDiagram\n ORDER')
  ed.undo()
  expect(ed.code).toBe(renamed)
  ed.undo()
  expect(ed.code).toBe(code)
})

it('deletes a trailing ER block and its relations but leaves unrelated lines intact', () => {
  const code = 'erDiagram\n A ||--o{ B : one\n C ||--o{ D : keep\n B ||--o{ E : two\n B {\n  string id\n }'
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.canDeleteEntities(['entity:B'])).toBe(true)
  ed.dispatch({ type: 'er.deleteEntity', id: 'B' })
  expect(ed.code).toBe('erDiagram\n A\n C ||--o{ D : keep\n E')
  ed.undo()
  expect(ed.code).toBe(code)
})

describe('pie', () => {
  it('parses slices and compiles value/label/add/delete ops', () => {
    const code = `pie showData
  title Pets
  "Dogs" : 42
  "Cats" : 15
`
    const ed = new MermaidWysiwygEditor({ code })
    expect(ed.result.typeInfo?.id).toBe('pie')
    const g = ed.result.pie!
    expect(g.showData).toBe(true)
    expect(g.slices.map((s) => `${s.label}=${s.value}`)).toEqual(['Dogs=42', 'Cats=15'])
    ed.dispatch({ type: 'pie.setValue', sliceId: g.slices[0].entityId, value: 50 })
    expect(ed.code).toContain('"Dogs" : 50')
    const g2 = ed.result.pie!
    ed.dispatch({ type: 'pie.setLabel', sliceId: g2.slices[1].entityId, label: 'Felines' })
    expect(ed.code).toContain('"Felines" : 15')
    ed.dispatch({ type: 'pie.addSlice', label: 'Birds', value: 7 })
    expect(ed.code).toContain('"Birds" : 7')
    const g3 = ed.result.pie!
    ed.dispatch({ type: 'pie.deleteSlice', sliceId: g3.slices[2].entityId })
    expect(ed.code).not.toContain('Birds')
  })
})

describe('gantt', () => {
  it('parses tasks/sections and compiles rename/meta/add/delete ops', () => {
    const code = `gantt
  title Plan
  dateFormat YYYY-MM-DD
  section Build
    Design :d1, 2026-01-01, 5d
    Implement :after d1, 10d
  section Ship
    Release :2026-01-20, 2d
`
    const ed = new MermaidWysiwygEditor({ code })
    expect(ed.result.typeInfo?.id).toBe('gantt')
    const g = ed.result.gantt!
    expect(g.tasks.map((t) => `${t.section}/${t.name}`)).toEqual(['Build/Design', 'Build/Implement', 'Ship/Release'])
    expect(g.tasks[0].meta).toBe('d1, 2026-01-01, 5d')
    ed.dispatch({ type: 'gantt.setTaskName', taskId: g.tasks[0].entityId, name: 'Design spec' })
    expect(ed.code).toContain('Design spec :d1, 2026-01-01, 5d')
    const g2 = ed.result.gantt!
    ed.dispatch({ type: 'gantt.setTaskMeta', taskId: g2.tasks[2].entityId, meta: '2026-01-22, 3d' })
    expect(ed.code).toContain('Release : 2026-01-22, 3d')
    ed.dispatch({ type: 'gantt.addTask', section: 'Build', name: 'Review', meta: '2d' })
    expect(ed.code).toContain('Implement :after d1, 10d\n    Review :2d')
    const g3 = ed.result.gantt!
    ed.dispatch({ type: 'gantt.deleteTask', taskId: g3.tasks[2].entityId })
    expect(ed.code).not.toContain('Review')
    ed.dispatch({ type: 'gantt.deleteTask', taskId: ed.result.gantt!.tasks[0].entityId })
    expect(ed.code).not.toContain('Design spec')
    expect(ed.code).toContain('Implement :2026-01-01, 10d')
  })
})

describe('er ops', () => {
  it('addEntity, connect, addAttribute', () => {
    const ed = new MermaidWysiwygEditor({ code: ER })
    const res = ed.dispatch({ type: 'er.addEntity' })
    expect(res?.created).toEqual(['entity:ENTITY1'])
    expect(ed.code).toContain('  ENTITY1 {\n    string id\n  }')
    ed.dispatch({ type: 'er.connect', source: 'ORDER', target: 'ENTITY1' })
    expect(ed.code).toContain('ORDER ||--o{ ENTITY1 : relates')
    ed.dispatch({ type: 'er.addAttribute', id: 'ORDER', text: 'int orderNumber' })
    expect(ed.code).toContain('ORDER {\n    int orderNumber\n  }')
  })

  it('setCardinality and setIdentifying rewrite glyphs in place', () => {
    const ed = new MermaidWysiwygEditor({ code: ER })
    const rel = ed.result.er!.relations[0]
    ed.dispatch({ type: 'er.setCardinality', relId: rel.entityId, side: 'left', card: 'zero-or-more' })
    expect(ed.code).toContain('CUSTOMER }o--o{ ORDER : places')
    const rel2 = ed.result.er!.relations[0]
    ed.dispatch({ type: 'er.setIdentifying', relId: rel2.entityId, identifying: false })
    expect(ed.code).toContain('CUSTOMER }o..o{ ORDER : places')
  })

  it('setAttributeText rewrites or deletes an attribute row', () => {
    const ed = new MermaidWysiwygEditor({ code: ER })
    const cust = ed.result.er!.entityById.get('CUSTOMER')!
    ed.dispatch({ type: 'er.setAttributeText', id: 'CUSTOMER', attrLine: cust.attributes[1].lineIndex, text: 'int custNumber PK "unique"' })
    expect(ed.code).toContain('    int custNumber PK "unique"')
    const cust2 = ed.result.er!.entityById.get('CUSTOMER')!
    ed.dispatch({ type: 'er.setAttributeText', id: 'CUSTOMER', attrLine: cust2.attributes[0].lineIndex, text: '' })
    expect(ed.code).not.toContain('string name')
  })

  it('renameEntity rewrites decl and relations', () => {
    const ed = new MermaidWysiwygEditor({ code: ER })
    ed.dispatch({ type: 'er.renameEntity', id: 'CUSTOMER', name: 'CLIENT' })
    expect(ed.code).toContain('CLIENT ||--o{ ORDER : places')
    expect(ed.code).toContain('CLIENT {')
  })

  it('deleteEntity removes block and touching relations', () => {
    const ed = new MermaidWysiwygEditor({ code: ER })
    ed.dispatch({ type: 'er.deleteEntity', id: 'CUSTOMER' })
    expect(ed.code).toBe(`erDiagram
  ORDER ||--|{ LINE-ITEM : contains
`)
  })
})

describe('an entity whose body is on one line', () => {
  const code = 'erDiagram\n  BOOK { string title }\n  AUTHOR ||--o{ BOOK : writes\n'

  it('is one entity with its relation', () => {
    const er = parse(code).er!
    expect(er.entities.map(e => e.id).sort()).toEqual(['AUTHOR', 'BOOK'])
  })

  it('renames every reference', () => {
    const ed = new MermaidWysiwygEditor({ code })
    ed.dispatch({ type: 'er.renameEntity', id: 'BOOK', name: 'NOVEL' })
    expect(ed.code).toBe('erDiagram\n  NOVEL { string title }\n  AUTHOR ||--o{ NOVEL : writes\n')
  })

  it('deletes its line and its relation, keeping the other entity', () => {
    const ed = new MermaidWysiwygEditor({ code })
    expect(ed.previewDelete(['entity:BOOK'])).toBe('erDiagram\n  AUTHOR\n')
  })
})

describe('ER lines read as Mermaid reads them', () => {
  const read = (code: string) => {
    const graph = parse(code).er!
    return {
      entities: graph.entities.map(e => [e.id, e.attributes.map(a => a.cells?.name ?? null)]),
      relations: graph.relations.map(r => `${r.source}>${r.target}:${r.label}`),
    }
  }

  it.each([
    ['quoted names', 'erDiagram\n  "This ❤ Unicode"\n  "Customer Account" ||--o{ ORD : places', [['This ❤ Unicode', []], ['Customer Account', []], ['ORD', []]], ['Customer Account>ORD:places']],
    ['names in other scripts', 'erDiagram\n  ORD ||--|| 発送 : "ships as"\n  発送 {\n    string 住所\n  }', [['ORD', []], ['発送', ['住所']]], ['ORD>発送:ships as']],
    ['cardinality words', 'erDiagram\n  CAR 1 to zero or more NAMED-DRIVER : allows\n  PERSON many(0) optionally to 0+ NAMED-DRIVER : is\n  MANUFACTURER only one to zero or more CAR : makes\n  CHILD u--o{ PARENT : has',
      [['CAR', []], ['NAMED-DRIVER', []], ['PERSON', []], ['MANUFACTURER', []], ['CHILD', []], ['PARENT', []]],
      ['CAR>NAMED-DRIVER:allows', 'PERSON>NAMED-DRIVER:is', 'MANUFACTURER>CAR:makes', 'CHILD>PARENT:has']],
    ['css classes', 'erDiagram\n  CAR:::someclass {\n    string make\n  }\n  HOUSE:::someclass\n  PERSON:::foo ||--|| CAR : owns\n  classDef someclass fill:#f96', [['CAR', ['make']], ['HOUSE', []], ['PERSON', []]], ['PERSON>CAR:owns']],
    ['subgraphs', 'erDiagram\n  subgraph title1\n    CUSTOMER {\n      string name\n    }\n  end\n  subgraph group2\n    CAR\n  end', [['CUSTOMER', ['name']], ['CAR', []]], []],
    ['glyphs in either order, mixed lines and number names', 'erDiagram\n  PERSON o{--|| HOUSE : has\n  E 1.-1 F : x\n  G 1-.1 H : y\n  u ||--|| 2.5 : processes', [['PERSON', []], ['HOUSE', []], ['E', []], ['F', []], ['G', []], ['H', []], ['u', []], ['2.5', []]], ['PERSON>HOUSE:has', 'E>F:x', 'G>H:y', 'u>2.5:processes']],
    ['attribute names Mermaid allows', 'erDiagram\n  HOTEL {\n    string `check-in date` PK "ISO 8601"\n    DECIMAL(10,2) price\n    int *id\n    int room.number\n    **type** _name_\n  }', [['HOTEL', ['`check-in date`', 'price', '*id', 'room.number', '_name_']]], []],
    ['optional and generic attribute types', 'erDiagram\n  PERSON {\n    string? middleName\n    List~Item~ items\n  }', [['PERSON', ['middleName', 'items']]], []],
  ])('reads %s', (_, code, entities, relations) => {
    expect(read(code)).toEqual({ entities, relations })
  })

  it('renames a quoted entity inside its quotes, spaces included', () => {
    const ed = new MermaidWysiwygEditor({ code: 'erDiagram\n  "Customer Account" ||--o{ ORD : places\n  "Customer Account" {\n    string name\n  }' })
    ed.dispatch({ type: 'er.renameEntity', id: 'Customer Account', name: 'Client Account' })
    expect(ed.code).toBe('erDiagram\n  "Client Account" ||--o{ ORD : places\n  "Client Account" {\n    string name\n  }')
  })

  it.each([
    ['its shown alias', 'erDiagram\n  "Customer Account"["Shown"] {\n    string name\n  }', 'erDiagram\n  "Customer Account"["New name"] {\n    string name\n  }'],
    ['a declaration that a style line also names', 'erDiagram\n  "Customer Account" {\n    string name\n  }\n  style "Customer Account" fill:#f00', 'erDiagram\n  "Customer Account"["New name"] {\n    string name\n  }\n  style "Customer Account" fill:#f00'],
    ['a relation that a style line also names', 'erDiagram\n  "Customer Account" ||--o{ ORD : p\n  style "Customer Account" fill:#f00', 'erDiagram\n  "Customer Account" ||--o{ ORD : p\n  "Customer Account"["New name"]\n  style "Customer Account" fill:#f00'],
  ])('renames a quoted entity through %s with an alias after its quotes', (_, code, saved) => {
    const ed = new MermaidWysiwygEditor({ code })
    ed.dispatch({ type: 'er.renameEntity', id: 'Customer Account', name: 'New name' })
    expect(ed.code).toBe(saved)
  })

  it('renames a quoted entity declared on two lines everywhere', () => {
    const code = 'erDiagram\n  "Customer Account" { string name }\n  "Customer Account" ||--o{ ORD : places\n  "Customer Account" { int id }'
    const ed = new MermaidWysiwygEditor({ code })
    ed.dispatch({ type: 'er.renameEntity', id: 'Customer Account', name: 'Client Account' })
    expect(ed.code).toBe(code.replaceAll('Customer Account', 'Client Account'))
  })

  it('keeps the class after an entity when its cardinality changes', () => {
    const ed = new MermaidWysiwygEditor({ code: 'erDiagram\n  PERSON:::foo ||--|| CAR : owns' })
    ed.dispatch({ type: 'er.setIdentifying', relId: 'erel:PERSON->CAR#0', identifying: false })
    expect(ed.code).toBe('erDiagram\n  PERSON:::foo ||..|| CAR : owns')
  })
})

describe('ER attributes as Mermaid writes them', () => {
  const edited = (code: string, id: string, attrLine: number, cell: 'type' | 'name' | 'comment', value: string) => {
    const ed = new MermaidWysiwygEditor({ code })
    ed.dispatch({ type: 'er.setAttributeCell', id, attrLine, cell, value })
    return ed.code
  }

  it.each([
    ['List~Data~ items', 'List<Data>', 'items'],
    ['Map~K,Option~ settings', 'Map<K,Option>', 'settings'],
    ['int[] ids', 'int[]', 'ids'],
    ['GEOMETRY(point,4326) location', 'GEOMETRY(point,4326)', 'location'],
    ['string bed.type', 'string', 'bed.type'],
    ['int *id', 'int', '*id'],
    ['string *first*Name', 'string', '*first*Name'],
    ['**string** größe', '**string**', 'größe'],
  ])('reads %s', (row, type, name) => {
    const code = `erDiagram\n  C {\n    ${row} PK "note"\n  }`
    const ed = new MermaidWysiwygEditor({ code })
    expect(ed.result.er!.entities[0].attributes[0].cells).toEqual({ type, name, key: 'PK', comment: 'note' })
    expect(edited(code, 'C', 2, 'name', 'other')).toBe(code.replace(/ \S+ PK/, ' other PK'))
    expect(edited(code, 'C', 2, 'type', 'List<T>')).toBe(code.replace(/    \S+/, '    List~T~'))
  })

  it('edits an attribute of an entity written on one line', () => {
    const code = 'erDiagram\n  BOOK { string title }\n  AUTHOR ||--o{ BOOK : writes'
    const ed = new MermaidWysiwygEditor({ code })
    expect(ed.result.er!.entityById.get('BOOK')!.attributes[0].cells).toEqual({ type: 'string', name: 'title', key: '', comment: '' })
    expect(edited(code, 'BOOK', 1, 'name', 'name')).toBe(code.replace('title', 'name'))
    expect(edited(code, 'BOOK', 1, 'type', 'title')).toBe(code.replace('string', 'title'))
    expect(edited(code, 'BOOK', 1, 'comment', 'Full')).toBe(code.replace('title', 'title "Full"'))
    ed.dispatch({ type: 'er.setAttributeText', id: 'BOOK', attrLine: 1, text: '' })
    expect(ed.code).toBe(code.replace('string title', ''))
  })

  it('renames and deletes an entity declared on two lines', () => {
    const code = 'erDiagram\n  BOOK { string title }\n  AUTHOR ||--o{ BOOK : writes\n  BOOK { float price }'
    const ed = new MermaidWysiwygEditor({ code })
    ed.dispatch({ type: 'er.renameEntity', id: 'BOOK', name: 'NOVEL' })
    expect(ed.code).toBe(code.replaceAll('BOOK', 'NOVEL'))
    ed.undo()
    ed.dispatch({ type: 'er.deleteEntity', id: 'BOOK' })
    expect(ed.code).not.toContain('BOOK')
    expect(ed.result.er!.entities.map(e => e.id)).toEqual(['AUTHOR'])
  })
})

it.each([
  ['PK,FK', 'int id PK, FK'],
  ['PK , FK', 'int id PK, FK'],
  ['FK', 'int id FK'],
  ['', 'int id'],
])('takes the keys of an attribute typed as "%s"', (value, row) => {
  const ed = new MermaidWysiwygEditor({ code: 'erDiagram\n  A {\n    int id PK\n  }' })
  ed.dispatch({ type: 'er.setAttributeCell', id: 'A', attrLine: 2, cell: 'key', value })
  expect(ed.code).toBe(`erDiagram\n  A {\n    ${row}\n  }`)
})
