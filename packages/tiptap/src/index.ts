import { type Editor, Extension } from '@tiptap/core'
import { type Attrs, type DOMOutputSpec, DOMSerializer, type NodeType, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { EditorView, NodeView, ViewMutationRecord } from '@tiptap/pm/view'
import { applyEdits, type ChangeEvent, diffText, MermaidWysiwygEditor, type TextEdit } from '@visimer/core'
import { MermaidCanvasView, type MermaidLike } from '@visimer/dom'

export type { MermaidLike } from '@visimer/dom'

export interface MermaidOptions {
  mermaid: MermaidLike | null
  mermaidConfig: Record<string, unknown>
  readOnly: boolean
  accentColor: string | null
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    visimerMermaid: {
      setMermaidConfig: (config: Record<string, unknown>) => ReturnType
      setAccentColor: (color: string) => ReturnType
    }
  }
}

type ToDOM = (node: ProseMirrorNode) => DOMOutputSpec

interface DiagramSettings {
  editor: Editor
  mermaid: MermaidLike
  mermaidConfig: Record<string, unknown>
  readOnly: boolean
  accentColor: string | null
  toDOM: ToDOM
  views: Set<MermaidCodeBlockView>
}

const CODE_BLOCK = 'codeBlock'
const MERMAID_LANGUAGE = 'mermaid'

const settingsByEditor = new WeakMap<Editor, DiagramSettings>()

const renderGuardedSpec: (
  doc: Document,
  structure: DOMOutputSpec,
  xmlNS: string | null,
  blockArraysIn: Attrs,
) => { dom: HTMLElement; contentDOM?: HTMLElement } = DOMSerializer.renderSpec.bind(DOMSerializer)

function isMermaidBlock(node: ProseMirrorNode): boolean {
  return node.attrs.language === MERMAID_LANGUAGE
}

function renderCodeBlock(node: ProseMirrorNode, toDOM: ToDOM) {
  return renderGuardedSpec(document, toDOM(node), null, node.attrs)
}

function historyDirection(event: KeyboardEvent): 'undo' | 'redo' | null {
  if (!event.metaKey && !event.ctrlKey) return null
  const key = event.key.toLowerCase()
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo'
  if (key === 'y' && event.ctrlKey && !event.shiftKey) return 'redo'
  return null
}

function historyCommand(editor: Editor, direction: 'undo' | 'redo'): (() => unknown) | null {
  const command: unknown = Reflect.get(editor.commands, direction)
  return typeof command === 'function' ? () => command() : null
}

function editsFor(text: string, code: string, edits: TextEdit[]): TextEdit[] {
  if (applyEdits(text, edits).text === code) return edits
  const edit = diffText(text, code)
  return edit ? [edit] : []
}

class MermaidCodeBlockView implements NodeView {
  readonly dom: HTMLElement
  readonly contentDOM: HTMLElement | undefined
  private readonly canvasHost: HTMLElement
  private readonly diagram: MermaidWysiwygEditor
  private readonly canvas: MermaidCanvasView
  private readOnly: boolean

  constructor(
    private node: ProseMirrorNode,
    private readonly view: EditorView,
    private readonly getPos: () => number | undefined,
    private readonly settings: DiagramSettings,
  ) {
    this.dom = document.createElement('div')
    this.dom.className = 'visimer-mermaid'
    this.canvasHost = document.createElement('div')
    this.canvasHost.className = 'visimer-mermaid-canvas'
    this.canvasHost.contentEditable = 'false'
    const source = renderCodeBlock(node, settings.toDOM)
    this.contentDOM = source.contentDOM
    this.dom.append(this.canvasHost, source.dom)

    this.readOnly = this.shouldBeReadOnly()
    this.diagram = new MermaidWysiwygEditor({ code: node.textContent })
    this.diagram.on('change', this.writeBack)
    this.canvas = new MermaidCanvasView({
      editor: this.diagram,
      container: this.canvasHost,
      mermaid: settings.mermaid,
      mermaidConfig: settings.mermaidConfig,
      readOnly: this.readOnly,
      ...(settings.accentColor ? { accentColor: settings.accentColor } : {}),
    })
    settings.views.add(this)
    this.dom.addEventListener('keydown', this.routeHistoryKeys, true)
  }

  update(node: ProseMirrorNode): boolean {
    if (node.type !== this.node.type || !isMermaidBlock(node)) return false
    this.node = node
    this.syncDiagramToDocument()
    return true
  }

