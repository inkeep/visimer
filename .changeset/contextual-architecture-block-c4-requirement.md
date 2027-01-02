---
'@visimer/core': minor
'@visimer/dom': minor
---

Add contextual insertion to Architecture, Block, classic C4 and Requirement diagrams.

Default `li.addItem` now generates unique IDs for these diagrams and refuses ambiguous scopes. Classic C4 insertion is currently limited to `C4Context`; explicit text additions remain available in other views.
