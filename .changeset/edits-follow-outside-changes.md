---
'@visimer/core': patch
'@visimer/dom': patch
---

Keep edits made while someone else is changing the diagram. An edit that is still being checked, and a click or key that waits for the next drawing, now move onto the new source when `editor.setCode(code, 'external')` arrives. In 2.0.0 they were dropped without a notice, so nobody could open a label, delete, recolor or duplicate anything while a collaborator kept typing. While the collaborator's half-typed text can't be drawn, an edit is refused with a notice. If the change removes the edited item, or changes the label being typed, the canvas names what it discarded. `view.whenWritesSettle()` now returns `false` when an edit was dropped because the canvas turned read-only or was removed. It also clears the selection then: a Backspace typed a moment too late used to delete the node, along with the collaborator's new label. A diagram that is replaced by another one still drops waiting edits.
