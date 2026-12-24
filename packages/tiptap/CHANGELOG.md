# @visimer/tiptap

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

### Minor Changes

- 92b51f2: New package: `@visimer/tiptap`, visual Mermaid diagram editing for Tiptap. Add `Mermaid.configure({ mermaid })` to your extensions and every ` ```mermaid ` code block renders as an editable Visimer canvas above its source. Canvas edits are written back into the code block as minimal text changes and share the editor's undo history, so markdown round-trips through `@tiptap/markdown` or `tiptap-markdown` keep the ` ```mermaid ` fence.

### Patch Changes

- Updated dependencies [c986c9e]
- Updated dependencies [e7d79cd]
- Updated dependencies [92b51f2]
  - @visimer/core@1.2.0
  - @visimer/dom@1.2.0
