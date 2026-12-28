import { describe, expect, it } from 'vitest'
import { labelDisplayText, MermaidWysiwygEditor, type EditorOp } from '../src'
import { connected, drawn, read, tag } from './drawn'

type Change = (facts: string[]) => string[]
interface Form {
  form: string
  id: string
  at: string
  ref?: string
}
interface Op {
  op: string
  source: (form: Required<Form>) => string
  run: (id: string) => EditorOp
  change: (id: string, form: Required<Form>) => Change[]
  except?: string[]
  only?: string[]
  gone?: boolean
  kept?: boolean
}

const add = (...facts: string[]): Change => (all) => [...all, ...facts]
const drop = (...facts: string[]): Change => (all) => {
  expect(all).toEqual(expect.arrayContaining(facts))
  return all.filter((fact) => !facts.includes(fact))
}
const without = (id: string): Change => (all) => all.filter((fact) => !fact.includes(tag(id)))
const rename = (from: string, to: string): Change => (all) => all.map((fact) => fact.replaceAll(tag(from), tag(to)))
const swap = (from: string, to: string): Change => (all) => all.map((fact) => {
  const [head, tail] = fact.split(' reads ')
  const middle = head.startsWith(tag(from) + ' ') && head.endsWith(' ' + tag(to)) ? head.slice(tag(from).length, -tag(to).length) : null
  return middle === null ? fact : tag(to) + middle + tag(from) + (tail === undefined ? '' : ' reads ' + tail)
})
const word = (text: string) => new RegExp(`(?<![\\w-])${text.replace(/[^\p{L}\p{N}]/gu, '\\$&')}(?![\\w-])`)
const description = (code: string) => /accDescr \{[^}]*\}/.exec(code)?.[0]
const lines = (header: string, ...rows: string[]) => [header, ...rows.map((row) => '  ' + row)].join('\n')

const texts = [['--', '-->', 'normal'], ['==', '==>', 'thick'], ['-.', '.->', 'dotted']]
const overLines: Op[] = texts.flatMap(([open, close, stroke]) => {
  const between = (f: Required<Form>, to = 'Item') => lines('flowchart LR', `${f.at} ${open} yes`, `no ${close} ${to}`)
  const link = (id: string) => [`${tag(id)} -> <Item>`, `${tag(id)} arrow_point-${stroke} <Item>`]
  const text = (id: string) => `${tag(id)} -> <Item> reads yes\n  no`
  const edgeId = (id: string) => `edge:${id}->Item#0`
  return [
    { op: `delete from a ${stroke} link whose text runs over a line end`, source: (f) => between(f, 'Item[Next]'),
      run: (id) => ({ type: 'deleteNode', id }), change: (id) => [without(id)], gone: true },
    { op: `delete the target of a ${stroke} link whose text runs over a line end from`, source: (f) => between(f),
      run: () => ({ type: 'deleteNode', id: 'Item' }), change: () => [without('Item')] },
    { op: `delete the node before a ${stroke} link whose text runs over a line end from`, source: (f) => between(f).replace('LR\n  ', 'LR\n  Other --> '),
      run: () => ({ type: 'deleteNode', id: 'Other' }), change: () => [without('Other')] },
    { op: `delete a ${stroke} link whose text runs over a line end from`, source: (f) => between(f),
      run: (id) => ({ type: 'deleteEdge', edgeId: edgeId(id) }), change: (id) => [drop(...link(id), text(id))] },
    { op: `reverse a ${stroke} link whose text runs over a line end from`, source: (f) => between(f),
      run: (id) => ({ type: 'reverseEdge', edgeId: edgeId(id) }), change: (id) => [swap(id, 'Item')] },
    { op: `connect beside a ${stroke} link whose text runs over a line end from`, source: (f) => between(f),
      run: (id) => ({ type: 'connect', source: 'Item', target: id }), change: (id) => [add(`<Item> -> ${tag(id)}`, `<Item> arrow_point-normal ${tag(id)}`)] },
    { op: `take the head off a ${stroke} link whose text runs over a line end from`, source: (f) => between(f),
      run: (id) => ({ type: 'setEdgeStyle', edgeId: edgeId(id), arrowEnd: 'open' }), change: (id) => [drop(link(id)[1]), add(`${tag(id)} arrow_open-${stroke} <Item>`)] },
    { op: `retype the text over a line end of a ${stroke} link from`, source: (f) => between(f),
      run: (id) => ({ type: 'setEdgeLabel', edgeId: edgeId(id), label: 'maybe' }), change: (id) => [drop(text(id)), add(`${tag(id)} -> <Item> reads maybe`)] },
    { op: `clear the text over a line end of a ${stroke} link from`, source: (f) => between(f),
      run: (id) => ({ type: 'setEdgeLabel', edgeId: edgeId(id), label: '' }), change: (id) => [drop(text(id))] },
  ]
})

const headed = ['a single letter that is a circle', 'a single letter that is a cross', 'one that ends like a circle after an accent', 'one that ends like a cross after a number']

