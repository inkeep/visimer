---
"@visimer/dom": patch
---

An explicit canvas render now replaces any pending debounced render and suppresses a stale in-flight render when returning to the diagram already on screen.
