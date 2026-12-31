import { EditorView } from '@codemirror/view'
import { MermaidCodeMirror } from '@visimer/codemirror'
import { DIAGRAM_TYPES, MermaidWysiwygEditor } from '@visimer/core'
import type { MermaidCanvasView } from '@visimer/dom'
import { SAMPLES } from '../../js-playground/src/samples'
import './style.css'

type Mount = (editor: MermaidWysiwygEditor, canvas: (name: string) => HTMLElement) => MermaidCanvasView[]

export function sample(mount: Mount, version?: HTMLSelectElement) {
  const header = document.createElement('header')
  const heading = document.createElement('h1')
  heading.textContent = document.title
  const diagram = document.createElement('select')
  diagram.setAttribute('aria-label', 'Diagram')
  const examples = SAMPLES.filter(sample =>
    sample.typeId !== 'zenuml' && DIAGRAM_TYPES.some(type => type.id === sample.typeId && type.capability === 'edit'),
  )
  const editors = examples.map(({ title, code }) => {
    diagram.add(new Option(title))
    return new MermaidWysiwygEditor({ code })
  })
  header.append(heading, diagram)
  if (version) header.append('Mermaid', version)

  const main = document.createElement('main')
  const hint = document.createElement('footer')
  document.body.append(header, main, hint)

  function panel(name: string) {
    const section = document.createElement('section')
    const title = document.createElement('h2')
    title.textContent = name
    const host = document.createElement('div')
    host.setAttribute('aria-label', name)
    section.append(title, host)
    main.append(section)
    return host
  }

  function button(text: string, action: () => void) {
    const button = document.createElement('button')
    button.textContent = text
    button.onclick = action
    header.append(button)
    return button
  }

  let views: MermaidCanvasView[] = []
  function setConnect(active: boolean) {
    connect.setAttribute('aria-pressed', String(active))
    for (const view of views) view.setTool(active ? 'connect' : 'select')
  }
  const connect = button('Connect', () => setConnect(connect.getAttribute('aria-pressed') !== 'true'))
  const undo = button('Undo', () => editors[diagram.selectedIndex].undo())
  const redo = button('Redo', () => editors[diagram.selectedIndex].redo())

  function show() {
    const editor = editors[diagram.selectedIndex]
    const source = new MermaidCodeMirror(panel('Mermaid source'), editor, [EditorView.lineWrapping])
    source.view.contentDOM.setAttribute('aria-label', 'Mermaid source')
    views = mount(editor, panel)
    connect.setAttribute('aria-pressed', 'false')
    function update() {
      undo.disabled = !editor.canUndo
      redo.disabled = !editor.canRedo
      const { flowchart, state, classGraph, er, sequence, lineItems } = editor.result
      const major = Number(version?.value.split('.')[0])
      const lineConnect = (lineItems?.typeId === 'usecase' && major >= 12) || (lineItems?.typeId === 'c4beta' && major >= 13)
      connect.disabled = !((flowchart && editor.result.typeInfo?.id !== 'agentflow') || state || classGraph || er || lineConnect)
      if (connect.disabled && connect.getAttribute('aria-pressed') === 'true') {
        if (editor.result.typeInfo?.id === 'agentflow') connect.setAttribute('aria-pressed', 'false')
        else setConnect(false)
      }
      hint.textContent = 'Click to select · Double-click to rename · Drag the background to pan'
      if (!connect.disabled) hint.append(' · Alt-drag to connect')
      if (sequence) hint.append(' · Drag messages to reorder')
    }
    update()
    const unsubscribe = editor.on('change', update)
    const stopHistory = editor.on('historyChange', ({ canUndo, canRedo }) => {
      undo.disabled = !canUndo
      redo.disabled = !canRedo
    })
    header.onchange = async () => {
      const previous = views
      await Promise.all(previous.map(view => view.commitEdit()))
      if (views !== previous) return
      unsubscribe()
      stopHistory()
      source.destroy()
      for (const view of views) view.destroy()
      main.replaceChildren()
      show()
    }
  }
  show()
}