const types: Record<string, { forms: Form[]; ops: Op[] }> = {
  class: {
    forms: [
      { form: 'plain', id: 'Car', at: 'Car' },
      { form: 'backticked with a space', id: 'Car Class', at: '`Car Class`' },
      { form: 'backticked', id: 'Truck', at: '`Truck`' },
      { form: 'a backticked reserved word', id: 'class', at: '`class`' },
      { form: 'generic', id: 'Box', at: 'Box~T~', ref: 'Box' },
      { form: 'long generic', id: 'Box', at: 'Box~Element~', ref: 'Box' },
      { form: 'generic with a comma', id: 'Box', at: 'Box~K, V~', ref: 'Box' },
      { form: 'backticked generic', id: 'Car Class', at: '`Car Class`~T~', ref: '`Car Class`' },
      { form: 'unicode', id: '注文', at: '注文' },
      { form: 'decimal', id: '2.5', at: '2.5' },
      { form: 'dotted', id: 'Shop.Car', at: 'Shop.Car' },
      { form: 'hyphenated', id: 'my-car', at: 'my-car' },
      { form: 'a keyword Mermaid allows', id: 'direction', at: 'direction' },
      { form: 'one that starts like a circle', id: 'order', at: 'order' },
      { form: 'one that ends like a circle', id: 'Pro', at: 'Pro' },
      { form: 'backticked and ends like a circle', id: 'vidéo', at: '`vidéo`' },
    ],
    ops: [
      { op: 'connect from', source: (f) => lines('classDiagram', `class ${f.at}`, 'class Item'),
        run: (id) => ({ type: 'cl.connect', source: id, target: 'Item' }),
        change: (id) => [add(`${tag(id)} -> <Item>`, `${tag(id)} none-solid-dependency <Item>`)] },
      { op: 'connect to', source: (f) => lines('classDiagram', `${f.at} <|-- Item`),
        run: (id) => ({ type: 'cl.connect', source: 'Item', target: id, label: 'uses' }),
        change: (id) => [add(`<Item> -> ${tag(id)}`, `<Item> none-solid-dependency ${tag(id)}`, `<Item> -> ${tag(id)} reads uses`)] },
      { op: 'rename', source: (f) => lines('classDiagram', `class ${f.at} {`, '  +int age', '}', `${f.at} --> Item : x`, `Item --> ${f.at}`, `${f.at} : +go()`, `<<interface>> ${f.at}`, `note for ${f.ref} "hi"`),
        run: (id) => ({ type: 'cl.renameClass', id, name: 'Van' }),
        change: (id) => [rename(id, 'Van')] },
      { op: 'rename where only a member names it', source: (f) => lines('classDiagram', `${f.at} : +go()`, 'class Item'),
        run: (id) => ({ type: 'cl.renameClass', id, name: 'Van' }), change: (id) => [rename(id, 'Van')] },
      { op: 'rename where css and clicks name it', source: (f) => lines('classDiagram', `${f.at} --> Item`, `cssClass "${f.id},Item,Other" hot`, `click ${f.ref} href "https://a.b"`, `callback ${f.ref} "go"`),
        run: (id) => ({ type: 'cl.renameClass', id, name: 'Van' }), change: (id) => [rename(id, 'Van')], except: ['decimal'] },
      { op: 'rename where an accessible description names', source: (f) => lines('classDiagram', `Item --> ${f.at}`, 'accDescr {', `  style ${f.ref} is prose`, `  ${f.at} --> Other`, '}'), kept: true,
        run: (id) => ({ type: 'cl.renameClass', id, name: 'Van' }), change: (id) => [rename(id, 'Van')] },
      { op: 'title a declared', source: (f) => lines('classDiagram', `class ${f.at}`, `${f.at} --> Item`),
        run: (id) => ({ type: 'cl.renameClass', id, name: 'Big van' }), change: (id) => [add(`${tag(id)} reads Big van`)] },
      { op: 'title an implicit', source: (f) => lines('classDiagram', `${f.at} --> Item`),
        run: (id) => ({ type: 'cl.renameClass', id, name: 'Big van' }), change: (id) => [add(`${tag(id)} reads Big van`)] },
      { op: 'reverse from', source: (f) => lines('classDiagram', `${f.at} "1" *-- "2" Item : x`),
        run: (id) => ({ type: 'cl.reverseRelation', relId: `rel:${id}->Item#0` }), change: (id) => [swap(id, 'Item')] },
      { op: 'reverse to', source: (f) => lines('classDiagram', `Item~K~ --> ${f.at}`),
        run: (id) => ({ type: 'cl.reverseRelation', relId: `rel:Item->${id}#0` }), change: (id) => [swap('Item', id)] },
      { op: 'connect in a namespace', source: (f) => lines('classDiagram', 'namespace Shop {', `  class ${f.at}`, '}', 'class Item'),
        run: (id) => ({ type: 'cl.connect', source: id, target: 'Item' }),
        change: (id) => [add(`${tag(id)} -> <Item>`, `${tag(id)} none-solid-dependency <Item>`)] },
      { op: 'annotate in a namespace', source: (f) => lines('classDiagram', 'namespace Shop {', `  class ${f.at}`, '}'),
        run: (id) => ({ type: 'cl.setAnnotation', id, annotation: 'interface' }), change: (id) => [add(`${tag(id)} as interface`)] },
      { op: 'rename one with an empty body,', source: (f) => lines('classDiagram', `class ${f.at} {}`, `Item --> ${f.at}`),
        run: (id) => ({ type: 'cl.renameClass', id, name: 'Van' }), change: (id) => [rename(id, 'Van')] },
      { op: 'title one with a body on one line,', source: (f) => lines('classDiagram', `class ${f.at} { +age }`, `Item --> ${f.at}`),
        run: (id) => ({ type: 'cl.renameClass', id, name: 'Big van' }), change: (id) => [add(`${tag(id)} reads Big van`)] },
      { op: 'connect one with an empty body,', source: (f) => lines('classDiagram', `class ${f.at}{}`, 'class Item'),
        run: (id) => ({ type: 'cl.connect', source: id, target: 'Item' }),
        change: (id) => [add(`${tag(id)} -> <Item>`, `${tag(id)} none-solid-dependency <Item>`)] },
      { op: 'add a member to an empty body of', source: (f) => lines('classDiagram', `class ${f.at} { }`, `Item --> ${f.at}`),
        run: (id) => ({ type: 'cl.addMember', id, text: '+size' }), change: (id) => [add(`${tag(id)} has +size`)] },
      { op: 'add a member to a body on one line of', source: (f) => lines('classDiagram', 'namespace Shop {', `  class ${f.at}["L"] { +age }`, '}'),
        run: (id) => ({ type: 'cl.addMember', id, text: '+size' }), change: (id) => [add(`${tag(id)} has +size`)] },
      { op: 'add a member to the block, not after a later line, of', source: (f) => lines('classDiagram', `class ${f.at} {`, '  +age', '}', `${f.at} : +go`),
        run: (id) => ({ type: 'cl.addMember', id, text: '+size' }), change: (id) => [add(`${tag(id)} has +size`)] },
      { op: 'edit the member in a body on one line of', source: (f) => lines('classDiagram', `class ${f.at} { +age }`),
        run: (id) => ({ type: 'cl.setMemberText', id, memberLine: 1, text: '+size' }), change: (id) => [drop(`${tag(id)} has +age`), add(`${tag(id)} has +size`)] },
      { op: 'delete the member in a body on one line of', source: (f) => lines('classDiagram', `class ${f.at}:::hot { +age }`),
        run: (id) => ({ type: 'cl.deleteMember', id, memberLine: 1 }), change: (id) => [drop(`${tag(id)} has +age`)] },
      { op: 'annotate one with an empty body,', source: (f) => lines('classDiagram', `class ${f.at} {}`),
        run: (id) => ({ type: 'cl.setAnnotation', id, annotation: 'interface' }), change: (id) => [add(`${tag(id)} as interface`)] },
      { op: 'annotate one with a body on one line,', source: (f) => lines('classDiagram', `class ${f.at} { +age }`),
        run: (id) => ({ type: 'cl.setAnnotation', id, annotation: 'interface' }), change: (id) => [add(`${tag(id)} as interface`)] },
      { op: 'reannotate in a body on one line', source: (f) => lines('classDiagram', `class ${f.at} { <<interface>> }`),
        run: (id) => ({ type: 'cl.setAnnotation', id, annotation: 'service' }), change: (id) => [drop(`${tag(id)} as interface`), add(`${tag(id)} as service`)] },
      { op: 'remove the annotation in a body on one line of', source: (f) => lines('classDiagram', `class ${f.at}:::hot { <<interface>> }`),
        run: (id) => ({ type: 'cl.setAnnotation', id, annotation: null }), change: (id) => [drop(`${tag(id)} as interface`)] },
      { op: 'rename where an annotation touches it,', source: (f) => lines('classDiagram', `class ${f.at}`, `<<interface>>${f.at}`),
        run: (id) => ({ type: 'cl.renameClass', id, name: 'Van' }), change: (id) => [rename(id, 'Van')] },
      { op: 'reannotate where the annotation touches it,', source: (f) => lines('classDiagram', `class ${f.at}`, `<< interface >>${f.at}`),
        run: (id) => ({ type: 'cl.setAnnotation', id, annotation: 'service' }), change: (id) => [drop(`${tag(id)} as interface`), add(`${tag(id)} as service`)] },
      { op: 'delete one with bodies on one line', source: (f) => lines('classDiagram', `class ${f.at} {}`, `class ${f.at} { +age }`, 'class Item {}', `<<interface>>${f.at}`, `Item --> ${f.at}`), gone: true,
        run: (id) => ({ type: 'cl.deleteClass', id }), change: (id) => [without(id)] },
      { op: 'delete a neighbour with a body on one line of', source: (f) => lines('classDiagram', `class ${f.at} {}`, 'class Item { +age }', `Item --> ${f.at}`),
        run: () => ({ type: 'cl.deleteClass', id: 'Item' }), change: () => [without('Item')] },
      ...([['rename', (id) => ({ type: 'cl.renameClass', id, name: 'Van' }), (id) => [rename(id, 'Van')]],
        ['add a member to', (id) => ({ type: 'cl.addMember', id, text: '+size' }), (id) => [add(`${tag(id)} has +size`)]],
        ['delete the last member of', (id) => ({ type: 'cl.deleteMember', id, memberLine: 3 }), (id) => [drop(`${tag(id)} has +go`)]],
        ['edit the last member of', (id) => ({ type: 'cl.setMemberText', id, memberLine: 3, text: '+size' }), (id) => [drop(`${tag(id)} has +go`), add(`${tag(id)} has +size`)]],
        ['delete', (id) => ({ type: 'cl.deleteClass', id }), (id) => [without(id)]],
      ] satisfies [string, Op['run'], Op['change']][]).map(([op, run, change]): Op => ({ op: `${op} one whose brace follows a member,`, run, change,
        source: (f) => lines('classDiagram', `class ${f.at} {`, '  +age', '  +go }', `Item --> ${f.at}`, 'Other --> Item : kept') })),
      { op: 'connect one whose brace follows a member in a namespace', source: (f) => lines('classDiagram', 'namespace Shop {', `  class ${f.at} {`, '    +go }', '}', 'class Item'),
        run: (id) => ({ type: 'cl.connect', source: id, target: id }), change: (id) => [add(`${tag(id)} -> ${tag(id)}`, `${tag(id)} none-solid-dependency ${tag(id)}`)] },
      { op: 'unannotate one whose brace follows', source: (f) => lines('classDiagram', `class ${f.at} {`, '  +age', '  <<interface>> }', 'class Other'),
        run: (id) => ({ type: 'cl.setAnnotation', id, annotation: null }), change: (id) => [drop(`${tag(id)} as interface`)] },
      { op: 'add a member in a namespace', source: (f) => lines('classDiagram', 'namespace Shop {', `  class ${f.at}`, '}'),
        run: (id) => ({ type: 'cl.addMember', id, text: '+age' }), change: (id) => [add(`${tag(id)} has +age`)] },
      { op: 'reannotate a declaration', source: (f) => lines('classDiagram', `class ${f.at} <<interface>>`, 'class Item'),
        run: (id) => ({ type: 'cl.setAnnotation', id, annotation: 'service' }), change: (id) => [drop(`${tag(id)} as interface`), add(`${tag(id)} as service`)] },
      { op: 'remove the annotation of a declaration', source: (f) => lines('classDiagram', `class ${f.at} <<interface>> {`, '  +int age', '}'),
        run: (id) => ({ type: 'cl.setAnnotation', id, annotation: null }), change: (id) => [drop(`${tag(id)} as interface`)] },
      { op: 'reverse a compact dotted link from', source: (f) => lines('classDiagram', `${f.at}..>Item : x`),
        run: (id) => ({ type: 'cl.reverseRelation', relId: `rel:${id}->Item#0` }), change: (id) => [swap(id, 'Item')] },
      { op: 'reverse a compact link without heads to', source: (f) => lines('classDiagram', `Item..${f.at}`),
        run: (id) => ({ type: 'cl.reverseRelation', relId: `rel:Item->${id}#0` }), change: (id) => [swap('Item', id)] },
      { op: 'reverse a compact solid link from', source: (f) => lines('classDiagram', `${f.at}--Item`),
        run: (id) => ({ type: 'cl.reverseRelation', relId: `rel:${id}->Item#0` }), change: (id) => [swap(id, 'Item')] },
      { op: 'reverse a compact link whose circle follows a cardinality from', source: (f) => lines('classDiagram', `Item"1"o--${f.at}`),
        run: (id) => ({ type: 'cl.reverseRelation', relId: `rel:Item->${id}#0` }), change: (id) => [swap('Item', id)] },
      { op: 'take the head off a compact link to', source: (f) => lines('classDiagram', `Item-->${f.at}`),
        run: (id) => ({ type: 'cl.setRelationType', relId: `rel:Item->${id}#0`, op: '--' }),
        change: (id) => [drop(`<Item> none-solid-dependency ${tag(id)}`), add(`<Item> none-solid-none ${tag(id)}`)] },
      { op: 'aggregate a compact link from', source: (f) => lines('classDiagram', `${f.at}--Item`),
        run: (id) => ({ type: 'cl.setRelationType', relId: `rel:${id}->Item#0`, op: 'o--' }),
        change: (id) => [drop(`${tag(id)} none-solid-none <Item>`), add(`${tag(id)} aggregation-solid-none <Item>`)] },
      { op: 'clear a target cardinality on a compact link to', source: (f) => lines('classDiagram', `Item--"1"${f.at}`),
        run: (id) => ({ type: 'cl.setCardinality', relId: `rel:Item->${id}#0`, side: 'target', value: null }), change: (id) => [drop(`1 at ${tag(id)} of <Item>`)] },
      { op: 'clear a source cardinality on a compact link from', source: (f) => lines('classDiagram', `${f.at}"1"o--Item`),
        run: (id) => ({ type: 'cl.setCardinality', relId: `rel:${id}->Item#0`, side: 'source', value: null }), change: (id) => [drop(`1 at ${tag(id)} of <Item>`)] },
      { op: 'rename to a name that starts like a circle', source: (f) => lines('classDiagram', `${f.at}--Item`, `Item..${f.at}`, `cssClass "Item,${f.id}" hot`), except: ['one that starts like a circle', 'decimal'],
        run: (id) => ({ type: 'cl.renameClass', id, name: 'oven' }), change: (id) => [rename(id, 'oven')] },
      { op: 'rename next to a circle joined to', source: (f) => lines('classDiagram', `Item--o ${f.at}`, `${f.at} o--Item`, 'Item--o注', '注o--Item'),
        run: () => ({ type: 'cl.renameClass', id: '注', name: 'Van' }), change: () => [rename('注', 'Van')], except: ['unicode'] },
      { op: 'rename a neighbour on compact links of', source: (f) => lines('classDiagram', ...['--', '..', '<|--', '*--', '<--', '<|..', '<..'].map((link) => `Item${link}${f.at}`), ...['--', '..', '--|>', '--*', '-->', '..|>', '..>'].map((link) => `${f.at}${link}Item`)),
        run: () => ({ type: 'cl.renameClass', id: 'Item', name: 'Van' }), change: () => [rename('Item', 'Van')] },
      { op: 'set a cardinality of a compact dotted link from', source: (f) => lines('classDiagram', `${f.at}..Item`),
        run: (id) => ({ type: 'cl.setCardinality', relId: `rel:${id}->Item#0`, side: 'source', value: '1' }), change: (id) => [add(`1 at ${tag(id)} of <Item>`)] },
      { op: 'delete the compact dotted link of', source: (f) => lines('classDiagram', `${f.at}..>Item`),
        run: (id) => ({ type: 'cl.deleteRelation', relId: `rel:${id}->Item#0` }), change: (id) => [drop(`${tag(id)} -> <Item>`, `${tag(id)} none-dotted-dependency <Item>`)] },
      { op: 'delete the compact solid link of', source: (f) => lines('classDiagram', `Item--${f.at}`),
        run: (id) => ({ type: 'cl.deleteRelation', relId: `rel:Item->${id}#0` }), change: (id) => [drop(`<Item> -> ${tag(id)}`, `<Item> none-solid-none ${tag(id)}`)] },
      { op: 'delete a neighbour on a compact dotted link of', source: (f) => lines('classDiagram', `Item..>${f.at}`),
        run: () => ({ type: 'cl.deleteClass', id: 'Item' }), change: () => [without('Item')] },
      { op: 'annotate a declared', source: (f) => lines('classDiagram', `class ${f.at}`, 'class Item'),
        run: (id) => ({ type: 'cl.setAnnotation', id, annotation: 'interface' }), change: (id) => [add(`${tag(id)} as interface`)] },
      { op: 'annotate an implicit', source: (f) => lines('classDiagram', `Item --> ${f.at}`),
        run: (id) => ({ type: 'cl.setAnnotation', id, annotation: 'interface' }), change: (id) => [add(`${tag(id)} as interface`)] },
      { op: 'reannotate', source: (f) => lines('classDiagram', `class ${f.at}`, `<<interface>> ${f.at}`),
        run: (id) => ({ type: 'cl.setAnnotation', id, annotation: 'service' }), change: (id) => [drop(`${tag(id)} as interface`), add(`${tag(id)} as service`)] },
      { op: 'note', source: (f) => lines('classDiagram', `Item --> ${f.at}`),
        run: (id) => ({ type: 'cl.addNoteFor', id, text: 'hi' }), change: (id) => [add(`${tag(id)} noted hi`)] },
      { op: 'add a member to a declared', source: (f) => lines('classDiagram', `class ${f.at}`),
        run: (id) => ({ type: 'cl.addMember', id, text: '+age' }), change: (id) => [add(`${tag(id)} has +age`)] },
      { op: 'add a member to an implicit', source: (f) => lines('classDiagram', `Item --> ${f.at}`),
        run: (id) => ({ type: 'cl.addMember', id, text: '+age' }), change: (id) => [add(`${tag(id)} has +age`)] },
      { op: 'edit a member', source: (f) => lines('classDiagram', `${f.at} : +age`),
        run: (id) => ({ type: 'cl.setMemberText', id, memberLine: 1, text: '+size' }), change: (id) => [drop(`${tag(id)} has +age`), add(`${tag(id)} has +size`)] },
      { op: 'delete the only member', source: (f) => lines('classDiagram', `${f.at} : +age`, 'class Item'),
        run: (id) => ({ type: 'cl.deleteMember', id, memberLine: 1 }), change: (id) => [drop(`${tag(id)} has +age`)] },
      { op: 'set a source cardinality', source: (f) => lines('classDiagram', `${f.at} --> Item : x`),
        run: (id) => ({ type: 'cl.setCardinality', relId: `rel:${id}->Item#0`, side: 'source', value: '1' }), change: (id) => [add(`1 at ${tag(id)} of <Item>`)] },
      { op: 'clear a source cardinality', source: (f) => lines('classDiagram', `${f.at} "1" --> Item`),
        run: (id) => ({ type: 'cl.setCardinality', relId: `rel:${id}->Item#0`, side: 'source', value: null }), change: (id) => [drop(`1 at ${tag(id)} of <Item>`)] },
      { op: 'set a target cardinality', source: (f) => lines('classDiagram', `Item --> ${f.at}`),
        run: (id) => ({ type: 'cl.setCardinality', relId: `rel:Item->${id}#0`, side: 'target', value: '1' }), change: (id) => [add(`1 at ${tag(id)} of <Item>`)] },
      { op: 'clear a target cardinality', source: (f) => lines('classDiagram', `Item --> "1" ${f.at}`),
        run: (id) => ({ type: 'cl.setCardinality', relId: `rel:Item->${id}#0`, side: 'target', value: '' }), change: (id) => [drop(`1 at ${tag(id)} of <Item>`)] },
      { op: 'label a relation to', source: (f) => lines('classDiagram', `Item --> ${f.at}`),
        run: (id) => ({ type: 'cl.setRelationLabel', relId: `rel:Item->${id}#0`, label: 'uses' }), change: (id) => [add(`<Item> -> ${tag(id)} reads uses`)] },
      { op: 'unlabel a relation to', source: (f) => lines('classDiagram', `Item --> ${f.at} : uses`),
        run: (id) => ({ type: 'cl.setRelationLabel', relId: `rel:Item->${id}#0`, label: '' }), change: (id) => [drop(`<Item> -> ${tag(id)} reads uses`)] },
      { op: 'change the type of a relation from', source: (f) => lines('classDiagram', `${f.at} --> Item`),
        run: (id) => ({ type: 'cl.setRelationType', relId: `rel:${id}->Item#0`, op: '..' }),
        change: (id) => [drop(`${tag(id)} none-solid-dependency <Item>`), add(`${tag(id)} none-dotted-none <Item>`)] },
      { op: 'delete a neighbour of', source: (f) => lines('classDiagram', `${f.at} --> Item`, `Item --> ${f.at}`),
        run: () => ({ type: 'cl.deleteClass', id: 'Item' }), change: () => [without('Item')] },
      { op: 'delete the relation of', source: (f) => lines('classDiagram', `${f.at} --> Item`),
        run: (id) => ({ type: 'cl.deleteRelation', relId: `rel:${id}->Item#0` }), change: (id) => [drop(`${tag(id)} -> <Item>`, `${tag(id)} none-solid-dependency <Item>`)] },
      { op: 'delete the relation that declares the parameter of', source: (f) => lines('classDiagram', `${f.at} --> Item`, `${f.ref} --> Item`),
        run: (id) => ({ type: 'cl.deleteRelation', relId: `rel:${id}->Item#0` }), change: (id) => [(all) => {
          const rest = [...all]
          for (const fact of [`${tag(id)} -> <Item>`, `${tag(id)} none-solid-dependency <Item>`]) rest.splice(rest.indexOf(fact), 1)
          return rest
        }] },
      { op: 'delete', source: (f) => lines('classDiagram', `class ${f.at} {`, '  +int age', '}', `${f.at} --> Item`, `${f.at} : +go()`, `<<interface>> ${f.at}`, `note for ${f.ref} "hi"`, `cssClass "${f.id},Item,Other" hot`, `click ${f.ref} href "https://a.b"`),
        run: (id) => ({ type: 'cl.deleteClass', id }), change: (id) => [without(id)], gone: true },
    ],
  },
  er: {
    forms: [
      { form: 'plain', id: 'ORDER', at: 'ORDER' },
      { form: 'quoted with a space', id: 'Order Line', at: '"Order Line"' },
      { form: 'quoted', id: 'LINE', at: '"LINE"' },
      { form: 'a quoted reserved word', id: 'one', at: '"one"' },
      { form: 'quoted with punctuation', id: "it's [x]: a--b", at: '"it\'s [x]: a--b"' },
      { form: 'styled', id: 'ORDER', at: 'ORDER:::hot', ref: 'ORDER' },
      { form: 'styled twice', id: 'ORDER', at: 'ORDER:::hot,cold', ref: 'ORDER' },
      { form: 'quoted and styled', id: 'Order Line', at: '"Order Line":::hot', ref: '"Order Line"' },
      { form: 'unicode', id: '注文', at: '注文' },
      { form: 'decimal', id: '2.5', at: '2.5' },
      { form: 'dotted', id: 'shop.order', at: 'shop.order' },
      { form: 'hyphenated', id: 'ORDER-LINE', at: 'ORDER-LINE' },
      { form: 'a keyword Mermaid allows', id: 'direction', at: 'direction' },
    ],
    ops: [
      { op: 'connect from', source: (f) => lines('erDiagram', `${f.at} {`, '  string a', '}', 'ITEM {', '  string b', '}'),
        run: (id) => ({ type: 'er.connect', source: id, target: 'ITEM' }),
        change: (id) => [add(`${tag(id)} -> <ITEM>`, `${tag(id)} onlyOne-true-zeroOrMore <ITEM>`, `${tag(id)} -> <ITEM> reads relates`)] },
      { op: 'connect to', source: (f) => lines('erDiagram', `${f.at} ||--|| ITEM : x`),
        run: (id) => ({ type: 'er.connect', source: 'ITEM', target: id, label: 'has' }),
        change: (id) => [add(`<ITEM> -> ${tag(id)}`, `<ITEM> onlyOne-true-zeroOrMore ${tag(id)}`, `<ITEM> -> ${tag(id)} reads has`)] },
      { op: 'connect an aliased', source: (f) => lines('erDiagram', `${f.ref}["Shown"]`, 'ITEM'),
        run: (id) => ({ type: 'er.connect', source: 'ITEM', target: id, label: 'has' }),
        change: (id) => [add(`<ITEM> -> ${tag(id)}`, `<ITEM> onlyOne-true-zeroOrMore ${tag(id)}`, `<ITEM> -> ${tag(id)} reads has`)] },
      { op: 'rename', source: (f) => lines('erDiagram', `${f.at} {`, '  string a', '}', `${f.at} ||--|| ITEM : x`, `ITEM ||--o{ ${f.at} : y`),
        run: (id) => ({ type: 'er.renameEntity', id, name: 'CART' }), change: (id) => [rename(id, 'CART')] },
      { op: 'rename where an accessible description names', source: (f) => lines('erDiagram', `ITEM ||--|| ${f.at} : x`, 'accDescr {', `  ${f.at} ||--|| OTHER : prose`, '}'), kept: true,
        run: (id) => ({ type: 'er.renameEntity', id, name: 'CART' }), change: (id) => [rename(id, 'CART')] },
      { op: 'delete one an accessible description names,', source: (f) => lines('erDiagram', `ITEM ||--|| ${f.at} : x`, 'accDescr {', `  ${f.at} ||--|| OTHER : prose`, '}'), kept: true,
        run: (id) => ({ type: 'er.deleteEntity', id }), change: (id) => [without(id)] },
      { op: 'retitle', source: (f) => lines('erDiagram', `${f.at}`, `${f.at} ||--|| ITEM : x`),
        run: (id) => ({ type: 'er.renameEntity', id, name: 'Big cart' }),
        change: (id, f) => [f.at.startsWith('"') ? rename(id, 'Big cart') : add(`${tag(id)} reads Big cart`)] },
      { op: 'retitle an implicit', source: (f) => lines('erDiagram', `${f.at} ||--|| ITEM : x`),
        run: (id) => ({ type: 'er.renameEntity', id, name: 'Big cart' }),
        change: (id, f) => [f.at.startsWith('"') ? rename(id, 'Big cart') : add(`${tag(id)} reads Big cart`)] },
      { op: 'retitle an aliased', source: (f) => lines('erDiagram', `${f.ref}["Shown"]`, 'ITEM'),
        run: (id) => ({ type: 'er.renameEntity', id, name: 'Big cart' }),
        change: (id) => [drop(`${tag(id)} reads Shown`), add(`${tag(id)} reads Big cart`)] },
      { op: 'rename where css names it', source: (f) => lines('erDiagram', `${f.at} ||--|| ITEM : x`, `class ${f.id},ITEM warm`, 'classDef warm fill:#f00'),
        run: (id) => ({ type: 'er.renameEntity', id, name: 'CART' }), change: (id) => [add(`${tag(id)} reads CART`)],
        except: ['quoted with a space', 'a quoted reserved word', 'quoted with punctuation', 'quoted and styled', 'decimal', 'dotted'] },
      { op: 'set the left cardinality of', source: (f) => lines('erDiagram', `${f.at} ||--|| ITEM : x`),
        run: (id) => ({ type: 'er.setCardinality', relId: `erel:${id}->ITEM#0`, side: 'left', card: 'zero-or-more' }),
        change: (id) => [drop(`${tag(id)} onlyOne-true-onlyOne <ITEM>`), add(`${tag(id)} zeroOrMore-true-onlyOne <ITEM>`)] },
      { op: 'set the right cardinality of', source: (f) => lines('erDiagram', `ITEM ||--||${f.at.startsWith('"') ? '' : ' '}${f.at} : x`),
        run: (id) => ({ type: 'er.setCardinality', relId: `erel:ITEM->${id}#0`, side: 'right', card: 'one-or-more' }),
        change: (id) => [drop(`<ITEM> onlyOne-true-onlyOne ${tag(id)}`), add(`<ITEM> onlyOne-true-oneOrMore ${tag(id)}`)] },
      { op: 'make non-identifying', source: (f) => lines('erDiagram', `${f.at} ||--|| ITEM : x`),
        run: (id) => ({ type: 'er.setIdentifying', relId: `erel:${id}->ITEM#0`, identifying: false }),
        change: (id) => [drop(`${tag(id)} onlyOne-true-onlyOne <ITEM>`), add(`${tag(id)} onlyOne-false-onlyOne <ITEM>`)] },
      { op: 'relabel a relation to', source: (f) => lines('erDiagram', `ITEM ||--|| ${f.at} : x`),
        run: (id) => ({ type: 'er.setRelationLabel', relId: `erel:ITEM->${id}#0`, label: 'ships as' }),
        change: (id) => [drop(`<ITEM> -> ${tag(id)} reads x`), add(`<ITEM> -> ${tag(id)} reads ships as`)] },
      { op: 'add an attribute to an implicit', source: (f) => lines('erDiagram', `${f.at} ||--|| ITEM : x`),
        run: (id) => ({ type: 'er.addAttribute', id, text: 'string c' }), change: (id) => [add(`${tag(id)} has string c `)] },
      { op: 'add an attribute to a declared', source: (f) => lines('erDiagram', `ITEM ||--|| ${f.at} : x`, f.at),
        run: (id) => ({ type: 'er.addAttribute', id, text: 'string c' }), change: (id) => [add(`${tag(id)} has string c `)] },
      { op: 'add an attribute to the block, not after a later line, of', source: (f) => lines('erDiagram', `${f.at} {`, '  int b', '}', `${f.at} { int d }`),
        run: (id) => ({ type: 'er.addAttribute', id, text: 'string c' }), change: (id) => [add(`${tag(id)} has string c `)] },
      { op: 'add an attribute to a block of', source: (f) => lines('erDiagram', `${f.at} {`, '  int b', '}'),
        run: (id) => ({ type: 'er.addAttribute', id, text: 'string c' }), change: (id) => [add(`${tag(id)} has string c `)] },
      { op: 'edit an attribute of', source: (f) => lines('erDiagram', `${f.at} { int b }`),
        run: (id) => ({ type: 'er.setAttributeCell', id, attrLine: 1, cell: 'name', value: 'c' }), change: (id) => [drop(`${tag(id)} has int b `), add(`${tag(id)} has int c `)] },
      { op: 'delete a neighbour of', source: (f) => lines('erDiagram', `${f.at} ||--|| ITEM : x`, `ITEM ||--|| ${f.at} : y`),
        run: () => ({ type: 'er.deleteEntity', id: 'ITEM' }), change: () => [without('ITEM')] },
      { op: 'delete the relation of', source: (f) => lines('erDiagram', `ITEM ||--|| ${f.at} : x`),
        run: (id) => ({ type: 'er.deleteRelation', relId: `erel:ITEM->${id}#0` }),
        change: (id) => [drop(`<ITEM> -> ${tag(id)}`, `<ITEM> onlyOne-true-onlyOne ${tag(id)}`, `<ITEM> -> ${tag(id)} reads x`)] },
      { op: 'delete the only styled relation of', source: (f) => lines('erDiagram', `ITEM ||--|| ${f.at} : x`, `OTHER ||--|| ${f.ref} : z`),
        run: (id) => ({ type: 'er.deleteRelation', relId: `erel:ITEM->${id}#0` }),
        change: (id) => [drop(`<ITEM> -> ${tag(id)}`, `<ITEM> onlyOne-true-onlyOne ${tag(id)}`, `<ITEM> -> ${tag(id)} reads x`)] },
      { op: 'delete', source: (f) => lines('erDiagram', `${f.at} {`, '  int b', '}', `ITEM ||--|| ${f.at} : x`, `${f.ref} { int c }`),
        run: (id) => ({ type: 'er.deleteEntity', id }), change: (id) => [without(id)], gone: true },
    ],
  },
  state: {
    forms: [
      { form: 'plain', id: 'Idle', at: 'Idle' },
      { form: 'styled', id: 'Idle', at: 'Idle:::hot', ref: 'Idle' },
      { form: 'styled with spaces', id: 'Idle', at: 'Idle ::: hot', ref: 'Idle' },
      { form: 'styled after a no-break space', id: 'Idle', at: 'Idle\u00a0:::\u00a0hot', ref: 'Idle' },
      { form: 'unicode', id: '注文', at: '注文' },
      { form: 'unicode and styled', id: '注文', at: '注文:::hot', ref: '注文' },
      { form: 'accented', id: 'Prêt', at: 'Prêt' },
      { form: 'decimal', id: '2.5', at: '2.5' },
      { form: 'dotted', id: 'shop.idle', at: 'shop.idle' },
      { form: 'a keyword Mermaid allows', id: 'end', at: 'end' },
    ],
    ops: [
      { op: 'connect from', source: (f) => lines('stateDiagram-v2', `${f.ref}: x`, 'Item: y'),
        run: (id) => ({ type: 'st.connect', source: id, target: 'Item' }), change: (id) => [add(`${tag(id)} -> <Item>`)] },
      { op: 'connect to', source: (f) => lines('stateDiagram-v2', `Item --> ${f.at}`),
        run: (id) => ({ type: 'st.connect', source: '[*]', target: id, label: 'go' }), change: (id) => [add(`<[*]> -> ${tag(id)}`, `<[*]> -> ${tag(id)} reads go`)] },
      { op: 'reverse from', source: (f) => lines('stateDiagram-v2', `${f.at} --> Item : x`),
        run: (id) => ({ type: 'st.reverseTransition', transId: `trans:${id}->Item#0` }), change: (id) => [swap(id, 'Item')] },
      { op: 'reverse to', source: (f) => lines('stateDiagram-v2', `Item:::cold --> ${f.at}`),
        run: (id) => ({ type: 'st.reverseTransition', transId: `trans:Item->${id}#0` }), change: (id) => [swap('Item', id)] },
      { op: 'reverse into the end of', source: (f) => lines('stateDiagram-v2', `[*] --> ${f.at}`),
        run: (id) => ({ type: 'st.reverseTransition', transId: `trans:[*]->${id}#0` }), change: (id) => [swap('[*]', id)] },
      { op: 'declare a choice from', source: (f) => lines('stateDiagram-v2', `Item --> ${f.at}`),
        run: (id) => ({ type: 'st.setStateType', id, stype: 'choice' }), change: (id) => [add(`${tag(id)} as choice`)] },
      { op: 'undo the choice of', source: (f) => lines('stateDiagram-v2', `state ${f.ref} <<choice>>`, `Item --> ${f.at}`),
        run: (id) => ({ type: 'st.setStateType', id, stype: 'state' }), change: (id) => [drop(`${tag(id)} as choice`)] },
      { op: 'undo the choice of an unconnected', source: (f) => lines('stateDiagram-v2', `state ${f.ref} <<choice>>`, 'Item: x'),
        run: (id) => ({ type: 'st.setStateType', id, stype: 'state' }), change: (id) => [drop(`${tag(id)} as choice`)] },
      { op: 'declare a choice in a composite from', source: (f) => lines('stateDiagram-v2', 'state Box {', `  ${f.at} --> b`, '}', 'Out --> Box'),
        run: (id) => ({ type: 'st.setStateType', id, stype: 'choice' }), change: (id) => [add(`${tag(id)} as choice`)] },
      { op: 'connect out of a composite from', source: (f) => lines('stateDiagram-v2', 'state Box {', `  a --> ${f.at}`, '}', 'Out --> Box'),
        run: (id) => ({ type: 'st.connect', source: id, target: 'Out' }), change: (id) => [add(`${tag(id)} -> <Out>`)] },
      { op: 'connect in a composite to', source: (f) => lines('stateDiagram-v2', 'state Box {', `  a --> ${f.at}`, '  b --> a', '}', 'Out --> Box'),
        run: (id) => ({ type: 'st.connect', source: 'b', target: id }), change: (id) => [add(`<b> -> ${tag(id)}`)] },
      { op: 'delete a neighbour in a composite of', source: (f) => lines('stateDiagram-v2', 'state Box {', `  a --> ${f.at}`, '}', 'Out --> Box'),
        run: () => ({ type: 'st.deleteState', id: 'a' }), change: () => [without('a')] },
      { op: 'note', source: (f) => lines('stateDiagram-v2', `Item --> ${f.at}`),
        run: (id) => ({ type: 'st.addStateNote', id, side: 'left', text: 'hi' }), change: (id) => [add(`${tag(id)} noted hi`)] },
      { op: 'edit the note of', source: (f) => lines('stateDiagram-v2', `Item --> ${f.at}`, `note left of ${f.ref} : hi`),
        run: (id) => ({ type: 'st.setNoteText', noteId: `note:${id}:left:0`, text: 'yo' }), change: (id) => [drop(`${tag(id)} noted hi`), add(`${tag(id)} noted yo`)] },
      { op: 'group', source: (f) => lines('stateDiagram-v2', `Item --> ${f.at}`),
        run: (id) => ({ type: 'st.moveToComposite', id, name: 'Box' }), change: (id) => [add('<Box>', '<Box> as composite', `${tag(id)} in <Box>`)] },
      { op: 'title an implicit', source: (f) => lines('stateDiagram-v2', `Item --> ${f.at}`),
        run: (id) => ({ type: 'st.setStateLabel', id, label: 'Big' }), change: (id) => [add(`${tag(id)} reads Big`)] },
      { op: 'retitle a described', source: (f) => lines('stateDiagram-v2', `${f.at}: Old`, `Item --> ${f.ref}`),
        run: (id) => ({ type: 'st.setStateLabel', id, label: 'Big' }), change: (id) => [drop(`${tag(id)} reads Old`), add(`${tag(id)} reads Big`)] },
      { op: 'retitle a quoted', source: (f) => lines('stateDiagram-v2', `state "Old" as ${f.ref}`, `Item --> ${f.at}`),
        run: (id) => ({ type: 'st.setStateLabel', id, label: 'Big' }), change: (id) => [drop(`${tag(id)} reads Old`), add(`${tag(id)} reads Big`)] },
      { op: 'title a composite', source: (f) => lines('stateDiagram-v2', `state ${f.ref} {`, '  a --> b', '}', `Item --> ${f.at}`),
        run: (id) => ({ type: 'st.setStateLabel', id, label: 'Big' }), change: (id) => [add(`${tag(id)} reads Big`)] },
      { op: 'label a transition to', source: (f) => lines('stateDiagram-v2', `Item --> ${f.at}`),
        run: (id) => ({ type: 'st.setTransitionLabel', transId: `trans:Item->${id}#0`, label: 'go' }), change: (id) => [add(`<Item> -> ${tag(id)} reads go`)] },
      { op: 'relabel a transition to', source: (f) => lines('stateDiagram-v2', `Item --> ${f.at} : go`),
        run: (id) => ({ type: 'st.setTransitionLabel', transId: `trans:Item->${id}#0`, label: 'stop' }), change: (id) => [drop(`<Item> -> ${tag(id)} reads go`), add(`<Item> -> ${tag(id)} reads stop`)] },
      { op: 'unlabel a transition to', source: (f) => lines('stateDiagram-v2', `Item --> ${f.at}: go`),
        run: (id) => ({ type: 'st.setTransitionLabel', transId: `trans:Item->${id}#0`, label: '' }), change: (id) => [drop(`<Item> -> ${tag(id)} reads go`)] },
      { op: 'delete a neighbour of', source: (f) => lines('stateDiagram-v2', `Item --> ${f.at} : x`),
        run: () => ({ type: 'st.deleteState', id: 'Item' }), change: () => [without('Item')] },
      { op: 'delete the transition of', source: (f) => lines('stateDiagram-v2', `Item --> ${f.at}`),
        run: (id) => ({ type: 'st.deleteTransition', transId: `trans:Item->${id}#0` }), change: (id) => [drop(`<Item> -> ${tag(id)}`)] },
      { op: 'delete the only styled transition of', source: (f) => lines('stateDiagram-v2', `state "Titled" as ${f.ref}`, `Item --> ${f.at}`, `Other --> ${f.ref}`),
        run: (id) => ({ type: 'st.deleteTransition', transId: `trans:Item->${id}#0` }), change: (id) => [drop(`<Item> -> ${tag(id)}`)] },
      { op: 'delete one an accessible description names,', source: (f) => lines('stateDiagram-v2', `Item --> ${f.at}`, 'accDescr {', `  ${f.ref} --> Other`, '}'), kept: true,
        run: (id) => ({ type: 'st.deleteState', id }), change: (id) => [without(id)] },
      { op: 'delete', source: (f) => lines('stateDiagram-v2', `state "Titled" as ${f.ref}`, `Item --> ${f.at}`, `${f.ref}: more`, `note left of ${f.ref} : hi`, 'Item: kept'), gone: true,
        run: (id) => ({ type: 'st.deleteState', id }), change: (id) => [without(id)] },
      { op: 'delete where a click and a line without effect name it', source: (f) => lines('stateDiagram-v2', `Item --> ${f.at}`, `click ${f.ref} "https://a.b" "tip"`, `click ${f.ref} href "https://a.b"`, `state ${f.ref}: Going to Item`, 'click Item "https://c.d" "tip"'), gone: true,
        run: (id) => ({ type: 'st.deleteState', id }), change: (id) => [without(id)] },
      { op: 'delete a neighbour named in the line without effect of', source: (f) => lines('stateDiagram-v2', `Item --> ${f.ref}`, `state ${f.ref}: Going to Item`, `click ${f.ref} "https://a.b" "to Item"`),
        run: () => ({ type: 'st.deleteState', id: 'Item' }), change: () => [without('Item')] },
      { op: 'title where a line without effect names', source: (f) => lines('stateDiagram-v2', `Item --> ${f.at}`, `state ${f.ref}: Unseen`),
        run: (id) => ({ type: 'st.setStateLabel', id, label: 'Big' }), change: (id) => [add(`${tag(id)} reads Big`)] },
      { op: 'undo the bracketed choice of', source: (f) => lines('stateDiagram-v2', `state ${f.ref} [[choice]]`, `Item --> ${f.at}`),
        run: (id) => ({ type: 'st.setStateType', id, stype: 'state' }), change: (id) => [drop(`${tag(id)} as choice`)] },
      { op: 'fork the bracketed choice of', source: (f) => lines('stateDiagram-v2', `state ${f.ref}[[choice]]`, `Item --> ${f.at}`),
        run: (id) => ({ type: 'st.setStateType', id, stype: 'fork' }), change: (id) => [drop(`${tag(id)} as choice`), add(`${tag(id)} as fork`)] },
      { op: 'delete where css names it', source: (f) => lines('stateDiagram-v2', `Item --> ${f.at}`, `class Item,${f.id} hot`, `class ${f.id} cold`, `style ${f.id},Item fill:#f00`, `style ${f.id} color:#000`), gone: true,
        run: (id) => ({ type: 'st.deleteState', id }), change: (id) => [without(id)], except: ['unicode', 'unicode and styled', 'accented', 'decimal', 'dotted'] },
    ],
  },
  flowchart: {
    forms: [
      { form: 'plain', id: 'Al', at: 'Al' },
      { form: 'styled', id: 'Al', at: 'Al:::hot', ref: 'Al' },
      { form: 'labelled and styled', id: 'Al', at: 'Al["Big Al"]:::hot', ref: 'Al' },
      { form: 'labelled over two lines', id: 'Al', at: 'Al["Big\nAl"]:::hot', ref: 'Al' },
      { form: 'given attributes', id: 'Al', at: 'Al@{ shape: circle }', ref: 'Al' },
      { form: 'unicode', id: '注文', at: '注文' },
      { form: 'decimal', id: '2.5', at: '2.5' },
      { form: 'hyphenated', id: 'my-node', at: 'my-node' },
      { form: 'dotted', id: 'a.b', at: 'a.b' },
      { form: 'joined with a plus', id: 'a+b', at: 'a+b' },
      { form: 'one that starts like a circle', id: 'oval', at: 'oval' },
      { form: 'one that starts like a cross', id: 'xen', at: 'xen' },
      { form: 'a single letter that is a circle', id: 'o', at: 'o' },
      { form: 'a single letter that is a cross', id: 'x', at: 'x' },
      { form: 'one that ends like a circle after an accent', id: 'vidéo', at: 'vidéo' },
      { form: 'one that ends like a cross after a number', id: '2x', at: '2x' },
      { form: 'a keyword Mermaid allows', id: 'default', at: 'default' },
    ],
    ops: [
      { op: 'connect from', source: (f) => lines('flowchart LR', f.at, 'Item'),
        run: (id) => ({ type: 'connect', source: id, target: 'Item' }), change: (id) => [add(`${tag(id)} -> <Item>`, `${tag(id)} arrow_point-normal <Item>`)] },
      { op: 'connect to', source: (f) => lines('flowchart LR', `Item --> ${f.at}`),
        run: (id) => ({ type: 'connect', source: 'Item', target: id, label: 'go', line: 'thick' }), change: (id) => [add(`<Item> -> ${tag(id)}`, `<Item> arrow_point-thick ${tag(id)}`, `<Item> -> ${tag(id)} reads go`)] },
      { op: 'reverse from', source: (f) => lines('flowchart LR', `${f.at} -->|x| Item`),
        run: (id) => ({ type: 'reverseEdge', edgeId: `edge:${id}->Item#0` }), change: (id) => [swap(id, 'Item')] },
      { op: 'reverse an unspaced link from', source: (f) => lines('flowchart LR', `${f.at}---Item`), except: headed,
        run: (id) => ({ type: 'reverseEdge', edgeId: `edge:${id}->Item#0` }), change: (id) => [swap(id, 'Item')] },
      ...overLines,
      { op: 'reverse an unspaced link to', source: (f) => lines('flowchart LR', `Item-->${f.at}`),
        run: (id) => ({ type: 'reverseEdge', edgeId: `edge:Item->${id}#0` }), change: (id) => [swap('Item', id)] },
      { op: 'reverse to', source: (f) => lines('flowchart LR', `Item[Thing] e1@==> ${f.at}`),
        run: (id) => ({ type: 'reverseEdge', edgeId: `edge:Item->${id}#0` }), change: (id) => [swap('Item', id)] },
      { op: 'draw an unspaced hidden link from', source: (f) => lines('flowchart LR', `${f.at}~~~Item`),
        run: (id) => ({ type: 'setEdgeStyle', edgeId: `edge:${id}->Item#0`, line: 'solid' }), change: (id) => [drop(`${tag(id)} arrow_open-invisible <Item>`), add(`${tag(id)} arrow_open-normal <Item>`)] },
      { op: 'open an unspaced arrow to', source: (f) => lines('flowchart LR', `Item-->${f.at}`),
        run: (id) => ({ type: 'setEdgeStyle', edgeId: `edge:Item->${id}#0`, arrowEnd: 'open' }), change: (id) => [drop(`<Item> arrow_point-normal ${tag(id)}`), add(`<Item> arrow_open-normal ${tag(id)}`)] },
      { op: 'cross both ends of an unspaced arrow from', source: (f) => lines('flowchart LR', `${f.at}-->Item`), except: headed,
        run: (id) => ({ type: 'setEdgeStyle', edgeId: `edge:${id}->Item#0`, arrowEnd: 'cross', arrowStart: 'cross' }), change: (id) => [drop(`${tag(id)} arrow_point-normal <Item>`), add(`${tag(id)} double_arrow_cross-normal <Item>`)] },
      { op: 'label a link to', source: (f) => lines('flowchart LR', `Item --- ${f.at}`),
        run: (id) => ({ type: 'setEdgeLabel', edgeId: `edge:Item->${id}#0`, label: 'go' }), change: (id) => [add(`<Item> -> ${tag(id)} reads go`)] },
      { op: 'unlabel an unspaced link to', source: (f) => lines('flowchart LR', `Item---|go|${f.at}`),
        run: (id) => ({ type: 'setEdgeLabel', edgeId: `edge:Item->${id}#0`, label: '' }), change: (id) => [drop(`<Item> -> ${tag(id)} reads go`)] },
      { op: 'animate a link from', source: (f) => lines('flowchart LR', `${f.at} --> Item`),
        run: (id) => ({ type: 'setEdgeAnimation', edgeId: `edge:${id}->Item#0`, value: 'fast' }), change: () => [] },
      { op: 'colour one an accessible description names,', source: (f) => lines('flowchart LR', `Item --> ${f.at}`, 'accDescr {', `  style ${f.id} is prose`, `  Item --> ${f.id}`, '}'), kept: true,
        run: (id) => ({ type: 'setNodeColor', id, prop: 'fill', value: '#f00' }), change: (id) => [add(`${tag(id)} styled fill:#f00`)] },
      { op: 'title', source: (f) => lines('flowchart LR', `Item --> ${f.at}`), except: ['given attributes', 'labelled and styled', 'labelled over two lines'],
        run: (id) => ({ type: 'renameNode', id, label: 'Big' }), change: (id) => [add(`${tag(id)} reads Big`, `${tag(id)} as square`)] },
      { op: 'reshape', source: (f) => lines('flowchart LR', `Item --> ${f.ref}`),
        run: (id) => ({ type: 'setNodeShape', id, shape: 'round' }), change: (id) => [add(`${tag(id)} as round`)] },
      { op: 'colour', source: (f) => lines('flowchart LR', `Item --> ${f.at}`, `${f.id}-x --> Item`, `style ${f.id}-x fill:#0f0`),
        run: (id) => ({ type: 'setNodeColor', id, prop: 'fill', value: '#f00' }), change: (id) => [add(`${tag(id)} styled fill:#f00`)] },
      { op: 'recolour', source: (f) => lines('flowchart LR', `Item --> ${f.at}`, `${f.id}-x --> Item`, `style ${f.id}-x fill:#0f0`, `style ${f.id} fill:#00f,color:#fff`),
        run: (id) => ({ type: 'setNodeColor', id, prop: 'fill', value: '#f00' }), change: (id) => [drop(`${tag(id)} styled fill:#00f`), add(`${tag(id)} styled fill:#f00`)] },
      { op: 'duplicate', source: (f) => lines('flowchart LR', `Item --> ${f.at}`), except: ['labelled and styled', 'labelled over two lines', 'given attributes'],
        run: (id) => ({ type: 'duplicateNode', id }), change: (id, f) => [add('<n1>', `<n1> reads ${id}`, '<n1> as square', ...(f.at === f.ref ? [] : ['<n1> is hot']))] },
      { op: 'title the group', source: (f) => lines('flowchart LR', `subgraph ${f.ref} [Old]`, '  Item', 'end', `Out --> ${f.ref}`),
        run: (id) => ({ type: 'renameSubgraph', id, title: 'New' }), change: () => [], except: ['a keyword Mermaid allows'] },
      { op: 'delete a neighbour of', source: (f) => lines('flowchart LR', `Item --> ${f.at}`),
        run: () => ({ type: 'deleteNode', id: 'Item' }), change: () => [without('Item')] },
      { op: 'delete the link of', source: (f) => lines('flowchart LR', `Item --> ${f.at}`),
        run: (id) => ({ type: 'deleteEdge', edgeId: `edge:Item->${id}#0` }), change: (id) => [drop(`<Item> -> ${tag(id)}`, `<Item> arrow_point-normal ${tag(id)}`)] },
      { op: 'delete one link of a fan to', source: (f) => lines('flowchart LR', `Item & Other --> ${f.at}`),
        run: (id) => ({ type: 'deleteEdge', edgeId: `edge:Item->${id}#0` }), change: (id) => [drop(`<Item> -> ${tag(id)}`, `<Item> arrow_point-normal ${tag(id)}`)] },
      { op: 'delete', source: (f) => lines('flowchart LR', `Item --> ${f.at} --> Other`, `${f.ref}-x --> Item`, `style ${f.id} fill:#f00`, `style ${f.id}-x fill:#0f0`, `class Item,${f.id} cold`, `click ${f.id} "https://a.b"`),
        run: (id) => ({ type: 'deleteNode', id }), change: (id) => [without(id)], gone: true },
    ],
  },
  sequence: {
    forms: [
      { form: 'plain', id: 'Al', at: 'Al' },
      { form: 'spaced', id: 'Big Box', at: 'Big Box' },
      { form: 'quoted', id: '"Big Box"', at: '"Big Box"' },
      { form: 'unicode', id: '注文', at: '注文' },
      { form: 'decimal', id: '2.5', at: '2.5' },
      { form: 'hyphenated', id: 'big-box', at: 'big-box' },
      { form: 'slashed', id: 'in/out', at: 'in/out' },
      { form: 'bracketed', id: 'A(1)', at: 'A(1)' },
      { form: 'one that starts like a cross', id: 'xen', at: 'xen' },
      { form: 'a keyword Mermaid allows', id: 'left', at: 'left' },
    ],
    ops: [
      { op: 'send from', source: (f) => lines('sequenceDiagram', `participant ${f.at}`, 'participant Item'),
        run: (id) => ({ type: 'seq.addMessage', source: id, target: 'Item', text: 'hi' }), change: (id) => [add(`${tag(id)} -> <Item>`, `${tag(id)} solid  <Item>`, `${tag(id)} -> <Item> reads hi`)] },
      { op: 'send to', source: (f) => lines('sequenceDiagram', `Item->>${f.at}: x`),
        run: (id) => ({ type: 'seq.addMessage', source: 'Item', target: id, text: 'hi', op: '-->>' }), change: (id) => [add(`<Item> -> ${tag(id)}`, `<Item> dotted  ${tag(id)}`, `<Item> -> ${tag(id)} reads hi`)] },
      { op: 'note', source: (f) => lines('sequenceDiagram', `Item->>${f.at}: x`),
        run: (id) => ({ type: 'seq.addNote', participant: id, placement: 'left of', text: 'hi' }), change: (id) => [add(`${tag(id)} noted hi`)] },
      { op: 'rename', source: (f) => lines('sequenceDiagram', `participant ${f.at}`, `${f.at}->>+Item: x`, `Item-->>-${f.at}: y`, `Note over ${f.at},Item: hi`, `activate ${f.at}`, `deactivate ${f.at}`, `links ${f.at}: {"x": "https://a.b"}`),
        run: (id) => ({ type: 'seq.renameParticipant', id, name: 'Zed' }), change: (id) => [rename(id, 'Zed')] },
      { op: 'rename where an accessible description names', source: (f) => lines('sequenceDiagram', `Item->>${f.at}: x`, 'accDescr {', `  ${f.at}->>Other: prose`, '}'), kept: true,
        run: (id) => ({ type: 'seq.renameParticipant', id, name: 'Zed' }), change: (id) => [rename(id, 'Zed')] },
      { op: 'title an implicit', source: (f) => lines('sequenceDiagram', `Item->>${f.at}: x`),
        run: (id) => ({ type: 'seq.renameParticipant', id, name: 'Big one' }), change: (id) => [id.includes(' ') ? rename(id, 'Big one') : add(`${tag(id)} reads Big one`)] },
      { op: 'title a declared', source: (f) => lines('sequenceDiagram', `actor ${f.at}`, `Item->>${f.at}: x`),
        run: (id) => ({ type: 'seq.renameParticipant', id, name: 'Big one' }), change: (id) => [id.includes(' ') ? rename(id, 'Big one') : add(`${tag(id)} reads Big one`)] },
      { op: 'make a database of an implicit', source: (f) => lines('sequenceDiagram', `Item->>${f.at}: x`),
        run: (id) => ({ type: 'seq.setParticipantType', id, ptype: 'database' }), change: (id) => [add(`${tag(id)} as database`)] },
      { op: 'make a database of a declared', source: (f) => lines('sequenceDiagram', `actor ${f.at}`, `Item->>${f.at}: x`),
        run: (id) => ({ type: 'seq.setParticipantType', id, ptype: 'database' }), change: (id) => [drop(`${tag(id)} as actor`), add(`${tag(id)} as database`)] },
      { op: 'reverse from', source: (f) => lines('sequenceDiagram', `${f.at}->>Item: x`),
        run: () => ({ type: 'seq.reverseMessage', eventId: 'event:1' }), change: (id) => [swap(id, 'Item')] },
      { op: 'reverse a spread out message from', source: (f) => lines('sequenceDiagram', `${f.at}->>Item : x`),
        run: () => ({ type: 'seq.reverseMessage', eventId: 'event:1' }), change: (id) => [swap(id, 'Item')] },
      { op: 'reverse to', source: (f) => lines('sequenceDiagram', `Item -->> ${f.at}: x`),
        run: () => ({ type: 'seq.reverseMessage', eventId: 'event:1' }), change: (id) => [swap('Item', id)] },
      { op: 'restyle a message to', source: (f) => lines('sequenceDiagram', `Item->>${f.at}: x`),
        run: () => ({ type: 'seq.setMessageOp', eventId: 'event:1', op: '->' }), change: (id) => [drop(`<Item> solid  ${tag(id)}`), add(`<Item> solid_open  ${tag(id)}`)] },
      { op: 'retype a message to', source: (f) => lines('sequenceDiagram', `Item->>${f.at}: x`),
        run: () => ({ type: 'seq.setEventText', eventId: 'event:1', text: 'yo' }), change: (id) => [drop(`<Item> -> ${tag(id)} reads x`), add(`<Item> -> ${tag(id)} reads yo`)] },
      { op: 'wrap a message to', source: (f) => lines('sequenceDiagram', `Item->>${f.at}: x`),
        run: () => ({ type: 'seq.wrapInFragment', eventId: 'event:1', kind: 'loop' }), change: () => [add('loop')] },
      { op: 'move a message to', source: (f) => lines('sequenceDiagram', `Item->>${f.at}: x`, `${f.at}->>Item: y`),
        run: () => ({ type: 'seq.moveEvent', eventId: 'event:1', afterEvent: 'event:2' }), change: () => [] },
      { op: 'delete the message of', source: (f) => lines('sequenceDiagram', `Item->>${f.at}: x`),
        run: () => ({ type: 'seq.deleteEvent', eventId: 'event:1' }), change: (id) => [drop(`<Item> -> ${tag(id)}`, `<Item> solid  ${tag(id)}`, `<Item> -> ${tag(id)} reads x`)] },
      { op: 'delete a neighbour of', source: (f) => lines('sequenceDiagram', `Item->>${f.at}: x`, `Note over Item,${f.at}: hi`),
        run: () => ({ type: 'seq.deleteParticipant', id: 'Item' }), change: (id) => [(all) => all.map((fact) => fact.replace(`<Item>,${tag(id)}`, tag(id))), without('Item')] },
      { op: 'delete', source: (f) => lines('sequenceDiagram', `actor ${f.at}`, `Item->>+${f.at}: x`, `${f.at}-->>-Item: y`, `Note left of ${f.at}: hi`, `activate ${f.at}`, `deactivate ${f.at}`, `links ${f.at}: {"x": "https://a.b"}`),
        run: (id) => ({ type: 'seq.deleteParticipant', id }), change: (id) => [without(id)], gone: true },
    ],
  },
  requirement: {
    forms: [
      { form: 'plain', id: 'spec', at: 'spec' },
      { form: 'quoted', id: 'spec', at: '"spec"' },
      { form: 'quoted with a space', id: 'Spec one', at: '"Spec one"' },
      { form: 'quoted in another script', id: '注文', at: '"注文"' },
      { form: 'a quoted reserved word', id: 'risk', at: '"risk"' },
      { form: 'one that starts with a digit', id: '1st', at: '1st' },
      { form: 'a keyword Mermaid allows', id: 'end', at: 'end' },
    ],
    ops: [
      ...['Goal', 'Big goal', 'type', '目標'].map((name): Op => ({ op: `rename to ${name}`,
        source: (f) => lines('requirementDiagram', `requirement ${f.at} {`, '  id: 1', '}', 'element ent {', '  type: x', '}', `ent - satisfies -> ${f.at}`, `${f.at} <- traces - ent`),
        run: () => ({ type: 'li.setLabel', itemId: 'item:1', label: name }), change: (id) => [rename(id, name)] })),
      { op: 'rename a styled', source: (f) => lines('requirementDiagram', `requirement ${f.at}:::hot {`, '  id: 1', '}', `class ${f.at} cold`, `style ${f.at} fill:#f00`),
        run: () => ({ type: 'li.setLabel', itemId: 'item:1', label: 'Big goal' }), change: (id) => [rename(id, 'Big goal')] },
      { op: 'delete a neighbour of', source: (f) => lines('requirementDiagram', `requirement ${f.at} {`, '  id: 1', '}', 'element ent {', '  type: x', '}', `ent - satisfies -> ${f.at}`),
        run: () => ({ type: 'li.deleteItem', itemId: 'item:4' }), change: () => [without('ent')] },
      { op: 'delete the relation of', source: (f) => lines('requirementDiagram', `requirement ${f.at} {`, '  id: 1', '}', 'element ent {', '  type: x', '}', `ent - satisfies -> ${f.at}`),
        run: () => ({ type: 'li.deleteItem', itemId: 'item:7' }), change: (id) => [drop(`<ent> -> ${tag(id)}`)] },
      { op: 'delete', source: (f) => lines('requirementDiagram', `requirement ${f.at} {`, '  id: 1', '}', 'element ent {', '  type: x', '}', `ent - satisfies -> ${f.at}`, `class ent,${f.at} cold`, `style ${f.at} fill:#f00`),
        run: () => ({ type: 'li.deleteItem', itemId: 'item:1' }), change: (id) => [without(id)], gone: true },
    ],
  },
  block: {
    forms: [
      { form: 'plain', id: 'al', at: 'al' },
      { form: 'wide', id: 'al', at: 'al:2', ref: 'al' },
      { form: 'one that starts with a digit', id: '1st', at: '1st' },
      { form: 'underscored', id: 'a_b', at: 'a_b' },
      { form: 'one that starts like a cross', id: 'xen', at: 'xen' },
      { form: 'a keyword Mermaid allows', id: 'classes', at: 'classes' },
    ],
    ops: [
      { op: 'title', source: (f) => lines('block-beta', 'columns 2', f.at, 'item', `${f.ref} --> item`),
        run: () => ({ type: 'li.setLabel', itemId: 'item:2', label: 'Big one' }), change: (id) => [add(`${tag(id)} reads Big one`)] },
      { op: 'delete a neighbour of', source: (f) => lines('block-beta', f.at, 'item', `${f.ref} --> item`),
        run: () => ({ type: 'li.deleteItem', itemId: 'item:2' }), change: () => [without('item')] },
      { op: 'delete', source: (f) => lines('block-beta', f.at, 'item', `${f.ref} --> item`, `item -- "x" --> ${f.ref}`, `style ${f.ref} fill:#f00`),
        run: () => ({ type: 'li.deleteItem', itemId: 'item:1' }), change: (id) => [without(id)], gone: true },
      { op: 'delete a classed', source: (f) => lines('block-beta', f.at, 'item', `class ${f.ref},item hot`, `class ${f.ref} cold`),
        run: () => ({ type: 'li.deleteItem', itemId: 'item:1' }), change: (id) => [without(id)], gone: true },
    ],
  },
  kanban: {
    forms: [
      { form: 'plain', id: 'todo', at: 'todo' },
      { form: 'spaced', id: 'Todo list', at: 'Todo list' },
      { form: 'a keyword of other types', id: 'end', at: 'end' },
      { form: 'labelled', id: 'todo', at: 'todo[Things]' },
      { form: 'quoted', id: 'todo', at: 'todo["Things"]' },
      { form: 'given attributes', id: 'todo', at: 'todo[Things]@{ priority: High }' },
      { form: 'unicode', id: '注文', at: '注文' },
      { form: 'decimal', id: '2.5', at: '2.5' },
      { form: 'dotted and labelled', id: 'a.b', at: 'a.b[Things]' },
      { form: 'unicode and labelled', id: '注文', at: '注文[Things]' },
      { form: 'hyphenated and labelled', id: 'a-b', at: 'a-b[Things]' },
    ],
    ops: [
      { op: 'title', source: (f) => lines('kanban', 'col[Col]', '  ' + f.at, '  other[Other]'), except: ['spaced', 'unicode', 'decimal'],
        run: () => ({ type: 'li.setLabel', itemId: 'item:2', label: 'Big one' }), change: (id) => [(all) => all.filter((fact) => fact !== `${tag(id)} reads Things`), add(`${tag(id)} reads Big one`)] },
      { op: 'retype', source: (f) => lines('kanban', 'col[Col]', '  ' + f.at, '  other[Other]'), only: ['spaced', 'unicode', 'decimal'],
        run: () => ({ type: 'li.setLabel', itemId: 'item:2', label: 'Big one' }), change: (id) => [rename(id, 'Big one')] },
      { op: 'delete a neighbour of', source: (f) => lines('kanban', 'col[Col]', '  other[Other]', '  ' + f.at),
        run: () => ({ type: 'li.deleteItem', itemId: 'item:2' }), change: () => [without('other')] },
      { op: 'delete', source: (f) => lines('kanban', 'col[Col]', '  ' + f.at, '  other[Other]'),
        run: () => ({ type: 'li.deleteItem', itemId: 'item:2' }), change: (id) => [without(id)], gone: true },
      { op: 'add a card after', source: (f) => lines('kanban', 'col[Col]', '  ' + f.at),
        run: () => ({ type: 'li.addItem', text: 'extra[Extra]' }), change: () => [add('<extra>', '<extra> reads Extra', '<extra> in <col>')] },
    ],
  },
  architecture: {
    forms: [
      { form: 'plain', id: 'db', at: 'db' },
      { form: 'hyphenated', id: 'my-db', at: 'my-db' },
      { form: 'one that starts with a digit', id: '1st', at: '1st' },
      { form: 'a keyword of other types', id: 'end', at: 'end' },
    ],
    ops: [
      { op: 'title', source: (f) => lines('architecture-beta', `service ${f.at}(server)[Old]`, 'service web(server)[Web]', `${f.at}:R -- L:web`),
        run: () => ({ type: 'li.setLabel', itemId: 'item:1', label: 'Big one' }), change: (id) => [drop(`${tag(id)} reads Old`), add(`${tag(id)} reads Big one`)] },
      { op: 'delete a neighbour of', source: (f) => lines('architecture-beta', `service ${f.at}(server)[Old]`, 'service web(server)[Web]', `${f.at}:R -- L:web`),
        run: () => ({ type: 'li.deleteItem', itemId: 'item:2' }), change: () => [without('web')] },
      { op: 'delete the group', source: (f) => lines('architecture-beta', `group ${f.at}(cloud)[Old]`, `service web(server)[Web] in ${f.at}`, `service ${f.at}-x(server)[Other]`, `web{group}:R -- L:${f.at}-x`),
        run: () => ({ type: 'li.deleteItem', itemId: 'item:1' }), change: (id) => [drop(`<web> in ${tag(id)}`), without(id)], gone: true },
      { op: 'delete', source: (f) => lines('architecture-beta', `service ${f.at}(server)[Old]`, 'service web(server)[Web]', `${f.at}:R --> L:web`, `web:T <-[x]- B:${f.at}`),
        run: () => ({ type: 'li.deleteItem', itemId: 'item:1' }), change: (id) => [without(id)], gone: true },
    ],
  },
}

