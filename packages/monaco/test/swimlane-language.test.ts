import { expect, it } from 'vitest'
import { mermaidMonarchTokens } from '../src'

it.each(['swimlane', 'swimlane-beta', 'usecase', 'usecase-beta'])('highlights the full %s header', header => {
  const rule = mermaidMonarchTokens.tokenizer.root.find(([, token]) => token === 'keyword')!
  expect(`${header} LR`.match(rule[0])?.[0]).toBe(header)
})
