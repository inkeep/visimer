// @vitest-environment jsdom
import { Editor, type Extensions, Node } from '@tiptap/core'
import { CodeBlock } from '@tiptap/extension-code-block'
import { CharacterCount } from '@tiptap/extensions'
import { Markdown as TiptapMarkdown } from '@tiptap/markdown'
import StarterKit from '@tiptap/starter-kit'
import { Markdown as CommunityMarkdown, type MarkdownStorage } from 'tiptap-markdown'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Mermaid, type MermaidOptions } from '../src'
import { mermaidAdapter } from '../../dom/src'
import { ChannelWithoutTurns } from '../../dom/test/channel-without-turns'
import { makeFakeMermaid } from './fake-mermaid'

const CHART = 'flowchart TD\n  A[Start] --> B[End]'
const RENDER_SETTLE_MS = 500

let editor: Editor | null = null
let mermaid: ReturnType<typeof makeFakeMermaid>

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  vi.stubGlobal('MessageChannel', ChannelWithoutTurns)
  mermaid = makeFakeMermaid()
})

afterEach(() => {
  editor?.destroy()
  editor = null
  document.body.innerHTML = ''
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

interface MountOptions {
  extensions?: Extensions
  contentType?: 'markdown'
  options?: Partial<MermaidOptions>
}

async function mount(content: string, { extensions = [StarterKit], contentType, options }: MountOptions = {}) {
  const element = document.createElement('div')
  document.body.appendChild(element)
  editor = new Editor({
    element,
    extensions: [...extensions, Mermaid.configure({ mermaid, ...options })],
    content,
    ...(contentType ? { contentType } : {}),
  })
  await vi.dynamicImportSettled()
  await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
  return { editor, element }
}

function mermaidBlocks(current: Editor): string[] {
  const blocks: string[] = []
  current.state.doc.descendants((node) => {
    if (node.type.name === 'codeBlock' && node.attrs.language === 'mermaid') blocks.push(node.textContent)
  })
  return blocks
}

function mermaidBlockText(current: Editor): string {
  const text = mermaidBlocks(current).at(-1)
  if (text === undefined) throw new Error('no mermaid code block in the document')
  return text
}

function canvasLabel(element: HTMLElement, entity: string): HTMLElement {
  const label = element.querySelector<HTMLElement>(`.visimer-mermaid [data-mw-entity="${entity}"] .nodeLabel p`)
  if (!label) throw new Error(`no rendered label for ${entity}`)
  return label
}

function typeOnCanvas(element: HTMLElement, entity: string, text: string) {
  canvasLabel(element, entity).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  const label = canvasLabel(element, entity)
  expect(label.getAttribute('contenteditable')).toBe('true')
  label.textContent = text
  label.dispatchEvent(new Event('input', { bubbles: true }))
  return label
}

function submitOnCanvas(element: HTMLElement, entity: string, text: string) {
  const label = typeOnCanvas(element, entity, text)
  label.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  return label
}

async function renameOnCanvas(element: HTMLElement, entity: string, text: string) {
  submitOnCanvas(element, entity, text)
  await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
}

function pressInCanvas(element: HTMLElement, init: KeyboardEventInit) {
  const canvas = element.querySelector<HTMLElement>('.visimer-mermaid-canvas')
  if (!canvas) throw new Error('no mermaid canvas')
  canvas.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }))
}

function codeBlockStart(current: Editor): number {
  let start = -1
  current.state.doc.descendants((node, pos) => {
    if (node.type.name === 'codeBlock' && node.attrs.language === 'mermaid') start = pos + 1
  })
  if (start < 0) throw new Error('no mermaid code block in the document')
  return start
}

function historySteps(current: Editor) {
  const steps: string[] = []
  current.on('transaction', ({ transaction }) => {
    if (transaction.getMeta('history$')) steps.push(current.state.doc.textContent)
  })
  return steps
}

const MERMAID_BLOCK = `<pre><code class="language-mermaid">${CHART}</code></pre>`
const HTML_DOC = `<p>Intro</p>${MERMAID_BLOCK}<p>Outro</p>`

