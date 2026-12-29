---
'@visimer/core': patch
'@visimer/dom': patch
---

Keep edits that are made quickly one after another while someone else changes the diagram. The second edit could be dropped without a notice while the first one was checked again. A new shape no longer gets the name of a shape written on the first line of the chart, as in `graph LR; A-->B`.
