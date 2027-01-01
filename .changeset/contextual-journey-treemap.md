---
"@visimer/core": minor
"@visimer/dom": minor
---

Add selection-relative Journey task and Treemap child and sibling insertion.

The legacy unanchored `li.addItem` append remains available to API callers; the playgrounds offer the selection-relative controls instead.

An explicitly empty `after` or `childOf` is now refused for Journey and Treemap. Omit the anchor to request legacy append instead.
