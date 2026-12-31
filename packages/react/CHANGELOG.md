# @visimer/react

## 2.2.0

### Minor Changes

- 8d34ca6: The default `@visimer/dom` canvas now loads editing code on demand, even with an existing `new MermaidWysiwygEditor()`. Tiptap and the new `@visimer/react/canvas` entry do too. If your bundler splits JavaScript, deploy the generated chunks and keep them available to open tabs. A failed import leaves the drawing visible but not editable.

  Use `@visimer/dom/all` instead of `@visimer/dom` to keep every editor up front, or `@visimer/dom/slim` to ship only selected editors. The original `@visimer/react` components remain eager and now export the canvas class from `@visimer/dom/all`. Import that class from the component's entry for `instanceof` checks. The headless constructor stays synchronous. To defer the headless engine as well, use `createEditor` from `@visimer/dom` and check `await editor.prepare()` before programmatic edits.

### Patch Changes

- 7c78091: Edit Agentflow labels and insert tasks into unambiguous flows on supported Mermaid renderers.
- Updated dependencies [8d34ca6]
- Updated dependencies [7de0e6d]
- Updated dependencies [7c78091]
- Updated dependencies [ad9deb5]
- Updated dependencies [02fd848]
- Updated dependencies [14434d7]
- Updated dependencies [c8b0174]
- Updated dependencies [2ac9950]
- Updated dependencies [0f928b4]
- Updated dependencies [8f8ffd3]
- Updated dependencies [3fb4fdf]
- Updated dependencies [b49fc43]
- Updated dependencies [635a599]
- Updated dependencies [b588cd4]
- Updated dependencies [9dced6c]
- Updated dependencies [5b4f2b0]
- Updated dependencies [8dd6a19]
- Updated dependencies [e7712ce]
  - @visimer/core@2.2.0
  - @visimer/dom@2.2.0

## 2.1.2

### Patch Changes

- Updated dependencies [f0359dc]
- Updated dependencies [84fd681]
  - @visimer/dom@2.1.2
  - @visimer/core@2.1.2

## 2.1.1

### Patch Changes

- Updated dependencies [aeea46d]
- Updated dependencies [aeea46d]
  - @visimer/dom@2.1.1
  - @visimer/core@2.1.1

## 2.1.0

### Patch Changes

- Updated dependencies [e5ba015]
- Updated dependencies [e5ba015]
  - @visimer/core@2.1.0
  - @visimer/dom@2.1.0

## 2.0.1

### Patch Changes

- 6f5f69c: Undo never takes back someone else's change. A change set with `editor.setCode(code, 'external')` used to be the newest undo step, so Cmd+Z or Ctrl+Z on the canvas reverted it for everyone. It is no longer a step. Undo steps made on the canvas are moved past it, and it clears Redo. A step is dropped, together with the steps before it, when the change touches its text or a word it altered. This includes text that the same person types in the host's own text field or in the document around the canvas, so undo that with the host's own undo. Redo no longer writes in the wrong place after an unconfirmed edit could not be repeated.
- Updated dependencies [ef3c05d]
- Updated dependencies [e733d46]
- Updated dependencies [e733d46]
- Updated dependencies [e733d46]
- Updated dependencies [6f5f69c]
  - @visimer/dom@2.0.1
  - @visimer/core@2.0.1

## 2.0.0

### Major Changes

- 06a6dad: Check these things when you upgrade from 1.x:

  - **Canvas edits arrive later.** An edit is checked against a new drawing first, so `onCodeChange` and `change` fire a moment after the key or click. Await `view.commitEdit()` or `view.whenWritesSettle()` where your code reads the source right after an edit. Pressing outside the canvas or leaving the window still writes an open label at once; if the check then refuses it, a second `change` takes it back.
  - **Mermaid 11.11 and 11.12 are no longer supported.** Use 11.13 or later, 12 or 13.
  - **Tiptap needs 3.0.1 or later.** Tiptap's own 3.0.0 is a mispublished release that npm marks as deprecated.
  - **The ID of a generic class has no type parameter.** `class:Box~T~` is now `class:Box`, as in Mermaid. Update entity IDs that you store.
  - **`editor.deleteEntities` makes one change.** Deleting several items used to emit one `change` event for each. It now emits one, is one undo step, and returns the result. If one of the IDs doesn't exist or can't be deleted safely, it deletes nothing and returns `null`; 1.x skipped that ID. Leave out IDs that `editor.entityExists` doesn't find.
  - **Three types changed in `@visimer/core`.** What `compileFlowchartOp` and the other compile functions return is now `CompiledOp`; `OpResult` is what `dispatch` returns and has an `idRemap`. The `op` of a parsed class relation or sequence message can now be an arrow that the edit operations don't take, such as `<|--|>`. Check it with `RELATION_OPS` or `MESSAGE_OPS` before you pass it on.

### Minor Changes

- a2b8d92: With `panZoom` enabled, scrolling over a diagram moves the page. Choose **Pan & zoom** or drag the background to pan with the trackpad and pinch to zoom. On phones, swipe to keep reading or tap to expand, then drag or pinch the diagram. **Done** returns to the document.
- 06a6dad: Support Mermaid 13, alongside Mermaid 11.13 and later and Mermaid 12. The `mermaid` peer range is now `^11.13.0 || ^12.0.0 || ^13.0.0`. Labels, arrows, sequence participants and Sankey names can be selected and edited in Mermaid 13's SVG output and with its HTML labels, math, icons and hand-drawn plugins.

  Mermaid 11.11 and 11.12 are no longer supported: they misread a sequence participant that has both an alias and a type.

