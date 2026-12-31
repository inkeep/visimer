# @visimer/dom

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

- 02fd848: Edit Cynefin decision items and add items inside existing domains.
- c8b0174: Edit Ishikawa labels and add causes or subcauses without rewriting the diagram.
- 3fb4fdf: Edit TreeView names and add children or siblings while preserving hierarchy.
- 635a599: Edit Venn labels and add sets or unambiguous overlaps while preserving set identifiers.
- 5b4f2b0: Keep the selection toolbar clear of Venn diagram titles when space permits.
- 8dd6a19: Report Mermaid 13 warnings and error codes in editor diagnostics, with source ranges when available. Restore the drawing's warnings on undo.
- Updated dependencies [8d34ca6]
- Updated dependencies [7de0e6d]
- Updated dependencies [7c78091]
- Updated dependencies [ad9deb5]
- Updated dependencies [02fd848]
- Updated dependencies [14434d7]
- Updated dependencies [c8b0174]
- Updated dependencies [2ac9950]
- Updated dependencies [0f928b4]
- Updated dependencies [8f8ffd3]
- Updated dependencies [3fb4fdf]
- Updated dependencies [b49fc43]
- Updated dependencies [635a599]
- Updated dependencies [b588cd4]
- Updated dependencies [9dced6c]
- Updated dependencies [8dd6a19]
- Updated dependencies [e7712ce]
  - @visimer/core@2.2.0

## 2.1.2

### Patch Changes

- f0359dc: Add nothing when someone else replaces the selected item just before you add one to it, while the old drawing still shows. With "Build" replaced by "Alpha" and "Beta", a child added with Tab used to land under "Alpha".
- Updated dependencies [84fd681]
  - @visimer/core@2.1.2

## 2.1.1

### Patch Changes

- aeea46d: Keep the order of words when text comes into a label without a key press, from an emoji picker or dictation, after a space: typing now goes on behind that text. A word that an input method is still composing is no longer written while someone else changes the diagram, and other text waits for its usual pause in typing there, as labels drawn with HTML already did. A connection that is drawn but refused says so in its own words.
- aeea46d: Read flowcharts that have several statements on one line, such as `C --> D; E --> F`, before changing them. A new or duplicated shape could take a name used on such a line and relabel that shape. Coloring a connection could color another one, and adding, connecting or deleting could move a numbered `linkStyle` to another connection. Below such a line, coloring a connection is now refused with a notice, and so are adding, connecting and deleting in a chart with numbered styles, where **Add connected shape** is missing. An edit that would drop another statement on the same line is refused too. All of them work again once each statement has its own line. Titles and descriptions for screen readers (`accTitle: Research --> Draft`) are no longer read as connections.
- Updated dependencies [aeea46d]
  - @visimer/core@2.1.1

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
- Updated dependencies [e5ba015]
- Updated dependencies [e5ba015]
  - @visimer/core@2.1.0

## 2.0.1

### Patch Changes