  stopEvent(event: Event): boolean {
    return event.target instanceof Node && this.canvasHost.contains(event.target)
  }

  ignoreMutation(mutation: ViewMutationRecord): boolean {
    return this.canvasHost.contains(mutation.target)
  }

  destroy(): void {
    this.settings.views.delete(this)
    this.dom.removeEventListener('keydown', this.routeHistoryKeys, true)
    this.canvas.destroy()
  }

  syncReadOnly(): void {
    const readOnly = this.shouldBeReadOnly()
    if (readOnly === this.readOnly) return
    this.readOnly = readOnly
    this.canvas.setReadOnly(readOnly)
  }

  setMermaidConfig(config: Record<string, unknown>): void {
    this.canvas.setMermaidConfig(config)
  }

  setAccentColor(color: string): void {
    this.canvas.setAccentColor(color)
  }

  private shouldBeReadOnly(): boolean {
    return this.settings.readOnly || !this.settings.editor.isEditable
  }

  private syncDiagramToDocument(): void {
    if (this.node.textContent !== this.diagram.code) this.diagram.setCode(this.node.textContent, 'external')
  }

  private readonly writeBack = ({ code, origin, edits }: ChangeEvent): void => {
    if (origin === 'external') return
    const pos = this.getPos()
    if (!this.shouldBeReadOnly() && pos !== undefined) {
      const start = pos + 1
      const { tr, schema } = this.view.state
      const ordered = [...editsFor(this.node.textContent, code, edits)].sort((a, b) => a.start - b.start).reverse()
      for (const edit of ordered) {
        if (edit.text) tr.replaceWith(start + edit.start, start + edit.end, schema.text(edit.text))
        else tr.delete(start + edit.start, start + edit.end)
      }
      if (tr.docChanged) this.view.dispatch(tr)
    }
    this.syncDiagramToDocument()
  }

  private readonly routeHistoryKeys = (event: KeyboardEvent): void => {
    const target = event.target
    if (!(target instanceof Element) || !this.canvasHost.contains(target)) return
    const textEntry = target.closest('input, textarea, [contenteditable="true"]')
    if (textEntry && this.canvasHost.contains(textEntry)) return
    const direction = historyDirection(event)
    if (!direction) return
    const command = this.shouldBeReadOnly() ? () => false : historyCommand(this.settings.editor, direction)
    if (!command) return
    event.preventDefault()
    event.stopPropagation()
    command()
  }
}

export const Mermaid = Extension.create<MermaidOptions>({
  name: 'visimerMermaid',

  addOptions() {
    return {
      mermaid: null,
      mermaidConfig: {},
      readOnly: false,
      accentColor: null,
    }
  },

  addCommands() {
    return {
      setMermaidConfig:
        (config) =>
        ({ editor, dispatch }) => {
          const settings = settingsByEditor.get(editor)
          if (!settings) return false
          if (!dispatch) return true
          settings.mermaidConfig = { ...settings.mermaidConfig, ...config }
          for (const view of settings.views) view.setMermaidConfig(config)
          return true
        },
      setAccentColor:
        (color) =>
        ({ editor, dispatch }) => {
          const settings = settingsByEditor.get(editor)
          if (!settings) return false
          if (!dispatch) return true
          settings.accentColor = color
          for (const view of settings.views) view.setAccentColor(color)
          return true
        },
    }
  },

  addProseMirrorPlugins() {
    const { mermaid, mermaidConfig, readOnly, accentColor } = this.options
    if (!mermaid) {
      throw new Error("@visimer/tiptap: pass your mermaid instance, e.g. Mermaid.configure({ mermaid }) with `import mermaid from 'mermaid'`")
    }
    const codeBlock: NodeType | undefined = this.editor.schema.nodes[CODE_BLOCK]
    const toDOM = codeBlock?.spec.toDOM
    if (!toDOM) return []
    const settings: DiagramSettings = {
      editor: this.editor,
      mermaid,
      mermaidConfig,
      readOnly,
      accentColor,
      toDOM,
      views: new Set(),
    }
    settingsByEditor.set(this.editor, settings)
    return [
      new Plugin({
        key: new PluginKey(this.name),
        view: () => ({
          update: () => {
            for (const view of settings.views) view.syncReadOnly()
          },
        }),
        props: {
          nodeViews: {
            [CODE_BLOCK]: (node, view, getPos) =>
              isMermaidBlock(node)
                ? new MermaidCodeBlockView(node, view, getPos, settings)
                : renderCodeBlock(node, toDOM),
          },
        },
      }),
    ]
  },
})
