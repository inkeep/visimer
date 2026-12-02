---
'@visimer/dom': patch
---

`setReadOnly(true)` now stops an in-place label edit that is still open, where it stands. Text that was already live-committed while you typed stays in the source; nothing further is committed, the edit is not reverted, and `setReadOnly(true)` emits no `change` event. The inline editor closes and the canvas redraws from the current source, so the diagram and the source agree. Before, a session opened while editable kept live-committing after the canvas went read-only.

Finishing an in-place edit also repaints the diagram even when the host has put the source back to the text that was last rendered, so a label edit the host rejects no longer stays on screen.