- ef3c05d: Lose fewer edits when two people change one diagram at the same moment. Before the canvas writes a checked edit, it now gives changes that arrived during the check a chance to reach `editor.setCode(code, 'external')`, and then makes the edit on the newest source. In 2.0.0 the edit was written first, so a host that stores the whole source kept only one of the two changes. A host's own `change` listener now also hears of an edit before the canvas measures the drawing for its toolbar, which could hold up a save by 30 ms. `whenWritesSettle()` and `commitEdit()` no longer return `false` for a label that an outside change interrupted and that was then written. A label typed while an earlier edit was still being checked is no longer called discarded when it is written.
- e733d46: Keep edits made while someone else is changing the diagram. An edit that is still being checked, and a click or key that waits for the next drawing, now move onto the new source when `editor.setCode(code, 'external')` arrives. In 2.0.0 they were dropped without a notice, so nobody could open a label, delete, recolor or duplicate anything while a collaborator kept typing. While the collaborator's half-typed text can't be drawn, an edit is refused with a notice. If the change removes the edited item, or changes the label being typed, the canvas names what it discarded. `view.whenWritesSettle()` now returns `false` when an edit was dropped because the canvas turned read-only or was removed. It also clears the selection then: a Backspace typed a moment too late used to delete the node, along with the collaborator's new label. A diagram that is replaced by another one still drops waiting edits.
- e733d46: Keep a click, a toolbar choice or a drag that is under way when someone else's change arrives. In 2.0.0 any `editor.setCode(code, 'external')` cancelled them without a notice, so a connection dragged while a collaborator typed was not written. A drag released right after a redraw now lands on what was under the pointer, even if the change moved the diagram, and its line follows the redraw. An open toolbar menu stays open and focused too. A drag whose item the change removes is cancelled with a notice. A drag released before the redraw is refused with a notice on Pele and, for a sequence message, when the change removed another message.
- e733d46: Dragging from a lifeline's **+** button to another participant now works on pages that keep the canvas's pointer events from reaching the document. The drag ended without adding a message, and its line stayed on the drawing.
- 6f5f69c: Undo never takes back someone else's change. A change set with `editor.setCode(code, 'external')` used to be the newest undo step, so Cmd+Z or Ctrl+Z on the canvas reverted it for everyone. It is no longer a step. Undo steps made on the canvas are moved past it, and it clears Redo. A step is dropped, together with the steps before it, when the change touches its text or a word it altered. This includes text that the same person types in the host's own text field or in the document around the canvas, so undo that with the host's own undo. Redo no longer writes in the wrong place after an unconfirmed edit could not be repeated.
- Updated dependencies [e733d46]
- Updated dependencies [6f5f69c]
  - @visimer/core@2.0.1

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

- 06a6dad: Save the label being typed when the canvas goes away. A press outside the canvas, `view.destroy()` and an unmount write the text before your own handlers run. Await `view.commitEdit()` when you need the edit checked against the drawing first, and `view.whenWritesSettle()` before reading the source if your app owns the undo history.
- 06a6dad: Check every edit against the new drawing before writing it. An edit that Mermaid or Pele would draw differently is refused with a notice, and the text stays open to correct. Text in an open label is written at once when someone presses outside the canvas, switches windows or leaves the page, and is checked right after; a refused write is taken back with a second `change`. When the canvas is removed, open text is written without that check, so it isn't lost, unless the check had already refused it. Labels that a diagram needs, such as a node or pie slice name, can no longer be emptied. `editor.dispatch` and the new preview methods return `null` for an edit that can't be made safely.
- a2b8d92: With `panZoom` enabled, scrolling over a diagram moves the page. Choose **Pan & zoom** or drag the background to pan with the trackpad and pinch to zoom. On phones, swipe to keep reading or tap to expand, then drag or pinch the diagram. **Done** returns to the document.
- 06a6dad: Support Mermaid 13, alongside Mermaid 11.13 and later and Mermaid 12. The `mermaid` peer range is now `^11.13.0 || ^12.0.0 || ^13.0.0`. Labels, arrows, sequence participants and Sankey names can be selected and edited in Mermaid 13's SVG output and with its HTML labels, math, icons and hand-drawn plugins.

  Mermaid 11.11 and 11.12 are no longer supported: they misread a sequence participant that has both an alias and a type.

- 06a6dad: Edit more kinds of text on the canvas: ER attribute types, names, keys and comments, class methods with their modifiers, state notes, state descriptions, composite state titles, labels set with `@{ label: … }`, journey steps and Git branch names. Pressing the title of a state with a description edits the title, and pressing a description line edits that line. State notes can be deleted from the toolbar or keyboard. Shapes in the hand-drawn look can now be selected and edited on Mermaid 11 and 12 too, and both names of a database or queue participant open. Double-clicking a drawn value, such as a treemap number, opens its source line, as do a timeline period and a block diagram row that holds several blocks.
- 06a6dad: Edit diagrams drawn by Pele. Install `pele` and pass `renderer: peleAdapter(pele)` instead of `mermaid` to the canvas, the React components or the Tiptap extension. Apps that don't import `peleAdapter` ship none of its code. An adapter takes its settings when you create it, so `mermaidConfig` is only for use with `mermaid`; passing it with `renderer` throws. `ViewOptions`, `MermaidWysiwygProps` and `MermaidCanvasProps` keep their 1.2 shape; `RendererViewOptions`, `MermaidWysiwygRendererProps` and `MermaidCanvasRendererProps` type the renderer form.
- 06a6dad: Keep text in place while typing. The label stays where the renderer draws it, its box grows with the text, and neighboring shapes no longer jump between keystrokes. In a diagram that takes more than 100 ms to draw, the box grows when typing pauses. On Mermaid 13, boxes, arrows, states and transitions save as you type, as they do on Mermaid 11 and 12.

  Each open label has its own undo history, so Cmd+Z or Ctrl+Z never reaches past the label into another edit or the page. Arrow keys and deletions stay inside the label when the canvas sits in an editable document. A change someone else makes to another part of the diagram leaves the label open. Enter and Escape during Japanese, Chinese or Korean input no longer close the editor.

