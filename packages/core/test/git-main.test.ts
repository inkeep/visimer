import { expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '../src'
import { gitConfig, gitNames, history } from './git-main'

function rename(ed: MermaidWysiwygEditor, label: string) {
  const checkout = ed.result.lineItems!.items.find(row => row.text.startsWith('checkout '))!
  return { type: 'li.setLabel', itemId: checkout.entityId, label } as const
}

for (const [index, config] of gitConfig.entries()) {
  const form = ['no configuration', 'frontmatter', 'an init directive'][index]
  it.each(gitNames)('renames the initial branch to %s with ' + form, label => {
    const code = config + history
    const ed = new MermaidWysiwygEditor({ code })
    const op = rename(ed, label)
    const name = JSON.stringify(label)
    const expected = history.replace(/(checkout|merge) "?main"?/g, (_, keyword) => keyword + ' ' + name)
    ed.setSelection([op.itemId])
    const preview = ed.previewResult(op)
    expect(preview?.code.endsWith(expected)).toBe(true)
    expect(preview?.lineItems?.items.find(row => row.entityId === op.itemId)?.label).toBe(label)
    expect(ed.dispatch(op)).not.toBeNull()
    expect(ed.code).toBe(preview?.code)
    expect(ed.selection).toEqual([op.itemId])
    expect(ed.code.match(/mainBranchName/g)).toHaveLength(1)
    const reopened = new MermaidWysiwygEditor({ code: ed.code })
    expect(reopened.dispatch(rename(reopened, 'Next branch'))).not.toBeNull()
    expect(reopened.code.match(/mainBranchName/g)).toHaveLength(1)
    expect(reopened.code).toContain('merge "Next branch" id: "Bridge"')
    expect(reopened.code).toContain('switch develop')
    ed.undo()
    expect(ed.code).toBe(code)
    expect(ed.selection).toEqual([op.itemId])
    expect(ed.canUndo).toBe(false)
    ed.redo()
    expect(ed.code).toBe(preview?.code)
  })
}

it.each([
  '---\ntitle: Release tree\nconfig:\n  theme: forest\n  gitGraph:\n    mainBranchName: previous # keep\n    mainBranchOrder: 2\n---\n',
  "---\nconfig: {theme: forest, gitGraph: {mainBranchName: 'previous', mainBranchOrder: 1}}\n---\n",
  '---\nconfig:\n  gitGraph: {mainBranchName: previous}\n---\n',
  "%%{init: {'theme':'dark', 'gitGraph': {'mainBranchName': 'previous'}}}%%\n",
  '%%{initialize: {\n  "gitGraph": {\n    "mainBranchName": "previous"\n  }\n}}%%\n',
])('updates only the existing name and references in %s', config => {
  const body = history.replaceAll('main', 'previous')
  const ed = new MermaidWysiwygEditor({ code: config + body })
  const next = config.replace(/['"]?previous['"]?/, '"main"')
  expect(ed.dispatch(rename(ed, 'main'))).not.toBeNull()
  expect(ed.code).toBe(next + history.replaceAll('checkout main', 'checkout "main"').replace('merge main', 'merge "main"'))
})

it.each([
  '---\ntitle: Release tree\n---\n',
  '---\nconfig:\n    theme: forest\n---\n',
  '---\nconfig:\n  gitGraph:\n    mainBranchOrder: 2\n---\n',
  '---\nconfig: {theme: forest}\n---\n',
  '%%{init: {"theme": "forest"}}%%\n',
  "%%{init: {'gitGraph': {'mainBranchOrder': 2}}}%%\n",
])('extends an existing config without replacing unrelated fields in %s', config => {
  const ed = new MermaidWysiwygEditor({ code: config + history })
  expect(ed.dispatch(rename(ed, 'Primary'))).not.toBeNull()
  expect(ed.code.match(/mainBranchName/g)).toHaveLength(1)
  expect(ed.code).toContain(config.includes('forest') ? 'forest' : config.includes('title') ? 'Release tree' : 'mainBranchOrder')
  expect(ed.code.match(/%%\{init/g)?.length ?? 0).toBe(config.startsWith('%%') ? 1 : 0)
  expect(ed.code.match(/^---$/gm)?.length ?? 0).toBe(config.startsWith('---') ? 2 : 0)
  expect(ed.dispatch(rename(ed, 'Another'))).not.toBeNull()
})

it.each(['develop', '#quot;', 'Bad\nbranch', '<b>name</b>', 'x=y', '%%{init: {}}%%'])('refuses unsafe implicit name %s atomically', label => {
  const ed = new MermaidWysiwygEditor({ code: history })
  expect(ed.dispatch(rename(ed, label))).toBeNull()
  expect(ed.code).toBe(history)
  expect(ed.canUndo).toBe(false)
})

it('never invents a missing declaration for a non-default checkout', () => {
  const code = history.replace('checkout main', 'checkout missing')
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.dispatch(rename(ed, 'Release'))).toBeNull()
  expect(ed.code).toBe(code)
})

it('retains CRLF and changes only branch names, not commit IDs or tags', () => {
  const code = history.replace('commit id: "Root"', 'commit id: "main" tag: "main"')
    .replace('checkout main', 'switch main').replaceAll('\n', '\r\n')
  const ed = new MermaidWysiwygEditor({ code })
  ed.dispatch({ type: 'li.setLabel', itemId: 'item:4', label: 'Release' })
  expect(ed.code).toBe('---\r\nconfig:\r\n  gitGraph:\r\n    mainBranchName: "Release"\r\n---\r\n' +
    code.replace('switch main', 'switch "Release"').replace('checkout "main"', 'checkout "Release"')
      .replace('merge main', 'merge "Release"'))
})

it('reserves the configured branch instead of permanently reserving the word main', () => {
  const code = gitConfig[1].replace(': main', ': release') + history.replaceAll('main', 'release')
  const ed = new MermaidWysiwygEditor({ code })
  const branch = ed.result.lineItems!.items.find(item => item.text === 'branch develop')!
  expect(ed.dispatch({ type: 'li.setLabel', itemId: branch.entityId, label: 'release' })).toBeNull()
  ed.dispatch({ type: 'li.setLabel', itemId: branch.entityId, label: 'main' })
  expect(ed.code).toBe(code.replaceAll('develop', '"main"'))
})

it('leaves conflicting frontmatter and directive values alone rather than adding an override', () => {
  const code = gitConfig[1] + gitConfig[2].replace('"main"', '"other"') + history
  const ed = new MermaidWysiwygEditor({ code })
  expect(ed.dispatch(rename(ed, 'Release'))).toBeNull()
  expect(ed.code).toBe(code)
  expect(ed.canUndo).toBe(false)
})