const refused = new Set([
  'sequence: make a database of an implicit: spaced',
  'sequence: make a database of an implicit: quoted',
  'sequence: make a database of a declared: spaced',
  'sequence: make a database of a declared: quoted',
  'state: delete a neighbour of: unicode and styled',
  'state: delete a neighbour in a composite of: unicode and styled',
  'state: delete the transition of: unicode and styled',
  'state: delete the only styled transition of: unicode and styled',
])

for (const [type, { forms, ops }] of Object.entries(types)) {
  describe(type, () => {
    describe.each(ops)('$op', ({ op, source, run, change, except = [], only, gone, kept }) => {
      it.each(forms.filter(({ form }) => !except.includes(form) && (only?.includes(form) ?? true)))('a name that is $form', async (form) => {
        const full = { ref: form.at, ...form }
        const code = source(full)
        const before = await drawn(code)
        const ed = new MermaidWysiwygEditor({ code })
        const names = read(ed.result)
        if (names) expect(names).toEqual(connected(before))
        const result = ed.dispatch(run(form.id))
        if (refused.has(`${type}: ${op}: ${form.form}`)) {
          expect(result).toBeNull()
          expect(ed.code).toBe(code)
          return
        }
        expect(result, ed.code).not.toBeNull()
        const expected = change(form.id, full).reduce((facts, step) => step(facts), before).sort()
        expect(await drawn(ed.code), ed.code).toEqual(expected)
        if (names) expect(read(ed.result)).toEqual(connected(expected))
        if (kept) expect(description(ed.code)).toBe(description(code))
        if (gone) expect(ed.code.replace(/^\s*class(?:Diagram)?\b/gm, '')).not.toMatch(word(form.id))
        ed.undo()
        expect(ed.code).toBe(code)
      })
    })
  })
}

