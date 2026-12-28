import { describe, expect, it } from 'vitest'
import { MermaidWysiwygEditor, parse, type EditorOp } from '../src'

const CL = `classDiagram
  Animal <|-- Duck
  Animal <|-- Fish
  Animal : +int age
  Animal : +isMammal()
  class Duck{
    +String beakColor
    +swim()
  }
`

describe('class parsing', () => {
  it('parses classes, relations, block and one-liner members', () => {
    const r = parse(CL)
    expect(r.typeInfo?.id).toBe('class')
    const g = r.classGraph!
    expect(g.classes.map((c) => c.id).sort()).toEqual(['Animal', 'Duck', 'Fish'])
    expect(g.relations.map((rel) => `${rel.source}${rel.stmt.op}${rel.target}`)).toEqual([
      'Animal<|--Duck',
      'Animal<|--Fish',
    ])
    expect(g.classById.get('Animal')!.members.map((m) => m.text)).toEqual(['+int age', '+isMammal()'])
    expect(g.classById.get('Duck')!.members.map((m) => m.text)).toEqual(['+String beakColor', '+swim()'])
    expect(g.classById.get('Duck')!.block).toBeTruthy()
  })

  it('parses cardinalities, labels, and class labels', () => {
    const code = `classDiagram
  class Customer["Our customer"]
  Customer "1" --> "*" Ticket : books
`
    const g = parse(code).classGraph!
    expect(g.classById.get('Customer')!.label).toBe('Our customer')
    expect(g.relations[0].label).toBe('books')
    expect(g.relations[0].stmt.op).toBe('-->')
  })
})

