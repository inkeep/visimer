---
"@visimer/core": major
"@visimer/dom": major
"@visimer/react": major
"@visimer/tiptap": major
---

Check these things when you upgrade from 1.x:

- **Canvas edits arrive later.** An edit is checked against a new drawing first, so `onCodeChange` and `change` fire a moment after the key or click. Await `view.commitEdit()` or `view.whenWritesSettle()` where your code reads the source right after an edit. Pressing outside the canvas or leaving the window still writes an open label at once; if the check then refuses it, a second `change` takes it back.
- **Mermaid 11.11 and 11.12 are no longer supported.** Use 11.13 or later, 12 or 13.
- **Tiptap needs 3.0.1 or later.** Tiptap's own 3.0.0 is a mispublished release that npm marks as deprecated.
- **The ID of a generic class has no type parameter.** `class:Box~T~` is now `class:Box`, as in Mermaid. Update entity IDs that you store.
- **`editor.deleteEntities` makes one change.** Deleting several items used to emit one `change` event for each. It now emits one, is one undo step, and returns the result. If one of the IDs doesn't exist or can't be deleted safely, it deletes nothing and returns `null`; 1.x skipped that ID. Leave out IDs that `editor.entityExists` doesn't find.
- **Three types changed in `@visimer/core`.** What `compileFlowchartOp` and the other compile functions return is now `CompiledOp`; `OpResult` is what `dispatch` returns and has an `idRemap`. The `op` of a parsed class relation or sequence message can now be an arrow that the edit operations don't take, such as `<|--|>`. Check it with `RELATION_OPS` or `MESSAGE_OPS` before you pass it on.
