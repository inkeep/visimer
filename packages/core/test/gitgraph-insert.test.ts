import { expect, it } from 'vitest'
import { MermaidWysiwygEditor } from '../src'
import { SAMPLES } from '../../../apps/js-playground/src/samples'

it('adds a commit to the selected branch without changing later branch ownership', () => {
  const code = SAMPLES.find(sample => sample.typeId === 'gitgraph')!.code
  const editor = new MermaidWysiwygEditor({ code })
  const branch = editor.result.lineItems!.items.find(item => item.text === 'branch develop')!.entityId
  const result = editor.dispatch({ type: 'gitgraph.addCommit', after: branch })
  expect(result).not.toBeNull()
  expect(editor.result.lineItems!.items.find(item => item.entityId === result!.created![0])?.text).toBe('commit id: "New commit"')
  expect(editor.code).toContain('checkout develop\n  commit id: "New commit"\n  checkout main')
  expect(editor.code.startsWith(code.trimEnd())).toBe(true)
  const added = editor.code
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
  expect(editor.redo()).toBe(true)
  expect(editor.code).toBe(added)
})

it('handles a selected bare commit and restores the original current branch', () => {
  const code = 'gitGraph\r\n  commit\r\n  branch dev order: 1\r\n  commit\r\n  checkout main\r\n  commit'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'gitgraph.addCommit', after: 'item:3' })).not.toBeNull()
  expect(editor.code).toBe(code + '\r\n  checkout dev\r\n  commit id: "New commit"\r\n  checkout main')
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('generates a distinct commit identifier on repeated additions', () => {
  const editor = new MermaidWysiwygEditor({ code: 'gitGraph\n commit\n branch dev\n commit\n checkout main\n commit' })
  expect(editor.dispatch({ type: 'gitgraph.addCommit', after: 'item:2' })).not.toBeNull()
  expect(editor.dispatch({ type: 'gitgraph.addCommit', after: 'item:2' })).not.toBeNull()
  expect(editor.code).toContain('commit id: "New commit 2"')
})

it('preserves branch order and merges while appending to a quoted branch', () => {
  const code = 'gitGraph LR:\n commit id: "Root"\n branch "feature work" order: 1\n commit id: "Work"\n checkout main\n merge "feature work" id: "Join"\n commit id: "Tail"'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'gitgraph.addCommit', after: 'item:2' })).not.toBeNull()
  expect(editor.code).toBe(code + '\n checkout "feature work"\n commit id: "New commit"\n checkout main')
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('rejects an unanchored commit when branch state is unsafe', () => {
  const code = 'gitGraph\n  commit\n  checkout missing\n  commit'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'li.addItem' })).toBeNull()
  expect(editor.dispatch({ type: 'gitgraph.addCommit', after: 'item:1' })).toBeNull()
  expect(editor.code).toBe(code)
})

it.each(['commit id: dup', 'commit tag: dup'])('refuses unsupported bare commit metadata: %s', statement => {
  const code = `gitGraph\n commit\n ${statement}`
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'gitgraph.addCommit', after: 'item:1' })).toBeNull()
  expect(editor.code).toBe(code)
})

it('targets the named branch when an unlabelled merge owns its caption', () => {
  const code = 'gitGraph\n commit\n branch dev\n commit\n merge main'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'gitgraph.addCommit', after: 'item:4', branch: 'main' })).not.toBeNull()
  expect(editor.code).toBe(code + '\n checkout main\n commit id: "New commit"\n checkout dev')
  expect(editor.undo()).toBe(true)
  expect(editor.code).toBe(code)
})

it('treats an ambiguous merge row as its receiving branch unless a caption is specified', () => {
  const code = 'gitGraph\n commit\n branch dev\n commit\n merge main'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'gitgraph.addCommit', after: 'item:4', branch: 'dev' })).toBeNull()
  expect(editor.dispatch({ type: 'gitgraph.addCommit', after: 'item:4' })).not.toBeNull()
  expect(editor.code).toBe(code + '\n commit id: "New commit"')
})

it('treats a labeled merge as a member of the branch receiving it', () => {
  const code = 'gitGraph\n commit\n branch dev\n commit\n merge main id: "Join"'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'gitgraph.addCommit', after: 'item:4' })).not.toBeNull()
  expect(editor.code).toBe(code + '\n commit id: "New commit"')
})

it('treats an unlabelled merge as a member when its branch caption has another owner', () => {
  const code = 'gitGraph\n commit\n branch dev\n commit\n checkout main\n merge dev'
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'gitgraph.addCommit', after: 'item:5' })).not.toBeNull()
  expect(editor.code).toBe(code + '\n commit id: "New commit"')
})

it.each(['commit', 'feature/work', 'NORMAL', 'REVERSE', 'HIGHLIGHT', 'LR', 'TB', 'BT'])('quotes a keyword or slash in a checked-out branch: %s', branch => {
  const code = `gitGraph\n commit\n branch "${branch}"\n commit\n checkout main\n commit`
  const editor = new MermaidWysiwygEditor({ code })
  expect(editor.dispatch({ type: 'gitgraph.addCommit', after: 'item:2' })).not.toBeNull()
  expect(editor.code).toContain(`checkout "${branch}"\n commit id: "New commit"\n checkout main`)
})
