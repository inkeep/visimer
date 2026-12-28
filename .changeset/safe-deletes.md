---
"@visimer/core": minor
"@visimer/dom": patch
---

Delete connected parts of a diagram together. Deleting a node, class, state, block or requirement also removes the connections, notes and styles that refer to it, and leaves unrelated items alone. What can't go without taking other items along is kept: a Git commit that a merge, cherry-pick or branch depends on, a row that holds several blocks, a kanban column with cards, and a mindmap's root. A link whose text runs over a line end goes as a whole; deleting its node used to leave the text behind as two new nodes. Deleting several items is one undo step. Check `canDeleteEntities` before offering Delete.