const spellings: Record<string, string[]> = {
  classDiagram: ['Car--owner', 'Car..oB', 'Foo<|--oar', 'Car o--owner', 'Car--o owner', 'Car--o`B`', 'Car--o注', '注o--Car', 'Pro--Car', '`Car`o--B', 'Car--"1"ow', 'Caro--"1"ow', 'Car--xen'],
  'flowchart LR': [
    'A-->oB', 'A--oB', 'A---oB', 'A--xB', 'A==oB', 'A===oB', 'A-.-oB', 'Ao--B1--oB', 'vidéo-->B', 'vidéo --> B', 'vidéo~~~B', 'a:o==>B', 'a.o-.->B', 'éxo-->B', '2x-->B', 'a2x-->B', 'é12o-->B',
    'A -- yes--> B', 'A --no--> B', 'A == no==> B', 'A -. no.-> B', 'A -. no-.-> B', 'A -- a---->B', 'A -- a x--> B', 'A -- a <--> B', 'A -- a-b --> B', 'A == a--b ==> B', 'A -- a==b --> B',
    'A -.- B -.-> C', 'A --- B ---> C', 'A -- a --> B -- c --- D', 'A -- "hi" there --> B',
    'A --yes\n no--> B', 'A --\n yes\n no --> B', 'A -- yes\n\n no --> B', 'A -- yes\n %% note\n no --> B', 'A -- yes\n end\n no --> B', 'A -- yes\n B --> C', 'A -- yes\n --> C', 'A -- yes;\n no --> B',
    'A -- yes [x]\n no --> B', 'A == a--b\n c ==> B', 'A -- yes &\n no --> B & C', 'Z --> A -- yes\n no --> B -- so\n be\n it --- C\n C --> D', 'A e1@-- yes\n no --> B', 'A <-- yes\n no --> B',
    'subgraph s\n A -- yes\n no --> B\n end', 'A[Big\n label] --> B', 'A{Big\n B\n label} -- so\n be --> C\n B --> D', 'A(Big\n\n label)\n A --> B', 'A>Big\n label] --> B', 'A[Big\n %% note\n label] --> B',
  ],
}

