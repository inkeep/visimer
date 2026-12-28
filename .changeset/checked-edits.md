---
"@visimer/core": minor
"@visimer/dom": minor
---

Check every edit against the new drawing before writing it. An edit that Mermaid or Pele would draw differently is refused with a notice, and the text stays open to correct. Text in an open label is written at once when someone presses outside the canvas, switches windows or leaves the page, and is checked right after; a refused write is taken back with a second `change`. When the canvas is removed, open text is written without that check, so it isn't lost, unless the check had already refused it. Labels that a diagram needs, such as a node or pie slice name, can no longer be emptied. `editor.dispatch` and the new preview methods return `null` for an edit that can't be made safely.
