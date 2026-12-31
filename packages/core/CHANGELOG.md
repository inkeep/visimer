# @visimer/core

## 2.2.0

### Minor Changes

- 8d34ca6: The default `@visimer/dom` canvas now loads editing code on demand, even with an existing `new MermaidWysiwygEditor()`. Tiptap and the new `@visimer/react/canvas` entry do too. If your bundler splits JavaScript, deploy the generated chunks and keep them available to open tabs. A failed import leaves the drawing visible but not editable.

  Use `@visimer/dom/all` instead of `@visimer/dom` to keep every editor up front, or `@visimer/dom/slim` to ship only selected editors. The original `@visimer/react` components remain eager and now export the canvas class from `@visimer/dom/all`. Import that class from the component's entry for `instanceof` checks. The headless constructor stays synchronous. To defer the headless engine as well, use `createEditor` from `@visimer/dom` and check `await editor.prepare()` before programmatic edits.

- 7c78091: Edit Agentflow labels and insert tasks into unambiguous flows on supported Mermaid renderers.
- ad9deb5: Edit supported C4 beta elements and add connections with Mermaid 13 while retaining classic C4 support.
- 14434d7: Edit unambiguous Event Modeling frames and append independent commands, events, views, screens and processors.
- 2ac9950: Edit scalar values and add properties to JSON diagrams rendered by Mermaid 13.
- 0f928b4: Edit safe Railroad terminals and add a literal alternative in supported Mermaid versions.
- 8f8ffd3: Edit swimlane headings, steps and handoffs, and insert lanes and steps on supported Mermaid renderers.
- b49fc43: Edit supported Use Case labels, add actors and use cases in context, and connect declared actors and use cases with Mermaid 12 or 13.
- b588cd4: Edit safe scalar values and add properties or sequence items in Mermaid 13 YAML diagrams.
- 9dced6c: Edit participants and ordered messages in simple ZenUML diagrams.
- e7712ce: Add safe canvas editing for simple Wardley map components.

### Patch Changes

- 7de0e6d: Edit node labels, shapes and connection labels in semicolon-separated flowchart statements without rewriting neighboring statements.
- 02fd848: Edit Cynefin decision items and add items inside existing domains.
- c8b0174: Edit Ishikawa labels and add causes or subcauses without rewriting the diagram.
- 3fb4fdf: Edit TreeView names and add children or siblings while preserving hierarchy.
- 635a599: Edit Venn labels and add sets or unambiguous overlaps while preserving set identifiers.
- 8dd6a19: Report Mermaid 13 warnings and error codes in editor diagnostics, with source ranges when available. Restore the drawing's warnings on undo.

## 2.1.2

### Patch Changes

- 84fd681: Keep flowchart shapes in their group. Connecting a shape outside a group to one inside it no longer pulls the first into the group, and deleting a connection or a shape no longer drops the shapes it connected out of their group. This also holds for groups without a name, with a title over two lines, or that close with `end;`.

## 2.1.1

### Patch Changes

- aeea46d: Read flowcharts that have several statements on one line, such as `C --> D; E --> F`, before changing them. A new or duplicated shape could take a name used on such a line and relabel that shape. Coloring a connection could color another one, and adding, connecting or deleting could move a numbered `linkStyle` to another connection. Below such a line, coloring a connection is now refused with a notice, and so are adding, connecting and deleting in a chart with numbered styles, where **Add connected shape** is missing. An edit that would drop another statement on the same line is refused too. All of them work again once each statement has its own line. Titles and descriptions for screen readers (`accTitle: Research --> Draft`) are no longer read as connections.

## 2.1.0

### Minor Changes