describe('Mermaid extension for Tiptap', () => {
  it('renders a mermaid code block as an editable diagram canvas', async () => {
    const { element } = await mount(HTML_DOC)
    expect(canvasLabel(element, 'node:A').textContent).toBe('Start')
    expect(canvasLabel(element, 'node:B').textContent).toBe('End')
    expect(mermaid.rendered).toEqual([CHART])
  })

  it('writes a label renamed on the canvas back into the document', async () => {
    const { editor, element } = await mount(HTML_DOC)
    await renameOnCanvas(element, 'node:A', 'Begin')
    expect(mermaidBlockText(editor)).toBe('flowchart TD\n  A[Begin] --> B[End]')
    expect(editor.getJSON().content?.map((node) => node.type)).toEqual(['paragraph', 'codeBlock', 'paragraph'])
    expect(editor.state.doc.firstChild?.textContent).toBe('Intro')
    expect(editor.state.doc.lastChild?.textContent).toBe('Outro')
  })

  it('keeps an in-place label edit open while live typing reaches the document', async () => {
    const { editor, element } = await mount(HTML_DOC)
    canvasLabel(element, 'node:A').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    const label = canvasLabel(element, 'node:A')
    label.textContent = 'Starting'
    label.dispatchEvent(new Event('input', { bubbles: true }))
    await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
    expect(mermaidBlockText(editor)).toContain('A[Starting]')
    expect(canvasLabel(element, 'node:A')).toBe(label)
    expect(label.getAttribute('contenteditable')).toBe('true')
  })

  it('keeps keys pressed on the canvas out of the surrounding text', async () => {
    const { editor, element } = await mount(HTML_DOC)
    editor.commands.setTextSelection(3)
    pressInCanvas(element, { key: 'Backspace' })
    pressInCanvas(element, { key: 'Enter' })
    expect(editor.getJSON().content?.map((node) => node.type)).toEqual(['paragraph', 'codeBlock', 'paragraph'])
    expect(editor.state.doc.firstChild?.textContent).toBe('Intro')
    expect(mermaidBlockText(editor)).toBe(CHART)
  })

  it('re-renders the canvas when the document text changes', async () => {
    const { editor, element } = await mount(HTML_DOC)
    const start = mermaidBlockText(editor).indexOf('End')
    let blockPos = -1
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'codeBlock') blockPos = pos
    })
    const from = blockPos + 1 + start
    editor.view.dispatch(editor.state.tr.insertText('Done', from, from + 'End'.length))
    await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
    expect(canvasLabel(element, 'node:B').textContent).toBe('Done')
    expect(mermaid.rendered.at(-1)).toBe('flowchart TD\n  A[Start] --> B[Done]')
  })

  it('leaves other code blocks as plain code', async () => {
    const { element } = await mount('<pre><code class="language-js">const a = 1</code></pre>')
    expect(element.querySelector('.visimer-mermaid')).toBeNull()
    const code = element.querySelector('pre > code.language-js')
    expect(code?.textContent).toBe('const a = 1')
    expect(mermaid.rendered).toEqual([])
  })

  it('switches a block between code and canvas when its language changes', async () => {
    const { editor, element } = await mount(`<pre><code class="language-text">${CHART}</code></pre>`)
    expect(element.querySelector('.visimer-mermaid')).toBeNull()
    editor.commands.updateAttributes('codeBlock', { language: 'mermaid' })
    await vi.dynamicImportSettled()
    await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
    expect(canvasLabel(element, 'node:A').textContent).toBe('Start')
    editor.commands.updateAttributes('codeBlock', { language: 'text' })
    expect(element.querySelector('.visimer-mermaid')).toBeNull()
    expect(element.querySelector('pre > code.language-text')?.textContent).toBe(CHART)
  })

  it('shares one undo history between the canvas and the document', async () => {
    const { editor, element } = await mount(HTML_DOC)
    await renameOnCanvas(element, 'node:A', 'Begin')
    editor.commands.undo()
    await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
    expect(mermaidBlockText(editor)).toBe(CHART)
    expect(canvasLabel(element, 'node:A').textContent).toBe('Start')
    pressInCanvas(element, { key: 'z', metaKey: true })
    await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
    expect(mermaidBlockText(editor)).toBe(CHART)
    pressInCanvas(element, { key: 'z', metaKey: true, shiftKey: true })
    await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
    expect(mermaidBlockText(editor)).toBe('flowchart TD\n  A[Begin] --> B[End]')
    expect(canvasLabel(element, 'node:A').textContent).toBe('Begin')
    pressInCanvas(element, { key: 'z', ctrlKey: true })
    await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
    expect(mermaidBlockText(editor)).toBe(CHART)
    expect(canvasLabel(element, 'node:A').textContent).toBe('Start')
  })

  describe('undo and redo pressed while a submitted label is still being checked', () => {
    const RENAMED = CHART.replace('Start', 'Begin')
    const undo = { key: 'z', metaKey: true }
    const redo = { key: 'z', metaKey: true, shiftKey: true }

    async function submitAfterTyping(text: string) {
      const mounted = await mount(HTML_DOC)
      mounted.editor.commands.insertContentAt(1 + 'Intro'.length, '!')
      submitOnCanvas(mounted.element, 'node:A', text)
      expect(mermaidBlockText(mounted.editor)).toBe(CHART)
      return mounted
    }

    it.each([
      { keys: [undo], intro: 'Intro!', chart: CHART },
      { keys: [undo, undo], intro: 'Intro', chart: CHART },
      { keys: [undo, redo], intro: 'Intro!', chart: RENAMED },
      { keys: [undo, undo, redo], intro: 'Intro!', chart: CHART },
      { keys: [undo, undo, redo, redo], intro: 'Intro!', chart: RENAMED },
    ])('apply to the label first, in the order pressed: $keys.length keys, $intro, $chart', async ({ keys, intro, chart }) => {
      const { editor, element } = await submitAfterTyping('Begin')
      for (const key of keys) pressInCanvas(element, key)
      await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
      expect([editor.state.doc.firstChild?.textContent, mermaidBlockText(editor)]).toEqual([intro, chart])
    })

    it('leave older edits and the draft alone when the label is refused', async () => {
      mermaid.parse = async (code) => !code.includes('Nope')
      const { editor, element } = await submitAfterTyping('Nope')
      pressInCanvas(element, undo)
      await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
      expect([editor.state.doc.firstChild?.textContent, mermaidBlockText(editor)]).toEqual(['Intro!', CHART])
      expect(canvasLabel(element, 'node:A').getAttribute('contenteditable')).toBe('true')
      expect(canvasLabel(element, 'node:A').textContent).toBe('Nope')
    })

    it('leave the document alone when a Delete pressed before them is refused', async () => {
      mermaid.parse = async (code) => code.includes('B[End]')
      const { editor, element } = await mount(HTML_DOC)
      editor.commands.insertContentAt(1 + 'Intro'.length, '!')
      canvasLabel(element, 'node:B').dispatchEvent(new MouseEvent('click', { bubbles: true }))
      pressInCanvas(element, { key: 'Delete' })
      const undone = historySteps(editor)
      pressInCanvas(element, undo)
      await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
      expect([editor.state.doc.firstChild?.textContent, mermaidBlockText(editor)]).toEqual(['Intro!', CHART])
      expect(undone).toEqual([])
    })

    it('leave the document alone when a label refused after it was left is taken back', async () => {
      mermaid.parse = async (code) => !code.includes('Nope')
      const { editor, element } = await mount(HTML_DOC)
      editor.commands.insertContentAt(1 + 'Intro'.length, '!')
      typeOnCanvas(element, 'node:A', 'Nope')
      const outside = element.querySelector('p')!
      outside.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
      expect(mermaidBlockText(editor)).toContain('Nope')
      const undone = historySteps(editor)
      pressInCanvas(element, undo)
      await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
      expect([editor.state.doc.firstChild?.textContent, mermaidBlockText(editor)]).toEqual(['Intro!', CHART])
      expect(undone).toEqual([])
    })

    it('leave the document alone when a host replacement cancels the label they waited for', async () => {
      const { editor, element } = await submitAfterTyping('Begin')
      const undone = historySteps(editor)
      pressInCanvas(element, undo)
      const from = codeBlockStart(editor) + CHART.indexOf('Start')
      editor.view.dispatch(editor.state.tr.insertText('Other', from, from + 'Start'.length))
      await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
      expect(undone).toEqual([])
      expect([editor.state.doc.firstChild?.textContent, mermaidBlockText(editor)]).toEqual(['Intro!', CHART.replace('Start', 'Other')])
    })

    it('undo the label once it is written on top of a host replacement that interrupted it', async () => {
      const { editor, element } = await submitAfterTyping('Begin')
      const charts: string[] = []
      editor.on('update', () => charts.push(mermaidBlockText(editor)))
      pressInCanvas(element, undo)
      const from = codeBlockStart(editor) + CHART.indexOf('End')
      editor.view.dispatch(editor.state.tr.insertText('Done', from, from + 'End'.length))
      await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
      expect(charts).toContain(RENAMED.replace('End', 'Done'))
      expect([editor.state.doc.firstChild?.textContent, mermaidBlockText(editor)]).toEqual(['Intro!', CHART.replace('End', 'Done')])
    })

    it('do nothing once the editor is read-only or gone', async () => {
      const { editor, element } = await submitAfterTyping('Begin')
      pressInCanvas(element, undo)
      editor.setEditable(false)
      await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
      expect(editor.state.doc.firstChild?.textContent).toBe('Intro!')
      editor.setEditable(true)
      submitOnCanvas(element, 'node:B', 'Finish')
      pressInCanvas(element, undo)
      editor.destroy()
      const doc = editor.state.doc.textContent
      await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
      expect(editor.state.doc.textContent).toBe(doc)
    })
  })

  describe('a label still being typed', () => {
    const TYPED = CHART.replace('Start', 'Begin')

    it.each(['unmount', 'destroy'] as const)('is in the document before %s returns', async (close) => {
      const { editor, element } = await mount(HTML_DOC)
      const updates: string[] = []
      editor.on('update', ({ editor }) => updates.push(mermaidBlockText(editor)))
      typeOnCanvas(element, 'node:A', 'Begin')
      editor[close]()
      expect(mermaidBlockText(editor)).toBe(TYPED)
      expect(updates).toEqual([TYPED])
    })

    it('is in the document before unmount returns when the extension is added twice and the host wraps unmount', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { editor, element } = await mount(HTML_DOC, { extensions: [StarterKit, Mermaid.configure({ mermaid })] })
      warn.mockRestore()
      const unmount = editor.unmount
      editor.unmount = () => unmount()
      typeOnCanvas(element, 'node:A', 'Begin')
      editor.unmount()
      expect(mermaidBlockText(editor)).toBe(TYPED)
    })

    it('is shown when the editor is mounted again, which can then be edited and unmounted again', async () => {
      const { editor, element } = await mount(HTML_DOC)
      typeOnCanvas(element, 'node:A', 'Begin')
      editor.unmount()
      element.replaceChildren()
      editor.mount(element)
      await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
      expect(canvasLabel(element, 'node:A').textContent).toBe('Begin')
      typeOnCanvas(element, 'node:B', 'Finish')
      editor.unmount()
      expect(mermaidBlockText(editor)).toBe(TYPED.replace('End', 'Finish'))
    })

    it('reaches the document when the editor redraws its node views', async () => {
      const Drawn = Node.create({ name: 'drawn', group: 'block' })
      const { editor, element } = await mount(`<ul><li><p>One</p>${MERMAID_BLOCK}</li></ul>${MERMAID_BLOCK}`, { extensions: [StarterKit, Drawn] })
      typeOnCanvas(element, 'node:A', 'Begin')
      editor.view.setProps({ nodeViews: { drawn: () => ({ dom: document.createElement('div') }) } })
      await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
      expect(mermaidBlocks(editor)).toEqual([TYPED, CHART])
      expect(canvasLabel(element, 'node:A').textContent).toBe('Begin')
    })
  })

  it.each([0, 1])('hands a label over on redraw to the copy it was typed in: copy %i of one node', async (copy) => {
    const Drawn = Node.create({ name: 'drawn', group: 'block' })
    const { editor, element } = await mount(`<ul><li><p>One</p>${MERMAID_BLOCK}</li></ul>`, { extensions: [StarterKit, Drawn] })
    const block = editor.state.doc.nodeAt(codeBlockStart(editor) - 1)
    if (!block) throw new Error('no mermaid block')
    editor.view.dispatch(editor.state.tr.insert(codeBlockStart(editor) - 1 + block.nodeSize, block))
    await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
    const canvases = () => [...element.querySelectorAll<HTMLElement>('.visimer-mermaid')]
    expect(canvases()).toHaveLength(2)
    const typed = canvases()[copy].querySelector<HTMLElement>('[data-mw-entity="node:A"] .nodeLabel p')
    typed?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    if (typed) typed.textContent = 'Begin'
    typed?.dispatchEvent(new Event('input', { bubbles: true }))
    editor.view.setProps({ nodeViews: { drawn: () => ({ dom: document.createElement('div') }) } })
    await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
    const expected = [CHART, CHART]
    expected[copy] = CHART.replace('Start', 'Begin')
    expect(mermaidBlocks(editor)).toEqual(expected)
  })

  it('names the text being typed that locking the editor leaves unwritten', async () => {
    const { editor, element } = await mount(HTML_DOC)
    typeOnCanvas(element, 'node:A', 'Begin')
    editor.setEditable(false)
    await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
    expect(mermaidBlockText(editor)).toBe(CHART)
    expect(element.querySelector('.visimer-mermaid [role=status]')?.textContent).toBe('Discarded the edit to Start')
  })

  it('does not edit diagrams while the editor is not editable', async () => {
    const { editor, element } = await mount(HTML_DOC)
    editor.setEditable(false)
    canvasLabel(element, 'node:A').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    expect(canvasLabel(element, 'node:A').getAttribute('contenteditable')).toBeNull()
    editor.setEditable(true)
    await renameOnCanvas(element, 'node:A', 'Begin')
    expect(mermaidBlockText(editor)).toContain('A[Begin]')
  })

  it.each([
    ['setEditable(false, false)', (current: Editor, editable: boolean) => current.setEditable(editable, false)],
    ['setOptions({ editable })', (current: Editor, editable: boolean) => current.setOptions({ editable })],
  ])('follows editability changed silently through %s', async (_how, setEditable) => {
    const { editor, element } = await mount(HTML_DOC)
    const canvas = element.querySelector('.visimer-mermaid-canvas')
    setEditable(editor, false)
    expect(canvas?.classList.contains('mw-readonly')).toBe(true)
    canvasLabel(element, 'node:A').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    expect(canvasLabel(element, 'node:A').getAttribute('contenteditable')).toBeNull()
    setEditable(editor, true)
    expect(canvas?.classList.contains('mw-readonly')).toBe(false)
    await renameOnCanvas(element, 'node:A', 'Begin')
    expect(mermaidBlockText(editor)).toContain('A[Begin]')
  })

  it('stops an open label edit before its first live commit when the editor silently becomes read-only', async () => {
    const { editor, element } = await mount(HTML_DOC)
    canvasLabel(element, 'node:A').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    const label = canvasLabel(element, 'node:A')
    label.textContent = 'Begin'
    label.dispatchEvent(new Event('input', { bubbles: true }))
    editor.setEditable(false, false)
    await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
    expect(mermaidBlockText(editor)).toBe(CHART)
    expect(canvasLabel(element, 'node:A').getAttribute('contenteditable')).toBeNull()
    expect(canvasLabel(element, 'node:A').textContent).toBe('Start')
  })

  it('keeps a live-committed label but writes nothing more when the editor silently becomes read-only', async () => {
    const { editor, element } = await mount(HTML_DOC)
    canvasLabel(element, 'node:A').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    const label = canvasLabel(element, 'node:A')
    label.textContent = 'Begin'
    label.dispatchEvent(new Event('input', { bubbles: true }))
    await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
    expect(mermaidBlockText(editor)).toContain('A[Begin]')
    editor.setEditable(false, false)
    label.textContent = 'Beginning'
    label.dispatchEvent(new Event('input', { bubbles: true }))
    await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
    expect(mermaidBlockText(editor)).toBe('flowchart TD\n  A[Begin] --> B[End]')
    expect(canvasLabel(element, 'node:A').getAttribute('contenteditable')).toBeNull()
    expect(canvasLabel(element, 'node:A').textContent).toBe('Begin')
  })

  it('refuses canvas edits once editor options say the editor is not editable', async () => {
    const { editor, element } = await mount(HTML_DOC)
    editor.options.editable = false
    await renameOnCanvas(element, 'node:A', 'Begin')
    expect(mermaidBlockText(editor)).toBe(CHART)
    editor.options.editable = true
    await renameOnCanvas(element, 'node:B', 'Finish')
    expect(mermaidBlockText(editor)).toBe('flowchart TD\n  A[Start] --> B[Finish]')
  })

  it('removes a node deleted on the canvas without touching the source text between its edits', async () => {
    const chart = 'flowchart TD\n  A[Start] --> B[End]\n  C[Note]\n  style B fill:#f00'
    const { editor, element } = await mount(`<pre><code class="language-mermaid">${chart}</code></pre>`)
    const caret = codeBlockStart(editor) + chart.indexOf('Note') + 2
    editor.commands.setTextSelection(caret)
    canvasLabel(element, 'node:B').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    pressInCanvas(element, { key: 'Delete' })
    await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
    const text = mermaidBlockText(editor)
    expect(text).not.toContain('B[End]')
    expect(text).not.toContain('style B')
    expect(text).toContain('  C[Note]')
    const { from } = editor.state.selection
    expect(editor.state.doc.textBetween(from - 2, from + 2)).toBe('Note')
    expect(element.querySelector('.visimer-mermaid [data-mw-entity="node:B"]')).toBeNull()
  })

  it('ignores undo and redo keys on the canvas while the editor is read-only', async () => {
    const { editor, element } = await mount(HTML_DOC)
    await renameOnCanvas(element, 'node:A', 'Begin')
    editor.setEditable(false)
    pressInCanvas(element, { key: 'z', metaKey: true })
    await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
    expect(mermaidBlockText(editor)).toBe('flowchart TD\n  A[Begin] --> B[End]')
    expect(canvasLabel(element, 'node:A').textContent).toBe('Begin')
  })

  it('leaves Cmd+Z inside an open label edit to the label', async () => {
    const { editor, element } = await mount(HTML_DOC)
    await renameOnCanvas(element, 'node:A', 'Begin')
    canvasLabel(element, 'node:B').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    const label = canvasLabel(element, 'node:B')
    const opened = label.textContent
    label.textContent = 'Finish'
    label.dispatchEvent(new Event('input', { bubbles: true }))
    const undo = new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true })
    label.dispatchEvent(undo)
    expect(undo.defaultPrevented).toBe(true)
    expect(label.getAttribute('contenteditable')).toBe('true')
    expect(label.textContent).toBe(opened)
    expect(mermaidBlockText(editor)).toContain('A[Begin]')
  })

  it('keeps diagrams view-only with the readOnly option', async () => {
    const { editor, element } = await mount(HTML_DOC, { options: { readOnly: true } })
    expect(element.querySelector('.visimer-mermaid-canvas')?.classList.contains('mw-readonly')).toBe(true)
    canvasLabel(element, 'node:A').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    expect(canvasLabel(element, 'node:A').getAttribute('contenteditable')).toBeNull()
    canvasLabel(element, 'node:A').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    pressInCanvas(element, { key: 'Delete' })
    await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
    expect(mermaidBlockText(editor)).toBe(CHART)
  })

  it('puts the canvas back in step when the document rejects a canvas edit', async () => {
    const { editor, element } = await mount(HTML_DOC, {
      extensions: [StarterKit, CharacterCount.configure({ limit: 'Intro'.length + CHART.length + 'Outro'.length })],
    })
    await renameOnCanvas(element, 'node:A', 'A much longer start')
    expect(mermaidBlockText(editor)).toBe(CHART)
    expect(canvasLabel(element, 'node:A').textContent).toBe('Start')
    await renameOnCanvas(element, 'node:B', 'Fin')
    expect(mermaidBlockText(editor)).toBe('flowchart TD\n  A[Start] --> B[Fin]')
  })

  it('applies setMermaidConfig to mounted and later diagrams', async () => {
    const { editor } = await mount(HTML_DOC, { options: { mermaidConfig: { theme: 'default' } } })
    const rendersBefore = mermaid.rendered.length
    editor.commands.setMermaidConfig({ theme: 'dark' })
    await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
    expect(mermaid.rendered.length).toBe(rendersBefore + 1)
    expect(mermaid.initialized.at(-1)).toMatchObject({ theme: 'dark' })
    editor.commands.insertContentAt(editor.state.doc.content.size, {
      type: 'codeBlock',
      attrs: { language: 'mermaid' },
      content: [{ type: 'text', text: 'flowchart LR\n  X[New]' }],
    })
    await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS)
    expect(mermaid.rendered.at(-1)).toBe('flowchart LR\n  X[New]')
    expect(mermaid.initialized.at(-1)).toMatchObject({ theme: 'dark' })
  })

  it('applies the accentColor option and setAccentColor to mounted and later diagrams', async () => {
    const { editor, element } = await mount(HTML_DOC, { options: { accentColor: '#0e7c6b' } })
    const accentOf = (canvas: Element | undefined) =>
      canvas instanceof HTMLElement ? canvas.style.getPropertyValue('--mw-accent') : null
    expect(accentOf(element.querySelectorAll('.visimer-mermaid-canvas')[0])).toBe('#0e7c6b')
    editor.commands.setAccentColor('#d946ef')
    expect(accentOf(element.querySelectorAll('.visimer-mermaid-canvas')[0])).toBe('#d946ef')
    editor.commands.insertContentAt(editor.state.doc.content.size, {
      type: 'codeBlock',
      attrs: { language: 'mermaid' },
      content: [{ type: 'text', text: 'flowchart LR\n  X[New]' }],
    })
    expect(accentOf(element.querySelectorAll('.visimer-mermaid-canvas')[1])).toBe('#d946ef')
  })

  it('keeps ProseMirror refusing code block markup built from attribute arrays', async () => {
    const UnsafeCodeBlock = CodeBlock.extend({
      addAttributes() {
        return { ...this.parent?.(), markup: { default: null, rendered: false } }
      },
      renderHTML({ node }) {
        return ['pre', {}, node.attrs.markup ?? ['code', 0]]
      },
    })
    const content = {
      type: 'doc',
      content: [
        {
          type: 'codeBlock',
          attrs: { language: 'js', markup: ['img', { src: 'x', onerror: 'alert(1)' }] },
          content: [{ type: 'text', text: 'const a = 1' }],
        },
      ],
    }
    const { editor, element } = await mount('<p>Intro</p>', {
      extensions: [StarterKit.configure({ codeBlock: false }), UnsafeCodeBlock],
    })
    expect(() => editor.commands.setContent(content)).toThrow(/attribute object/)
    expect(element.querySelector('img')).toBeNull()
  })

  it('refuses a mermaidConfig beside a renderer, which would not read it', () => {
    const configure = (options: Partial<MermaidOptions>) => () => new Editor({ extensions: [StarterKit, Mermaid.configure(options)] }).destroy()
    const renderer = mermaidAdapter(mermaid, { securityLevel: 'strict' })
    expect(configure({ renderer })).not.toThrow()
    expect(configure({ renderer, mermaidConfig: { securityLevel: 'strict' } })).toThrow(/pass mermaidConfig to the renderer/)
  })

  it('asks for a mermaid instance when none is configured', () => {
    expect(() => new Editor({ extensions: [StarterKit, Mermaid], content: HTML_DOC })).toThrow(/mermaid instance/)
  })
})

