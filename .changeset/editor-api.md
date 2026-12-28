---
"@visimer/core": minor
---

Add editor methods for building your own controls: `beginEdit()` groups a live edit into one undo step, `dispatchBatch` applies several operations at once, and `preview`, `previewResult`, `previewBatch` and `previewDelete` return the result of an edit without making it. The `gantt.setSectionName` operation renames a Gantt section. Change events include `idRemap`, which maps each earlier entity ID to its new one or `null`, and `historyChange` reports whether undo and redo are available. The `edits` of a change now hold only the text that differs; deleting a node used to rewrite the lines next to it, which could clash with someone else's edit in a shared document.

A state's `label` is now its first description, the one Mermaid draws as the title, and `descriptions` lists them all. A `change` listener that throws no longer keeps the other listeners from running.