- e5ba015: Add new items from the toolbar of the selected one. The new item opens for typing, and typing doesn't have to wait for the redraw.

  - **Mindmaps:** **Add child** and **Add sibling**. The Tab and Shift+Enter keys do the same, and Tab also works while typing: it saves the name and adds a child. Escape closes an open name, and the next Escape clears the selection, so that Tab moves on to the next control again. Tab adds nothing for someone who came to the diagram with that key.
  - **Flowcharts:** **Add connected shape**, in the same group as the selected shape.
  - **Gantt charts:** **Add task below**, which starts when the selected task ends. It gets that task's duration, or one day if that task has an end date or takes no time. Later tasks that have only a duration move along. The button is missing in a chart that uses the names Mermaid gives to unnamed tasks, such as `after task2`, because a new task would change them.
  - **Kanban boards:** **Add card below** on a card and **Add card** on a column.
  - **Timelines:** **Add event** on a period or an event.

  Alt+F10 moves the focus from the diagram to the toolbar of the selected item, in every diagram type, and Escape moves it back. In code, `li.addItem` takes `childOf` or `after` and `gantt.addTask` takes `after`, each with an ID from `editor.selection`. `addNode` takes `from` with the shape's name in the source, such as `A` for `A[Start]`.

### Patch Changes

- e5ba015: Keep edits that are made quickly one after another while someone else changes the diagram. The second edit could be dropped without a notice while the first one was checked again. A new shape no longer gets the name of a shape written on the first line of the chart, as in `graph LR; A-->B`.

## 2.0.1

### Patch Changes

- e733d46: Keep edits made while someone else is changing the diagram. An edit that is still being checked, and a click or key that waits for the next drawing, now move onto the new source when `editor.setCode(code, 'external')` arrives. In 2.0.0 they were dropped without a notice, so nobody could open a label, delete, recolor or duplicate anything while a collaborator kept typing. While the collaborator's half-typed text can't be drawn, an edit is refused with a notice. If the change removes the edited item, or changes the label being typed, the canvas names what it discarded. `view.whenWritesSettle()` now returns `false` when an edit was dropped because the canvas turned read-only or was removed. It also clears the selection then: a Backspace typed a moment too late used to delete the node, along with the collaborator's new label. A diagram that is replaced by another one still drops waiting edits.
- 6f5f69c: Undo never takes back someone else's change. A change set with `editor.setCode(code, 'external')` used to be the newest undo step, so Cmd+Z or Ctrl+Z on the canvas reverted it for everyone. It is no longer a step. Undo steps made on the canvas are moved past it, and it clears Redo. A step is dropped, together with the steps before it, when the change touches its text or a word it altered. This includes text that the same person types in the host's own text field or in the document around the canvas, so undo that with the host's own undo. Redo no longer writes in the wrong place after an unconfirmed edit could not be repeated.

## 2.0.0

### Major Changes

- 06a6dad: Check these things when you upgrade from 1.x:

  - **Canvas edits arrive later.** An edit is checked against a new drawing first, so `onCodeChange` and `change` fire a moment after the key or click. Await `view.commitEdit()` or `view.whenWritesSettle()` where your code reads the source right after an edit. Pressing outside the canvas or leaving the window still writes an open label at once; if the check then refuses it, a second `change` takes it back.
  - **Mermaid 11.11 and 11.12 are no longer supported.** Use 11.13 or later, 12 or 13.
  - **Tiptap needs 3.0.1 or later.** Tiptap's own 3.0.0 is a mispublished release that npm marks as deprecated.
  - **The ID of a generic class has no type parameter.** `class:Box~T~` is now `class:Box`, as in Mermaid. Update entity IDs that you store.
  - **`editor.deleteEntities` makes one change.** Deleting several items used to emit one `change` event for each. It now emits one, is one undo step, and returns the result. If one of the IDs doesn't exist or can't be deleted safely, it deletes nothing and returns `null`; 1.x skipped that ID. Leave out IDs that `editor.entityExists` doesn't find.
  - **Three types changed in `@visimer/core`.** What `compileFlowchartOp` and the other compile functions return is now `CompiledOp`; `OpResult` is what `dispatch` returns and has an `idRemap`. The `op` of a parsed class relation or sequence message can now be an arrow that the edit operations don't take, such as `<|--|>`. Check it with `RELATION_OPS` or `MESSAGE_OPS` before you pass it on.

### Minor Changes

