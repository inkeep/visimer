# @visimer/react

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
