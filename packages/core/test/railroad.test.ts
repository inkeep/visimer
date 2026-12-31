import { describe, expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '../src'

describe('Railroad source editing', () => {
  it('does not undo an IR wrapper through an external edit inside it', () => {
    const editor = new MermaidWysiwygEditor({ code: 'railroad\nrule = terminal("old") ;\n' })
    expect(editor.dispatch({ type: 'railroad.addAlternative', id: 'railroad:rule:0', value: 'new' })).not.toBeNull()
    const external = 'railroad\nrule = choice(terminal("alpha"), terminal("old"), terminal("new")) ;\n'
    editor.setCode(external, 'external')
    expect(editor.undo()).toBe(false)
    expect(editor.code).toBe(external)
  })

  it('refuses Mermaid entity codes and accepts non-entity hyphenated text', () => {
    for (const value of ['#1a;', '#_x;', '#35;']) {
      expect(new MermaidWysiwygEditor({ code: `railroad-ebnf\nr = "${value}" ;\n` }).result.railroad).toBeNull()
    }
    expect(new MermaidWysiwygEditor({ code: 'railroad-ebnf\nr = "#status-ok;" ;\n' }).result.railroad).not.toBeNull()
  })

  it('ignores Mermaid comment lines inside notation comments', () => {
    const code = 'railroad-ebnf\n/*\n%% */\nexample = "a";\n(*\n*/\nrule = "a";\n%% *)\n'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.result.railroad?.terminals.map(item => item.id)).toEqual(['railroad:rule:0'])
    expect(editor.dispatch({ type: 'railroad.setTerminal', id: 'railroad:example:0', value: 'wrong' })).toBeNull()
    expect(editor.dispatch({ type: 'railroad.setTerminal', id: 'railroad:rule:0', value: 'new' })).not.toBeNull()
    expect(editor.code).toBe(code.replace('rule = "a"', 'rule = "new"'))
  })
  it('refuses a long incomplete rule without backtracking', () => {
    const code = `railroad-ebnf\nrule = ${' '.repeat(100_000)}\n`
    expect(new MermaidWysiwygEditor({ code }).result.railroad).toBeNull()
  })
  it.each([
    ['railroad', 'rule = terminal("old") ;', 'rule = terminal("new") ;', 'rule = choice(terminal("new"), terminal("extra")) ;'],
    ['railroad-ebnf', 'rule = "old" ;', 'rule = "new" ;', 'rule = "new" | "extra" ;'],
    ['railroad-abnf', 'rule = "old" ;', 'rule = "new" ;', 'rule = "new" / "extra" ;'],
    ['railroad-peg', 'rule <- "old" ;', 'rule <- "new" ;', 'rule <- "new" / "extra" ;'],
  ])('edits and adds an alternative for %s and its beta alias', (header, line, edited, added) => {
    for (const alias of [header, `${header}-beta`]) {
      const code = `${alias}\n${line}\n`
      const editor = new MermaidWysiwygEditor({ code })
      expect(editor.dispatch({ type: 'railroad.setTerminal', id: 'railroad:rule:0', value: 'new' })).not.toBeNull()
      expect(editor.code).toBe(`${alias}\n${edited}\n`)
      expect(editor.dispatch({ type: 'railroad.addAlternative', id: 'railroad:rule:0', value: 'extra' })).not.toBeNull()
      expect(editor.code).toBe(`${alias}\n${added}\n`)
      expect(editor.undo()).toBe(true)
      expect(editor.undo()).toBe(true)
      expect(editor.code).toBe(code)
    }
  })

  it('does not alter references or ambiguous repeated terminals', () => {
    const code = 'railroad-ebnf\nfirst = "same" ;\nsecond = "same" ;\n'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.result.railroad).not.toBeNull()
    expect(editor.dispatch({ type: 'railroad.setTerminal', id: 'railroad:first:0', value: 'new' })).toBeNull()
    expect(editor.code).toBe(code)
    expect(new MermaidWysiwygEditor({ code: 'railroad-ebnf\nfirst = "same" ;\nref = first ;\n' }).result.railroad).toBeNull()
  })

  it('refuses complex expressions, duplicate terminals and unsafe replacements', () => {
    for (const code of ['railroad-ebnf\na = first "old" ;\n', 'railroad\na = nonterminal("old") ;\n', 'railroad-peg\na <- "old"? ;\n']) {
      const editor = new MermaidWysiwygEditor({ code })
      expect(editor.result.railroad).toBeNull()
      expect(editor.code).toBe(code)
    }
    const code = 'railroad-ebnf\na = "one" | "two" ;\n'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'railroad.setTerminal', id: 'railroad:a:0', value: 'two' })).toBeNull()
    expect(editor.dispatch({ type: 'railroad.setTerminal', id: 'railroad:a:0', value: 'bad"value' })).toBeNull()
    expect(editor.dispatch({ type: 'railroad.setTerminal', id: 'railroad:a:0', value: '#35;' })).toBeNull()
    expect(editor.code).toBe(code)
    expect(new MermaidWysiwygEditor({ code: 'railroad-abnf\nA = "one" ;\na = "two" ;\n' }).result.railroad).toBeNull()
    expect(new MermaidWysiwygEditor({ code: 'railroad-ebnf\na = "#35;" ;\n' }).result.railroad).toBeNull()
    expect(new MermaidWysiwygEditor({ code: 'railroad-ebnf\na = "a\tb" ;\n' }).result.railroad).toBeNull()
  })

  it('preserves indentation, title, comments and selection ranges', () => {
    const code = 'railroad-ebnf-beta\ntitle "Grammar"\n%% keep\n  rule ::= \'old\' ;\n'
    const editor = new MermaidWysiwygEditor({ code })
    const start = code.indexOf('old')
    expect(editor.entityAt(start)).toBe('railroad:rule:0')
    expect(editor.entityRanges('railroad:rule:0')).toEqual([{ start, end: start + 3 }])
    expect(editor.dispatch({ type: 'railroad.setTerminal', id: 'railroad:rule:0', value: 'new' })).not.toBeNull()
    expect(editor.code).toBe(code.replace('old', 'new'))
    expect(editor.undo()).toBe(true)
    expect(editor.code).toBe(code)
  })

  it.each([
    ['railroad-ebnf', '/* first\nsecond */'], ['railroad-ebnf', '(* note *)'],
    ['railroad-abnf', '; note'], ['railroad-peg', '# note'],
  ])('preserves standalone notation comments and accessibility metadata for %s', (header, comment) => {
    const code = `${header}\naccDescr {\nexample\n}\n${comment}\nrule ${header.endsWith('peg') ? '<-' : '='} "old" ;\n`
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'railroad.setTerminal', id: 'railroad:rule:0', value: 'new' })).not.toBeNull()
    expect(editor.code).toBe(code.replace('old', 'new'))
    expect(editor.undo()).toBe(true)
    expect(editor.code).toBe(code)
  })

  it('preserves multiline directives and accessibility braces on the next line', () => {
    const code = 'railroad\n%%{init: {\n  "theme": "default"\n}}%%\naccDescr\n{ Example } %% note\n/* keep */\nrule = terminal("old") ;\n'
    const editor = new MermaidWysiwygEditor({ code })
    expect(editor.dispatch({ type: 'railroad.setTerminal', id: 'railroad:rule:0', value: 'new' })).not.toBeNull()
    expect(editor.code).toBe(code.replace('old', 'new'))
    editor.undo()
    expect(editor.code).toBe(code)
  })

  it.each([
    ['railroad-ebnf', '"one" "two"'], ['railroad-ebnf', '| "one"'], ['railroad-ebnf', '"one" |'],
    ['railroad-ebnf', '"one" | | "two"'], ['railroad-abnf', '"one" | "two"'],
    ['railroad-peg', '"one" / / "two"'], ['railroad', 'choice(terminal("one") terminal("two"))'],
    ['railroad', 'choice(, terminal("one"))'], ['railroad', 'choice(terminal("one"),)'],
  ])('refuses malformed or unsupported %s expression %s', (header, expression) => {
    const operator = header === 'railroad-peg' ? '<-' : '='
    const code = `${header}\nrule ${operator} ${expression} ;\n`
    expect(new MermaidWysiwygEditor({ code }).result.railroad).toBeNull()
  })

  it.each([
    ['railroad', 'choice(terminal("one"),  terminal("two"))', 'choice(terminal("one"),  terminal("two"), terminal("three"))'],
    ['railroad-ebnf', '"one" |  "two"', '"one" |  "two" | "three"'],
    ['railroad-abnf', '"one" /  "two"', '"one" /  "two" / "three"'],
    ['railroad-peg', '"one" /  "two"', '"one" /  "two" / "three"'],
  ])('appends a third alternative without rewriting %s', (header, expression, result) => {
    for (const alias of [header, `${header}-beta`]) {
      const code = `${alias}\nrule ${header.endsWith('peg') ? '<-' : '='} ${expression} ;\n`
      const editor = new MermaidWysiwygEditor({ code })
      expect(editor.dispatch({ type: 'railroad.addAlternative', id: 'railroad:rule:0', value: 'three' })?.created).toEqual(['railroad:rule:2'])
      expect(editor.code).toBe(code.replace(expression, result))
      expect(editor.undo()).toBe(true)
      expect(editor.code).toBe(code)
      expect(editor.redo()).toBe(true)
      expect(editor.code).toBe(code.replace(expression, result))
    }
  })
})
