import { expect, it } from 'vitest'
import { mermaidMonarchTokens } from '../src'

it('highlights the Event Modeling header', () => {
  const rule = mermaidMonarchTokens.tokenizer.root.find(([, token]) => token === 'keyword')!
  expect('eventmodeling'.match(rule[0])?.[0]).toBe('eventmodeling')
})
