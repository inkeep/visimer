---
"@visimer/core": patch
"@visimer/dom": patch
---

Open and change the text that was double-clicked. Journey steps, timeline events, quadrant points, kanban cards, C4 elements and packet fields open their own name instead of the whole source line; **Edit line** in the toolbar still opens the line. An ER attribute cell opens that cell instead of the entity name, and a packet field or Gantt task no longer opens its neighbor. On Mermaid 11 and 12, every line of a sequence note opens that note; the second line used to open the next note, and saving rewrote it. After an arrow label is edited, Delete removes the arrow instead of a node. When several items share a text, on any supported Mermaid version, the one you press is the one that changes; if nothing tells them apart, neither opens. That covers Gantt tasks that share an ID, and on Mermaid 11 and 12 subgraphs with the same title, where renaming one used to change the other.

An edit or delete that would change any other text in the drawing is refused with a notice. A label the source writes once for several arrows, such as `A -->|go| B & C`, still changes on all of them. A multi-line `accDescr { … }` is left alone; a line in it that looked like a statement used to be rewritten by a rename or a color. Changing a class link written without spaces, such as `Car--Item`, to an aggregation no longer renames the class to `Caro`.
