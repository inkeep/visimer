import { expect, test } from 'vitest'
import { remapSelection } from '../src/canvas-edit'

const first = 'edge:C->E#0'
const second = 'edge:C->E#1'

test('only the surviving parallel edge follows its renumbered identity', () => {
  const ids = new Map([[first, null], [second, first]])
  expect(remapSelection([second], ids)).toEqual([first])
  expect(remapSelection([first, second], ids)).toBeNull()
})

test('a delete cannot follow an ambiguous, incomplete or cross-kind remap', () => {
  expect(remapSelection([first], new Map([[first, first], [second, first]]))).toBeNull()
  expect(remapSelection([first, second], new Map([[first, first]]))).toBeNull()
  expect(remapSelection([first], new Map([[first, 'node:C']]))).toBeNull()
  expect(remapSelection(['unknown'], new Map([['unknown', 'node:C']]))).toBeNull()
})