describe.each(Object.entries(spellings))('%s reads', (header, written) => {
  it.each(written.map((text) => [text]))('%j as Mermaid does', async (text) => {
    const code = `${header}\n ${text}`
    expect(read(new MermaidWysiwygEditor({ code }).result)).toEqual(connected(await drawn(code)))
  })
})

const linkTexts = ['A--yes-->Item', 'A --yes--x Item', 'A -- yes --> oItem', 'A==yes==>Item', 'A == yes ==> Item', 'A-.yes.->Item', 'A -. yes .-> Item', 'A --yes\n no--> Item', 'A -- "yes" --> Item', 'A-->|yes|Item', 'A x--yes--x Item', 'vidéo -- yes --> Item', 'A -->Item']
const texted = ['go', 'ox', 'ok', 'x', 'o', '>', 'a <', 'a--b', '- a', 'a-', 'a = b', 'a==b', '=a', 'a.', '1.5', '.a', 'a -. b', '~~~', 'a@b.c', 'a"b', 'a|b', '(x)', 'a & b', 'où']

describe.each(linkTexts)('a text typed for the link %j', (link) => {
  it.each(texted.map((text) => [text]))('%s', async (text) => {
    const code = `flowchart LR\n ${link}`
    const before = await drawn(code)
    const ed = new MermaidWysiwygEditor({ code })
    const edgeId = ed.result.flowchart!.edges[0].entityId
    expect(ed.dispatch({ type: 'setEdgeLabel', edgeId, label: text })).not.toBeNull()
    const kept = (facts: string[]) => facts.filter((fact) => !fact.includes(' reads '))
    const after = await drawn(ed.code)
    expect(kept(after), ed.code).toEqual(kept(before))
    expect(after.filter((fact) => fact.includes(' reads ')).map((fact) => labelDisplayText(fact.split(' reads ')[1]))).toEqual([text])
    ed.dispatch({ type: 'setEdgeLabel', edgeId, label: '' })
    expect(await drawn(ed.code), ed.code).toEqual(kept(before))
  })
})