- 06a6dad: Edit diagrams drawn by Pele. Install `pele` and pass `renderer: peleAdapter(pele)` instead of `mermaid` to the canvas, the React components or the Tiptap extension. Apps that don't import `peleAdapter` ship none of its code. An adapter takes its settings when you create it, so `mermaidConfig` is only for use with `mermaid`; passing it with `renderer` throws. `ViewOptions`, `MermaidWysiwygProps` and `MermaidCanvasProps` keep their 1.2 shape; `RendererViewOptions`, `MermaidWysiwygRendererProps` and `MermaidCanvasRendererProps` type the renderer form.

### Patch Changes

- Updated dependencies [06a6dad]
- Updated dependencies [06a6dad]
- Updated dependencies [a2b8d92]
- Updated dependencies [06a6dad]
- Updated dependencies [06a6dad]
- Updated dependencies [06a6dad]
- Updated dependencies [06a6dad]
- Updated dependencies [06a6dad]
- Updated dependencies [06a6dad]
- Updated dependencies [06a6dad]
- Updated dependencies [06a6dad]
- Updated dependencies [06a6dad]
- Updated dependencies [06a6dad]
- Updated dependencies [06a6dad]
- Updated dependencies [06a6dad]
  - @visimer/dom@2.0.0
  - @visimer/core@2.0.0

## 1.2.2

### Patch Changes

- Updated dependencies [578f67d]
  - @visimer/core@1.2.2
  - @visimer/dom@1.2.2

## 1.2.1

### Patch Changes

- f8e8eba: Declare the supported Mermaid versions as a peer dependency, `^11.11.0 || ^12.0.0`, on `@visimer/dom`, `@visimer/react` and `@visimer/tiptap`. Mermaid 13 changed the rendered SVG that Visimer maps back to the source, so on it some edges, state diagrams and sequence participants cannot be edited, and renaming a class member or an ER attribute renames the class or entity instead. The range starts at 11.11 because Visimer makes wrong edits on earlier releases too: before 11.4, renaming a class member renames the class; before 11.5, renaming an ER attribute renames the entity; and before 11.11, setting a sequence participant type writes syntax Mermaid cannot parse. Install `mermaid@12` until Mermaid 13 support ships.
- Updated dependencies [f8e8eba]
- Updated dependencies [1e086ed]
  - @visimer/dom@1.2.1
  - @visimer/core@1.2.1

## 1.2.0

### Patch Changes

- c986c9e: Describe each package for search: package descriptions and keywords now name the editor, viewer, React and markdown-editor use cases. The `@visimer/react` and `@visimer/dom` READMEs document read-only viewer mode.
- Updated dependencies [c986c9e]
- Updated dependencies [e7d79cd]
- Updated dependencies [92b51f2]
  - @visimer/core@1.2.0
  - @visimer/dom@1.2.0

## 1.1.5

### Patch Changes

- Updated dependencies [012d517]
  - @visimer/dom@1.1.5
  - @visimer/core@1.1.5

## 1.1.4

### Patch Changes

- Updated dependencies [0f709ad]
  - @visimer/dom@1.1.4
  - @visimer/core@1.1.4

## 1.1.3

### Patch Changes

- Updated dependencies [ca5cd66]
  - @visimer/dom@1.1.3
  - @visimer/core@1.1.3

## 1.1.2

### Patch Changes

- Updated dependencies [82fe42e]
  - @visimer/dom@1.1.2
  - @visimer/core@1.1.2

## 1.1.1

### Patch Changes

- Updated dependencies [34c686f]
- Updated dependencies [8bb0b5a]
  - @visimer/dom@1.1.1
  - @visimer/core@1.1.1

## 1.1.0

### Patch Changes

- Updated dependencies [784f461]
  - @visimer/core@1.1.0
  - @visimer/dom@1.1.0

## 1.0.2

### Patch Changes

- Updated dependencies [3c0812b]
  - @visimer/dom@1.0.2
  - @visimer/core@1.0.2

## 1.0.1

### Patch Changes

- Updated dependencies [23611c0]
  - @visimer/core@1.0.1
  - @visimer/dom@1.0.1

## 1.0.0

### Major Changes

- 7ab9082: Rename the library to visimer. Packages move from `@inkeep/mermaid-wysiwyg-*` to
  scoped `@visimer/*` (`core`, `dom`, `react`, `codemirror`, `monaco`); the public
  repo moves from `inkeep/mermaid-wysiwyg` to `inkeep/visimer`. Update imports and
  install commands accordingly.

### Minor Changes

- 7ab9082: Textbox-grade inline editing: the canvas holds re-renders while an in-place
  label session is typing (live commits still sync the code surfaces), long
  labels stay on one line instead of wrapping into the clip, Escape reverts
  reliably, and a swap already in flight carries typed text and caret across.

  Popovers behave like part of the diagram: they anchor at the exact twin
  element clicked, flip below the node instead of clipping in overflow-hidden
  hosts, clamp horizontally, follow external pan/zoom transforms, and close on
  any interaction outside the canvas.

  New opt-in `panZoom` canvas option (DOM + React bindings): fit-to-canvas by
  default, drag empty space to pan, pinch or ctrl+wheel to zoom at the cursor,
  and corner zoom controls.

  All packages are relicensed from GPL-3.0-or-later to MIT.

### Patch Changes

- c13374b: `@visimer/dom`: tapping empty canvas margin now dismisses the popover in panzoom mode. Previously, taps outside the SVG but inside its host (the padded margin where the SVG is centered) fell through the SVG's click handler and the popover stayed pinned to the selected node.
- Updated dependencies [4afd20d]
- Updated dependencies [c13374b]
- Updated dependencies [e6feaec]
- Updated dependencies [7ab9082]
- Updated dependencies [e6feaec]
- Updated dependencies [7ab9082]
- Updated dependencies [1fdfef4]
  - @visimer/dom@1.0.0
  - @visimer/core@1.0.0