describe('class ops', () => {
  it('addClass creates a block, connect adds a relation', () => {
    const ed = new MermaidWysiwygEditor({ code: CL })
    const res = ed.dispatch({ type: 'cl.addClass' })
    expect(res?.created).toEqual(['class:Class1'])
    expect(ed.code).toContain('  class Class1 {\n  }')
    ed.dispatch({ type: 'cl.connect', source: 'Duck', target: 'Class1', op: '*--' })
    expect(ed.code).toContain('Duck *-- Class1')
  })

  it('setRelationType and reverseRelation rewrite in place', () => {
    const ed = new MermaidWysiwygEditor({ code: CL })
    const rel = ed.result.classGraph!.relations[0]
    ed.dispatch({ type: 'cl.setRelationType', relId: rel.entityId, op: '..|>' })
    expect(ed.code).toContain('Animal ..|> Duck')
    const rel2 = ed.result.classGraph!.relations[0]
    ed.dispatch({ type: 'cl.reverseRelation', relId: rel2.entityId })
    expect(ed.code).toContain('Duck ..|> Animal')
  })

  it('addMember appends into the block or as a one-liner', () => {
    const ed = new MermaidWysiwygEditor({ code: CL })
    ed.dispatch({ type: 'cl.addMember', id: 'Duck', text: '+quack()' })
    expect(ed.code).toContain('    +swim()\n    +quack()\n  }')
    ed.dispatch({ type: 'cl.addMember', id: 'Fish', text: '-int sizeInFeet' })
    expect(ed.code).toContain('Animal <|-- Fish\n  Fish : -int sizeInFeet')
  })

  it('renameClass rewrites decl, relations, one-liners', () => {
    const ed = new MermaidWysiwygEditor({ code: CL })
    ed.dispatch({ type: 'cl.renameClass', id: 'Animal', name: 'Creature' })
    expect(ed.code).toContain('Creature <|-- Duck')
    expect(ed.code).toContain('Creature : +int age')
    expect(ed.code).not.toContain('Animal')
  })

  it('deleteClass removes block, members, and touching relations', () => {
    const ed = new MermaidWysiwygEditor({ code: CL })
    ed.dispatch({ type: 'cl.deleteClass', id: 'Duck' })
    expect(ed.code).toBe(`classDiagram
  Animal <|-- Fish
  Animal : +int age
  Animal : +isMammal()
`)
  })

  it('deletes the last class with its multi-line note when a free note still draws', () => {
    const code = 'classDiagram\n  note "I love this diagram!\n  Do you love it?"\n  class Class10 {\n    int id\n  }\n  note for Class10 "Cool class\n  I said it is very cool!"\n'
    const ed = new MermaidWysiwygEditor({ code })
    ed.dispatch({ type: 'cl.deleteClass', id: 'Class10' })
    expect(ed.code).toBe('classDiagram\n  note "I love this diagram!\n  Do you love it?"\n')
  })

  it('deletes a class with the namespaces it leaves empty', () => {
    const code = 'classDiagram\n  namespace Shop {\n    class Cart\n    namespace Billing {\n      class Invoice\n    }\n  }\n  namespace Shop.Catalog {\n    class Product\n  }\n  Cart --> Product\n  Invoice --> Cart\n'
    const ed = new MermaidWysiwygEditor({ code })
    ed.dispatch({ type: 'cl.deleteClass', id: 'Invoice' })
    expect(ed.code).toBe('classDiagram\n  namespace Shop {\n    class Cart\n  }\n  namespace Shop.Catalog {\n    class Product\n  }\n  Cart --> Product\n')
    ed.dispatch({ type: 'cl.deleteClass', id: 'Product' })
    expect(ed.code).toBe('classDiagram\n  namespace Shop {\n    class Cart\n  }\n')
  })

  it('refuses to delete the last class when nothing else would draw', () => {
    const ed = new MermaidWysiwygEditor({ code: 'classDiagram\n  class Class10 {\n    int id\n  }\n  cssClass "Class10" hot\n' })
    expect(ed.previewDelete(['class:Class10'])).toBeNull()
  })

  it('setAnnotation adds, rewrites, and removes <<...>> lines', () => {
    const ed = new MermaidWysiwygEditor({ code: CL })
    ed.dispatch({ type: 'cl.setAnnotation', id: 'Animal', annotation: 'interface' })
    expect(ed.code).toContain('Animal <|-- Duck\n  <<interface>> Animal')
    ed.dispatch({ type: 'cl.setAnnotation', id: 'Animal', annotation: 'abstract' })
    expect(ed.code).toContain('<<abstract>> Animal')
    expect(ed.code).not.toContain('interface')
    ed.dispatch({ type: 'cl.setAnnotation', id: 'Animal', annotation: null })
    expect(ed.code).not.toContain('<<')
  })

  it('addNoteFor appends a class note', () => {
    const ed = new MermaidWysiwygEditor({ code: CL })
    ed.dispatch({ type: 'cl.addNoteFor', id: 'Duck', text: 'quacks loudly' })
    expect(ed.code).toContain('note for Duck "quacks loudly"')
  })

  it('setCardinality inserts, edits, and removes quoted cardinalities', () => {
    const ed = new MermaidWysiwygEditor({ code: 'classDiagram\n  Customer --> Ticket : books\n' })
    const rel = ed.result.classGraph!.relations[0]
    ed.dispatch({ type: 'cl.setCardinality', relId: rel.entityId, side: 'source', value: '1' })
    expect(ed.code).toContain('Customer "1" --> Ticket : books')
    const rel2 = ed.result.classGraph!.relations[0]
    ed.dispatch({ type: 'cl.setCardinality', relId: rel2.entityId, side: 'target', value: '0..*' })
    expect(ed.code).toContain('Customer "1" --> "0..*" Ticket : books')
    const rel3 = ed.result.classGraph!.relations[0]
    ed.dispatch({ type: 'cl.setCardinality', relId: rel3.entityId, side: 'source', value: null })
    expect(ed.code).toContain('Customer --> "0..*" Ticket : books')
  })

  it('setRelationLabel adds and removes', () => {
    const ed = new MermaidWysiwygEditor({ code: CL })
    const rel = ed.result.classGraph!.relations[1]
    ed.dispatch({ type: 'cl.setRelationLabel', relId: rel.entityId, label: 'is a' })
    expect(ed.code).toContain('Animal <|-- Fish : is a')
  })
})

describe('state stereotype ops', () => {
  it('setStateType declares and rewrites stereotypes', () => {
    const ed = new MermaidWysiwygEditor({ code: 'stateDiagram-v2\n  A --> B\n' })
    ed.dispatch({ type: 'st.setStateType', id: 'B', stype: 'choice' })
    expect(ed.code.split('\n')[1]).toBe('  state B <<choice>>')
    ed.dispatch({ type: 'st.setStateType', id: 'B', stype: 'fork' })
    expect(ed.code.split('\n')[1]).toBe('  state B <<fork>>')
    ed.dispatch({ type: 'st.setStateType', id: 'B', stype: 'state' })
    expect(ed.code.split('\n')[1]).toBe('  state B')
  })

  it('addStateNote and reverseTransition', () => {
    const ed = new MermaidWysiwygEditor({ code: 'stateDiagram-v2\n  A --> B: go\n' })
    ed.dispatch({ type: 'st.addStateNote', id: 'A', side: 'right', text: 'hi' })
    expect(ed.code).toContain('note right of A: hi')
    const t = ed.result.state!.transitions[0]
    ed.dispatch({ type: 'st.reverseTransition', transId: t.entityId })
    expect(ed.code).toContain('B --> A: go')
  })
})

