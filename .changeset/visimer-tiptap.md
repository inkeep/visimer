---
'@visimer/tiptap': minor
---

New package: `@visimer/tiptap`, visual Mermaid diagram editing for Tiptap. Add `Mermaid.configure({ mermaid })` to your extensions and every ```` ```mermaid ```` code block renders as an editable Visimer canvas above its source. Canvas edits are written back into the code block as minimal text changes and share the editor's undo history, so markdown round-trips through `@tiptap/markdown` or `tiptap-markdown` keep the ```` ```mermaid ```` fence.
