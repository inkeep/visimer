---
'@visimer/core': minor
'@visimer/dom': minor
---

Add a selected Packet field with a safe next bit range and width choice.

Unanchored `li.addItem` without explicit text remains available and now allocates the next safe 32-bit range instead of a fixed range; `addTemplate` likewise reflects the next range when safe. Headless callers can also pass `after` with an existing field ID, or use `li.addPacketField` with that ID and a width. Canvas hosts can register their toolbar button with `view.registerInteractionTarget(button)` and call `view.addPacketField` with the sole selected field ID and width; dispose the registration when removing the button. Explicit custom text remains supported.
