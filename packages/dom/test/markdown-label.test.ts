// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { markdownRuns, writeMarkdown, type MarkdownChar } from '../src/markdown-label'

function runs(...parts: [string, '' | 'b' | 'i' | 'bi'][]): MarkdownChar[] {
  return parts.flatMap(([text, style]) => [...text].map(char => ({ text: char, bold: style.includes('b'), italic: style.includes('i') })))
}

describe('markdownRuns', () => {
  it.each([
    ['An *it **both** it* end', runs(['An ', ''], ['it ', 'i'], ['both', 'bi'], [' it', 'i'], [' end', ''])],
    ['*all **of** it*', runs(['all ', 'i'], ['of', 'bi'], [' it', 'i'])],
    ['**all *of* it**', runs(['all ', 'b'], ['of', 'bi'], [' it', 'b'])],
    ['An ***odd*** one', runs(['An ', ''], ['odd', 'bi'], [' one', ''])],
    ['A __bold__ and _it_ word', runs(['A ', ''], ['bold', 'b'], [' and ', ''], ['it', 'i'], [' word', ''])],
    ['snake_case and 2 * 3', runs(['snake_case and 2 * 3', ''])],
    ['Edit **me**<br/>now', runs(['Edit ', ''], ['me', 'b'], ['\n', ''], ['now', ''])],
    ['A **bold<br/>across** break', runs(['A ', ''], ['bold\nacross', 'b'], [' break', ''])],
  ])('reads %s', (source, expected) => {
    expect(markdownRuns(source)).toEqual(expected)
  })

  it.each([
    ['~~gone~~ x', runs(['~~gone~~ x', ''])],
    ['see [1] now', runs(['see [1] now', ''])],
    ['x < 5 now', runs(['x < 5 now', ''])],
    ['C:\\dir now', runs(['C:\\dir now', ''])],
    ['a &amp; b', runs(['a & b', ''])],
    ['a #35; b', runs(['a # b', ''])],
    ['say #quot;hi#quot; **now**', runs(['say "hi" ', ''], ['now', 'b'])],
  ])('reads %s as Mermaid draws it', (source, expected) => {
    expect(markdownRuns(source)).toEqual(expected)
  })

  it.each([
    ['a **b', runs(['a **b', ''])],
    ['a *b', runs(['a *b', ''])],
    ['a _b and __c', runs(['a _b and __c', ''])],
    ['**a *b** c*', runs(['a ', 'i'], ['b', 'i'], [' c', 'i'])],
    ['2 * 3 * 4', runs(['2 * 3 * 4', ''])],
    ['****x****', runs(['x', 'b'])],
  ])('reads unmatched and uneven markers as CommonMark does: %s', (source, expected) => {
    expect(markdownRuns(source)).toEqual(expected)
  })

  it.each([
    ['Star \\* and **b\\_c** end', runs(['Star * and ', ''], ['b_c', 'b'], [' end', ''])],
    ['plain <b>html</b> and <em>it</em>', runs(['plain ', ''], ['html', 'b'], [' and ', ''], ['it', 'i'])],
    ['a <b>open', runs(['a <b>open', ''])],
    ['a #x; **c**', runs(['a &x; ', ''], ['c', 'b'])],
  ])('reads escapes and HTML emphasis tags: %s', (source, expected) => {
    expect(markdownRuns(source)).toEqual(expected)
  })

  it.each(['a `code` b'])('refuses %s', source => {
    expect(markdownRuns(source)).toBeNull()
  })
})

describe('writeMarkdown', () => {
  const edit = (source: string, change: (chars: MarkdownChar[]) => MarkdownChar[]) =>
    writeMarkdown(source, change(markdownRuns(source)!), '<br>')

  it.each([
    ['An *it **both** it* end', 'An *it **both** it* end x'],
    ['*all **of** it*', '*all **of** it* x'],
    ['**all *of* it**', '**all *of* it** x'],
    ['An ***odd*** one', 'An ***odd*** one x'],
    ['A __bold__ and _it_ word', 'A __bold__ and _it_ word x'],
    ['Edit **me**<br/>now', 'Edit **me**<br/>now x'],
  ])('keeps the markers of %s when text is typed at the end', (source, expected) => {
    expect(edit(source, chars => [...chars, ...runs([' x', ''])])).toBe(expected)
  })

  it('types inside a bold run nested in italics', () => {
    expect(edit('An *it **both** it* end', chars => [...chars.slice(0, 9), ...runs(['z', 'bi']), ...chars.slice(9)]))
      .toBe('An *it **botzh** it* end')
  })

  it('types plain text right after a bold run', () => {
    expect(edit('Edit **me** now', chars => [...chars.slice(0, 7), ...runs(['X', '']), ...chars.slice(7)]))
      .toBe('Edit **me**X now')
  })

  it('types at the start of a formatted label', () => {
    expect(edit('**Bold** start', chars => [...runs(['New ', '']), ...chars])).toBe('New **Bold** start')
  })

  it('removes the markers of a formatted word that is deleted', () => {
    expect(edit('Edit **me** now', chars => [...chars.slice(0, 5), ...chars.slice(7)])).toBe('Edit  now')
  })

  it('returns the source when nothing changed', () => {
    expect(edit('An *it **both** it* end', chars => chars)).toBe('An *it **both** it* end')
  })

  it('writes a line break with the given tag', () => {
    expect(edit('Edit **me** now', chars => [...chars, ...runs(['\n', ''], ['two', ''])])).toBe('Edit **me** now<br>two')
  })

  it('keeps the spelling of entities around an edit', () => {
    expect(edit('say #quot;hi#quot; &amp; #35;1', chars => [...chars, ...runs([' x', ''])])).toBe('say #quot;hi#quot; &amp; #35;1 x')
  })

  it('refuses text it cannot write without changing its meaning', () => {
    expect(edit('Edit **me** now', chars => [...chars, ...runs([' *x*', ''])])).toBeNull()
  })

  it('reads and writes emoji made of several code points', () => {
    const source = 'Go **👍🏽 team** 👨‍👩‍👧 *now*'
    expect(markdownRuns(source)).toEqual(runs(['Go ', ''], ['👍🏽 team', 'b'], [' 👨‍👩‍👧 ', ''], ['now', 'i']))
    expect(edit(source, chars => [...chars, ...runs([' x', ''])])).toBe(source + ' x')
  })

  it('rewrites only the runs an edit across a formatting boundary touches', () => {
    const source = 'a #lt; b **ab**cd _five_ y<br />z'
    expect(edit(source, chars => {
      const at = chars.findIndex(char => char.text === 'b' && char.bold)
      return [...chars.slice(0, at), ...runs(['Z', '']), ...chars.slice(at + 2)]
    })).toBe('a #lt; b **a**Zd _five_ y<br />z')
  })

  it('writes a space typed after a bold word outside its markers', () => {
    expect(edit('Edit **me** now', chars => [...chars.slice(0, 7), ...runs([' ', 'b']), ...chars.slice(7)])).toBe('Edit **me**  now')
  })

  it('types into italics next to nested bold', () => {
    const source = 'An *it **both** it* end'
    expect(edit(source, chars => [...chars.slice(0, 6), ...runs(['new', 'i']), ...chars.slice(6)])).toBe('An *it new**both** it* end')
  })

  it('writes a lone star as text', () => {
    expect(edit('Edit **me** now', chars => [...chars, ...runs(['a*b', ''])])).toBe('Edit **me** nowa*b')
  })
})
