---
'@visimer/core': minor
'@visimer/dom': minor
---

Add a selected Radar series with a safe value per axis. Existing unanchored `li.addItem` calls now calculate their series from the chart rather than using a fixed three-value template; unsupported or ambiguous charts return `null`.

Explicitly empty `after` or `childOf` anchors now refuse insertion, including custom text. Omit the anchor to use the unanchored default.

Grouped Radar rows cannot be deleted from the canvas as individual members. Hosts with their own Delete button can register it as an interaction target and use `view.canDeleteSelection()` and `view.deleteSelection()` to apply the same safeguards.