const MARKDOWN = ['# Plan', '', '```mermaid', CHART, '```', '', '```js', 'const a = 1', '```'].join('\n')
const EDITED_FENCE = ['```mermaid', 'flowchart TD', '  A[Begin] --> B[End]', '```'].join('\n')

describe('markdown round-trip', () => {
  it('keeps the mermaid fence with @tiptap/markdown', async () => {
    const { editor, element } = await mount(MARKDOWN, { extensions: [StarterKit, TiptapMarkdown], contentType: 'markdown' })
    expect(canvasLabel(element, 'node:A').textContent).toBe('Start')
    await renameOnCanvas(element, 'node:A', 'Begin')
    const markdown = editor.getMarkdown()
    expect(markdown).toContain(EDITED_FENCE)
    expect(markdown).toContain(['```js', 'const a = 1', '```'].join('\n'))
  })

  it('keeps the mermaid fence with tiptap-markdown', async () => {
    const { editor, element } = await mount(MARKDOWN, { extensions: [StarterKit, CommunityMarkdown] })
    expect(canvasLabel(element, 'node:A').textContent).toBe('Start')
    await renameOnCanvas(element, 'node:A', 'Begin')
    const storage = editor.storage as unknown as { markdown: MarkdownStorage }
    expect(storage.markdown.getMarkdown()).toContain(EDITED_FENCE)
  })
})
