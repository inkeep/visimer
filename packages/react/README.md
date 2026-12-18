# @visimer/react

React bindings for [visimer](https://github.com/inkeep/visimer):
a drop-in visual Mermaid editor component. Click, drag, and type directly on the
diagram; the `code` prop stays in sync with minimal text edits.

```tsx
import { useState } from 'react'
import mermaid from 'mermaid'
import { MermaidWysiwyg } from '@visimer/react'

function App() {
  const [code, setCode] = useState('flowchart TD\n  A[Start] --> B{OK?}')
  return <MermaidWysiwyg code={code} onCodeChange={setCode} mermaid={mermaid} />
}
```

Supports Mermaid 11.11 or later, or Mermaid 12 (`npm i mermaid@12`). Mermaid 13 is not supported yet.

Also exports `MermaidCanvas` (bring your own editor instance) and
`useMermaidEditor` (own the engine, re-render on change/selection).

## Read-only viewer

Render a Mermaid diagram without editing affordances, with fit-to-canvas, drag-pan
and pinch or ctrl-wheel zoom:

```tsx
<MermaidWysiwyg code={code} mermaid={mermaid} readOnly panZoom />
```

## In a markdown editor

On Tiptap, use [`@visimer/tiptap`](https://github.com/inkeep/visimer/tree/main/packages/tiptap):
one extension makes every ```` ```mermaid ```` block an editable diagram.
To make those blocks editable in a ProseMirror, Milkdown, BlockNote or Lexical
editor, see
[Add to a markdown WYSIWYG editor](https://github.com/inkeep/visimer#add-to-a-markdown-wysiwyg-editor).

Docs: [github.com/inkeep/visimer](https://github.com/inkeep/visimer)