### Patch Changes

- 06a6dad: Open and change the text that was double-clicked. Journey steps, timeline events, quadrant points, kanban cards, C4 elements and packet fields open their own name instead of the whole source line; **Edit line** in the toolbar still opens the line. An ER attribute cell opens that cell instead of the entity name, and a packet field or Gantt task no longer opens its neighbor. On Mermaid 11 and 12, every line of a sequence note opens that note; the second line used to open the next note, and saving rewrote it. After an arrow label is edited, Delete removes the arrow instead of a node. When several items share a text, on any supported Mermaid version, the one you press is the one that changes; if nothing tells them apart, neither opens. That covers Gantt tasks that share an ID, and on Mermaid 11 and 12 subgraphs with the same title, where renaming one used to change the other.

  An edit or delete that would change any other text in the drawing is refused with a notice. A label the source writes once for several arrows, such as `A -->|go| B & C`, still changes on all of them. A multi-line `accDescr { … }` is left alone; a line in it that looked like a statement used to be rewritten by a rename or a color. Changing a class link written without spaces, such as `Car--Item`, to an aggregation no longer renames the class to `Caro`.

- 06a6dad: Apply clicks, drags, shortcuts and toolbar actions to the item that was on screen when they were made, in order, even while an earlier edit is being checked or the diagram is being redrawn. The toolbar stays clear of the selected shape and its neighbors, and zoom and position survive edits, undo and redo.

  Links in an editable diagram no longer navigate when a shape is clicked. A read-only canvas follows links as before.

- 06a6dad: Keep Markdown, math and icons when editing labels that use them. Bold and italic markers, nested formatting, line breaks and entity codes keep their exact spelling outside the edited text. Math and icon labels open as their Mermaid source instead of the drawn glyphs. A duplicated node keeps its Markdown label.
- 06a6dad: Read more of Mermaid's syntax, so the parts of a diagram that use it can be selected and edited:

  - **Flowcharts:** links with their own ID (`A e1@--> B`), `@{ … }` labels, ellipses and multi-line directives.
  - **Sequence diagrams:** two-way arrows (`<<->>`), half arrows and central connections (`->>()`). These used to show up as participants named `A<<` or `()B`.
  - **Class diagrams:** two-way relations (`<-->`) and names in backticks.
  - **ER diagrams:** quoted and non-English entity names, relationships written in words, classes on an entity and bodies on one line.
  - **Others:** one-line state notes and labels on architecture links.

  Renaming an ER entity that a style or class line also names adds an alias, so the other lines keep working.

- 06a6dad: Make label editing in Safari and Firefox match Chrome. Backspace after a typed space deletes the space, spaces typed at the end of a label are kept, Cmd+Backspace deletes back to the start of the line, and labels no longer shift when they open. The Sankey toolbar appears in Firefox.
- 06a6dad: Delete connected parts of a diagram together. Deleting a node, class, state, block or requirement also removes the connections, notes and styles that refer to it, and leaves unrelated items alone. What can't go without taking other items along is kept: a Git commit that a merge, cherry-pick or branch depends on, a row that holds several blocks, a kanban column with cards, and a mindmap's root. A link whose text runs over a line end goes as a whole; deleting its node used to leave the text behind as two new nodes. Deleting several items is one undo step. Check `canDeleteEntities` before offering Delete.
- Updated dependencies [06a6dad]
- Updated dependencies [06a6dad]
- Updated dependencies [06a6dad]
- Updated dependencies [06a6dad]
- Updated dependencies [06a6dad]
- Updated dependencies [06a6dad]
- Updated dependencies [06a6dad]
- Updated dependencies [06a6dad]
- Updated dependencies [06a6dad]
- Updated dependencies [06a6dad]
  - @visimer/core@2.0.0