const typed = ['Van', 'Big van', '注文', '2.5', '1st', 'my-van', 'shop.van', 'class', 'Class', 'note', 'opt', 'end', 'one', 'to-do', 'subgraph', 'click', 'link', 'call', 'o', 'title', 'style', 'shop.o', 'note.van', '_blank', 'direction', 'state', 'as', 'over', 'PK', '_x', 'x', "it's", '50%', 'a"b', '`x`', 'a:b;c', '[x]', '<b>', 'a~b~', 'Item 2', 'accTitle']

const writers: [string, string, (name: string) => EditorOp, (created: string) => EditorOp][] = [
  ['a new class', lines('classDiagram', 'class Item'), (name) => ({ type: 'cl.addClass', name }), (id) => ({ type: 'cl.connect', source: id, target: 'Item' })],
  ['a declared class', lines('classDiagram', 'class Item', 'class Old'), (name) => ({ type: 'cl.renameClass', id: 'Old', name }), (id) => ({ type: 'cl.connect', source: 'Item', target: id })],
  ['an implicit class', lines('classDiagram', 'Item --> Old', 'style Old fill:#f00', 'Old : +age'), (name) => ({ type: 'cl.renameClass', id: 'Old', name }), (id) => ({ type: 'cl.connect', source: id, target: 'Item' })],
  ['a backticked class', lines('classDiagram', 'Item --> `Old one`', '`Old one` --> Item'), (name) => ({ type: 'cl.renameClass', id: 'Old one', name }), (id) => ({ type: 'cl.connect', source: id, target: 'Item' })],
  ['a new entity', lines('erDiagram', 'Item'), (name) => ({ type: 'er.addEntity', name }), (id) => ({ type: 'er.connect', source: id, target: 'Item' })],
  ['an entity', lines('erDiagram', 'Item ||--|| Old : x'), (name) => ({ type: 'er.renameEntity', id: 'Old', name }), (id) => ({ type: 'er.connect', source: id, target: 'Item' })],
  ['a quoted entity', lines('erDiagram', 'Item ||--|| "Old one" : x', '"Old one" { int a }'), (name) => ({ type: 'er.renameEntity', id: 'Old one', name }), (id) => ({ type: 'er.connect', source: id, target: 'Item' })],
  ['a new state', lines('stateDiagram-v2', 'Item: x'), (label) => ({ type: 'st.addState', label }), (id) => ({ type: 'st.connect', source: id, target: 'Item' })],
  ['a new participant', lines('sequenceDiagram', 'participant Item'), (name) => ({ type: 'seq.addParticipant', name }), (id) => ({ type: 'seq.addMessage', source: 'Item', target: id })],
  ['a participant', lines('sequenceDiagram', 'Item->>Old: x', 'Old->>Item: y'), (name) => ({ type: 'seq.renameParticipant', id: 'Old', name }), (id) => ({ type: 'seq.addMessage', source: id, target: 'Item' })],
  ['a declared participant', lines('sequenceDiagram', 'actor Old', 'Old->>Item: y'), (name) => ({ type: 'seq.renameParticipant', id: 'Old', name }), (id) => ({ type: 'seq.addNote', participant: id, placement: 'over' })],
  ['a spaced participant', lines('sequenceDiagram', 'Item->>Old one: x', 'Note over Old one,Item: y'), (name) => ({ type: 'seq.renameParticipant', id: 'Old one', name }), (id) => ({ type: 'seq.addMessage', source: id, target: 'Item' })],
  ['a new node', lines('flowchart LR', 'Item'), (label) => ({ type: 'addNode', label }), (id) => ({ type: 'connect', source: id, target: 'Item' })],
]

