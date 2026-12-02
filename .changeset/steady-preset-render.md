---
"@visimer/dom": patch
---

`MermaidCanvasView.render()` now replaces any pending debounced render and suppresses stale results when returning to the diagram already on screen.
