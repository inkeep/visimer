---
'@visimer/dom': patch
---

Lose fewer edits when two people change one diagram at the same moment. Before the canvas writes a checked edit, it now gives changes that arrived during the check a chance to reach `editor.setCode(code, 'external')`, and then makes the edit on the newest source. In 2.0.0 the edit was written first, so a host that stores the whole source kept only one of the two changes. A host's own `change` listener now also hears of an edit before the canvas measures the drawing for its toolbar, which could hold up a save by 30 ms. `whenWritesSettle()` and `commitEdit()` no longer return `false` for a label that an outside change interrupted and that was then written. A label typed while an earlier edit was still being checked is no longer called discarded when it is written.
