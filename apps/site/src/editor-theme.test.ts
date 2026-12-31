import { describe, expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '@visimer/core'
import { loadTheme, THEME_NAMES } from '@mermaid-js/core/theme'
import { hasAuthoredConfig, nativeCynefinBackground } from './editor-theme'

describe('diagram theme selection', () => {
  it.each(['cynefin', 'eventmodeling'])('does not treat a flowchart node named %s as the diagram type', id => {
    const editor = new MermaidWysiwygEditor({ code: `%%{init: {"flowchart": {"curve":"linear"}}}%%\nflowchart LR\n  ${id}[Input] --> B` })
    expect(editor.result.typeInfo?.id).toBe('flowchart')
    expect(hasAuthoredConfig(editor)).toBe(false)
  })

  it('recognizes authored colors after an extra YAML document marker', () => {
    const editor = new MermaidWysiwygEditor({ code: '---\n---\nconfig:\n  themeVariables:\n    cynefin:\n      complexBg: "#123456"\n---\ncynefin\n complex\n  "Inspect"' })
    expect(hasAuthoredConfig(editor)).toBe(true)
  })

  it('checks only the actual header after an extra YAML document marker', () => {
    const editor = new MermaidWysiwygEditor({ code: '---\n---\nconfig:\n  theme: dark\n---\nflowchart LR\n cynefin[Input] --> B' })
    expect(hasAuthoredConfig(editor)).toBe(false)
  })

  it('keeps explicitly themed Cynefin directives author-controlled', () => {
    const editor = new MermaidWysiwygEditor({ code: '%%{init: {"theme":"dark"}}%%\ncynefin\n clear\n  "Restart"' })
    expect(hasAuthoredConfig(editor)).toBe(true)
  })

  it('recognizes authored colors after comments and indented fences', () => {
    const editor = new MermaidWysiwygEditor({ code: '\n%% notes\n  ---\n  config:\n    themeVariables:\n      cynefin:\n        complexBg: "#123456"\n  ---\ncynefin\n complex\n  "Inspect"' })
    expect(hasAuthoredConfig(editor)).toBe(true)
  })

  it.each(['cynefin', 'eventmodeling'])('recognizes a diagram-scoped %s theme', id => {
    const editor = new MermaidWysiwygEditor({ code: `---\nconfig:\n  ${id}:\n    theme: dark\n---\n${id}\n` })
    expect(hasAuthoredConfig(editor)).toBe(true)
  })

  it('accepts Mermaid initialize directives with single quotes and layout padding', () => {
    const editor = new MermaidWysiwygEditor({ code: "%%{initialize: {'cynefin': {'padding':16,'width':401}}}%%\ncynefin\n clear\n  \"Restart\"" })
    expect(hasAuthoredConfig(editor)).toBe(false)
  })

  it('does not select authored colors for ineffective frontmatter keys', () => {
    for (const config of ['  config:\n    theme: dark', '  cynefin:\n    theme:', '  themeCSS: "text {fill:red}"', '  themeVariables:\n    cynefin: {}']) {
      const editor = new MermaidWysiwygEditor({ code: `---\nconfig:\n${config}\n---\ncynefin\n clear\n  "Restart"` })
      expect(hasAuthoredConfig(editor)).toBe(false)
    }
  })

  it.each(['title', 'displayMode'])('keeps malformed %s metadata from throwing during theme selection', key => {
    const editor = new MermaidWysiwygEditor({ code: `---\n${key}: {toString: 1}\n---\ncynefin\n complex\n  "Inspect"` })
    expect(() => hasAuthoredConfig(editor)).not.toThrow()
  })
})

describe('native Cynefin backdrop', () => {
  it.each(THEME_NAMES)('uses the native %s background', async name => {
    const theme = await loadTheme(name)
    const editor = new MermaidWysiwygEditor({ code: `---\nconfig:\n  theme: ${name}\n---\ncynefin\n complex\n  "Inspect"` })
    expect(nativeCynefinBackground(editor.code, false)).toBe(theme.base.background)
  })

  it('uses loaded recognized themes, including scoped and auto choices', async () => {
    await loadTheme('dark')
    await loadTheme('classic-dark')
    for (const config of ['  theme: dark', '  cynefin:\n    theme: dark']) {
      const editor = new MermaidWysiwygEditor({ code: `---\nconfig:\n${config}\n---\ncynefin\n complex\n  "Inspect"` })
      expect(nativeCynefinBackground(editor.code, false)).toBe('#13141f')
    }
    const auto = new MermaidWysiwygEditor({ code: '---\nconfig:\n  theme: auto\n---\ncynefin\n complex\n  "Inspect"' })
    expect(nativeCynefinBackground(auto.code, true)).toBe('#13141f')
    expect(nativeCynefinBackground(auto.code, false)).toBe('#ffffff')
    const classic = new MermaidWysiwygEditor({ code: "%%{initialize: {'cynefin': {'theme':'classic-dark'}}}%%\ncynefin\n complex\n  \"Inspect\"" })
    expect(nativeCynefinBackground(classic.code, false)).toBe('#333333')
  })

  it.each([
    ['  cynefin:\n    theme: dark', '{"theme":"default"}', '#13141f'],
    ['  cynefin:\n    theme: default', '{"theme":"dark"}', '#ffffff'],
    ['  theme: dark', '{"cynefin":{"theme":"default"}}', '#ffffff'],
    ['  theme: default', '{"cynefin":{"theme":"dark"}}', '#13141f'],
    ['  theme: dark', '{"theme":"default"}', '#ffffff'],
    ['  cynefin:\n    theme: dark', '{"cynefin":{"theme":"default"}}', '#ffffff'],
  ])('resolves scoped and global theme declarations: %s / %s', async (config, directive, expected) => {
    await loadTheme('dark')
    const code = `---\nconfig:\n${config}\n---\n%%{init: ${directive}}%%\ncynefin\n complex\n  "Inspect"`
    expect(nativeCynefinBackground(code, false)).toBe(expected)
  })

  it('retains a native backdrop for supported non-color layout settings', async () => {
    await loadTheme('dark')
    const code = '---\nconfig:\n  cynefin:\n    theme: dark\n    seed: 1\n    useMaxWidth: false\n    useWidth: 400\n---\ncynefin\n complex\n  "Inspect"'
    expect(nativeCynefinBackground(code, false)).toBe('#13141f')
  })

  it.each([
    '{"theme":null,"cynefin":{"theme":"dark"}}',
    '{"theme":"dark","cynefin":{"theme":null}}',
    '{"theme":"dark","cynefin":null}',
  ])('ignores null theme values like Mermaid: %s', async directive => {
    await loadTheme('dark')
    const code = `%%{init: ${directive}}%%\ncynefin\n complex\n  "Inspect"`
    expect(nativeCynefinBackground(code, false)).toBe('#13141f')
  })

  it('keeps unknown string themes on the author-controlled path', async () => {
    await loadTheme('dark')
    const code = '%%{init: {"theme":"null","cynefin":{"theme":"dark"}}}%%\ncynefin\n complex\n  "Inspect"'
    expect(nativeCynefinBackground(code, false)).toBeUndefined()
  })

  it.each([
    ['{"theme":"dark","cynefin":{"theme":"default"},"config":null}', '#13141f'],
    ['{"theme":"dark","cynefin":{"theme":"default"},"config":{"theme":null}}', '#13141f'],
    ['{"cynefin":{"theme":"default"},"config":{"theme":"dark"}}', '#13141f'],
    ['{"cynefin":{"theme":"dark"},"config":{"width":400}}', '#13141f'],
  ])('matches Mermaid legacy config alias merging: %s', async (directive, expected) => {
    await loadTheme('dark')
    const code = `%%{init: ${directive}}%%\ncynefin\n complex\n  "Inspect"`
    expect(nativeCynefinBackground(code, false)).toBe(expected)
  })

  it.each([
    ['{"theme":"default"}', '{"theme":"dark"}', '#13141f'],
    ['{"cynefin":{"theme":"dark"}}', '{"cynefin":{"theme":"default"}}', '#ffffff'],
  ])('uses the last choice within the same scope: %s / %s', async (first, second, expected) => {
    await loadTheme('dark')
    const code = `%%{init: ${first}}%%\n%%{init: ${second}}%%\ncynefin\n complex\n  "Inspect"`
    expect(nativeCynefinBackground(code, false)).toBe(expected)
  })

  it.each(['  themeVariables: {}', '  themeVariables:\n    background: "#abcdef"', '  look: handDrawn', '  cynefin:\n    unknown: true'])('leaves custom or unknown settings alone: %s', setting => {
    const editor = new MermaidWysiwygEditor({ code: `---\nconfig:\n  theme: dark\n${setting}\n---\ncynefin\n complex\n  "Inspect"` })
    expect(nativeCynefinBackground(editor.code, true)).toBeUndefined()
  })
})