- 06a6dad: Check every edit against the new drawing before writing it. An edit that Mermaid or Pele would draw differently is refused with a notice, and the text stays open to correct. Text in an open label is written at once when someone presses outside the canvas, switches windows or leaves the page, and is checked right after; a refused write is taken back with a second `change`. When the canvas is removed, open text is written without that check, so it isn't lost, unless the check had already refused it. Labels that a diagram needs, such as a node or pie slice name, can no longer be emptied. `editor.dispatch` and the new preview methods return `null` for an edit that can't be made safely.
- 06a6dad: Add editor methods for building your own controls: `beginEdit()` groups a live edit into one undo step, `dispatchBatch` applies several operations at once, and `preview`, `previewResult`, `previewBatch` and `previewDelete` return the result of an edit without making it. The `gantt.setSectionName` operation renames a Gantt section. Change events include `idRemap`, which maps each earlier entity ID to its new one or `null`, and `historyChange` reports whether undo and redo are available. The `edits` of a change now hold only the text that differs; deleting a node used to rewrite the lines next to it, which could clash with someone else's edit in a shared document.

  A state's `label` is now its first description, the one Mermaid draws as the title, and `descriptions` lists them all. A `change` listener that throws no longer keeps the other listeners from running.

- 06a6dad: Support Mermaid 13, alongside Mermaid 11.13 and later and Mermaid 12. The `mermaid` peer range is now `^11.13.0 || ^12.0.0 || ^13.0.0`. Labels, arrows, sequence participants and Sankey names can be selected and edited in Mermaid 13's SVG output and with its HTML labels, math, icons and hand-drawn plugins.

  Mermaid 11.11 and 11.12 are no longer supported: they misread a sequence participant that has both an alias and a type.

- 06a6dad: Edit more kinds of text on the canvas: ER attribute types, names, keys and comments, class methods with their modifiers, state notes, state descriptions, composite state titles, labels set with `@{ label: … }`, journey steps and Git branch names. Pressing the title of a state with a description edits the title, and pressing a description line edits that line. State notes can be deleted from the toolbar or keyboard. Shapes in the hand-drawn look can now be selected and edited on Mermaid 11 and 12 too, and both names of a database or queue participant open. Double-clicking a drawn value, such as a treemap number, opens its source line, as do a timeline period and a block diagram row that holds several blocks.
- 06a6dad: Read more of Mermaid's syntax, so the parts of a diagram that use it can be selected and edited:

  - **Flowcharts:** links with their own ID (`A e1@--> B`), `@{ … }` labels, ellipses and multi-line directives.
  - **Sequence diagrams:** two-way arrows (`<<->>`), half arrows and central connections (`->>()`). These used to show up as participants named `A<<` or `()B`.
  - **Class diagrams:** two-way relations (`<-->`) and names in backticks.
  - **ER diagrams:** quoted and non-English entity names, relationships written in words, classes on an entity and bodies on one line.
  - **Others:** one-line state notes and labels on architecture links.

  Renaming an ER entity that a style or class line also names adds an alias, so the other lines keep working.

- 06a6dad: Delete connected parts of a diagram together. Deleting a node, class, state, block or requirement also removes the connections, notes and styles that refer to it, and leaves unrelated items alone. What can't go without taking other items along is kept: a Git commit that a merge, cherry-pick or branch depends on, a row that holds several blocks, a kanban column with cards, and a mindmap's root. A link whose text runs over a line end goes as a whole; deleting its node used to leave the text behind as two new nodes. Deleting several items is one undo step. Check `canDeleteEntities` before offering Delete.

### Patch Changes

- 06a6dad: Open and change the text that was double-clicked. Journey steps, timeline events, quadrant points, kanban cards, C4 elements and packet fields open their own name instead of the whole source line; **Edit line** in the toolbar still opens the line. An ER attribute cell opens that cell instead of the entity name, and a packet field or Gantt task no longer opens its neighbor. On Mermaid 11 and 12, every line of a sequence note opens that note; the second line used to open the next note, and saving rewrote it. After an arrow label is edited, Delete removes the arrow instead of a node. When several items share a text, on any supported Mermaid version, the one you press is the one that changes; if nothing tells them apart, neither opens. That covers Gantt tasks that share an ID, and on Mermaid 11 and 12 subgraphs with the same title, where renaming one used to change the other.

  An edit or delete that would change any other text in the drawing is refused with a notice. A label the source writes once for several arrows, such as `A -->|go| B & C`, still changes on all of them. A multi-line `accDescr { … }` is left alone; a line in it that looked like a statement used to be rewritten by a rename or a color. Changing a class link written without spaces, such as `Car--Item`, to an aggregation no longer renames the class to `Caro`.