const refusedNames: Record<string, string[]> = {
  'a spaced participant': ['2.5', 'note', 'note.van', 'opt', 'end', 'link', 'title', 'as', 'over', '50%', 'a"b', '`x`', 'a:b;c', '[x]', '<b>', 'a~b~', 'accTitle'],
}

describe.each(writers)('typing a name for %s', (kind, code, write, use) => {
  it.each(typed.map((name) => [name]))('%s', async (name) => {
    const before = connected(await drawn(code))
    const ed = new MermaidWysiwygEditor({ code })
    const result = ed.dispatch(write(name))
    if (refusedNames[kind]?.includes(name)) {
      expect(result).toBeNull()
      expect(ed.code).toBe(code)
      return
    }
    expect(result, ed.code).not.toBeNull()
    const facts = await drawn(ed.code)
    const ids = (all: string[]) => all.filter((fact) => !fact.includes(' -> ')).map((fact) => fact.slice(1, -1))
    const id = result?.created?.[0].replace(/^\w+:/, '') ?? ids(connected(facts)).find((other) => other !== 'Item') ?? ''
    const shown = facts.find((fact) => fact.startsWith(`${tag(id)} reads `))?.slice(`${tag(id)} reads `.length) ?? id
    expect(labelDisplayText(shown), ed.code).toBe(name)
    expect(connected(facts).length, ed.code).toBe(before.length + (result?.created ? 1 : 0))
    const follow = use(id)
    expect(ed.dispatch(follow), ed.code).not.toBeNull()
    const added = 'source' in follow ? `${tag(follow.source)} -> ${tag(follow.target)}` : `${tag(id)} noted note`
    const links = (all: string[]) => all.filter((fact) => connected([fact]).length || fact === added)
    expect(links(await drawn(ed.code)), ed.code).toEqual([...connected(facts), added].sort())
  })
})