describe('two-way class relations', () => {
  it('renames a class in a two-way relation whose label follows the name without a space', () => {
    const code = 'classDiagram\n  Class08 <--> C2: Cool label\n  Class09 "1" --> "*" C2\n'
    const ed = new MermaidWysiwygEditor({ code })
    expect(parse(code).classGraph!.classes.map(c => c.id).sort()).toEqual(['C2', 'Class08', 'Class09'])
    ed.dispatch({ type: 'cl.renameClass', id: 'C2', name: 'Cx' })
    expect(ed.code).toBe('classDiagram\n  Class08 <--> Cx: Cool label\n  Class09 "1" --> "*" Cx\n')
  })

  it('reads every arrow end on both sides', () => {
    const code = 'classDiagram\n  A <|--|> B\n  C *..* D\n  E o--o F\n  G ()-- H\n  I --() J\n'
    expect(parse(code).classGraph!.relations.map(rel => `${rel.source}${rel.stmt.op}${rel.target}`))
      .toEqual(['A<|--|>B', 'C*..*D', 'Eo--oF', 'G()--H', 'I--()J'])
  })
})

it('counts every member with a closing parenthesis as a method, as Mermaid does', () => {
  const g = parse('classDiagram\n  class Duck {\n    +name *text**\n    _+_swim_()a_\n    run(a) then (b)\n    )odd\n  }\n').classGraph!
  expect(g.classById.get('Duck')!.members.map(m => m.kind)).toEqual(['attribute', 'method', 'method', 'attribute'])
})

describe('class type parameters', () => {
  const code = 'classDiagram\n  class Box~T~\n  Box --> Dog\n  Box~T~ : +T item\n'

  it('reads Box~T~ and Box as one class named Box', () => {
    const g = parse(code).classGraph!
    expect(g.classes.map(c => c.id).sort()).toEqual(['Box', 'Dog'])
    expect(g.relations.map(rel => rel.source)).toEqual(['Box'])
    expect(g.classById.get('Box')!.members.map(m => m.text)).toEqual(['+T item'])
    expect(g.classById.get('Box')!.generic).toBe('~T~')
  })

  it('renames every reference and keeps the type parameter', () => {
    const ed = new MermaidWysiwygEditor({ code })
    ed.dispatch({ type: 'cl.renameClass', id: 'Box', name: 'Crate' })
    expect(ed.code).toBe('classDiagram\n  class Crate~T~\n  Crate --> Dog\n  Crate~T~ : +T item\n')
  })

  it('keeps a lone parameterised class when renamed', () => {
    const ed = new MermaidWysiwygEditor({ code: 'classDiagram\n  class Box~T~\n' })
    ed.dispatch({ type: 'cl.renameClass', id: 'Box', name: 'Crate' })
    expect(ed.code).toBe('classDiagram\n  class Crate~T~\n')
  })
})

describe('other places that name a class', () => {
  const code = 'classDiagram\n  class Class20\n  Class10 --> Class20\n  class Class20 {\n    +int x\n  }\n  cssClass "Class10, Class20" styled\n  style Class20 fill:#f9f\n  click Class20 href "https://example.com"\n'

  it('renames every declaration and every reference', () => {
    const ed = new MermaidWysiwygEditor({ code })
    ed.dispatch({ type: 'cl.renameClass', id: 'Class20', name: 'Class30' })
    expect(ed.code).toBe(code.replaceAll('Class20', 'Class30'))
  })

  it('deletes every declaration and drops the class from the other lines', () => {
    const ed = new MermaidWysiwygEditor({ code })
    expect(ed.previewDelete(['class:Class20'])).toBe('classDiagram\n  class Class10\n  cssClass "Class10" styled\n')
  })
})