- 06a6dad: Keep Markdown, math and icons when editing labels that use them. Bold and italic markers, nested formatting, line breaks and entity codes keep their exact spelling outside the edited text. Math and icon labels open as their Mermaid source instead of the drawn glyphs. A duplicated node keeps its Markdown label.
- 06a6dad: Edit diagrams drawn by Pele. Install `pele` and pass `renderer: peleAdapter(pele)` instead of `mermaid` to the canvas, the React components or the Tiptap extension. Apps that don't import `peleAdapter` ship none of its code. An adapter takes its settings when you create it, so `mermaidConfig` is only for use with `mermaid`; passing it with `renderer` throws. `ViewOptions`, `MermaidWysiwygProps` and `MermaidCanvasProps` keep their 1.2 shape; `RendererViewOptions`, `MermaidWysiwygRendererProps` and `MermaidCanvasRendererProps` type the renderer form.

## 1.2.2

### Patch Changes

- 578f67d: Diagrams with very long lines now open promptly, and flowcharts with more than 10,000 edges open view-only.

## 1.2.1

### Patch Changes

- 1e086ed: Quote flowchart edge labels containing Mermaid delimiters on edit and isolate Mermaid foreignObject label paragraphs from host prose styles.

## 1.2.0

### Patch Changes

- c986c9e: Describe each package for search: package descriptions and keywords now name the editor, viewer, React and markdown-editor use cases. The `@visimer/react` and `@visimer/dom` READMEs document read-only viewer mode.

## 1.1.5

## 1.1.4

## 1.1.3

## 1.1.2

## 1.1.1

## 1.1.0

### Minor Changes

- 784f461: Split the flowchart edge popover into focused pickers — Arrow (heads only, including a double-headed option), Stroke, Edge color, Animate edge (None/Slow/Fast), and Edge curve (Default/Natural/Linear, diagram-wide) — instead of the prior single "Edge type" panel that mixed line and head style. Adds `arrowStart` to `setEdgeStyle`, plus new `setEdgeAnimation` and `setFlowCurve` ops.

  Edges are also easier to click on the canvas: each rendered edge now carries a transparent 14px-stroke hit overlay, so selecting a flowchart / state / class / ER edge no longer requires pixel-precise aim.

## 1.0.2

## 1.0.1

### Patch Changes

- 23611c0: Fix auto release.

## 1.0.0

### Major Changes

- 7ab9082: Rename the library to visimer. Packages move from `@inkeep/mermaid-wysiwyg-*` to
  scoped `@visimer/*` (`core`, `dom`, `react`, `codemirror`, `monaco`); the public
  repo moves from `inkeep/mermaid-wysiwyg` to `inkeep/visimer`. Update imports and
  install commands accordingly.

### Minor Changes

- 7ab9082: Textbox-grade inline editing: the canvas holds re-renders while an in-place
  label session is typing (live commits still sync the code surfaces), long
  labels stay on one line instead of wrapping into the clip, Escape reverts
  reliably, and a swap already in flight carries typed text and caret across.

  Popovers behave like part of the diagram: they anchor at the exact twin
  element clicked, flip below the node instead of clipping in overflow-hidden
  hosts, clamp horizontally, follow external pan/zoom transforms, and close on
  any interaction outside the canvas.

  New opt-in `panZoom` canvas option (DOM + React bindings): fit-to-canvas by
  default, drag empty space to pan, pinch or ctrl+wheel to zoom at the cursor,
  and corner zoom controls.

  All packages are relicensed from GPL-3.0-or-later to MIT.

### Patch Changes

- c13374b: `@visimer/dom`: tapping empty canvas margin now dismisses the popover in panzoom mode. Previously, taps outside the SVG but inside its host (the padded margin where the SVG is centered) fell through the SVG's click handler and the popover stayed pinned to the selected node.
