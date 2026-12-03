# @visimer/tiptap

## 1.2.0

### Minor Changes

- 92b51f2: New package: `@visimer/tiptap`, visual Mermaid diagram editing for Tiptap. Add `Mermaid.configure({ mermaid })` to your extensions and every ` ```mermaid ` code block renders as an editable Visimer canvas above its source. Canvas edits are written back into the code block as minimal text changes and share the editor's undo history, so markdown round-trips through `@tiptap/markdown` or `tiptap-markdown` keep the ` ```mermaid ` fence.

### Patch Changes

- Updated dependencies [c986c9e]
- Updated dependencies [e7d79cd]
- Updated dependencies [92b51f2]
  - @visimer/core@1.2.0
  - @visimer/dom@1.2.0