describe('class names and declarations read as Mermaid reads them', () => {
  const read = (code: string) => {
    const graph = parse(code).classGraph!
    return {
      classes: graph.classes.map(c => [c.id, c.members.length]),
      relations: graph.relations.map(r => `${r.source}>${r.target}`),
    }
  }

  it.each([
    ['an annotation on the declaration', 'classDiagram\n  class Shape <<interface>>', [['Shape', 0]], []],
    ['a css class on the declaration', 'classDiagram\n  class Animal:::someclass {\n    -int sizeInFeet\n    -canEat()\n  }\n  class Plant:::green', [['Animal', 2], ['Plant', 0]], []],
    ['a type parameter with a comma', 'classDiagram\n  class Cache~K, V~\n  Repository~T~ <|.. Cache~K, V~', [['Cache', 0], ['Repository', 0]], ['Repository>Cache']],
    ['names in backticks', 'classDiagram\n  class `Animal Class!`\n  `Animal Class!` --> `Car Class`', [['Animal Class!', 0], ['Car Class', 0]], ['Animal Class!>Car Class']],
    ['accessibility lines', 'classDiagram\n  accTitle: A title\n  accDescr: A description\n  accDescr {\n    more\n  }\n  A --> B', [['A', 0], ['B', 0]], ['A>B']],
    ['an annotation with math in a block', 'classDiagram\n  class Vector {\n    <<$$\\mathbb R^n$$>>\n    +dot() float\n  }', [['Vector', 1]], []],
    ['names in other scripts', 'classDiagram\n  class 注文 {\n    +数量 int\n  }\n  class Café["Café ☕"] {\n    +crème\n  }\n  注文 --> Café : 配達', [['注文', 1], ['Café', 1]], ['注文>Café']],
  ])('reads %s', (_, code, classes, relations) => {
    expect(read(code)).toEqual({ classes, relations })
  })

  it('keeps a type parameter with a comma when the class is renamed', () => {
    const ed = new MermaidWysiwygEditor({ code: 'classDiagram\n  class Cache~K, V~\n  Repository~T~ <|.. Cache~K, V~' })
    ed.dispatch({ type: 'cl.renameClass', id: 'Cache', name: 'Store' })
    expect(ed.code).toBe('classDiagram\n  class Store~K, V~\n  Repository~T~ <|.. Store~K, V~')
  })

  it('renames a class in backticks inside its backticks', () => {
    const ed = new MermaidWysiwygEditor({ code: 'classDiagram\n  class `Car Class`\n  A --> `Car Class`' })
    ed.dispatch({ type: 'cl.renameClass', id: 'Car Class', name: 'Truck' })
    expect(ed.code).toBe('classDiagram\n  class `Truck`\n  A --> `Truck`')
  })
})

describe('a class with its body on one line', () => {
  const edit = (code: string, ...ops: EditorOp[]) => {
    const ed = new MermaidWysiwygEditor({ code })
    for (const op of ops) expect(ed.dispatch(op)).not.toBeNull()
    return ed.code
  }

  it('keeps its type parameter and its body when renamed', () => {
    expect(edit('classDiagram\n  class Box~T~ {}\n', { type: 'cl.renameClass', id: 'Box', name: 'Crate' })).toBe('classDiagram\n  class Crate~T~ {}\n')
  })

  it('opens over several lines for a new member', () => {
    expect(edit('classDiagram\n  class Box {}\n', { type: 'cl.addMember', id: 'Box', text: '+age' }, { type: 'cl.addMember', id: 'Box', text: '+size' }))
      .toBe('classDiagram\n  class Box {\n    +age\n    +size\n  }\n')
    expect(edit('classDiagram\n  class Box { +age }\n', { type: 'cl.addMember', id: 'Box', text: '+size' }))
      .toBe('classDiagram\n  class Box {\n    +age\n    +size\n  }\n')
  })

  it('loses the braces with its only member', () => {
    expect(edit('classDiagram\n  class Box:::hot { +age }\n', { type: 'cl.deleteMember', id: 'Box', memberLine: 1 })).toBe('classDiagram\n  class Box:::hot\n')
  })
})

it('does not declare a class again when its label spans lines', () => {
  const ed = new MermaidWysiwygEditor({ code: 'classDiagram\n  Car --> Van\n  class Car["Big\n  car"]' })
  expect(ed.dispatch({ type: 'cl.renameClass', id: 'Car', name: 'Small car' })).toBeNull()
})
