import { expect, it } from 'vitest'
import { registerMermaidLanguage, type MonacoNamespaceLike } from '../src'

it.each(['railroad', 'railroad-ebnf', 'railroad-abnf', 'railroad-peg'].flatMap(name => [name, `${name}-beta`]))('recognizes %s', header => {
  let provider: unknown
  const monaco: MonacoNamespaceLike = { languages: {
    getLanguages: () => [], register: () => {}, setMonarchTokensProvider: (_, value) => { provider = value },
  } }
  registerMermaidLanguage(monaco)
  const rules = (provider as { tokenizer: { root: [RegExp, string][] } }).tokenizer.root
  const first = rules.find(([pattern]) => pattern.test(header))
  expect(first?.[1]).toBe('keyword')
  expect(header.match(first![0])?.[0]).toBe(header)
})
