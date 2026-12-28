import { expect, it } from 'vitest'
import { classMemberDisplayText, MermaidWysiwygEditor } from '../src'
import { memberCases } from './member-cases'

it.each(memberCases)('preserves the $kind syntax of $input on edit, creation and reopen', ({ source, display, input, classifier, kind }) => {
  expect(classMemberDisplayText(input)).toBe(display)
  const code = 'classDiagram\n class Duck {\n  +swim(int depth) bool\n }'
  const ed = new MermaidWysiwygEditor({ code })
  const op = { type: 'cl.setMemberText', id: 'Duck', memberLine: 2, text: input } as const
  expect(ed.preview(op)).toBe(code.replace('+swim(int depth) bool', () => source))
  expect(ed.dispatch(op)).not.toBeNull()
  const reopened = new MermaidWysiwygEditor({ code: ed.code })
  const member = reopened.result.classGraph?.classes[0].members[0]
  expect(member).toMatchObject({ displayText: display, text: source, classifier, kind })
  expect(reopened.dispatch({ ...op, text: display })?.edits).toEqual([])
  expect(reopened.code).toBe(ed.code)
  ed.undo()
  expect(ed.code).toBe(code)
  const empty = new MermaidWysiwygEditor({ code: 'classDiagram\n class Duck' })
  expect(empty.dispatch({ type: 'cl.addMember', id: 'Duck', text: input })).not.toBeNull()
  expect(empty.code).toBe('classDiagram\n class Duck\n Duck : ' + source)
})

it.each([
  ['+dive#40;int depth#41; bool', '+dive(int depth) bool'],
  ['+dive#40;int depth#41; #58; bool', '+dive(int depth) : bool'],
])('repairs a formerly escaped attribute when a method is explicitly submitted', (source, text) => {
  const ed = new MermaidWysiwygEditor({ code: 'classDiagram\n Duck : ' + source })
  expect(ed.result.classGraph?.classes[0].members[0].kind).toBe('attribute')
  ed.dispatch({ type: 'cl.setMemberText', id: 'Duck', memberLine: 1, text })
  expect(ed.code).toBe('classDiagram\n Duck : +dive(int depth) bool')
  expect(ed.result.classGraph?.classes[0].members[0].kind).toBe('method')
})

it('does not mistake escaped generic delimiters for type syntax', () => {
  const ed = new MermaidWysiwygEditor({ code: 'classDiagram\n Duck : +List#126;int#126; items' })
  expect(ed.result.classGraph?.classes[0].members[0].displayText).toBe('+List~int~ items')
})

it.each([
  ['+take(List~int~ xs) List~int~$', '+use(List<int> xs) : List<int>', '+use(List~int~ xs) List~int~$'],
  ['#take()* bool', '#use() : bool', '#use()* bool'],
  ['+List~int~ items$', '+List<int> stock', '+List~int~ stock$'],
  ['+take() bool*', '+take() : int$', '+take() int$'],
])('preserves hidden syntax editing the displayed form of %s', (before, text, after) => {
  const ed = new MermaidWysiwygEditor({ code: 'classDiagram\n Duck : ' + before })
  expect(ed.dispatch({ type: 'cl.setMemberText', id: 'Duck', memberLine: 1, text })).not.toBeNull()
  expect(ed.code).toBe('classDiagram\n Duck : ' + after)
})
