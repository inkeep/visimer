---
"@visimer/dom": minor
---

Keep text in place while typing. The label stays where the renderer draws it, its box grows with the text, and neighboring shapes no longer jump between keystrokes. In a diagram that takes more than 100 ms to draw, the box grows when typing pauses. On Mermaid 13, boxes, arrows, states and transitions save as you type, as they do on Mermaid 11 and 12.

Each open label has its own undo history, so Cmd+Z or Ctrl+Z never reaches past the label into another edit or the page. Arrow keys and deletions stay inside the label when the canvas sits in an editable document. A change someone else makes to another part of the diagram leaves the label open. Enter and Escape during Japanese, Chinese or Korean input no longer close the editor.
