import { type Editor, Extension } from '@tiptap/core'
import { type Attrs, type DOMOutputSpec, DOMSerializer, type NodeType, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { EditorView, NodeView, ViewMutationRecord } from '@tiptap/pm/view'
import { applyEdits, diffText } from '@visimer/core/base'
import type { ChangeEvent, MermaidWysiwygEditor, TextEdit } from '@visimer/core'
import { createEditor, MermaidCanvasView, type MermaidLike, type RendererAdapter, type RendererOptions } from '@visimer/dom'

export type { MermaidLike } from '@visimer/dom'

export interface MermaidOptions {
  mermaid: MermaidLike | null
  renderer?: RendererAdapter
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
  rendering: RendererOptions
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

function closeDiagrams(editor: Editor): void {
  for (const view of settingsByEditor.get(editor)?.views ?? []) view.close()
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
  private readonly stopWriteBack: () => void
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
    this.diagram = createEditor({ code: node.textContent })
    this.stopWriteBack = this.diagram.on('change', this.writeBack)
    const { mermaid, renderer } = settings.rendering
    this.canvas = new MermaidCanvasView({
      editor: this.diagram,
      container: this.canvasHost,
      ...(renderer ? { renderer } : { mermaid, mermaidConfig: settings.mermaidConfig }),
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

  close(): void {
    this.canvas.destroy()
  }

  destroy(): void {
    this.settings.views.delete(this)
    this.dom.removeEventListener('keydown', this.routeHistoryKeys, true)
    this.stopWriteBack()
    const { code } = this.diagram
    this.canvas.destroy()
    if (this.diagram.code === code) return
    const place = this.placeInDocument()
    queueMicrotask(() => this.handOverLabel(place))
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

  private placeInDocument(): number {
    return [...this.view.dom.querySelectorAll('.visimer-mermaid')].indexOf(this.dom)
  }

  private handOverLabel(place: number): void {
    const copies = [...this.settings.views].filter((view) => view.node === this.node)
    const redrawn = copies.length > 1 ? copies.find((view) => view.placeInDocument() === place) : copies[0]
    redrawn?.diagram.setCode(this.diagram.code, 'canvas')
  }

  private readonly routeHistoryKeys = (event: KeyboardEvent): void => {
    const target = event.target
    if (!(target instanceof Element) || !this.canvasHost.contains(target)) return
    const textEntry = target.closest('input, textarea, [contenteditable="true"]')
    if (textEntry && this.canvasHost.contains(textEntry)) return
    const direction = historyDirection(event)
    if (!direction) return
    const { editor } = this.settings
    if (!this.shouldBeReadOnly() && !historyCommand(editor, direction)) return
    event.preventDefault()
    event.stopPropagation()
    void this.canvas.whenWritesSettle().then(written => {
      if (!written || editor.isDestroyed || this.shouldBeReadOnly()) return
      historyCommand(editor, direction)?.()
    })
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
          if (!settings?.rendering.mermaid) return false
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

  onBeforeCreate() {
    const { editor } = this
    const unmount = editor.unmount.bind(editor)
    editor.unmount = () => {
      closeDiagrams(editor)
      // UPSTREAM(@tiptap/core@3.0.1): until 3.30 unmount() keeps the document last read through editor.state
      void editor.state
      unmount()
    }
  },

  onDestroy() {
    closeDiagrams(this.editor)
  },

  addProseMirrorPlugins() {
    const { mermaid, renderer, mermaidConfig, readOnly, accentColor } = this.options
    if (mermaid && renderer) throw new Error('@visimer/tiptap: pass only one of mermaid or renderer')
    let rendering: RendererOptions
    if (renderer) {
      if (Object.keys(mermaidConfig).length) throw new Error('@visimer/tiptap: pass mermaidConfig to the renderer when you create it')
      rendering = { renderer }
    } else if (mermaid) rendering = { mermaid }
    else throw new Error('@visimer/tiptap: pass a mermaid instance or renderer')
    const codeBlock: NodeType | undefined = this.editor.schema.nodes[CODE_BLOCK]
    const toDOM = codeBlock?.spec.toDOM
    if (!toDOM) return []
    const settings: DiagramSettings = {
      editor: this.editor,
      rendering,
      mermaidConfig,
      readOnly,
      accentColor,
      toDOM,
      views: settingsByEditor.get(this.editor)?.views ?? new Set(),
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
