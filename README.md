<div align="center">

![](./assets/visimer.svg)

# Visimer

**Edit Mermaid like a human.**

Visimer is an open-source visual editor and viewer for Mermaid diagrams. Double-click labels, drag arrows, swap shapes, and watch the `.mmd` source rewrite itself cleanly. Drop it into React, Tiptap, CodeMirror, Monaco, or vanilla JS, or try the [live playground](https://www.visimer.com/playground).

[![MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![Mermaid 11 and 12](https://img.shields.io/badge/mermaid-v11%20%7C%20v12-ff3670.svg)](#mermaid-versions)
[![Types](https://img.shields.io/badge/types-included-3178c6.svg)](#packages)

![A node label is double-clicked and retyped on the canvas; the matching line of Mermaid source rewrites live as it is typed](./assets/hero-loop.webp)

</div>

---

## Why

AI is great at drafting Mermaid diagrams, and Mermaid is great to read in Markdown. Editing Mermaid text by hand for small tweaks is the annoying part. Visimer lets you fix labels, shapes, and arrows right on the rendered diagram without digging through syntax docs or burning another prompt.

## Usage

- Use as a component library that can be embedded in any application: a [React component](#react) or a [vanilla JS canvas](#quick-start).
- Use as a [read-only Mermaid viewer](#use-as-a-read-only-viewer) with pan and zoom.
- Use inside a [markdown WYSIWYG editor](#add-to-a-markdown-wysiwyg-editor) so ```` ```mermaid ```` blocks are editable on the canvas.
- Use with a Markdown editing app like [OpenKnowledge](https://openknowledge.ai/) to edit Mermaid diagrams in your markdown.

Read the [launch post](https://openknowledge.ai/blog/edit-mermaid-diagrams-visually) for the story and a live editable diagram.

## Quick start

```bash
npm i @visimer/core @visimer/dom mermaid@12
```

```ts
import mermaid from 'mermaid'
import { MermaidWysiwygEditor } from '@visimer/core'
import { MermaidCanvasView } from '@visimer/dom'

const editor = new MermaidWysiwygEditor({
  code: 'flowchart TD\n  A[Start] --> B{OK?}\n  B -->|yes| C[Ship]',
})

new MermaidCanvasView({
  editor,
  container: document.querySelector('#canvas')!,
  mermaid,
  mermaidConfig: { theme: 'dark' },
})

editor.on('change', ({ code }) => console.log(code)) // always-current source
```

### React

```bash
npm i @visimer/react mermaid@12
```

```tsx
import { useState } from 'react'
import mermaid from 'mermaid'
import { MermaidWysiwyg } from '@visimer/react'

export function DiagramEditor() {
  const [code, setCode] = useState('flowchart TD\n  A[Start] --> B{OK?}')
  return <MermaidWysiwyg code={code} onCodeChange={setCode} mermaid={mermaid} />
}
```

### Use as a read-only viewer

The same canvas renders a diagram without editing affordances. `panZoom` adds fit-to-canvas, drag-pan, pinch and ctrl-wheel zoom with corner controls.

```tsx
<MermaidWysiwyg code={code} mermaid={mermaid} readOnly panZoom />
```

In vanilla JS, pass `readOnly: true` and `panZoom: true` to `MermaidCanvasView`, and toggle later with `view.setReadOnly(false)`.

### Add to a markdown WYSIWYG editor

Markdown editors built on Tiptap, ProseMirror, Milkdown, BlockNote or Lexical usually show a ```` ```mermaid ```` fence as a code block. On Tiptap, [`@visimer/tiptap`](#in-a-tiptap-editor) does all of this for you. For other editors, render that block with Visimer:

1. In the code block's node view (or decorator), create a `MermaidWysiwygEditor` from the block's text and mount a `MermaidCanvasView` into an element of the node view's DOM marked `contenteditable="false"`, so the canvas and its label editors are not part of the surrounding editable document.
2. On the editor's `change` event, write the new `code` back into the block with a transaction that replaces the block's text. Skip events whose `origin` is `'external'`: those came from step 3, and writing them back would echo the host's own change.
3. When the block's text changes from outside (typing in the code view, undo, collaboration), call `editor.setCode(text, 'external')` so the canvas follows.

```ts
const offChange = editor.on('change', ({ code, origin }) => {
  if (origin === 'external') return
  replaceBlockText(code)
})

onBlockTextChanged((text) => {
  if (text !== editor.code) editor.setCode(text, 'external')
})
```

4. Send undo and redo pressed on the canvas (Cmd/Ctrl+Z, Shift+Cmd/Ctrl+Z, Ctrl+Y) to your editor's own history, as `@visimer/tiptap` does. Host and collaborator changes reach Visimer through step 3, so Visimer's own undo would revert them and step 2 would write that back into the document. Listen on the element you mounted the canvas into (`host` below), in the capture phase so the canvas never sees the keys, and leave the keys alone only while a label inside the canvas is being edited. Check that the text field is inside `host`: the editor around it is itself `contenteditable`. While the diagram or the editor is read-only, swallow the keys without running a command, so a view-only diagram cannot undo the document.

```ts
const onHistoryKey = (event: KeyboardEvent) => {
  if (!event.metaKey && !event.ctrlKey) return
  const key = event.key.toLowerCase()
  const redo = (key === 'z' && event.shiftKey) || (key === 'y' && event.ctrlKey && !event.shiftKey)
  if (key !== 'z' && !redo) return
  const textEntry = (event.target as Element).closest('input, textarea, [contenteditable="true"]')
  if (textEntry && host.contains(textEntry)) return
  event.preventDefault()
  event.stopPropagation()
  if (isReadOnly()) return
  if (redo) hostRedo()
  else hostUndo()
}
host.addEventListener('keydown', onHistoryKey, { capture: true })
```

5. When the node view is destroyed, call the unsubscribe function `editor.on` returned, remove the key listener and call `view.destroy()`, so a removed or re-rendered block does not leave listeners and a mounted canvas behind:

```ts
function destroy() {
  offChange()
  host.removeEventListener('keydown', onHistoryKey, { capture: true })
  view.destroy()
}
```

The markdown stays plain Mermaid text, so files round-trip to GitHub, docs sites and other editors unchanged. [OpenKnowledge](https://openknowledge.ai) uses this pattern for every Mermaid block in its markdown editor.

Try everything locally:

```bash
pnpm install && pnpm dev   # playground at http://localhost:5173
```

### In a Tiptap editor

```bash
npm i @visimer/tiptap @tiptap/core@3 @tiptap/pm@3 @tiptap/starter-kit@3 mermaid@12
```

```ts
import mermaid from 'mermaid'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { Mermaid } from '@visimer/tiptap'

new Editor({
  element: document.querySelector('#editor')!,
  extensions: [StarterKit, Mermaid.configure({ mermaid })],
})
```

Every ` ```mermaid ` code block becomes an editable diagram, and markdown round-trips keep the fence. See [`packages/tiptap`](./packages/tiptap).

### Mermaid versions

Visimer supports Mermaid 11.11 and later 11.x releases, and Mermaid 12. On earlier 11.x releases some of Visimer's edits go wrong: before 11.4, renaming a class member renames the class instead; before 11.5, renaming an ER attribute renames the entity instead; and before 11.11, setting a sequence participant type writes syntax that release cannot parse. Mermaid 13 changed the rendered SVG that Visimer maps back to your source, so some edits do not work on it yet; support for Mermaid 13 is in progress. Until then, install `mermaid@12`, as every install command in this README does.

## Try with Open Knowledge

We built Visimer for [OpenKnowledge](https://openknowledge.ai/), our desktop markdown editor for Mac, Windows, and Linux, so every Mermaid block in a doc feels editable out of the box.

## What you can do

- **Type right on the boxes**: double-click any label and edit in place; nodes grow with your text
- **Wire things up on the canvas**: Alt-drag (or use the connect tool) to draw edges between nodes, states, classes, and entities, and add sequence messages from lifeline plus buttons
- **Drag to reorder** sequence arrows so their lines reorder in the source
- **Popovers where you need them**: swap shapes, arrows, colors, cardinalities, fragments, and notes without digging through docs
- **One ⌘Z for everything**: canvas and code share undo history
- **No blank-screen panic**: syntax errors mid-keystroke keep the last working diagram up
- **Respects your file**: comments, directives, and edge-case syntax stay untouched, so your diff is only what you changed

## Diagram support

**22 of 23 Mermaid diagram types are editable.**

| Type | View | Item editing | Structural editing |
|---|:---:|:---:|:---:|
| [flowchart](https://mermaid.js.org/syntax/flowchart.html) | ✅ | ✅ | ✅ |
| [sequence](https://mermaid.js.org/syntax/sequenceDiagram.html) | ✅ | ✅ | ✅ |
| [state](https://mermaid.js.org/syntax/stateDiagram.html) | ✅ | ✅ | ✅ |
| [class](https://mermaid.js.org/syntax/classDiagram.html) | ✅ | ✅ | ✅ |
| [ER](https://mermaid.js.org/syntax/entityRelationshipDiagram.html) | ✅ | ✅ | ✅ |
| [pie](https://mermaid.js.org/syntax/pie.html) | ✅ | ✅ | ✅ |
| [gantt](https://mermaid.js.org/syntax/gantt.html) | ✅ | ✅ | ✅ |
| [journey](https://mermaid.js.org/syntax/userJourney.html) | ✅ | ✅ | ❌ |
| [timeline](https://mermaid.js.org/syntax/timeline.html) | ✅ | ✅ | ❌ |
| [quadrant](https://mermaid.js.org/syntax/quadrantChart.html) | ✅ | ✅ | ❌ |
| [kanban](https://mermaid.js.org/syntax/kanban.html) | ✅ | ✅ | ❌ |
| [mindmap](https://mermaid.js.org/syntax/mindmap.html) | ✅ | ✅ | ❌ |
| [treemap](https://mermaid.js.org/syntax/treemap.html) | ✅ | ✅ | ❌ |
| [packet](https://mermaid.js.org/syntax/packet.html) | ✅ | ✅ | ❌ |
| [sankey](https://mermaid.js.org/syntax/sankey.html) | ✅ | ✅ | ❌ |
| [radar](https://mermaid.js.org/syntax/radar.html) | ✅ | ✅ | ❌ |
| [gitgraph](https://mermaid.js.org/syntax/gitgraph.html) | ✅ | ✅ | ❌ |
| [xychart](https://mermaid.js.org/syntax/xyChart.html) | ✅ | ✅ | ❌ |
| [requirement](https://mermaid.js.org/syntax/requirementDiagram.html) | ✅ | ✅ | ❌ |
| [C4](https://mermaid.js.org/syntax/c4.html) | ✅ | ✅ | ❌ |
| [architecture](https://mermaid.js.org/syntax/architecture.html) | ✅ | ✅ | ❌ |
| [block](https://mermaid.js.org/syntax/block.html) | ✅ | ✅ | ❌ |
| [zenuml](https://mermaid.js.org/syntax/zenuml.html) | ✅ | ❌ | ❌ |

**Item editing** is select, edit in place, add, and delete; **structural editing** adds connect, reorder, and restyle. Every type round-trips losslessly and syncs selection between code and canvas, including view-only zenuml (an external plugin).

## Packages

| Package | Purpose |
|---|---|
| `@visimer/core` | Headless engine: lossless CST, semantic graphs, ops → minimal text edits, unified history. Zero DOM deps |
| `@visimer/dom` | Interactive canvas: renders through your `mermaid` instance, correlates SVG ⇄ graph, all gestures |
| `@visimer/codemirror` | CodeMirror 6 pane: two-way sync, entity decorations, mermaid syntax highlighting, shared undo |
| `@visimer/monaco` | Monaco binding for an editor instance you own; zero monaco dependency of its own |
| `@visimer/react` | React bindings: `<MermaidWysiwyg code onCodeChange />` drop-in component plus `useMermaidEditor` hook |
| [`@visimer/tiptap`](./packages/tiptap) | Tiptap extension: WYSIWYG Mermaid code blocks for markdown editors; canvas edits write back to the ` ```mermaid ` fence |

The code-editor integration is a contract, not a dependency. `core` exposes
`bindTextPane`, a five-method adapter that gives any editor the same two-way sync;
the CodeMirror and Monaco packages are implementations of it, and neither is pulled
in unless you install it (editor libraries are peer dependencies or absent entirely).
Some other editor? Implement the adapter, it's about forty lines.

## Architecture
- Leverages the native Mermaid.js renderer for visualizing the Mermaid diagram true to how it’s intended. We just overlay/add point-edit functionality on top.
- We map the rendered SVG elements back to a Concrete Syntax Tree (CST) representation, which we can then use to edit only the parts of the Mermaid source that need updating (without affecting the rest of the file).

## Design

```mermaid
flowchart TD
  SRC["Your Mermaid source"] --> MR["Mermaid.js renderer (unmodified)"]
  MR --> SVG["Rendered SVG"]
  SVG --> COR["Correlator: SVG element → CST span"]
  COR --> OV["Point-edit overlay"]
  OV -->|"minimal text edit"| SRC
```

## Contributing

Found a bug or have an idea? Please [open a detailed issue](https://github.com/inkeep/visimer/issues/new/choose). We build and review every change ourselves, so we do not accept pull requests. [CONTRIBUTING.md](./CONTRIBUTING.md) covers what makes an issue easy to act on and how to run Visimer locally.

## License

[MIT](./LICENSE) © [Inkeep](https://inkeep.com)
