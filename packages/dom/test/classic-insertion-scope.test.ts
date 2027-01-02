import { expect, it } from 'vitest'
import { parse } from '@visimer/core'
import { sameContextOwner } from '../src/classic-insertion-scope'

it('distinguishes separate anonymous composite owners', () => {
  const before = 'block-beta\nblock\n A["Middle"]\nend\nblock\n B["Other"]\nend\n'
  const after = 'block-beta\nblock\n B["Other"]\nend\nblock\n A["Middle"]\nend\n'
  expect(sameContextOwner(parse(before), parse(after), 'item:2', 'item:5')).toBe(false)
})

it('retains a named owner when another composite is added above it', () => {
  const before = 'block-beta\nblock:ID\n A["Middle"]\nend\n'
  const after = 'block-beta\nblock:OTHER\n B["Other"]\nend\nblock:ID\n A["Middle"]\nend\n'
  expect(sameContextOwner(parse(before), parse(after), 'item:2', 'item:5')).toBe(true)
})

it.each([
  ['block-beta\nblock:ID\n B["Middle"]\nend\n', 'block:ID', 'block:OTHER', 'item:2'],
  ['architecture-beta\ngroup api(cloud)[API]\nservice db(database)[Database] in api\n', '[API]', '[Other]', 'item:2'],
  ['C4Context\nEnterprise_Boundary(root,"Company") {\n Person(owner,"Employee")\n}\n', 'root,"Company"', 'alt,"Other"', 'item:2'],
] as const)('detects a changed owner without changing the selected row', (code, before, after, id) => {
  expect(sameContextOwner(parse(code), parse(code.replace(before, after)), id, id)).toBe(false)
  expect(sameContextOwner(parse(code), parse(code + '%% unrelated\n'), id, id)).toBe(true)
})

it.each([
  ['block-beta\nblock:ID\n B["Middle"]\nend\n', 'block:ID', 'item:2'],
  ['C4Context\nEnterprise_Boundary(root,"Company") {\n Person(owner,"Employee")\n}\n', 'Enterprise_Boundary', 'item:2'],
  ['architecture-beta\ngroup api(cloud)[API]\nservice db(database)[Database] in api\n', 'group api', 'item:2'],
  ['requirementDiagram\nrequirement req {\n id: 1\n text: hello\n risk: low\n verifymethod: test\n}\n', 'requirement req', 'item:1'],
] as const)('refuses both hidden-to-hidden and ordinary-to-hidden owner changes', (code, part, id) => {
  const hidden = code.replace(part, '%%{init: {}}%% ' + part)
  expect(sameContextOwner(parse(code), parse(hidden), id, id)).toBe(false)
  expect(sameContextOwner(parse(hidden), parse(hidden.replace('init:', 'init: ')), id, id)).toBe(false)
  expect(sameContextOwner(parse(code), parse(code + '%% standalone comment\n'), id, id)).toBe(true)
})
