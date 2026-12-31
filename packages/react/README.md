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

Supports Mermaid 11.13 and later 11.x releases, Mermaid 12 and Mermaid 13.

The original `@visimer/react` components load every editor up front. To load editing support as each diagram appears, import `MermaidWysiwyg` from `@visimer/react/canvas` instead. Use an ESM build with code splitting and deploy the generated chunks. The diagram still draws if a chunk fails to load, but editing is unavailable.

For programmatic edits in the lazy component's `onReady` callback, check that `await editor.prepare()` returns `true` first. Catch loading failures in your callback: `prepare()` rejects if the import fails, and the component does not await the callback. If checking `instanceof`, import `MermaidCanvasView` from the same React entry as the component.

Also exports `MermaidCanvas` (bring your own editor instance) and
`useMermaidEditor` (own the engine, re-render on change/selection).

## Keeping `code` in sync

`MermaidWysiwyg` reports each canvas change through `onCodeChange`. A `code`
prop equal to a value it reported is taken as that change coming back, even
when it arrives late or out of order. Each of the last 1,000 reported values is
expected back once.
If the parent passes back an older reported value after a newer one, the
component waits until 2 s after its last change and then applies the value the
parent still holds. Any other `code`, including a value the parent already
passed back, is an outside change, applied at once like
`editor.setCode(code, 'external')`. Undo on the canvas doesn't take such changes
back, so give your own text field its own undo. Each one clears Redo on the
canvas.

`onCodeChange` reports the whole source, built on the text the canvas has at
that moment. If a collaborator's change is still waiting for React to render,
the reported source lacks it, and storing that source undoes the change. In an
app with live collaboration, give each incoming change to the editor before you
update your state:

```tsx
const editorRef = useRef<MermaidWysiwygEditor | null>(null)

function onRemoteCode(next: string) {
  editorRef.current?.setCode(next, 'external')
  setCode(next)
}

<MermaidWysiwyg code={code} mermaid={mermaid} onCodeChange={setCode}
  onReady={editor => { editorRef.current = editor }} />
```

When React removes the component, the label text still being typed is reported
during that commit: before any `useEffect` cleanup and any effect of the new
tree. Text that the check has already refused is not reported. Only the
`useLayoutEffect` cleanup of a parent removed with it runs earlier. Save in
`onCodeChange` itself, or keep its last value in a ref and read that in a
`useEffect` cleanup. The `code` state of the last render does not have the
label yet:

```tsx
const latest = useRef(code)
useEffect(() => () => save(latest.current), [])

<MermaidWysiwyg code={code} mermaid={mermaid} onCodeChange={next => {
  latest.current = next
  setCode(next)
}} />
```

To show another document, give the component a `key` such as the document's id.
React then removes the old canvas, which reports an open label to the callback
of its own document, and the new one starts without the old undo history.

Pressing outside the canvas reports the label being typed through
`onCodeChange` before your own handlers run, but React may not have rendered
the parent's state update yet. A handler in the same gesture, such as a Save
button, should read the last `onCodeChange` value (for example from a ref) or
the editor's source, not state from the current render.

## Switch colors without redrawing

With Mermaid 13's default CSS variable output, keep `mermaid` and
`mermaidConfig` stable and change the colors on an ancestor of
`MermaidWysiwyg` or `MermaidCanvas`. For example, toggle the `night` class
on a wrapper around a flowchart:

```css
.night {
  background: #20271a;
  --mermaid-mainBkg: #293222;
  --mermaid-nodeBorder: #8c997f;
  --mermaid-nodeTextColor: #d6ddcd;
  --mermaid-lineColor: #a6b399;
  --mermaid-flowchartSymbolColor: #a6b399;
  --mermaid-edgeLabelBackground: #20271a;
  --mermaid-flowchartEdgeLabelColor: #d6ddcd;
}
```

Only colors the SVG references as variables change. Other diagrams use
[different variables](https://mermaid.js.org/config/theming.html), such as
`--mermaid-actorBkg` and `--mermaid-signalColor` for sequences. An outside
button press still commits an open edit and clears the canvas selection.

Use `mermaidConfig`
to redraw for fonts, layout or colors Mermaid chooses while rendering
(such as text on a custom fill). Redraw for Mermaid 11, 12 or
`output: { cssVariables: false }` too.

## Use Pele or your own Mermaid adapter

Pass `renderer` instead of `mermaid` and `mermaidConfig`, never both: an adapter
takes its options when you create it. Install `pele` and `@visimer/dom` in your
app, and create the adapter once, outside the component or in `useMemo`:

```tsx
import * as pele from 'pele'
import { peleAdapter } from '@visimer/dom'

const renderer = peleAdapter(pele)

<MermaidWysiwyg code={code} onCodeChange={setCode} renderer={renderer} />
```

A different `renderer` (or `mermaid`) object builds a new canvas and calls
`onReady` again. The source, the undo history and the active tool stay; the open
label is written and closed, and the zoom starts over. If `code` changes in the
same render to a value the component did not report, the editor is new too. An
adapter created inline does all this on every render, so nobody can finish
typing a label.

## Read-only viewer

Render a Mermaid diagram without editing controls and fit it to the canvas:

```tsx
<MermaidWysiwyg code={code} mermaid={mermaid} readOnly panZoom />
```

Scrolling over the diagram moves the page. Choose **Pan & zoom** or drag the
background to pan with the trackpad. Pinch or use Ctrl+wheel to zoom. On a
phone, tap the diagram to expand it, then drag or pinch. Choose **Done** to
return to the page.

## In a markdown editor

On Tiptap, use [`@visimer/tiptap`](https://github.com/inkeep/visimer/tree/main/packages/tiptap):
one extension makes every ```` ```mermaid ```` block an editable diagram.
To make those blocks editable in a ProseMirror, Milkdown, BlockNote or Lexical
editor, see
[Add to a markdown WYSIWYG editor](https://github.com/inkeep/visimer#add-to-a-markdown-wysiwyg-editor).

Docs: [github.com/inkeep/visimer](https://github.com/inkeep/visimer)
