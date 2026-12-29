# @visimer/codemirror

## 2.1.2

### Patch Changes

- Updated dependencies [84fd681]
  - @visimer/core@2.1.2

## 2.1.1

### Patch Changes

- Updated dependencies [aeea46d]
  - @visimer/core@2.1.1

## 2.1.0

### Patch Changes

- Updated dependencies [e5ba015]
- Updated dependencies [e5ba015]
  - @visimer/core@2.1.0

## 2.0.1

### Patch Changes

- Updated dependencies [e733d46]
- Updated dependencies [6f5f69c]
  - @visimer/core@2.0.1

## 2.0.0

### Patch Changes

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
  - @visimer/core@2.0.0

## 1.2.2

### Patch Changes

- Updated dependencies [578f67d]
  - @visimer/core@1.2.2

## 1.2.1

### Patch Changes

- Updated dependencies [1e086ed]
  - @visimer/core@1.2.1

## 1.2.0

### Patch Changes

- c986c9e: Describe each package for search: package descriptions and keywords now name the editor, viewer, React and markdown-editor use cases. The `@visimer/react` and `@visimer/dom` READMEs document read-only viewer mode.
- Updated dependencies [c986c9e]
  - @visimer/core@1.2.0

## 1.1.5

### Patch Changes

- @visimer/core@1.1.5

## 1.1.4

### Patch Changes

- @visimer/core@1.1.4

## 1.1.3

### Patch Changes

- @visimer/core@1.1.3

## 1.1.2

### Patch Changes

- @visimer/core@1.1.2

## 1.1.1

### Patch Changes

- @visimer/core@1.1.1

## 1.1.0

### Patch Changes

- Updated dependencies [784f461]
  - @visimer/core@1.1.0

## 1.0.2

### Patch Changes

- @visimer/core@1.0.2

## 1.0.1

### Patch Changes

- Updated dependencies [23611c0]
  - @visimer/core@1.0.1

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
- Updated dependencies [c13374b]
- Updated dependencies [7ab9082]
- Updated dependencies [7ab9082]
  - @visimer/core@1.0.0