## 1.2.2

### Patch Changes

- Updated dependencies [578f67d]
  - @visimer/core@1.2.2

## 1.2.1

### Patch Changes

- f8e8eba: Declare the supported Mermaid versions as a peer dependency, `^11.11.0 || ^12.0.0`, on `@visimer/dom`, `@visimer/react` and `@visimer/tiptap`. Mermaid 13 changed the rendered SVG that Visimer maps back to the source, so on it some edges, state diagrams and sequence participants cannot be edited, and renaming a class member or an ER attribute renames the class or entity instead. The range starts at 11.11 because Visimer makes wrong edits on earlier releases too: before 11.4, renaming a class member renames the class; before 11.5, renaming an ER attribute renames the entity; and before 11.11, setting a sequence participant type writes syntax Mermaid cannot parse. Install `mermaid@12` until Mermaid 13 support ships.
- 1e086ed: Quote flowchart edge labels containing Mermaid delimiters on edit and isolate Mermaid foreignObject label paragraphs from host prose styles.
- Updated dependencies [1e086ed]
  - @visimer/core@1.2.1

## 1.2.0

### Patch Changes

- c986c9e: Describe each package for search: package descriptions and keywords now name the editor, viewer, React and markdown-editor use cases. The `@visimer/react` and `@visimer/dom` READMEs document read-only viewer mode.
- e7d79cd: `MermaidCanvasView.render()` now replaces any pending debounced render and suppresses stale results when returning to the diagram already on screen.
- 92b51f2: `setReadOnly(true)` now stops an in-place label edit that is still open, where it stands. Text that was already live-committed while you typed stays in the source; nothing further is committed, the edit is not reverted, and `setReadOnly(true)` emits no `change` event. The inline editor closes and the canvas redraws from the current source, so the diagram and the source agree. Before, a session opened while editable kept live-committing after the canvas went read-only.

  Finishing an in-place edit also repaints the diagram even when the host has put the source back to the text that was last rendered, so a label edit the host rejects no longer stays on screen.

- Updated dependencies [c986c9e]
  - @visimer/core@1.2.0

## 1.1.5

### Patch Changes

- 012d517: Editing a label in place now grows its shape as you type, and the diagram settles into Mermaid's own layout whenever you pause, instead of text spilling over neighbouring shapes until you press Enter.
  - @visimer/core@1.1.5

## 1.1.4

### Patch Changes

- 0f709ad: Editing a node label in place keeps the line wrapping Mermaid rendered, so a long label no longer reflows onto one wide line when editing starts.
  - @visimer/core@1.1.4

## 1.1.3

### Patch Changes

- ca5cd66: Cancelling an in-place label edit with Escape now restores the label exactly as mermaid rendered it. Before, the canvas parsed the raw label text from the diagram source as HTML, which skipped mermaid's sanitizer. If your canvas renders diagrams that you did not write, upgrade.
  - @visimer/core@1.1.3

## 1.1.2

### Patch Changes

- 82fe42e: Re-render the canvas once the document's webfonts have loaded, so labels are no longer clipped on a first visit.

  Mermaid measures label text against the fonts the document can use at the moment it renders, then bakes those measurements into fixed-width `foreignObject` boxes. On a cold load — a first-time visitor with an empty cache, where `font-display: swap` deliberately paints fallback text first — the webfont arrives after that measurement, and the real text is wider than the box that was sized for the fallback. Every label ends up clipped a few pixels short: "Tests green?" loses its "?", "Ship it" renders as "Ship i". Nothing in mermaid or in the browser re-measures, so the diagram stays wrong for the whole session; reloading fixes it only because the font is then cached, which is why it is invisible in normal development.

  `MermaidCanvasView` now watches `document.fonts` after each render. If the document's fonts are still loading it waits for them to settle and then re-renders, which re-measures every label against the fonts the browser is actually painting with. It arms only while fonts are pending, so a page whose fonts are already available renders exactly once, as before. Environments with no `FontFaceSet` are unaffected.

  - @visimer/core@1.1.2

## 1.1.1

### Patch Changes

