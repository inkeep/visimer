---
"@visimer/dom": minor
---

Save the label being typed when the canvas goes away. A press outside the canvas, `view.destroy()` and an unmount write the text before your own handlers run. Await `view.commitEdit()` when you need the edit checked against the drawing first, and `view.whenWritesSettle()` before reading the source if your app owns the undo history.
