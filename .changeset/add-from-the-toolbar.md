---
'@visimer/core': minor
'@visimer/dom': minor
---

Add new items from the toolbar of the selected one. The new item opens for typing, and typing doesn't have to wait for the redraw.

- **Mindmaps:** **Add child** and **Add sibling**. The Tab and Shift+Enter keys do the same, and Tab also works while typing: it saves the name and adds a child. Escape closes an open name, and the next Escape clears the selection, so that Tab moves on to the next control again. Tab adds nothing for someone who came to the diagram with that key.
- **Flowcharts:** **Add connected shape**, in the same group as the selected shape.
- **Gantt charts:** **Add task below**, which starts when the selected task ends. It gets that task's duration, or one day if that task has an end date or takes no time. Later tasks that have only a duration move along. The button is missing in a chart that uses the names Mermaid gives to unnamed tasks, such as `after task2`, because a new task would change them.
- **Kanban boards:** **Add card below** on a card and **Add card** on a column.
- **Timelines:** **Add event** on a period or an event.

Alt+F10 moves the focus from the diagram to the toolbar of the selected item, in every diagram type, and Escape moves it back. In code, `li.addItem` takes `childOf` or `after` and `gantt.addTask` takes `after`, each with an ID from `editor.selection`. `addNode` takes `from` with the shape's name in the source, such as `A` for `A[Start]`.
