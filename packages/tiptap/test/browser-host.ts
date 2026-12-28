import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { Mermaid, type MermaidLike } from '../src'

export function mountTiptap(element: HTMLElement, mermaid: MermaidLike, chart: string) {
  const code = document.createElement('code')
  code.className = 'language-mermaid'
  code.textContent = chart
  const pre = document.createElement('pre')
  pre.append(code)
  return new Editor({
    element,
    extensions: [StarterKit, Mermaid.configure({ mermaid })],
    content: `<p>Before the chart</p>${pre.outerHTML}<p>After the chart</p>`,
  })
}
