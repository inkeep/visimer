---
"@visimer/dom": patch
---

Apply clicks, drags, shortcuts and toolbar actions to the item that was on screen when they were made, in order, even while an earlier edit is being checked or the diagram is being redrawn. The toolbar stays clear of the selected shape and its neighbors, and zoom and position survive edits, undo and redo.

Links in an editable diagram no longer navigate when a shape is clicked. A read-only canvas follows links as before.
