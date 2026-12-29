---
'@visimer/core': patch
'@visimer/dom': patch
'@visimer/react': patch
'@visimer/tiptap': patch
---

Undo never takes back someone else's change. A change set with `editor.setCode(code, 'external')` used to be the newest undo step, so Cmd+Z or Ctrl+Z on the canvas reverted it for everyone. It is no longer a step. Undo steps made on the canvas are moved past it, and it clears Redo. A step is dropped, together with the steps before it, when the change touches its text or a word it altered. This includes text that the same person types in the host's own text field or in the document around the canvas, so undo that with the host's own undo. Redo no longer writes in the wrong place after an unconfirmed edit could not be repeated.