- 34c686f: Re-assert each canvas's mermaid config before it renders.

  `mermaid.initialize()` writes a module-global config, so on a page with more
  than one canvas the last one to mount owned it: every other canvas rendered
  with the wrong theme and layout options from its second render onwards.
  `render()` now re-asserts its own config instead of trusting whatever was
  initialized in the constructor.

- 8bb0b5a: Smooth the edge-animation loop, and stop node labels from getting quoted when Chromium substitutes `&nbsp;` mid-edit.

  `injectAnimationKeyframes` was ending each animation cycle at `stroke-dashoffset: -20`, but the visual dash+gap period is `2 * 8 = 16` — `-20 mod 16 = -4`, so the dash pattern snapped back by 4 units at every loop boundary. Ending at `-16` completes exactly one period per cycle, so the 100 % → 0 % transition is now invisible.

  `readLabelHtml` used to pass Chromium's `&nbsp;` entity through to the source rewriter unchanged. Typing a trailing space in a contenteditable label produced `"foo&nbsp;"`, and the `&` character tripped the `NEEDS_QUOTE` regex, so the live commit wrapped the label in double quotes; every subsequent keystroke saw `ref.quoted === true` and the quotes stuck around forever. The read now canonicalises `&nbsp;` back to a real space so `.trim()` catches it and the label stays unquoted through the whole edit session.

  - @visimer/core@1.1.1

## 1.1.0

### Minor Changes

- 784f461: Split the flowchart edge popover into focused pickers — Arrow (heads only, including a double-headed option), Stroke, Edge color, Animate edge (None/Slow/Fast), and Edge curve (Default/Natural/Linear, diagram-wide) — instead of the prior single "Edge type" panel that mixed line and head style. Adds `arrowStart` to `setEdgeStyle`, plus new `setEdgeAnimation` and `setFlowCurve` ops.

  Edges are also easier to click on the canvas: each rendered edge now carries a transparent 14px-stroke hit overlay, so selecting a flowchart / state / class / ER edge no longer requires pixel-precise aim.

### Patch Changes

- Updated dependencies [784f461]
  - @visimer/core@1.1.0

## 1.0.2

### Patch Changes

- 3c0812b: Fixed the edge-label overlay landing on a neighboring edge's label when you added a label to a freshly-created arrow. Now the text-input opens on the arrow itself; no other label is visually disturbed during editing.
  - @visimer/core@1.0.2

## 1.0.1

### Patch Changes

- Updated dependencies [23611c0]
  - @visimer/core@1.0.1

## 1.0.0

### Major Changes

- 7ab9082: Rename the library to visimer. Packages move from `@inkeep/mermaid-wysiwyg-*` to
  scoped `@visimer/*` (`core`, `dom`, `react`, `codemirror`, `monaco`); the public
  repo moves from `inkeep/mermaid-wysiwyg` to `inkeep/visimer`. Update imports and
  install commands accordingly.

### Minor Changes

- e6feaec: Sequence-diagram connects now start from the lifeline plus buttons: drag a plus to another participant and the message is inserted at that exact gap, then opens for in-place label editing. A plain click still opens the self-message / note menu. The old alt-drag on participant boxes, which could only append at the end of the diagram, is removed.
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

- 1fdfef4: Make the canvas usable on touch devices. Pan/zoom canvases now set `touch-action: none` so a one-finger drag pans instead of scrolling the page, two-finger pinch zooms about the finger midpoint, and a double tap on an entity opens the label editor even on browsers that never synthesize `dblclick` from taps (mobile Safari). Popover buttons, zoom controls, and menu rows grow to comfortable tap-target sizes under `@media (pointer: coarse)`.

### Patch Changes

- 4afd20d: The selection glow is no longer clipped flat at the diagram's top and bottom edges.
- c13374b: `@visimer/dom`: tapping empty canvas margin now dismisses the popover in panzoom mode. Previously, taps outside the SVG but inside its host (the padded margin where the SVG is centered) fell through the SVG's click handler and the popover stayed pinned to the selected node.
- e6feaec: Committing an overlay label edit (sequence notes, ER attribute rows, and other SVG-text labels) no longer flashes the pre-edit text while the re-render catches up.
- Updated dependencies [c13374b]
- Updated dependencies [7ab9082]
- Updated dependencies [7ab9082]
  - @visimer/core@1.0.0
